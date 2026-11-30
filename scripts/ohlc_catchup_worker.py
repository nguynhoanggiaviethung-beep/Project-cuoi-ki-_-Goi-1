"""Backfill recent completed SSI OHLC sessions before the dashboard is used.

Runs only in a quiet window (02:00-08:30 Vietnam time) or after the market
close, and exits if a collector process or durable spool backlog is present.
The dashboard stays read-only; it displays the newest OHLC already persisted.
"""
from __future__ import annotations

import json
import argparse
import os
import sys
import tempfile
import time
from datetime import datetime, timedelta, time as day_time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ssi_sdk import Auth, Config, Data
from src.sli import config, database, ops_status
from src.sli.collector_spool import CollectorSpool
from src.sli.ssi_collector import SsiCollector
from src.sli.worker_lock import CollectorWorkerLock, WorkerAlreadyRunning
from scripts.ssi_supervisor import _worker_heartbeat_state

OPS_DIR = config.DB_PATH.parent / "ops"
REPORT_PATH = OPS_DIR / "daily-ohlc-sync.json"
LOCK_ID = f"{config.DB_PATH}.daily-ohlc"
EARLY_START = day_time(2, 0)
PREMARKET_END = day_time(8, 30)
SESSION_CLOSE = day_time(15, 5)
MAX_TRADING_DAYS = 5
CALENDAR_LOOKBACK_DAYS = 10
PROBE_PREFERRED = ("FPT", "SSI", "VCB", "VNM")


def _now() -> datetime:
    return datetime.now(config.TIMEZONE)


def _write_report(report: dict) -> None:
    OPS_DIR.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix="daily-ohlc-sync-", suffix=".tmp", dir=OPS_DIR)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(report, stream, ensure_ascii=False, separators=(",", ":"))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp_name, REPORT_PATH)
    finally:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass


def _quiet_window(now: datetime) -> bool:
    return now.time() <= PREMARKET_END or now.time() >= SESSION_CLOSE


def _collector_is_idle(now: datetime) -> tuple[bool, str]:
    # The recovery launcher may invoke this child before its own Python process
    # exits. A fresh heartbeat alone therefore does not mean the collector is
    # still writing. The process-wide collector lock is the authoritative
    # signal; this avoids blocking catch-up on the just-finished recovery PID.
    collector_lock = CollectorWorkerLock(config.DB_PATH)
    try:
        collector_lock.acquire()
    except WorkerAlreadyRunning:
        return False, "Collector vẫn đang giữ khóa ghi dữ liệu."
    else:
        collector_lock.release()
    # Ignore the fresh heartbeat of the recovery launcher that has already
    # marked its collector run ended; its process remains alive while invoking
    # this child. A genuinely active/new collector still has an open run, and
    # its heartbeat protects the short interval before the process lock is
    # acquired.
    run = database.latest_collector_run(timeout=2)
    if not run or run.get("ended_at") is None:
        pid, age = _worker_heartbeat_state(now)
        if pid is not None:
            return False, f"Collector PID {pid} vẫn đang chạy (heartbeat {age:.0f} giây trước)."
    spool = CollectorSpool()
    try:
        depths = {kind: spool.depth(kind) for kind in ("quote", "trade", "bar")}
    finally:
        spool.close()
    if any(depths.values()):
        return False, "Spool collector còn dữ liệu: " + ", ".join(f"{key}={value}" for key, value in depths.items())
    return True, "Không có collector đang chạy; spool quote/trade/bar rỗng."


def _recent_session_dates(last_completed: datetime.date) -> list[datetime.date]:
    result = []
    for offset in range(CALENDAR_LOOKBACK_DAYS):
        day = last_completed - timedelta(days=offset)
        if day.weekday() >= 5 or day.isoformat() in config.MARKET_HOLIDAYS:
            continue
        result.append(day)
        if len(result) >= MAX_TRADING_DAYS:
            break
    return result


def _fetch_day(market_data, collector, symbol: str, day: datetime.date):
    key = day.strftime("%Y/%m/%d")
    bars = collector._fetch_history_with_retry(
        market_data, symbol, f"{key} 00:00:00", f"{key} 23:59:59")
    return [bar for bar in (bars or [])
            if str(getattr(bar, "trading_date", "")).replace("-", "/")[:10] == key]


def _probe_session(market_data, collector, missing: list[str], day: datetime.date,
                   last_request: list[float]):
    candidates = [symbol for symbol in PROBE_PREFERRED if symbol in missing]
    candidates += [symbol for symbol in missing if symbol not in candidates][:max(0, 5-len(candidates))]
    errors = 0
    for symbol in candidates:
        if not _quiet_window(_now()):
            return None, [], -1
        delay = config.HISTORY_REST_MIN_INTERVAL_SECONDS - (time.monotonic() - last_request[0]) if last_request[0] else 0
        if delay > 0:
            time.sleep(delay)
        last_request[0] = time.monotonic()
        try:
            bars = _fetch_day(market_data, collector, symbol, day)
            if bars:
                database.upsert_historical_prices(symbol, bars, source="ssi")
                return symbol, bars, errors
        except Exception:
            errors += 1
    return None, [], errors


