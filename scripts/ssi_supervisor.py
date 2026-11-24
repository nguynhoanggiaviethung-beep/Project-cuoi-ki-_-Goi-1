"""Run the SSI worker only during its daily collection window and stop it gracefully."""
from __future__ import annotations

import datetime as dt
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from src.sli import config

START_AT = dt.time(8, 55)
STOP_AT = dt.time(15, 5)
WORKER = ROOT / "scripts" / "ssi_worker.py"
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


def main():
    now = _now()
    if not _market_day(now) or now.time() >= STOP_AT:
        _log("ngoài cửa sổ thu thập; không khởi chạy collector.")
        return 0
    if now.time() < START_AT:
        while _now().time() < START_AT:
            time.sleep(min(30, max(1, (dt.datetime.combine(now.date(), START_AT, tzinfo=config.TIMEZONE)-_now()).total_seconds())))

    while True:
        now = _now()
        if not _market_day(now) or now.time() >= STOP_AT:
            return 0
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
            _log(f"worker đã dừng sau khi xả; mã thoát {code}.")
            return 0
        _log(f"worker kết thúc sớm (mã {code}); thử khởi động lại sau 10 giây.")
        time.sleep(10)


if __name__ == "__main__":
    raise SystemExit(main())
