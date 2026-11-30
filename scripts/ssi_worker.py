"""Run the SSI FastConnect collector independently from the FastAPI web process."""
from __future__ import annotations

import argparse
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

from src.sli import config, database, daily_archive, ops_status
from src.sli.collector import RuntimeState
from src.sli.collector_spool import CollectorSpool
from src.sli.ssi_collector import SsiCollector
from src.sli.worker_lock import CollectorWorkerLock, WorkerAlreadyRunning
from src.sli.logging_config import configure_logging


def _spool_depths():
    spool = CollectorSpool()
    try:
        return {kind: spool.depth(kind) for kind in ("quote", "trade", "bar")}
    finally:
        spool.close()


def _sample_throughput(runtime, previous=None):
    now = time.monotonic()
    state = runtime.snapshot()
    counts = {
        "quote_received": int(state.get("messages_received") or 0),
        "quote_persisted": int(state.get("rows_valid") or 0) + int(state.get("rows_invalid") or 0),
        "trade_received": int(state.get("trade_messages_received") or 0),
        "trade_persisted": int(state.get("trade_messages_saved") or 0),
    }
    if previous:
        elapsed = max(0.001, now - previous[0])
        rates = {f"{key}_per_second": round(max(0, value - previous[1][key]) / elapsed, 2)
                 for key, value in counts.items()}
        runtime.update(**rates)
    spool_path = config.DB_PATH.parent / "ssi-collector-spool.sqlite3"
    try:
        spool_bytes = spool_path.stat().st_size
        wal_path = Path(str(spool_path) + "-wal")
        if wal_path.exists():
            spool_bytes += wal_path.stat().st_size
        runtime.update(spool_size_bytes=spool_bytes)
    except OSError:
        runtime.update(spool_size_bytes=None)
    return now, counts


def _heartbeat_during_drain(stop, runtime, run_id):
    previous = None
    while not stop.wait(5):
        previous = _sample_throughput(runtime, previous)
        try:
            ops_status.write_collector_heartbeat(run_id, __import__("os").getpid(), runtime.snapshot())
        except Exception as exc:
            print(f"Không cập nhật được heartbeat khi xả dữ liệu: {type(exc).__name__}: {exc}", flush=True)


def _drain_quote_trade_spool(runtime, run_id, timeout_seconds=3600):
    """Replay durable quote/trade batches offline before starting the bar writer."""
    deadline = time.monotonic() + timeout_seconds
    pause = 2.0
    while True:
        remaining = _spool_depths()
        runtime.update(queue_depth=remaining["quote"], trade_queue_depth=remaining["trade"],
                       bar_queue_depth=remaining["bar"],
                       drain_status="draining", drain_complete=False)
        if remaining["quote"] == 0 and remaining["trade"] == 0:
            return True
        if time.monotonic() >= deadline:
            print(f"Hết thời gian xả quote/trade; spool vẫn giữ nguyên: {remaining}.", flush=True)
            return False

        replay = SsiCollector(runtime, worker_id="offline-spool-recovery", process_bars=False)
        replay._stop.set()  # writer-only mode: do not authenticate or connect to SSI
        before = (remaining["quote"], remaining["trade"])
        try:
            replay._write_loop()
        except Exception as exc:
            print(f"Lỗi khi phát lại spool; giữ dữ liệu để thử tiếp: {type(exc).__name__}: {exc}", flush=True)
        finally:
            replay._spool.close()
            daily_archive.close_all()

        after = _spool_depths()
        runtime.update(queue_depth=after["quote"], trade_queue_depth=after["trade"],
                       bar_queue_depth=after["bar"],
                       drain_status="draining")
        try:
            ops_status.write_collector_heartbeat(run_id, __import__("os").getpid(), runtime.snapshot())
        except Exception as exc:
            print(f"Không cập nhật được heartbeat khi xả spool: {type(exc).__name__}: {exc}", flush=True)
        print(f"Xả spool quote/trade: quote {before[0]} -> {after['quote']}, "
              f"trade {before[1]} -> {after['trade']}.", flush=True)
        if after["quote"] == 0 and after["trade"] == 0:
            return True
        if after["quote"] >= before[0] and after["trade"] >= before[1]:
            time.sleep(pause)
            pause = min(pause * 2, 30.0)
        else:
            pause = 2.0