def _sync_day(market_data, collector, day: datetime.date, report: dict,
              last_request: list[float]) -> tuple[int, bool]:
    key = day.strftime("%Y/%m/%d")
    symbols = sorted(database.list_stock_symbols("ssi"))
    existing = database.historical_symbols_with_date(key, "ssi")
    missing = [symbol for symbol in symbols if symbol not in existing]
    report.update(session_date=day.isoformat(), expected=len(symbols), present=len(existing),
                  missing=len(missing), attempted=0, saved_symbols=0, no_bar_symbols=0,
                  error_symbols=0, symbols={}, status="syncing",
                  message="Đang tự đồng bộ OHLC phiên gần nhất bị thiếu trước khi mở dashboard.")
    if not missing:
        coverage = database.update_session_ohlc_status(day.isoformat(), "ssi")
        report.update(status="complete", present=coverage["present"], expected=coverage["expected"],
                      missing=0, updated_at=_now().isoformat(timespec="seconds"),
                      completed_at=_now().isoformat(timespec="seconds"),
                      message="OHLC phiên đã có đủ trong database.")
        _write_report(report)
        return 0, True

    probe_symbol, probe_bars, probe_errors = _probe_session(
        market_data, collector, missing, day, last_request)
    if not probe_symbol:
        if probe_errors < 0:
            report.update(status="paused_market_open", updated_at=_now().isoformat(timespec="seconds"),
                          message="Tạm dừng catch-up khi gần tới giờ mở cửa; sẽ tiếp tục ở lượt kế tiếp.")
            _write_report(report)
            return 1, False
        status = "probe_error" if probe_errors else ("incomplete" if existing else "no_session_data")
        if probe_errors:
            message = "SSI chưa xác nhận được dữ liệu phiên; sẽ thử ở lượt catch-up tiếp theo."
        elif existing:
            message = (f"SSI chưa trả OHLC cho nhóm mã kiểm tra; database đang có {len(existing)}/{len(symbols)} mã. "
                       "Giữ dữ liệu đã lưu và thử lại phần còn thiếu ở lượt sau.")
        else:
            message = "SSI không trả OHLC cho nhóm mã kiểm tra; sẽ thử lại ở lượt catch-up sau."
        report.update(status=status, attempted=min(5, len(missing)), error_symbols=probe_errors,
                      updated_at=_now().isoformat(timespec="seconds"), message=message)
        _write_report(report)
        return (1 if probe_errors else 0), False

    present = set(existing)
    present.add(probe_symbol)
    saved_symbols = 1
    report["symbols"][probe_symbol] = {"status": "saved", "latest_ohlc_date": day.isoformat(),
                                       "fetched_at": _now().isoformat(timespec="seconds")}
    remaining = [symbol for symbol in missing if symbol != probe_symbol]
    errors = probe_errors
    no_bars = 0
    attempted = min(5, len(missing))
    report.update(present=len(present), missing=max(0, len(symbols)-len(present)),
                  attempted=attempted, saved_symbols=saved_symbols,
                  error_symbols=errors, no_bar_symbols=no_bars,
                  updated_at=_now().isoformat(timespec="seconds"))
    _write_report(report)

    for index, symbol in enumerate(remaining, 1):
        if not _quiet_window(_now()):
            report.update(status="paused_market_open", updated_at=_now().isoformat(timespec="seconds"),
                          message="Tạm dừng catch-up trước giờ mở cửa; lượt kế tiếp tiếp tục từ mã còn thiếu.")
            _write_report(report)
            return 1, False
        delay = config.HISTORY_REST_MIN_INTERVAL_SECONDS - (time.monotonic() - last_request[0])
        if delay > 0:
            time.sleep(delay)
        last_request[0] = time.monotonic()
        try:
            bars = _fetch_day(market_data, collector, symbol, day)
            if bars:
                database.upsert_historical_prices(symbol, bars, source="ssi")
                present.add(symbol)
                saved_symbols += 1
                report["symbols"][symbol] = {"status": "saved", "latest_ohlc_date": day.isoformat(),
                                             "fetched_at": _now().isoformat(timespec="seconds")}
            else:
                no_bars += 1
                report["symbols"][symbol] = {"status": "no_bar_from_ssi", "latest_ohlc_date": None}
        except Exception as exc:
            errors += 1
            report["symbols"][symbol] = {"status": "error", "error_type": type(exc).__name__}
        attempted += 1
        report.update(present=len(present), missing=max(0, len(symbols)-len(present)),
                      attempted=attempted, saved_symbols=saved_symbols,
                      no_bar_symbols=no_bars, error_symbols=errors,
                      updated_at=_now().isoformat(timespec="seconds"))
        if index % 25 == 0 or index == len(remaining):
            _write_report(report)
            print(f"OHLC catch-up {day.isoformat()}: {attempted}/{len(missing)} mã; có {len(present)}/{len(symbols)}.", flush=True)

    coverage = database.update_session_ohlc_status(day.isoformat(), "ssi")
    complete = coverage["expected"] > 0 and coverage["present"] >= coverage["expected"]
    report.update(status="complete" if complete else "incomplete",
                  expected=coverage["expected"], present=coverage["present"],
                  missing=max(0, coverage["expected"]-coverage["present"]),
                  completed_at=_now().isoformat(timespec="seconds"),
                  updated_at=_now().isoformat(timespec="seconds"),
                  message=("Đã đồng bộ xong OHLC SSI." if complete else
                           "Đã thử đồng bộ; mã SSI chưa trả dữ liệu được giữ trạng thái thiếu để thử lại."))
    _write_report(report)
    return (0 if complete else 1), complete


