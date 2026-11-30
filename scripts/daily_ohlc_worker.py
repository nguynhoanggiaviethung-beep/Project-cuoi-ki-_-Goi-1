"""Sync the just-closed session's SSI daily OHLC after the collector drains.

The job is deliberately conservative: it never starts during the exchange
session, requires today's collector run to have stopped cleanly, and requires
all in-memory queue counters and durable collector spool queues to be empty.
Progress is written atomically to database/ops/daily-ohlc-sync.json so the web
can show per-symbol coverage without polling the hot database for diagnostics.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from datetime import datetime, time as day_time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ssi_sdk import Auth, Config, Data
from src.sli import config, database
from src.sli.collector_spool import CollectorSpool
from src.sli.ssi_collector import SsiCollector
from src.sli.worker_lock import CollectorWorkerLock, WorkerAlreadyRunning

OPS_DIR = config.DB_PATH.parent / "ops"
REPORT_PATH = OPS_DIR / "daily-ohlc-sync.json"
SESSION_CLOSE = day_time(15, 5)
MAX_DRAIN_WAIT_SECONDS = 60 * 60
RETRY_TIMES = (day_time(15, 10), day_time(15, 30), day_time(16, 0), day_time(17, 0), day_time(18, 0))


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


def _collector_drained(session_date: str) -> tuple[bool, str]:
    """Only allow the REST writer after today's streaming writer is fully done."""
    run = database.latest_collector_run(timeout=2)
    if not run:
        return False, "Chưa tìm thấy lượt collector của phiên hôm nay."
    started = str(run.get("started_at") or "")
    if started[:10] != session_date:
        return False, "Lượt collector mới nhất không thuộc phiên hôm nay."
    if run.get("ended_at") is None:
        return False, f"Collector chưa xác nhận dừng sạch (trạng thái {run.get('status') or 'không rõ'})."
    if run.get("status") != "stopped":
        return False, f"Lượt collector kết thúc chưa sạch (trạng thái {run.get('status') or 'không rõ'})."
    if int(run.get("queue_depth") or 0) or int(run.get("trade_queue_depth") or 0):
        return False, "Collector còn hàng đợi quote hoặc khớp lệnh."
    spool = CollectorSpool()
    try:
        remaining = {kind: spool.depth(kind) for kind in ("quote", "trade", "bar")}
    finally:
        spool.close()
    if any(remaining.values()):
        return False, "Collector còn dữ liệu trong spool: " + ", ".join(f"{key}={value}" for key, value in remaining.items())
    return True, "Collector đã dừng sạch; hàng đợi và spool đều rỗng."


def _wait_for_drain(session_date: str) -> tuple[bool, str]:
    deadline = time.monotonic() + MAX_DRAIN_WAIT_SECONDS
    last_reason = "Đang chờ collector dừng graceful."
    while time.monotonic() < deadline:
        try:
            drained, last_reason = _collector_drained(session_date)
            if drained:
                return True, last_reason
            if last_reason.startswith(("Chưa tìm thấy", "Lượt collector mới nhất", "Lượt collector kết thúc", "Collector còn hàng đợi", "Collector còn dữ liệu")):
                return False, last_reason
        except Exception as exc:
            last_reason = f"Chưa kiểm tra được trạng thái collector ({type(exc).__name__})."
        print(last_reason, flush=True)
        time.sleep(15)
    return False, last_reason