def _drain_bar_spool(process, timeout_seconds=4 * 3600, runtime=None):
    """Wait for the live bar worker after quote/trade persistence has caught up."""
    if _spool_depths()["bar"] == 0:
        if process and process.poll() is None:
            process.send_signal(signal.SIGTERM)
            process.wait(timeout=30)
        return True
    if process is None or process.poll() is not None:
        process = subprocess.Popen([sys.executable, "-u", str(ROOT / "scripts" / "bar_worker.py")],
                                   cwd=ROOT, env={**__import__("os").environ, "PYTHONUTF8": "1"})
    deadline = time.monotonic() + timeout_seconds
    try:
        while time.monotonic() < deadline:
            if process.poll() is not None:
                remaining = _spool_depths()
                if remaining["bar"] == 0:
                    return True
                # A different bar worker may already hold the dedicated lock
                # (for example, it survived a stalled collector). Do not mark
                # recovery incomplete just because this launcher could not
                # acquire the lock on its first attempt; wait for that worker
                # and retry if it exits before the durable queue is empty.
                if runtime is not None:
                    runtime.update(queue_depth=remaining["quote"], trade_queue_depth=remaining["trade"],
                                   bar_queue_depth=remaining["bar"], drain_status="draining")
                time.sleep(10)
                process = subprocess.Popen([sys.executable, "-u", str(ROOT / "scripts" / "bar_worker.py")],
                                           cwd=ROOT, env={**__import__("os").environ, "PYTHONUTF8": "1"})
                continue
            remaining = _spool_depths()
            if runtime is not None:
                runtime.update(queue_depth=remaining["quote"], trade_queue_depth=remaining["trade"],
                               bar_queue_depth=remaining["bar"], drain_status="draining")
            if remaining["bar"] == 0:
                return True
            time.sleep(2)
        print(f"Hết thời gian xử lý bar; còn {_spool_depths()['bar']} bar trong spool.", flush=True)
        return False
    finally:
        if process.poll() is None:
            process.send_signal(signal.SIGTERM)
            try:
                process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=10)


def _run_ohlc_catchup() -> int:
    """After a clean offline drain, fetch missing completed OHLC sessions."""
    script = ROOT / "scripts" / "ohlc_catchup_worker.py"
    if not script.is_file():
        print("Không tìm thấy OHLC catch-up worker; spool đã được xả nhưng OHLC chưa được đồng bộ.", flush=True)
        return 1
    print("Spool đã rỗng; bắt đầu catch-up OHLC các phiên gần nhất.", flush=True)
    result = subprocess.run(
        [sys.executable, "-u", str(script), "--allow-weekend"], cwd=ROOT,
        env={**__import__("os").environ, "PYTHONUTF8": "1"}, check=False,
    )
    print(f"OHLC catch-up kết thúc với mã {result.returncode}.", flush=True)
    return int(result.returncode)