def main() -> int:
    parser = argparse.ArgumentParser(description="Bù OHLC các phiên SSI đã hoàn tất.")
    parser.add_argument(
        "--allow-weekend", action="store_true",
        help="Cho phép đồng bộ các phiên đã hoàn tất gần nhất vào cuối tuần/ngày nghỉ; chỉ dùng sau khi spool đã xả.",
    )
    args = parser.parse_args()
    now = _now()
    if not _quiet_window(now):
        print("Bỏ qua catch-up trong giờ giao dịch để tránh tranh chấp với collector.", flush=True)
        return 0
    is_non_trading_day = now.weekday() >= 5 or now.date().isoformat() in config.MARKET_HOLIDAYS
    if is_non_trading_day and not args.allow_weekend:
        print("Ngày nghỉ theo lịch; không có phiên OHLC cần bù hôm nay.", flush=True)
        return 0

    with CollectorWorkerLock(LOCK_ID):
        idle, reason = _collector_is_idle(now)
        if not idle:
            report = {"source": "ssi", "session_date": None, "status": "blocked_not_drained",
                      "started_at": now.isoformat(timespec="seconds"), "updated_at": now.isoformat(timespec="seconds"),
                      "expected": 0, "present": 0, "missing": 0, "attempted": 0,
                      "saved_symbols": 0, "no_bar_symbols": 0, "error_symbols": 0,
                      "symbols": {}, "message": reason}
            _write_report(report)
            print(reason, flush=True)
            return 3

        last_completed = now.date()
        if is_non_trading_day:
            while last_completed.weekday() >= 5 or last_completed.isoformat() in config.MARKET_HOLIDAYS:
                last_completed -= timedelta(days=1)
        elif now.time() < day_time(8, 30):
            last_completed -= timedelta(days=1)
        targets = _recent_session_dates(last_completed)
        if not targets:
            return 0

        report = {"source": "ssi", "session_date": targets[0].isoformat(), "status": "starting",
                  "started_at": now.isoformat(timespec="seconds"), "updated_at": now.isoformat(timespec="seconds"),
                  "expected": 0, "present": 0, "missing": 0, "attempted": 0,
                  "saved_symbols": 0, "no_bar_symbols": 0, "error_symbols": 0,
                  "symbols": {}, "message": reason}
        _write_report(report)
        auth = Auth(Config(api_key=os.getenv("SSI_API_KEY", "").strip(),
                           api_secret=os.getenv("SSI_API_SECRET", "").strip(), auto_reconnect=True))
        collector = SsiCollector(runtime=None)
        result = 0
        last_request = [0.0]
        try:
            auth.authenticate()
            market_data = Data(auth).market_data
            for day in targets:
                coverage = database.historical_session_coverage(day.isoformat(), "ssi")
                if coverage["expected"] and coverage["present"] >= coverage["expected"]:
                    print(f"OHLC {day.isoformat()} đã đủ; kiểm tra tiếp các phiên cũ hơn trong cửa sổ catch-up.", flush=True)
                    continue
                day_result, complete = _sync_day(market_data, collector, day, report, last_request)
                result = max(result, day_result)
                if not complete:
                    # Keep the report pinned to the newest incomplete session.
                    # Older-session attempts must not replace its status in the dashboard.
                    break
        except WorkerAlreadyRunning:
            return 0
        except Exception as exc:
            report.update(status="error", updated_at=_now().isoformat(timespec="seconds"),
                          message=f"Catch-up OHLC lỗi ({type(exc).__name__}); sẽ thử ở lượt kế tiếp.")
            _write_report(report)
            print(report["message"], flush=True)
            return 1
        finally:
            try:
                auth.close()
            except Exception:
                pass
        return result


if __name__ == "__main__":
    raise SystemExit(main())
