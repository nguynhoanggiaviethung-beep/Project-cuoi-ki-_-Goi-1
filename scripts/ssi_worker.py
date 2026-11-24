"""Run the SSI FastConnect collector independently from the FastAPI web process."""
from __future__ import annotations

import signal
import subprocess
import threading
import time
import uuid
from datetime import datetime, time as datetime_time
from pathlib import Path
import sys
import traceback

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.sli import config, database, ops_status
from src.sli.collector import RuntimeState
from src.sli.ssi_collector import SsiCollector
from src.sli.worker_lock import CollectorWorkerLock, WorkerAlreadyRunning


def main() -> int:
    now = datetime.now(config.TIMEZONE)
    if (now.weekday() >= 5 or now.date().isoformat() in config.MARKET_HOLIDAYS
            or now.time() < datetime_time(8, 55) or now.time() >= datetime_time(15, 5)):
        print("Ngoài cửa sổ thu thập 08:55–15:05 ngày giao dịch; không khởi chạy collector.", flush=True)
        return 0
    stop = threading.Event()
    for signum in (signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, lambda *_: stop.set())

    lock = CollectorWorkerLock(config.DB_PATH)
    try:
        lock.acquire()
    except WorkerAlreadyRunning:
        print("SSI collector worker đã chạy; bỏ qua lần khởi động trùng.", flush=True)
        return 0

    worker_id = str(uuid.uuid4())
    runtime = RuntimeState()
    collector = SsiCollector(runtime, worker_id=worker_id)
    bar_process = None
    try:
        database.initialize()
        bar_process = subprocess.Popen([sys.executable, "-u", str(ROOT / "scripts" / "bar_worker.py")],
                                       cwd=ROOT, env={**__import__('os').environ, "PYTHONUTF8": "1"})
        print("Đã khởi tạo cơ sở dữ liệu worker.", flush=True)
        abandoned = database.close_abandoned_collector_runs()
        if abandoned:
            print(f"Đã đóng {abandoned} lượt thu thập cũ bị bỏ quên.", flush=True)
        if not collector.start():
            print("Không thể khởi chạy SSI collector.", flush=True)
            return 1
        print(f"SSI collector worker đã chạy riêng; PID {__import__('os').getpid()}.", flush=True)
        last_heartbeat = 0.0
        while not stop.wait(1):
            if datetime.now(config.TIMEZONE).time() >= datetime_time(15, 5):
                print("Đã đến 15:05; bắt đầu dừng graceful để xả hàng đợi/spool.", flush=True)
                break
            thread = collector._thread
            if thread is None or not thread.is_alive():
                break
            try:
                if database.collector_stop_requested(worker_id):
                    print("Đã nhận yêu cầu ngắt kết nối.", flush=True)
                    break
            except Exception as exc:
                print(f"Không đọc được yêu cầu dừng: {type(exc).__name__}: {exc}", flush=True)
            if time.monotonic() - last_heartbeat >= 5:
                run_id = runtime.snapshot().get("collector_run_id")
                if run_id:
                    try:
                        ops_status.write_collector_heartbeat(run_id, __import__('os').getpid(), runtime.snapshot())
                    except Exception as exc:
                        print(f"Không ghi được heartbeat vận hành: {type(exc).__name__}: {exc}", flush=True)
                last_heartbeat = time.monotonic()
        final_run = database.latest_collector_run()
        return 1 if final_run and final_run.get("status") == "failed" else 0
    finally:
        collector.stop()
        thread = collector._thread
        if thread and thread.is_alive():
            thread.join()
        if bar_process and bar_process.poll() is None:
            try:
                bar_process.send_signal(signal.SIGTERM)
                bar_process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                print("Bar worker chưa xả xong; để các bar còn lại trong spool bền cho lần chạy sau.", flush=True)
        lock.release()


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except BaseException:
        traceback.print_exc(file=sys.stdout)
        sys.stdout.flush()
        raise