def _run_offline_spool_recovery(run_ohlc=True) -> int:
    """Replay durable pending data outside market hours without connecting to SSI."""
    remaining = _spool_depths()
    if not any(remaining.values()):
        print("Spool đã rỗng; " + ("kiểm tra/bù OHLC ngoài phiên." if run_ohlc else "không cần phát lại dữ liệu."), flush=True)
        return _run_ohlc_catchup() if run_ohlc else 0

    lock = CollectorWorkerLock(config.DB_PATH)
    try:
        lock.acquire()
    except WorkerAlreadyRunning:
        print(f"Còn spool {remaining}, nhưng collector đang giữ khóa; bỏ qua replay trùng.", flush=True)
        return 0

    runtime = RuntimeState()
    runtime.update(connection_status="disconnected", provider="SSI FastConnect · phục hồi spool",
                   queue_depth=remaining["quote"], trade_queue_depth=remaining["trade"],
                   bar_queue_depth=remaining["bar"], drain_complete=False, drain_status="draining",
                   quote_persistence_status="retrying" if remaining["quote"] else "saved",
                   trade_persistence_status="retrying" if remaining["trade"] else "saved")
    run_id = None
    heartbeat_stop = threading.Event()
    heartbeat_thread = None
    complete = False
    try:
        database.close_abandoned_collector_runs()
        worker_id = "offline-spool-recovery-" + str(uuid.uuid4())
        run_id = database.start_collector_run(worker_id, __import__("os").getpid(), track_trade_session=False)
        runtime.update(collector_run_id=run_id, worker_id=worker_id)
        database.set_collector_run_status(run_id, "running")
        heartbeat_thread = threading.Thread(
            target=_heartbeat_during_drain, args=(heartbeat_stop, runtime, run_id),
            name="sli-offline-drain-heartbeat", daemon=True)
        heartbeat_thread.start()
        ops_status.write_collector_heartbeat(run_id, __import__("os").getpid(), runtime.snapshot())

        print(f"Bắt đầu phục hồi spool ngoài phiên: quote={remaining['quote']}, "
              f"trade={remaining['trade']}, bar={remaining['bar']}.", flush=True)
        quote_trade_ok = _drain_quote_trade_spool(runtime, run_id)
        bar_ok = _drain_bar_spool(None, runtime=runtime) if quote_trade_ok else False
        remaining = _spool_depths()
        complete = all(value == 0 for value in remaining.values()) and quote_trade_ok and bar_ok
        runtime.update(queue_depth=remaining["quote"], trade_queue_depth=remaining["trade"],
                       bar_queue_depth=remaining["bar"], drain_complete=complete,
                       drain_status="complete" if complete else "incomplete")
        if not complete:
            runtime.update(last_error=(runtime.snapshot().get("last_error") or
                "Phục hồi ngoài phiên chưa xong; các mục còn lại vẫn được giữ trong spool."))
        database.finish_collector_run(run_id, "stopped" if complete else "drain_incomplete", runtime.snapshot())
        print("Đã xả hết spool ngoài phiên." if complete else
              f"Chưa xả hết spool; còn quote={remaining['quote']}, trade={remaining['trade']}, bar={remaining['bar']}.",
              flush=True)
    except Exception as exc:
        remaining = _spool_depths()
        runtime.update(queue_depth=remaining["quote"], trade_queue_depth=remaining["trade"],
                       bar_queue_depth=remaining["bar"], drain_complete=False, drain_status="incomplete",
                       last_error=f"Phục hồi spool ngoài phiên: {type(exc).__name__}: {str(exc)[:180]}")
        print(f"Phục hồi spool lỗi; dữ liệu còn trong spool để thử lại: {type(exc).__name__}: {exc}", flush=True)
        if run_id:
            try:
                database.finish_collector_run(run_id, "drain_incomplete", runtime.snapshot())
            except Exception as status_exc:
                print(f"Không ghi được trạng thái phục hồi: {type(status_exc).__name__}: {status_exc}", flush=True)
    finally:
        heartbeat_stop.set()
        if heartbeat_thread:
            heartbeat_thread.join(timeout=6)
        if run_id:
            try:
                ops_status.write_collector_heartbeat(run_id, __import__("os").getpid(), runtime.snapshot())
            except Exception as exc:
                print(f"Không ghi được heartbeat phục hồi cuối: {type(exc).__name__}: {exc}", flush=True)
        daily_archive.close_all()
        lock.release()
    if complete and run_ohlc:
        # Release the collector lock before the separate REST writer starts.
        _run_ohlc_catchup()
    return 0 if complete else 1


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="SSI collector and durable spool recovery worker")
    parser.add_argument("--spool-only", action="store_true",
                        help="replay durable queues outside market hours without starting OHLC catch-up")
    args = parser.parse_args(argv)
    configure_logging("collector")
    now = datetime.now(config.TIMEZONE)
    in_collection_window = (now.weekday() < 5 and now.date().isoformat() not in config.MARKET_HOLIDAYS
                           and datetime_time(8, 55) <= now.time() < datetime_time(15, 5))
    if args.spool_only:
        if in_collection_window:
            print("Từ chối spool-only trong phiên; collector realtime đang được ưu tiên.", flush=True)
            return 2
        print("Chạy phục hồi spool-only ngoài phiên.", flush=True)
        return _run_offline_spool_recovery(run_ohlc=False)
    if (now.weekday() >= 5 or now.date().isoformat() in config.MARKET_HOLIDAYS
            or now.time() < datetime_time(8, 55) or now.time() >= datetime_time(15, 5)):
        print("Ngoài cửa sổ thu thập 08:55–15:05; kiểm tra spool và chỉ chạy phục hồi ghi dữ liệu.", flush=True)
        return _run_offline_spool_recovery()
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
    # bars are materialized only by the dedicated bar_worker process below.
    # Letting the collector's quote writer also consume the bar spool creates
    # two independent consumers (the spool has no cross-process claim), which
    # can race on the same rows and hold the serving SQLite writer lock during
    # post-close draining.
    collector = SsiCollector(runtime, worker_id=worker_id, process_bars=False)
    worker_exit = 0
    bar_process = None
    try:
        database.initialize()
        print("Đã khởi tạo cơ sở dữ liệu worker; bar worker sẽ chạy sau khi quote/trade được xả.", flush=True)
        abandoned = database.close_abandoned_collector_runs()
        if abandoned:
            print(f"Đã đóng {abandoned} lượt thu thập cũ bị bỏ quên.", flush=True)
        if not collector.start():
            print("Không thể khởi chạy SSI collector.", flush=True)
            worker_exit = 1
        else:
            bar_process = subprocess.Popen([sys.executable, "-u", str(ROOT / "scripts" / "bar_worker.py")],
                                           cwd=ROOT, env={**__import__("os").environ, "PYTHONUTF8": "1"})
            print(f"SSI collector worker đã chạy riêng; PID {__import__('os').getpid()}.", flush=True)
            last_heartbeat = 0.0
            rate_sample = None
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
                    rate_sample = _sample_throughput(runtime, rate_sample)
                    if run_id:
                        try:
                            ops_status.write_collector_heartbeat(run_id, __import__('os').getpid(), runtime.snapshot())
                        except Exception as exc:
                            print(f"Không ghi được heartbeat vận hành: {type(exc).__name__}: {exc}", flush=True)
                    last_heartbeat = time.monotonic()
    finally:
        collector.stop()
        thread = collector._thread
        if thread and thread.is_alive():
            thread.join()
        run_id = runtime.snapshot().get("collector_run_id")
        try:
            if run_id:
                heartbeat_stop = threading.Event()
                heartbeat_thread = threading.Thread(
                    target=_heartbeat_during_drain, args=(heartbeat_stop, runtime, run_id),
                    name="sli-drain-heartbeat", daemon=True)
                heartbeat_thread.start()
                try:
                    quote_trade_ok = _drain_quote_trade_spool(runtime, run_id)
                    if quote_trade_ok:
                        bar_ok = _drain_bar_spool(bar_process)
                    else:
                        bar_ok = False
                        if bar_process and bar_process.poll() is None:
                            bar_process.send_signal(signal.SIGTERM)
                            try:
                                bar_process.wait(timeout=30)
                            except subprocess.TimeoutExpired:
                                bar_process.terminate()
                                bar_process.wait(timeout=10)
                    remaining = _spool_depths()
                    complete = (all(value == 0 for value in remaining.values()) and quote_trade_ok and bar_ok
                                and int(runtime.snapshot().get("spool_write_errors") or 0) == 0)
                    runtime.update(queue_depth=remaining["quote"], trade_queue_depth=remaining["trade"],
                                   drain_complete=complete, drain_status="complete" if complete else "incomplete")
                    latest = database.latest_collector_run()
                    final_status = "failed" if latest and latest.get("status") == "failed" else "stopped"
                    if not complete:
                        final_status = "drain_incomplete"
                        worker_exit = 1
                        print(f"CHƯA XÁC NHẬN LƯU ĐẦY ĐỦ; còn trong spool: quote={remaining['quote']}, trade={remaining['trade']}, bar={remaining['bar']}.", flush=True)
                    else:
                        print("Đã đối soát: quote, trade và bar đều hết hàng đợi/spool.", flush=True)
                    database.finish_collector_run(run_id, final_status, runtime.snapshot())
                except Exception as exc:
                    worker_exit = 1
                    if bar_process and bar_process.poll() is None:
                        bar_process.send_signal(signal.SIGTERM)
                        try:
                            bar_process.wait(timeout=30)
                        except subprocess.TimeoutExpired:
                            bar_process.terminate()
                            bar_process.wait(timeout=10)
                    runtime.update(drain_complete=False, drain_status="incomplete", last_error=f"Post-close drain: {type(exc).__name__}: {str(exc)[:180]}")
                    print(f"Không xả hết được dữ liệu; spool được giữ lại: {type(exc).__name__}: {exc}", flush=True)
                    try:
                        remaining = _spool_depths()
                        runtime.update(queue_depth=remaining["quote"], trade_queue_depth=remaining["trade"])
                        database.finish_collector_run(run_id, "drain_incomplete", runtime.snapshot())
                    except Exception as status_exc:
                        print(f"Không ghi được trạng thái drain: {type(status_exc).__name__}: {status_exc}", flush=True)
                finally:
                    heartbeat_stop.set()
                    heartbeat_thread.join(timeout=6)
                    try:
                        ops_status.write_collector_heartbeat(run_id, __import__("os").getpid(), runtime.snapshot())
                    except Exception as exc:
                        print(f"Không ghi được heartbeat cuối phiên: {type(exc).__name__}: {exc}", flush=True)
        finally:
            lock.release()
    final_run = database.latest_collector_run()
    if final_run and final_run.get("status") in {"failed", "drain_incomplete"}:
        return 1
    return worker_exit


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except BaseException:
        traceback.print_exc(file=sys.stdout)
        sys.stdout.flush()
        raise