def sync_session(session_date: str | None = None) -> int:
    now = _now()
    session_date = session_date or now.date().isoformat()
    normalized = datetime.strptime(session_date, "%Y-%m-%d").date()
    if normalized.weekday() >= 5 or normalized.isoformat() in config.MARKET_HOLIDAYS:
        print("Ngày hiện tại không phải ngày giao dịch theo lịch cấu hình; bỏ qua OHLC.", flush=True)
        return 0
    if now.date() != normalized:
        print("Worker chỉ đồng bộ phiên vừa kết thúc trong ngày hiện tại; bỏ qua ngày khác.", flush=True)
        return 2
    if now.time() < SESSION_CLOSE:
        print("Chưa qua 15:05; chưa gọi SSI hoặc ghi OHLC.", flush=True)
        return 0

    with CollectorWorkerLock(f"{config.DB_PATH}.daily-ohlc"):
        report = {
            "source": "ssi", "session_date": normalized.isoformat(), "status": "waiting_for_collector_drain",
            "started_at": now.isoformat(timespec="seconds"), "updated_at": now.isoformat(timespec="seconds"),
            "expected": 0, "present": 0, "missing": 0, "attempted": 0, "saved_symbols": 0,
            "no_bar_symbols": 0, "error_symbols": 0, "symbols": {}, "message": "Đang chờ xác nhận collector đã xả hết dữ liệu.",
        }
        _write_report(report)
        drained, reason = _wait_for_drain(normalized.isoformat())
        if not drained:
            report.update(status="blocked_not_drained", updated_at=_now().isoformat(timespec="seconds"), message=reason)
            _write_report(report)
            print("Không chạy đồng bộ OHLC vì chưa xác nhận collector xả hết: " + reason, flush=True)
            return 3

        symbols = sorted(database.list_stock_symbols("ssi"))
        existing = database.historical_symbol_updates_for_date(normalized.strftime("%Y/%m/%d"), "ssi")
        present = set(existing)
        missing = [symbol for symbol in symbols if symbol not in present]
        report.update(status="syncing", expected=len(symbols), present=len(present),
                      missing=len(missing), message=reason, symbols={
                          symbol: {"status": "already_present" if symbol in present else "pending",
                                   "latest_ohlc_date": normalized.isoformat() if symbol in present else None,
                                   "fetched_at": existing.get(symbol, {}).get("fetched_at")}
                          for symbol in symbols})
        _write_report(report)
        if not missing:
            coverage = database.update_session_ohlc_status(normalized.isoformat(), "ssi")
            report.update(status="complete", present=coverage["present"], expected=coverage["expected"],
                          missing=0, completed_at=_now().isoformat(timespec="seconds"),
                          updated_at=_now().isoformat(timespec="seconds"), message="SSI OHLC đã đủ cho danh mục mã.")
            _write_report(report)
            return 0

        auth = Auth(Config(api_key=os.getenv("SSI_API_KEY", "").strip(),
                           api_secret=os.getenv("SSI_API_SECRET", "").strip(), auto_reconnect=True))
        collector = SsiCollector(runtime=None)
        saved_symbols = no_bar_symbols = error_symbols = 0
        last_request = None
        day_key = normalized.strftime("%Y/%m/%d")
        try:
            try:
                auth.authenticate()
            except Exception as exc:
                report.update(status="auth_error", updated_at=_now().isoformat(timespec="seconds"),
                              message=f"Không xác thực được SSI ({type(exc).__name__}); sẽ thử lại ở lượt sau.")
                _write_report(report)
                return 1
            market_data = Data(auth).market_data
            for index, symbol in enumerate(missing, 1):
                # Keep SSI REST traffic paced and transactions short.
                if last_request is not None:
                    delay = config.HISTORY_REST_MIN_INTERVAL_SECONDS - (time.monotonic() - last_request)
                    if delay > 0:
                        time.sleep(delay)
                last_request = time.monotonic()
                entry = {"status": "error", "latest_ohlc_date": None, "updated_at": _now().isoformat(timespec="seconds")}
                try:
                    bars = collector._fetch_history_with_retry(
                        market_data, symbol, f"{day_key} 00:00:00", f"{day_key} 23:59:59")
                    day_bars = [bar for bar in bars if str(getattr(bar, "trading_date", "")).replace("-", "/")[:10] == day_key]
                    if day_bars:
                        database.upsert_historical_prices(symbol, day_bars, source="ssi")
                        saved_symbols += 1
                        entry.update(status="saved", latest_ohlc_date=normalized.isoformat(),
                                     fetched_at=_now().isoformat(timespec="seconds"))
                    else:
                        no_bar_symbols += 1
                        entry["status"] = "no_bar_from_ssi"
                except Exception as exc:
                    error_symbols += 1
                    # Technical class only; avoid storing request credentials or response payloads.
                    entry.update(status="error", error_type=type(exc).__name__)
                report["symbols"][symbol] = entry
                report.update(attempted=index, saved_symbols=saved_symbols, no_bar_symbols=no_bar_symbols,
                              error_symbols=error_symbols, updated_at=_now().isoformat(timespec="seconds"))
                if entry["status"] == "saved":
                    present.add(symbol)
                report["present"] = len(present)
                report["missing"] = max(0, report["expected"] - report["present"])
                if index % 25 == 0 or index == len(missing):
                    _write_report(report)
                    print(f"OHLC SSI {index}/{len(missing)} mã; đã có {report['present']}/{report['expected']} mã.", flush=True)
        finally:
            try:
                auth.close()
            except Exception:
                pass

        coverage = database.update_session_ohlc_status(normalized.isoformat(), "ssi")
        report.update(status="complete" if coverage["complete"] else "incomplete",
                      present=coverage["present"], expected=coverage["expected"],
                      missing=max(0, coverage["expected"] - coverage["present"]),
                      completed_at=_now().isoformat(timespec="seconds"), updated_at=_now().isoformat(timespec="seconds"),
                      message=("Đã đồng bộ xong OHLC SSI." if coverage["complete"] else
                               "Đã thử các mã còn thiếu; SSI có thể chưa trả OHLC cho một số mã. Các mã thiếu được ghi riêng để lần sau thử lại."))
        _write_report(report)
        print(f"OHLC {normalized.isoformat()}: {coverage['present']}/{coverage['expected']} mã; còn thiếu {report['missing']}.", flush=True)
        return 0 if coverage["complete"] else 1


