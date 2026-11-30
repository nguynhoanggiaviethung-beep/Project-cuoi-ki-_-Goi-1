"""Run the SSI worker only during its daily collection window and stop it gracefully."""
from __future__ import annotations

import datetime as dt
import ctypes
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from src.sli import config, ops_status

START_AT = config.COLLECTOR_START_AT
STOP_AT = config.COLLECTOR_STOP_AT
WORKER = ROOT / "scripts" / "ssi_worker.py"
OHLC_WORKER = ROOT / "scripts" / "daily_ohlc_worker.py"
LOG_DIR = ROOT / "logs"
LOG_FILE = LOG_DIR / "ssi_worker.log"


def _now():
    return dt.datetime.now(config.TIMEZONE)


def _log(message):
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    with LOG_FILE.open("a", encoding="utf-8") as stream:
        stream.write(f"{_now().isoformat(timespec='seconds')} supervisor: {message}\n")


def _market_day(now):
    return now.weekday() < 5 and now.date().isoformat() not in config.MARKET_HOLIDAYS


def _worker_heartbeat_state(now):
    """Return (pid, age_seconds) for a live worker recorded in the ops heartbeat."""
    payload = ops_status.read_collector_heartbeat() or {}
    try:
        pid = int(payload.get("process_id"))
        heartbeat_at = dt.datetime.fromisoformat(payload["heartbeat_at"])
        age = max(0.0, (now - heartbeat_at).total_seconds())
        if os.name == "nt":
            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.OpenProcess.argtypes = [ctypes.c_uint, ctypes.c_int, ctypes.c_uint]
            kernel32.OpenProcess.restype = ctypes.c_void_p
            kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
            handle = kernel32.OpenProcess(0x1000, 0, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
            if handle:
                kernel32.CloseHandle(handle)
            elif ctypes.get_last_error() != 5:  # Access denied still means the PID exists.
                return None, None
        else:
            os.kill(pid, 0)
        return pid, age
    except (KeyError, TypeError, ValueError, OSError):
        return None, None


def _run_after_close_ohlc():
    """Run the isolated OHLC job only after the streaming worker drained."""
    _log("khởi chạy tiến trình OHLC sau phiên; worker sẽ tự xác nhận queue/spool rỗng trước khi ghi.")
    with LOG_FILE.open("ab", buffering=0) as output:
        process = subprocess.Popen([sys.executable, "-u", str(OHLC_WORKER)], cwd=ROOT,
                                   env={**os.environ, "PYTHONUTF8": "1"},
                                   stdout=output, stderr=subprocess.STDOUT)
        _log(f"đã khởi chạy SSI OHLC worker PID {process.pid}.")
        code = process.wait()
    _log(f"SSI OHLC worker kết thúc với mã {code}.")
    return code


def main():
    now = _now()
    if not _market_day(now):
        _log("ngày nghỉ theo lịch; không khởi chạy collector hoặc OHLC worker.")
        return 0
    if now.time() >= STOP_AT:
        _log("supervisor được gọi sau 15:05; không khởi chạy collector, chỉ chạy OHLC worker an toàn.")
        return _run_after_close_ohlc()
    if now.time() < START_AT:
        while _now().time() < START_AT:
            time.sleep(min(30, max(1, (dt.datetime.combine(now.date(), START_AT, tzinfo=config.TIMEZONE)-_now()).total_seconds())))

    liveness_notice = None
    while True:
        now = _now()
        if not _market_day(now):
            return 0
        if now.time() >= STOP_AT:
            return _run_after_close_ohlc()
        active_pid, heartbeat_age = _worker_heartbeat_state(now)
        if active_pid is not None:
            if heartbeat_age <= 20:
                liveness_notice = None
            else:
                notice = f"collector PID {active_pid} còn sống nhưng heartbeat đã trễ {heartbeat_age:.0f}s; không khởi chạy writer trùng."
                if notice != liveness_notice:
                    _log(notice)
                    liveness_notice = notice
            time.sleep(5)
            continue
        with LOG_FILE.open("ab", buffering=0) as output:
            process = subprocess.Popen([sys.executable, "-u", str(WORKER)], cwd=ROOT,
                                       env={**os.environ, "PYTHONUTF8": "1"},
                                       stdout=output, stderr=subprocess.STDOUT)
            _log(f"đã khởi chạy SSI worker PID {process.pid}.")
            while process.poll() is None and _now().time() < STOP_AT:
                time.sleep(1)
            if process.poll() is None:
                _log("15:05; gửi tín hiệu dừng graceful và chờ xả batch/spool.")
                process.send_signal(signal.SIGTERM)
            code = process.wait()
        if _now().time() >= STOP_AT:
            if code == 0:
                _log("worker đã dừng và xác nhận hàng đợi/spool đã xả hết.")
                return _run_after_close_ohlc()
            _log(f"worker dừng nhưng chưa xác nhận xả hết hàng đợi/spool; mã thoát {code}. Dữ liệu còn spool được giữ lại; cần kiểm tra trước khi đánh dấu phiên hoàn tất.")
            return code
        _log(f"worker kết thúc sớm (mã {code}); thử khởi động lại sau 10 giây.")
        liveness_notice = None
        time.sleep(10)


if __name__ == "__main__":
    raise SystemExit(main())
