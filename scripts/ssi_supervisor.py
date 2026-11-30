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
from src.sli.collector_spool import CollectorSpool

START_AT = config.COLLECTOR_START_AT
STOP_AT = config.COLLECTOR_STOP_AT
WORKER = ROOT / "scripts" / "ssi_worker.py"
OHLC_WORKER = ROOT / "scripts" / "daily_ohlc_worker.py"
LOG_DIR = ROOT / "logs"
LOG_FILE = LOG_DIR / "ssi_worker.log"
RECOVERY_STOP_BEFORE_OPEN = dt.time(8, 45)
RECOVERY_BACKOFF_MAX_SECONDS = 300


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


def _next_session_recovery_deadline(now):
    """Stop maintenance before the next trading collector window starts."""
    candidate = now.date() + dt.timedelta(days=1)
    while candidate.weekday() >= 5 or candidate.isoformat() in config.MARKET_HOLIDAYS:
        candidate += dt.timedelta(days=1)
    return dt.datetime.combine(candidate, RECOVERY_STOP_BEFORE_OPEN, tzinfo=config.TIMEZONE)


def _terminate_process_tree(process):
    """Stop a timed-out recovery and its bar-worker child; all pending rows are durable."""
    if process.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill.exe", "/PID", str(process.pid), "/T", "/F"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    else:
        process.terminate()
        try:
            process.wait(timeout=20)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=10)


def _retry_spool_until_empty(deadline):
    """Independently retry durable spool recovery until empty or before next open."""
    backoff = 5
    while _now() < deadline:
        depths = CollectorSpool.read_depths()
        if depths is None:
            _log("không đọc được trạng thái spool; sẽ thử lại ngoài phiên.")
            time.sleep(min(backoff, max(1, (deadline - _now()).total_seconds())))
            backoff = min(backoff * 2, RECOVERY_BACKOFF_MAX_SECONDS)
            continue
        pending = sum(depths.values())
        if pending == 0:
            _log("đã đối soát spool: quote/trade/bar đều bằng 0.")
            return 0

        _log(f"còn {pending} mục trong spool (quote={depths['quote']}, trade={depths['trade']}, bar={depths['bar']}); chạy phục hồi ngoài phiên.")
        with LOG_FILE.open("ab", buffering=0) as output:
            process = subprocess.Popen(
                [sys.executable, "-u", str(WORKER), "--spool-only"], cwd=ROOT,
                env={**os.environ, "PYTHONUTF8": "1"}, stdout=output, stderr=subprocess.STDOUT,
                creationflags=(subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0),
                start_new_session=(os.name != "nt"),
            )
            _log(f"đã khởi chạy spool recovery PID {process.pid}; deadline {deadline.isoformat(timespec='minutes')}.")
            while process.poll() is None:
                if _now() >= deadline:
                    _log("đã tới giới hạn trước phiên mới; dừng tiến trình phục hồi, dữ liệu vẫn nằm trong spool.")
                    _terminate_process_tree(process)
                    return 1
                time.sleep(5)
            code = process.returncode

        after = CollectorSpool.read_depths()
        if after is None:
            _log(f"recovery kết thúc mã {code}; chưa đọc lại được spool, sẽ thử lại.")
            backoff = min(backoff * 2, RECOVERY_BACKOFF_MAX_SECONDS)
        elif not any(after.values()):
            _log("spool recovery đã xả hết dữ liệu còn tồn.")
            return 0
        else:
            remaining = sum(after.values())
            if remaining < pending:
                _log(f"spool giảm {pending} -> {remaining}; tiếp tục phần còn lại.")
                backoff = 5
            else:
                _log(f"recovery kết thúc mã {code}, spool chưa giảm ({remaining}); thử lại sau {backoff}s.")
                backoff = min(backoff * 2, RECOVERY_BACKOFF_MAX_SECONDS)
        time.sleep(min(backoff, max(1, (deadline - _now()).total_seconds())))

    remaining = CollectorSpool.read_depths()
    _log(f"hết cửa sổ phục hồi trước phiên mới; spool được giữ nguyên: {remaining}.")
    return 1


def _run_after_close_ohlc():
    """Retry durable spool recovery outside the web app before OHLC writes."""
    maintenance_date = _now().date()
    deadline = _next_session_recovery_deadline(_now())
    _log(f"bắt đầu bảo trì sau phiên; tự thử lại hàng đợi cho tới trước {deadline.isoformat(timespec='minutes')}.")
    if _retry_spool_until_empty(deadline) != 0:
        return 1
    if _now().date() != maintenance_date:
        # The daily OHLC task owns the next session's after-close sync. Do not
        # keep yesterday's supervisor alive waiting through today's market.
        _log("spool đã rỗng trước phiên mới; nhường lượt OHLC cho tác vụ lịch sau phiên hôm nay.")
        return 0
    _log("spool đã rỗng; khởi chạy OHLC worker sau phiên.")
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
