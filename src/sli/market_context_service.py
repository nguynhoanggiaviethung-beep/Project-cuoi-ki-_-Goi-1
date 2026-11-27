"""Shared market context calculations from stored SSI daily OHLC only."""
from __future__ import annotations

from datetime import datetime
import threading
import time
from typing import Iterable

from . import config, database
from .analytics import quantile

_closed_ohlc_lock = threading.Lock()
_closed_ohlc_cache: dict[tuple, tuple[float, list[dict]]] = {}


def _fetch_market_ohlc(limit: int, start_date: str | None, end_date: str | None,
                       market_meta: dict, board: str | None = None) -> list[dict]:
    key = (limit, "ssi", start_date, end_date, market_meta.get("session_date"), board)
    # OHLC is a daily SSI feed, not the live quote feed. Reuse one in-flight
    # aggregate during a session so value/volume and duplicate widget requests
    # cannot each rescan the same multi-day history against the hot SQLite DB.
    # The 10-second live TTL keeps the context fresh without tying page loads
    # to repeated full-range aggregation; closed-session data is stable longer.
    ttl = 10 if market_meta.get("state") != "CLOSED" else 60
    with _closed_ohlc_lock:
        cached = _closed_ohlc_cache.get(key)
        if cached and time.monotonic() - cached[0] < ttl:
            return [dict(row) for row in cached[1]]
        rows = database.fetch_market_ohlc_sessions(
            limit=limit, source="ssi", start_date=start_date, end_date=end_date, board=board
        )
        _closed_ohlc_cache[key] = (time.monotonic(), [dict(row) for row in rows])
        return rows


def build_turnover_series(rows: Iterable[dict], metric: str = "value") -> dict:
    """Build causal turnover statistics; spike cutoffs use only prior completed SSI sessions."""
    if metric not in {"value", "volume"}:
        raise ValueError("metric must be 'value' or 'volume'")
    raw_key = "total_value" if metric == "value" else "total_volume"
    scale = 1e12 if metric == "value" else 1e6
    unit = "nghìn tỷ đồng" if metric == "value" else "triệu cổ phiếu"
    normalized = []
    for source_row in rows:
        row = dict(source_row)
        raw = row.get(raw_key)
        value = float(raw) / scale if raw is not None else None
        prior_values = [item["value"] for item in normalized[-config.MARKET_TURNOVER_SPIKE_BASELINE_SESSIONS:] if item["value"] is not None]
        ma20_values = prior_values[-19:] + [value] if value is not None and len(prior_values) >= 19 else []
        ma20 = sum(ma20_values) / 20 if len(ma20_values) == 20 else None
        spike_threshold = (quantile(prior_values, config.MARKET_TURNOVER_SPIKE_PERCENTILE)
                           if len(prior_values) >= config.MARKET_TURNOVER_SPIKE_BASELINE_SESSIONS else None)
        normalized.append({**row, "value": value, "ma20": ma20,
                           "ratio_to_ma20_pct": value / ma20 * 100 if value is not None and ma20 else None,
                           "spike_threshold": spike_threshold,
                           "spike_baseline_sessions": len(prior_values),
                           "spike_baseline_required": config.MARKET_TURNOVER_SPIKE_BASELINE_SESSIONS,
                           "is_spike": (value > spike_threshold) if value is not None and spike_threshold is not None else None,
                           "unit": unit})

    usable = [row for row in normalized if row["value"] is not None]
    latest = usable[-1] if usable else None
    latest_ma = latest["ma20"] if latest else None
    lower = sum(1 for row in usable[:-1] if latest and row["value"] < latest["value"])
    compared = len(usable) - 1
    percentile = (lower / compared * 100) if compared else None
    return {
        "metric": metric,
        "unit": unit,
        "rows": normalized,
        "latest": latest,
        "kpis": {
            "latest_value": latest["value"] if latest else None,
            "latest_date": latest["trading_date"] if latest else None,
            "average20": latest_ma,
            "ratio_to_average20_pct": latest["value"] / latest_ma * 100 if latest and latest_ma else None,
            "higher_than_pct": percentile,
            "sessions_in_window": len(usable),
        },
    }