def main() -> int:
    now = _now()
    if not (now.weekday() < 5 and now.date().isoformat() not in config.MARKET_HOLIDAYS):
        return 0
    target_date = now.date().isoformat()
    if now.time() < SESSION_CLOSE:
        print("Chờ tới 15:05 trước khi bắt đầu đồng bộ OHLC.", flush=True)
        while _now().date().isoformat() == target_date and _now().time() < SESSION_CLOSE:
            time.sleep(30)
    # Start after 15:05; the drain gate below is authoritative, regardless of
    # supervisor timing. Retry incomplete symbols at later SSI REST windows.
    result = 0
    for retry_time in RETRY_TIMES:
        now = _now()
        if now.date().isoformat() != target_date:
            break
        if now.time() < retry_time:
            while _now().date().isoformat() == target_date and _now().time() < retry_time:
                time.sleep(30)
        if _now().date().isoformat() != target_date:
            break
        try:
            result = sync_session(target_date)
        except WorkerAlreadyRunning:
            print("Một OHLC worker khác đã chạy; bỏ qua lượt trùng.", flush=True)
            return 0
        if result == 3:
            try:
                database.refresh_about_stats("ssi")
            except Exception as exc:
                print(f"Không cập nhật được bản tổng hợp about_stats: {exc}", flush=True)
            return result
        if result == 0:
            # Complete session coverage; no reason to make more REST requests.
            try:
                coverage = database.historical_session_coverage(target_date, "ssi")
                if coverage["present"] >= coverage["expected"]:
                    try:
                        database.refresh_about_stats("ssi")
                    except Exception as exc:
                        print(f"Không cập nhật được bản tổng hợp about_stats: {exc}", flush=True)
                    return 0
            except Exception:
                pass
    try:
        database.refresh_about_stats("ssi")
    except Exception as exc:
        print(f"Không cập nhật được bản tổng hợp about_stats: {exc}", flush=True)
    return result


if __name__ == "__main__":
    raise SystemExit(main())