def get_market_turnover(*, limit: int = 60, metric: str = "value", market_meta: dict | None = None,
                        start_date: str | None = None, end_date: str | None = None,
                        board: str | None = None) -> dict:
    """Return SSI-only market context and mark any unsynced current session."""
    meta = market_meta or {}
    all_rows = _fetch_market_ohlc(limit, start_date, end_date, meta, board)
    rows = list(all_rows)
    sync_status = (meta.get("session_sync") or {}).get("status")
    pending_date = meta.get("session_date") if (
        meta.get("state") in {"IN_SESSION", "LUNCH_BREAK"}
        or (meta.get("state") == "CLOSED" and meta.get("closed_reason") == "after_close")
        or (meta.get("state") == "CLOSED" and sync_status not in {None, "complete", "not_started"})
    ) else None
    pending_coverage = (database.historical_session_coverage(pending_date, "ssi", board=board)
                        if pending_date else {"present": 0, "expected": 0})
    pending_has_data = bool(pending_date and pending_coverage["present"] > 0)
    # Include real partial-session rows, but do not let a stale/inconsistent
    # aggregate row override a zero-coverage session status.
    if pending_date and not pending_has_data:
        pending_key=pending_date.replace("-", "/")
        rows=[row for row in rows
              if str(row.get("trading_date", "")).replace("-", "/") != pending_key]
    # Include available SSI rows for the current session even if some catalog
    # symbols have no OHLC row. Report coverage explicitly; never synthesize prices.
    result = build_turnover_series(rows, metric)
    metric_key = "total_value" if metric == "value" else "total_volume"
    has_current = bool(pending_date and any(
        str(row.get("trading_date", "")).replace("-", "/") == pending_date.replace("-", "/")
        and row.get(metric_key) is not None for row in all_rows
    ))
    in_progress = meta.get("state") in {"IN_SESSION", "LUNCH_BREAK"}
    # Distinguish a still-forming session from a closed session with partial SSI coverage.
    for row in result["rows"]:
        is_pending = bool(pending_date and str(row.get("trading_date", "")).replace("-", "/") == pending_date.replace("-", "/"))
        row["is_incomplete"] = bool(in_progress and has_current and is_pending)
        row["is_partial_coverage"] = bool(is_pending and pending_coverage["expected"]
                                           and pending_coverage["present"] < pending_coverage["expected"])
        if row["is_partial_coverage"]:
            row["coverage_present"] = pending_coverage["present"]
            row["coverage_expected"] = pending_coverage["expected"]
        if row["is_incomplete"] or row["is_partial_coverage"]:
            row["is_spike"] = None
            row["spike_suppressed_reason"] = "Phiên OHLC chưa hoàn tất hoặc độ phủ chưa đủ; không gắn nhãn đột biến."
    latest = result["latest"]
    as_of_values = [row.get("data_as_of") for row in all_rows if row.get("data_as_of")]
    if meta.get("data_as_of"):
        as_of_values.append(meta["data_as_of"])
    try:
        as_of = max(as_of_values, key=lambda value: datetime.fromisoformat(value.replace("Z", "+00:00"))) if as_of_values else None
    except (ValueError, TypeError):
        as_of = max(as_of_values) if as_of_values else None
    expected_missing = bool(pending_date and not pending_has_data)
    return {
        **result,
        "source": "ssi",
        "as_of": as_of,
        "session_date": (meta.get("session_date") if pending_date and pending_has_data else (latest.get("trading_date") if latest else None)),
        "series_latest_date": latest.get("trading_date") if latest else None,
        "pending_session_date": pending_date,
        "pending_coverage": {**pending_coverage, "ratio": (pending_coverage["present"] / pending_coverage["expected"]
                              if pending_coverage["expected"] else None)},
        "pending_ohlc_missing": bool(pending_date and not pending_has_data),
        "pending_ohlc_partial": bool(pending_date and pending_has_data and pending_coverage["present"] < pending_coverage["expected"]),
        "note": (
            f"SSI đã lưu OHLC ngày {pending_date} cho {pending_coverage['present']}/{pending_coverage['expected']} mã; "
            "phiên được đưa vào biểu đồ theo các bản ghi SSI có sẵn; mã thiếu OHLC không được tự suy ra."
            if pending_date and pending_has_data and pending_coverage["present"] < pending_coverage["expected"] else
            f"Dữ liệu OHLC ngày {pending_date} chưa được đồng bộ từ SSI." if expected_missing else
            "Dữ liệu giá theo ngày từ OHLC SSI, không phải thanh khoản sổ lệnh."
        ),
    }
