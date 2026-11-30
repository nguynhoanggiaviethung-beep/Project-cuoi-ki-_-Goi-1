import json
import heapq
import math
import sqlite3
import time
from contextlib import contextmanager
from contextvars import ContextVar
from functools import lru_cache
from datetime import datetime, timedelta, timezone
from statistics import median

from . import config
from . import market_rules
from .analytics import calculate_metrics, payload_hash, quantile, sanitize_payload

OBS_FIELDS = (
    "bid_price_1", "bid_volume_1", "bid_price_2", "bid_volume_2",
    "bid_price_3", "bid_volume_3", "ask_price_1", "ask_volume_1",
    "ask_price_2", "ask_volume_2", "ask_price_3", "ask_volume_3",
)
METRIC_FIELDS = (
    "mid_price", "spread_abs", "spread_bps", "spread_ticks", "tick_size", "bid_depth_qty", "ask_depth_qty",
    "total_depth_qty", "bid_depth_value", "ask_depth_value",
    "total_depth_value", "queue_imbalance", "value_imbalance",
    "depth_levels_used", "calculated_at",
)
_READ_ONLY_DB = ContextVar("sli_read_only_db", default=False)


@contextmanager
def read_only_scope():
    """Make database.connect() open query-only connections in this request context."""
    token = _READ_ONLY_DB.set(True)
    try:
        yield
    finally:
        _READ_ONLY_DB.reset(token)


class _ClosingConnection(sqlite3.Connection):
    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return super().__exit__(exc_type, exc_value, traceback)
        finally:
            self.close()


def _collector_health_values(state):
    as_json=lambda value: json.dumps(value if value is not None else [],ensure_ascii=False,separators=(",",":"))
    return (
        state.get("subscription_status"),as_json(state.get("subscription_topics")),
        as_json(state.get("subscribed_boards")),int(state.get("subscription_ack_count") or 0),
        state.get("subscription_error"),state.get("quote_persistence_status"),
        state.get("trade_subscription_status"),as_json(state.get("trade_subscription_topics")),
        state.get("trade_persistence_status"),state.get("last_persisted_at"),
        int(state.get("trade_messages_received") or 0),int(state.get("trade_messages_saved") or 0),
        int(state.get("trade_messages_dropped") or 0),int(state.get("trade_messages_filtered") or 0),
        state.get("last_trade_received_at"),state.get("last_trade_persisted_at"),
        int(state.get("queue_depth") or 0),int(state.get("trade_queue_depth") or 0),
    )


def start_collector_run(worker_id=None, process_id=None, track_trade_session=True):
    now = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    with connect() as db:
        cursor = db.execute("INSERT INTO collector_run_details(started_at,status,worker_id,process_id,heartbeat_at) VALUES (?, 'connecting',?,?,?)",
                            (now, worker_id, process_id, now))
        if track_trade_session:
            # Mark coverage only when the collector starts. Offline spool replay
            # must not create a new trading-session aggregate window.
            db.execute("""INSERT INTO trade_aggregate_sessions(source,session_date,active_from)
                VALUES ('ssi',?,?)
                ON CONFLICT(source,session_date) DO UPDATE SET
                    active_from=MIN(trade_aggregate_sessions.active_from,excluded.active_from)""",
                (now[:10], now))
        return cursor.lastrowid


def set_collector_run_status(run_id, status):
    if not run_id:
        return
    with connect() as db:
        db.execute("UPDATE collector_run_details SET status=? WHERE id=?", (status, run_id))


def finish_collector_run(run_id, status, state):
    if not run_id:
        return
    with connect() as db:
        db.execute("""UPDATE collector_run_details SET ended_at=?,heartbeat_at=?,status=?,connection_status=?,messages_received=?,rows_valid=?,
            rows_invalid=?,duplicate_messages=?,reconnect_count=?,queue_dropped=?,last_message_at=?,last_error=?,
            subscription_status=?,subscription_topics=?,subscribed_boards=?,subscription_ack_count=?,subscription_error=?,
            quote_persistence_status=?,trade_subscription_status=?,trade_subscription_topics=?,trade_persistence_status=?,
            last_persisted_at=?,trade_messages_received=?,trade_messages_saved=?,trade_messages_dropped=?,trade_messages_filtered=?,
            last_trade_received_at=?,last_trade_persisted_at=?,queue_depth=?,trade_queue_depth=? WHERE id=?""",
            (datetime.now(config.TIMEZONE).isoformat(timespec="seconds"), datetime.now(config.TIMEZONE).isoformat(timespec="seconds"), status,
             state.get("connection_status"),state.get("messages_received",0),state.get("rows_valid",0),state.get("rows_invalid",0),
             state.get("duplicate_messages",0),state.get("reconnect_count",0),state.get("queue_dropped",0),
             state.get("last_message_at"),state.get("last_error"),*_collector_health_values(state),run_id))


def update_collector_heartbeat(run_id, state):
    if not run_id:
        return
    now = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    # Heartbeats are best-effort and must not hold the live collector behind
    # long analytics/history writes to the shared SQLite database.
    with connect(timeout=2) as db:
        db.execute("""UPDATE collector_run_details SET heartbeat_at=?,connection_status=?,messages_received=?,rows_valid=?,
            rows_invalid=?,duplicate_messages=?,reconnect_count=?,queue_dropped=?,last_message_at=?,last_error=?,
            subscription_status=?,subscription_topics=?,subscribed_boards=?,subscription_ack_count=?,subscription_error=?,
            quote_persistence_status=?,trade_subscription_status=?,trade_subscription_topics=?,trade_persistence_status=?,
            last_persisted_at=?,trade_messages_received=?,trade_messages_saved=?,trade_messages_dropped=?,trade_messages_filtered=?,
            last_trade_received_at=?,last_trade_persisted_at=?,queue_depth=?,trade_queue_depth=?
            WHERE id=? AND ended_at IS NULL""",
            (now,state.get("connection_status"),state.get("messages_received",0),state.get("rows_valid",0),
             state.get("rows_invalid",0),state.get("duplicate_messages",0),state.get("reconnect_count",0),
             state.get("queue_dropped",0),state.get("last_message_at"),state.get("last_error"),
             *_collector_health_values(state),run_id))


def close_abandoned_collector_runs():
    now = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    with connect() as db:
        cursor = db.execute("""UPDATE collector_run_details SET ended_at=?,heartbeat_at=?,status='abandoned',
            last_error=COALESCE(last_error,'Worker trước đã dừng mà không đóng phiên thu thập.')
            WHERE ended_at IS NULL""", (now, now))
        return cursor.rowcount


def latest_collector_run(timeout=30):
    with connect(timeout=timeout) as db:
        row = db.execute("SELECT * FROM collector_run_details ORDER BY id DESC LIMIT 1").fetchone()
    return dict(row) if row else None


def latest_observation_received_at(source="ssi", timeout=1):
    """Read only the newest persisted quote timestamp through its covering index."""
    with connect(timeout=timeout) as db:
        row = db.execute("SELECT received_at_utc FROM observations WHERE source=? "
                         "ORDER BY received_at_utc DESC LIMIT 1", (source,)).fetchone()
    return row[0] if row else None


def request_collector_stop(worker_id):
    if not worker_id:
        return False
    with connect() as db:
        db.execute("""INSERT INTO collector_worker_control(worker_id,command,requested_at)
            VALUES (?,'stop',?) ON CONFLICT(worker_id) DO UPDATE SET command='stop',requested_at=excluded.requested_at""",
            (worker_id, datetime.now(config.TIMEZONE).isoformat(timespec="seconds")))
    return True


def collector_stop_requested(worker_id):
    with connect() as db:
        row = db.execute("SELECT command FROM collector_worker_control WHERE worker_id=?", (worker_id,)).fetchone()
    return bool(row and row["command"] == "stop")


def fetch_bars(source, symbol=None, limit=1000, start_at=None, end_at=None, bucket=None):
    query = "SELECT * FROM bars_1m WHERE source=?"
    args = [source]
    if symbol:
        query += " AND symbol=?"
        args.append(symbol.upper())
    if start_at:
        query += " AND datetime(minute_vn)>=datetime(?)"
        args.append(start_at)
    if end_at:
        query += " AND datetime(minute_vn)<=datetime(?)"
        args.append(end_at)
    if bucket:
        query += " AND baseline_bucket=?"
        args.append(bucket.upper())
    query += " ORDER BY minute_vn DESC LIMIT ?"
    args.append(max(1, min(int(limit), 50000)))
    with connect() as db:
        rows = db.execute(query, args).fetchall()
    return [dict(row) for row in reversed(rows)]


def fetch_alert_evaluation_state(source, symbol):
    with connect() as db:
        row = db.execute("SELECT last_evaluated_minute,updated_at FROM alert_evaluation_state WHERE source=? AND symbol=?",
                         (source, str(symbol).upper())).fetchone()
    return dict(row) if row else None


def is_session_open(session_date, market, db=None):
    owns = db is None
    db = db or connect()
    try:
        row = db.execute("SELECT is_open FROM session_calendar WHERE session_date=? AND market IN (?, 'ALL') ORDER BY market=? DESC LIMIT 1",
                         (str(session_date), market.upper(), market.upper())).fetchone()
        if row is not None:
            return bool(row[0])
        if str(session_date) in config.MARKET_HOLIDAYS:
            return False
        return datetime.fromisoformat(str(session_date)).weekday() < 5
    finally:
        if owns:
            db.close()


def session_calendar_overrides(session_date, through_date=None):
    """Explicit session-calendar rows keyed by date; absent dates use defaults."""
    with connect() as db:
        if through_date:
            rows=db.execute("SELECT session_date,market,is_open FROM session_calendar WHERE session_date BETWEEN ? AND ?",
                            (str(session_date),str(through_date))).fetchall()
        else:
            rows=db.execute("SELECT session_date,market,is_open FROM session_calendar WHERE session_date=?",(str(session_date),)).fetchall()
    result={}
    for row in rows:
        result.setdefault(str(row["session_date"]),{})[str(row["market"]).upper()]=bool(row["is_open"])
    return result


def set_session_day(session_date, market, is_open, note=None):
    with connect() as db:
        db.execute("INSERT INTO session_calendar(session_date,market,is_open,note) VALUES (?,?,?,?) "
                   "ON CONFLICT(session_date,market) DO UPDATE SET is_open=excluded.is_open,note=excluded.note",
                   (str(session_date), market.upper(), int(is_open), note))


def recent_collector_runs(limit=20):
    with connect() as db:
        rows = db.execute("SELECT * FROM collector_run_details ORDER BY id DESC LIMIT ?", (max(1, min(limit, 100)),)).fetchall()
    return [dict(row) for row in rows]


def recent_datahub_sessions(limit=10, source="ssi"):
    """Read only the compact session index and precomputed data-hub summaries."""
    with connect(timeout=5) as db:
        sessions=db.execute("""SELECT session_date,status,bar_count,symbol_count,expected_symbols,
            coverage_ratio,ohlc_symbols,ohlc_expected,ohlc_synced_at,closed_at
            FROM sessions WHERE source=? ORDER BY session_date DESC LIMIT ?""",
            (source,max(1,min(int(limit),20)))).fetchall()
        result=[]
        for session in sessions:
            day=str(session["session_date"]);row=dict(session)
            bins=db.execute("""SELECT bin_index,coverage_ratio,bar_count,snapshot_count,expected_cells
                FROM session_coverage_bins WHERE source=? AND session_date=? ORDER BY bin_index""",(source,day)).fetchall()
            by_index={int(b["bin_index"]):b for b in bins}
            row["heat"]=[round(float(by_index[i]["coverage_ratio"])*100) if i in by_index and int(by_index[i]["expected_cells"] or 0)>0 else None for i in range(36)]
            row["bars_by_bin"]=[int(by_index[i]["bar_count"] or 0) if i in by_index else 0 for i in range(36)]
            row["snapshots_by_bin"]=[int(by_index[i]["snapshot_count"] or 0) if i in by_index else 0 for i in range(36)]
            row["expected_cells_total"]=sum(int(b["expected_cells"] or 0) for b in bins)
            row["observed_cells_total"]=sum(round(float(b["coverage_ratio"] or 0)*int(b["expected_cells"] or 0)) for b in bins)
            row["needs_summary_refresh"]=bool(bins) and (
                int(row.get("bar_count") or 0)!=row["observed_cells_total"]
                or int(row.get("expected_symbols") or 0)<=0
            )
            quality=db.execute("""SELECT total_records,valid_records,invalid_records,duplicate_records,
                reason_counts,ohlc_symbols,ohlc_expected,updated_at FROM session_quality
                WHERE source=? AND session_date=?""",(source,day)).fetchone()
            row["quality"]={**dict(quality),"reason_counts":json.loads(quality["reason_counts"] or "{}")} if quality else None
            result.append(row)
    return result


def datahub_session_quality(session_date, source="ssi", include_runs=True):
    day=str(session_date).replace("/","-")[:10]
    with connect(timeout=5) as db:
        row=db.execute("SELECT * FROM session_quality WHERE source=? AND session_date=?",(source,day)).fetchone()
    if not row:return None
    result=dict(row);result["reason_counts"]=json.loads(result.pop("reason_counts") or "{}")
    if include_runs:
        result["runs"]=[{key:r.get(key) for key in ("started_at","ended_at","heartbeat_at","status","last_error")}
                       for r in recent_collector_runs(100) if str(r.get("started_at") or "")[:10]==day][:10]
    else:
        result["runs"]=[]
    return result


def build_datahub_session_summary(session_date, source="ssi"):
    """Summarize one session after hours; dashboard requests only read the result."""
    day=str(session_date).replace("/","-")[:10]
    local_day=datetime.fromisoformat(day).date()
    minutes_by_board={"HOSE":225,"HNX":240,"UPCOM":270}
    with connect(timeout=15) as db:
        session=db.execute("SELECT expected_symbols FROM sessions WHERE source=? AND session_date=?",(source,day)).fetchone()
        if not session:return False
        expected_by_board={str(r["board"] or "").upper():int(r["n"] or 0) for r in db.execute(
            "SELECT upper(trim(board)) board,COUNT(*) n FROM securities_catalog WHERE source=? AND lower(stock_type)='stock' GROUP BY upper(trim(board))",(source,)).fetchall()}
        observed_symbols_by_board={str(r["board"] or "").upper():int(r["n"] or 0) for r in db.execute(
            """SELECT upper(trim(c.board)) board,COUNT(DISTINCT b.symbol) n
               FROM bars_1m b JOIN securities_catalog c ON c.source=b.source AND c.symbol=b.symbol
               WHERE b.source=? AND b.session_date=? AND b.coverage_status='ok'
                 AND b.session_phase LIKE 'CONTINUOUS%' AND lower(c.stock_type)='stock'
               GROUP BY upper(trim(c.board))""",(source,day)).fetchall()}
        observed_symbols=sum(observed_symbols_by_board.values())
        expected_symbols=sum(expected_by_board.values())
        minute_rows=db.execute("""SELECT substr(b.minute_vn,12,5) minute,
            COUNT(*) bars,SUM(b.n_snapshots) snapshots,
            SUM(CASE WHEN upper(trim(c.board))='HOSE' THEN 1 ELSE 0 END) hose,
            SUM(CASE WHEN upper(trim(c.board))='HNX' THEN 1 ELSE 0 END) hnx,
            SUM(CASE WHEN upper(trim(c.board))='UPCOM' THEN 1 ELSE 0 END) upcom
            FROM bars_1m b JOIN securities_catalog c ON c.source=b.source AND c.symbol=b.symbol
            WHERE b.source=? AND b.session_date=? AND b.coverage_status='ok'
              AND b.session_phase LIKE 'CONTINUOUS%' AND lower(c.stock_type)='stock'
            GROUP BY substr(b.minute_vn,12,5) ORDER BY minute""",(source,day)).fetchall()
        observed={str(r["minute"]):dict(r) for r in minute_rows}
        bins=[];observed_cells=0;expected_cells_total=0
        for index in range(36):
            bin_start=9*60+index*10; observed_bin=bars_bin=snapshots_bin=expected_bin=0
            for minute_total in range(bin_start,bin_start+10):
                hour,minute=divmod(minute_total,60);label=f"{hour:02d}:{minute:02d}"
                morning=9*60<=minute_total<11*60+30
                hose_active=(9*60+15<=minute_total<11*60+30) or (13*60<=minute_total<14*60+30)
                hnx_active=morning or (13*60<=minute_total<14*60+30)
                upcom_active=morning or (13*60<=minute_total<15*60)
                cell=observed.get(label,{})
                for board,active in (("HOSE",hose_active),("HNX",hnx_active),("UPCOM",upcom_active)):
                    if not active:continue
                    expected=expected_by_board.get(board,0);expected_bin+=expected;expected_cells_total+=expected
                    present=int(cell.get(board.lower(),0) or 0);observed_bin+=present;observed_cells+=present
                bars_bin+=int(cell.get("bars",0) or 0);snapshots_bin+=int(cell.get("snapshots",0) or 0)
            ratio=min(1.0,observed_bin/expected_bin) if expected_bin else None
            bins.append((index,ratio or 0.0,bars_bin,snapshots_bin,expected_bin))

        utc_start=(datetime.combine(local_day,datetime.min.time(),tzinfo=config.TIMEZONE).astimezone(timezone.utc)
                   .isoformat(timespec="milliseconds").replace("+00:00","Z"))
        utc_end=(datetime.combine(local_day+timedelta(days=1),datetime.min.time(),tzinfo=config.TIMEZONE).astimezone(timezone.utc)
                 .isoformat(timespec="milliseconds").replace("+00:00","Z"))
        grouped=db.execute("""SELECT CASE WHEN validation_status='valid' THEN 'valid' ELSE 'invalid' END kind,
            CASE WHEN instr(flags,'\"auction_phase\"')>0 OR validation_status='auction_phase' THEN 'auction'
                 WHEN instr(flags,'\"one_sided_limit\"')>0 THEN 'one_sided_limit'
                 WHEN instr(flags,'\"crossed_book\"')>0 THEN 'crossed'
                 WHEN validation_reason='missing_best_quote_or_depth' THEN 'missing_quote'
                 WHEN instr(flags,'\"off_tick\"')>0 THEN 'off_tick' ELSE 'other' END reason,COUNT(*) n
            FROM observations WHERE source=? AND received_at_utc>=? AND received_at_utc<? GROUP BY kind,reason""",
            (source,utc_start,utc_end)).fetchall()
        totals={"valid":0,"invalid":0};reasons={"auction":0,"one_sided_limit":0,"crossed":0,"missing_quote":0,"off_tick":0,"other":0}
        for row in grouped:
            kind=str(row["kind"]);n=int(row["n"] or 0);totals[kind]=totals.get(kind,0)+n
            if kind=="invalid":reasons[str(row["reason"])]=reasons.get(str(row["reason"]),0)+n
        duplicates=int(db.execute("SELECT COALESCE(SUM(duplicate_messages),0) FROM collector_run_details WHERE substr(started_at,1,10)=?",(day,)).fetchone()[0] or 0)
        expected=int(db.execute("SELECT COUNT(*) FROM securities_catalog WHERE source=? AND lower(stock_type)='stock'",(source,)).fetchone()[0] or 0)
        ohlc=int(db.execute("""SELECT COUNT(DISTINCT h.symbol) FROM historical_prices h JOIN securities_catalog c
            ON c.source=h.source AND c.symbol=h.symbol WHERE h.source=? AND h.timeframe='1d'
            AND h.trading_date=? AND lower(c.stock_type)='stock'""",(source,day.replace("-","/"))).fetchone()[0] or 0)
        updated=datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
        db.execute("DELETE FROM session_coverage_bins WHERE source=? AND session_date=?",(source,day))
        db.executemany("INSERT INTO session_coverage_bins(source,session_date,bin_index,coverage_ratio,bar_count,snapshot_count,expected_cells) VALUES(?,?,?,?,?,?,?)",
            [(source,day,*item) for item in bins])
        db.execute("""INSERT INTO session_quality(source,session_date,total_records,valid_records,invalid_records,
            duplicate_records,reason_counts,ohlc_symbols,ohlc_expected,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(source,session_date) DO UPDATE SET total_records=excluded.total_records,
            valid_records=excluded.valid_records,invalid_records=excluded.invalid_records,
            duplicate_records=excluded.duplicate_records,reason_counts=excluded.reason_counts,
            ohlc_symbols=excluded.ohlc_symbols,ohlc_expected=excluded.ohlc_expected,updated_at=excluded.updated_at""",
            (source,day,totals["valid"]+totals["invalid"],totals["valid"],totals["invalid"],duplicates,
             json.dumps(reasons,ensure_ascii=False),ohlc,expected,updated))
        denominator=sum(expected_by_board.get(board,0)*count for board,count in minutes_by_board.items())
        db.execute("""UPDATE sessions SET bar_count=?,symbol_count=?,expected_symbols=?,coverage_ratio=?,
            ohlc_symbols=?,ohlc_expected=?,ohlc_synced_at=? WHERE source=? AND session_date=?""",
            (observed_cells,observed_symbols,expected_symbols,observed_cells/denominator if denominator else 0.0,
             ohlc,expected,updated,source,day))
    return True


def log_ingestion_error(reason, payload=None, symbol=None, source="live"):
    clean = sanitize_payload(payload) if payload is not None else None
    with connect() as db:
        db.execute("INSERT INTO ingestion_errors(source,received_at_vn,symbol,reason,sanitized_payload) VALUES (?,?,?,?,?)",
                   (source, datetime.now(config.TIMEZONE).isoformat(timespec="milliseconds"), symbol,
                    str(reason)[:240], json.dumps(clean, ensure_ascii=False) if clean is not None else None))


def data_quality_summary(source):
    with connect() as db:
        total = db.execute("SELECT COUNT(*) FROM observations WHERE source=?", (source,)).fetchone()[0]
        valid = db.execute("SELECT COUNT(*) FROM observations WHERE source=? AND validation_status='valid'", (source,)).fetchone()[0]
        no_source_time = db.execute("SELECT COUNT(*) FROM observations WHERE source=? AND source_ts_vn IS NULL", (source,)).fetchone()[0]
        delays = db.execute("SELECT AVG(source_delay_seconds),MAX(source_delay_seconds) FROM observations WHERE source=? AND source_delay_seconds IS NOT NULL", (source,)).fetchone()
        errors = db.execute("SELECT COUNT(*) FROM ingestion_errors WHERE source=?", (source,)).fetchone()[0]
        symbols = db.execute("SELECT symbol,COUNT(*) AS n FROM observations WHERE source=? GROUP BY symbol ORDER BY symbol", (source,)).fetchall()
        flag_rows = db.execute("SELECT flags,validation_reason FROM observations WHERE source=? AND validation_status!='valid'", (source,)).fetchall()
        flag_rows_all = db.execute("SELECT j.value,COUNT(*) AS n FROM observations o,json_each(o.flags) j WHERE o.source=? GROUP BY j.value", (source,)).fetchall()
    flag_counts = {}
    for row in flag_rows_all:flag_counts[row["value"]]=row["n"]
    reason_counts={"missing_bid_ask":0,"crossed_book":0,"auction_phase":0,"one_sided_limit":0,"off_tick":0,"other_invalid":0}
    for row in flag_rows:
        flags=set(json.loads(row[0] or "[]"));reason=str(row[1] or "")
        missing_quote=reason=="missing_best_quote_or_depth" or reason in {"bid1_not_positive","ask1_not_positive"}
        if missing_quote:
            reason_counts["missing_bid_ask"]+=1
        for flag,key in (("crossed_book","crossed_book"),("auction_phase","auction_phase"),
                         ("one_sided_limit","one_sided_limit"),("off_tick","off_tick")):
            if flag in flags or flag in reason:reason_counts[key]+=1
        if not flags and not missing_quote:reason_counts["other_invalid"]+=1
    return {"source": source, "observations": total, "valid_observations": valid,
            "valid_rate": valid / total if total else None, "missing_source_timestamp": no_source_time,
            "ingestion_errors": errors, "flags": flag_counts,
            "late_messages": flag_counts.get("late_message", 0),
            "future_source_timestamps": flag_counts.get("future_source_timestamp", 0),
            "invalid_source_timestamps": flag_counts.get("invalid_source_timestamp", 0),
            "average_event_delay_seconds": delays[0], "maximum_event_delay_seconds": delays[1],
            "quality_reasons":reason_counts,
            "quality_reason_note":"Các nhóm kiểm tra có thể chồng lấp; một snapshot có thể có nhiều lý do.",
            "symbols": [{"symbol": row["symbol"], "observations": row["n"]} for row in symbols]}


def previous_bar_session(source, session_date):
    """Return the latest stored bar session strictly before session_date."""
    with connect() as db:
        row=db.execute("SELECT MAX(session_date) FROM bars_1m WHERE source=? AND session_date<?",
                       (source,str(session_date)[:10])).fetchone()
    return row[0] if row and row[0] else None


def previous_trading_session_date(session_date, market="HOSE"):
    """Return the immediately preceding open session from the market calendar.

    Do not skip an open session merely because bars for it are missing: callers
    can then report the data gap instead of silently comparing against an older day.
    """
    try:
        candidate=datetime.fromisoformat(str(session_date)[:10]).date()
    except ValueError:
        return None
    with connect() as db:
        for _ in range(370):
            candidate -= timedelta(days=1)
            day=candidate.isoformat()
            if is_session_open(day,market,db):
                return day
    return None


def fetch_bars_window_by_symbol(source, start_at, end_before, max_minutes=390):
    """Fetch completed minute bars for the same wall-clock window across symbols."""
    if max_minutes is None:
        return _fetch_bars_range_cached(source, start_at, end_before, int(time.monotonic() // 5))
    max_minutes=max(1,min(int(max_minutes),390))
    # The window is minute-bounded; scan in the covering minute/symbol index
    # order and trim per symbol in Python. This avoids a full ROW_NUMBER sort
    # over hundreds of thousands of rows on each ranking refresh.
    sql="""SELECT symbol,minute_vn,session_phase,baseline_bucket,spread_bps,spread_ticks,
        total_depth_value,n_snapshots,coverage_status FROM bars_1m
        WHERE source=? AND minute_vn>=? AND minute_vn<? ORDER BY minute_vn,symbol"""
    with connect() as db:rows=db.execute(sql,(source,start_at,end_before)).fetchall()
    grouped={}
    for row in rows:grouped.setdefault(row["symbol"],[]).append(dict(row))
    for symbol,points in grouped.items():
        if len(points)>max_minutes:grouped[symbol]=points[-max_minutes:]
    return grouped


def fetch_liquidity_map_bars(source, start_at, end_before, max_minutes=None):
    """Read only the bar fields required by the liquidity map."""
    if max_minutes is None:
        return _fetch_liquidity_map_range_cached(source,start_at,end_before,
                                                 int(time.monotonic()//5))
    max_minutes=max(1,min(int(max_minutes),390))
    sql="""SELECT symbol,minute_vn,spread_bps,spread_ticks,total_depth_value,n_snapshots
        FROM bars_1m WHERE source=? AND minute_vn>=? AND minute_vn<?
        ORDER BY minute_vn,symbol"""
    with connect() as db:rows=db.execute(sql,(source,start_at,end_before)).fetchall()
    return _group_liquidity_map_bars(rows,max_minutes)


def _group_liquidity_map_bars(rows,max_minutes=None):
    grouped={}
    for row in rows:grouped.setdefault(row["symbol"],[]).append(dict(row))
    if max_minutes is not None:
        for symbol,points in grouped.items():
            if len(points)>max_minutes:grouped[symbol]=points[-max_minutes:]
    return grouped


@lru_cache(maxsize=8)
def _fetch_liquidity_map_range_cached(source,start_at,end_before,_five_second_bucket):
    """Cache explicitly requested history using a narrow projection."""
    sql="""SELECT symbol,minute_vn,spread_bps,spread_ticks,total_depth_value,n_snapshots
        FROM bars_1m WHERE source=? AND minute_vn>=? AND minute_vn<?
        ORDER BY minute_vn,symbol"""
    with connect() as db:rows=db.execute(sql,(source,start_at,end_before)).fetchall()
    return _group_liquidity_map_bars(rows)


def aggregate_historical_bar_profile(source, start_at, end_before, symbol=None):
    """Aggregate minute bars during an historical range without materializing full bar rows."""
    return _aggregate_historical_bar_profile_cached(source,start_at,end_before,symbol.upper() if symbol else None,
                                                    int(time.monotonic()//5))


@lru_cache(maxsize=8)
def _aggregate_historical_bar_profile_cached(source, start_at, end_before, symbol, _five_second_bucket):
    """Aggregate completed bars and repair current-session HNX/UPCoM phase labels for display.

    A prior collector build tagged some HNX/UPCoM continuous-session quotes as ATO.
    Their raw observations and metrics remain in SQLite. Re-evaluate only those
    rows against the exchange-specific receive-time schedule without rewriting audit data.
    """
    columns = ("spread_bps", "spread_ticks", "total_depth_value", "queue_imbalance")
    sql = "SELECT symbol,minute_vn,spread_bps,spread_ticks,total_depth_value,queue_imbalance,n_snapshots FROM bars_1m WHERE source=? AND minute_vn>=? AND minute_vn<?"
    args = [source, start_at, end_before]
    if symbol:
        sql += " AND symbol=?"
        args.append(symbol.upper())
    sql += " ORDER BY minute_vn,symbol"
    profile = []
    current_minute = None
    values = None
    symbols_count = snapshots = bar_count = 0

    def flush(minute, bucket, symbol_count, snapshot_count, count):
        if minute is None:
            return
        return {"minute": f"{minute}:00+07:00",
                "median_spread_bps": median(bucket["spread_bps"]) if bucket["spread_bps"] else None,
                "median_spread_ticks": median(bucket["spread_ticks"]) if bucket["spread_ticks"] else None,
                "median_total_depth_value": median(bucket["total_depth_value"]) if bucket["total_depth_value"] else None,
                "median_queue_imbalance": median(bucket["queue_imbalance"]) if bucket["queue_imbalance"] else None,
                "bar_count": count, "snapshot_count": snapshot_count, "symbols_count": symbol_count}

    def receive_time_corrections(db):
        if source != "ssi":
            return iter(())
        today=datetime.now(config.TIMEZONE).date().isoformat()
        try:
            start_dt=datetime.fromisoformat(str(start_at).replace("Z","+00:00"))
            end_dt=datetime.fromisoformat(str(end_before).replace("Z","+00:00"))
            if start_dt.tzinfo is None:start_dt=start_dt.replace(tzinfo=config.TIMEZONE)
            if end_dt.tzinfo is None:end_dt=end_dt.replace(tzinfo=config.TIMEZONE)
            if not (start_dt.astimezone(config.TIMEZONE).date().isoformat() <= today <= end_dt.astimezone(config.TIMEZONE).date().isoformat()):
                return iter(())
            start_utc=start_dt.astimezone(timezone.utc).isoformat(timespec="milliseconds")
            end_utc=end_dt.astimezone(timezone.utc).isoformat(timespec="milliseconds")
        except (TypeError,ValueError):
            return iter(())
        correction_sql="""SELECT o.symbol,o.market,o.received_at_vn,m.spread_bps,m.spread_ticks,
            m.total_depth_value,m.queue_imbalance
            FROM observations o JOIN metrics m ON m.observation_id=o.id
            WHERE o.source='ssi' AND o.received_at_utc>=? AND o.received_at_utc<?
              AND substr(o.received_at_vn,1,10)=? AND o.market IN ('HNX','UPCOM')
              AND o.validation_status='auction_phase' AND o.validation_reason='auction_phase'
              AND (? IS NULL OR o.symbol=?)
              AND NOT EXISTS (SELECT 1 FROM bars_1m b WHERE b.source=o.source AND b.symbol=o.symbol
                AND b.minute_vn=substr(o.received_at_vn,1,16)||'+07:00')
            ORDER BY substr(o.received_at_vn,1,16),o.symbol,o.received_at_utc,o.id"""
        cursor=db.execute(correction_sql,(start_utc,end_utc,today,symbol,symbol))
        def rows():
            current_key=None; bucket=None
            def emit(key,values):
                if key is None:return None
                minute,ticker=key
                return {"symbol":ticker,"minute_vn":minute+"+07:00",
                    "spread_bps":median(values["spread_bps"]) if values["spread_bps"] else None,
                    "spread_ticks":median(values["spread_ticks"]) if values["spread_ticks"] else None,
                    "total_depth_value":median(values["total_depth_value"]) if values["total_depth_value"] else None,
                    "queue_imbalance":median(values["queue_imbalance"]) if values["queue_imbalance"] else None,
                    "n_snapshots":values["n_snapshots"]}
            for row in cursor:
                if market_rules.session_phase(row["received_at_vn"],row["market"]) not in {"CONTINUOUS_AM","CONTINUOUS_PM"}:
                    continue
                key=(str(row["received_at_vn"])[:16],row["symbol"])
                if current_key is not None and key!=current_key:
                    item=emit(current_key,bucket)
                    if item:yield item
                    bucket=None
                if key!=current_key:
                    current_key=key;bucket={name:[] for name in columns};bucket["n_snapshots"]=0
                bucket["n_snapshots"]+=1
                for name in columns:
                    if row[name] is not None:bucket[name].append(row[name])
            item=emit(current_key,bucket)
            if item:yield item
        return rows()

    with connect() as db:
        merged=heapq.merge(db.execute(sql,args),receive_time_corrections(db),
            key=lambda row:(str(row["minute_vn"])[:16],row["symbol"]))
        for row in merged:
            minute = str(row["minute_vn"])[:16]
            if minute != current_minute:
                item = flush(current_minute, values or {}, symbols_count, snapshots, bar_count)
                if item:profile.append(item)
                current_minute = minute
                values = {key: [] for key in columns}
                symbols_count = snapshots = bar_count = 0
            symbols_count += 1
            snapshots += int(row["n_snapshots"] or 0)
            bar_count += 1
            for key in columns:
                value = row[key]
                if value is not None:values[key].append(value)
    item = flush(current_minute, values or {}, symbols_count, snapshots, bar_count)
    if item:profile.append(item)
    return profile


@lru_cache(maxsize=8)
def _fetch_bars_range_cached(source, start_at, end_before, _five_second_bucket):
    """Cache full historical bar ranges briefly; active session bars refresh every five seconds."""
    sql="""SELECT * FROM bars_1m WHERE source=? AND minute_vn>=? AND minute_vn<?
      ORDER BY minute_vn,symbol"""
    args=(source,start_at,end_before)
    with connect() as db:rows=db.execute(sql,args).fetchall()
    grouped={}
    for row in rows:grouped.setdefault(row["symbol"],[]).append(dict(row))
    return grouped


def fetch_latest_quote_details(source, symbols):
    """Read the latest persisted quote/trade values for selected map symbols."""
    selected=sorted({str(symbol).strip().upper() for symbol in symbols if str(symbol).strip()})
    if not selected:
        return {}
    requested=','.join('( ? )' for _ in selected)
    sql=f"""WITH requested(symbol) AS (VALUES {requested}),
    quote_ids AS (
      SELECT r.symbol,(SELECT o.id FROM observations o
        WHERE o.source=? AND o.validation_status='valid' AND o.symbol=r.symbol
        ORDER BY o.received_at_vn DESC,o.id DESC LIMIT 1) AS observation_id
      FROM requested r
    ), trade_ids AS (
      SELECT r.symbol,(SELECT t.id FROM trade_ticks t
        WHERE t.source=? AND t.validation_status='valid' AND t.symbol=r.symbol
        ORDER BY t.received_at_vn DESC,t.id DESC LIMIT 1) AS trade_id
      FROM requested r
    ) SELECT r.symbol,COALESCE(o.last_price,t.price) AS last_price,m.tick_size,
        CASE WHEN o.last_price IS NOT NULL THEN COALESCE(o.source_ts_vn,o.received_at_vn,o.received_at_utc)
             ELSE COALESCE(t.source_ts_vn,t.received_at_vn,t.received_at_utc) END AS price_as_of,
        CASE WHEN o.last_price IS NOT NULL THEN 'quote' WHEN t.price IS NOT NULL THEN 'trade' END AS price_source
      FROM requested r
      LEFT JOIN quote_ids q ON q.symbol=r.symbol
      LEFT JOIN observations o ON o.id=q.observation_id
      LEFT JOIN metrics m ON m.observation_id=o.id
      LEFT JOIN trade_ids ti ON ti.symbol=r.symbol
      LEFT JOIN trade_ticks t ON t.id=ti.trade_id"""
    params=(*selected,source,source)
    with connect() as db:
        rows=db.execute(sql,params).fetchall()
    return {row['symbol']:dict(row) for row in rows}

def latest_bar_minute(source):
    with connect() as db:
        row=db.execute("SELECT MAX(minute_vn) FROM bars_1m WHERE source=?",(source,)).fetchone()
    return row[0] if row and row[0] else None


def latest_bar_minute_for_session(source,session_date):
    """Return the last stored minute for one session using the minute index."""
    try:
        day=datetime.fromisoformat(str(session_date)[:10]).date()
    except ValueError:
        return None
    start=datetime.combine(day,datetime.min.time(),tzinfo=config.TIMEZONE)
    end=start+timedelta(days=1)
    with connect() as db:
        row=db.execute("""SELECT MAX(minute_vn) FROM bars_1m
            WHERE source=? AND minute_vn>=? AND minute_vn<?""",
            (source,start.isoformat(timespec="minutes"),end.isoformat(timespec="minutes"))).fetchone()
    return row[0] if row and row[0] else None


def latest_historical_date(source="ssi"):
    # The latest daily OHLC date changes at most once per session. Avoid running
    # 1,500 indexed lookups on every 5-second health/dashboard refresh.
    bucket = int(time.time() // 300)
    return _latest_historical_date_cached(source, bucket)


@lru_cache(maxsize=16)
def _latest_historical_date_cached(source, _five_minute_bucket):
    with connect(timeout=5) as db:
        row=db.execute("""SELECT MAX(last_date) FROM (
            SELECT (SELECT MAX(h.trading_date) FROM historical_prices h
                    WHERE h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d') AS last_date
            FROM securities_catalog c
            WHERE c.source=? AND lower(trim(c.stock_type))='stock'
        )""",(source,)).fetchone()
    return str(row[0]).replace("/","-") if row and row[0] else None


def historical_date_bounds(source="ssi"):
    """Earliest and latest stored daily OHLC date for ordinary listed stocks."""
    with connect() as db:
        row=db.execute("""SELECT MIN(first_date) AS earliest_date,MAX(last_date) AS latest_date
            FROM (
              SELECT
                (SELECT MIN(h.trading_date) FROM historical_prices h
                 WHERE h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d') AS first_date,
                (SELECT MAX(h.trading_date) FROM historical_prices h
                 WHERE h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d') AS last_date
              FROM securities_catalog c
              WHERE c.source=? AND lower(trim(c.stock_type))='stock'
            )""",(source,)).fetchone()
    return {"earliest_date":str(row["earliest_date"]).replace("/","-") if row and row["earliest_date"] else None,
            "latest_date":str(row["latest_date"]).replace("/","-") if row and row["latest_date"] else None}


def recent_historical_dates(source="ssi", limit=30):
    """Return recent distinct daily OHLC sessions, newest first."""
    limit=max(1,min(int(limit or 30),500))
    # Use the symbol/date index instead of DISTINCT over the full market table.
    # These liquid reference symbols share the exchange trading calendar and
    # keep the range-control endpoint fast while the collector writes to SQLite.
    with connect() as db:
        symbols=["FPT","SSI","VCB","HPG","VNM"]
        dates=set()
        for symbol in symbols:
            rows=db.execute("""SELECT trading_date FROM historical_prices
                WHERE source=? AND symbol=? AND timeframe='1d'
                ORDER BY trading_date DESC LIMIT ?""",(source,symbol,limit)).fetchall()
            dates.update(str(row["trading_date"]).replace("/","-") for row in rows if row["trading_date"])
            if len(dates)>=limit:break
        if not dates:
            row=db.execute("SELECT symbol FROM historical_prices WHERE source=? AND timeframe='1d' LIMIT 1",(source,)).fetchone()
            if row:
                rows=db.execute("""SELECT trading_date FROM historical_prices
                    WHERE source=? AND symbol=? AND timeframe='1d'
                    ORDER BY trading_date DESC LIMIT ?""",(source,row["symbol"],limit)).fetchall()
                dates.update(str(item["trading_date"]).replace("/","-") for item in rows if item["trading_date"])
    return sorted(dates,reverse=True)[:limit]


def latest_data_as_of(source="ssi"):
    latest_day=latest_historical_date(source)
    latest_day_db=latest_day.replace("-","/") if latest_day else None
    with connect() as db:
        row=db.execute("""SELECT MAX(stamp) FROM (
            SELECT MAX(received_at_vn) stamp FROM observations WHERE source=?
            UNION ALL SELECT MAX(minute_vn) FROM bars_1m WHERE source=?
            UNION ALL SELECT MAX(h.fetched_at) FROM securities_catalog c CROSS JOIN historical_prices h
                WHERE c.source=? AND lower(trim(c.stock_type))='stock'
                  AND h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d' AND h.trading_date=?
        )""",(source,source,source,latest_day_db)).fetchone()
    return row[0] if row and row[0] else None


def count_baseline_qualified_symbols(source, before_session=None):
    return len(fetch_baseline_qualified_symbols(source,before_session))


def fetch_baseline_qualified_symbols(source, before_session=None):
    before_session=before_session or datetime.now(config.TIMEZONE).date().isoformat()
    return _cached_baseline_qualified_symbols(source,before_session)


@lru_cache(maxsize=8)
def _cached_baseline_qualified_symbols(source,before_session):
    with connect() as db:
        rows=db.execute("""WITH prior_sessions AS (
              SELECT session_date FROM bars_1m WHERE source=? AND session_date<?
              GROUP BY session_date ORDER BY session_date DESC LIMIT ?
            ), paired AS (
              SELECT b.symbol,b.baseline_bucket,b.session_date FROM bars_1m b
              JOIN prior_sessions s ON s.session_date=b.session_date
              WHERE b.source=? AND b.baseline_bucket IS NOT NULL AND b.coverage_status='ok'
                AND b.spread_bps IS NOT NULL AND b.total_depth_value IS NOT NULL
            ), same_phase AS (
              SELECT symbol,baseline_bucket FROM paired GROUP BY symbol,baseline_bucket
              HAVING COUNT(*)>=? AND COUNT(DISTINCT session_date)>=?
            ), pooled AS (
              SELECT symbol FROM paired GROUP BY symbol
              HAVING COUNT(*)>=? AND COUNT(DISTINCT session_date)>=?
            ) SELECT symbol FROM same_phase UNION SELECT symbol FROM pooled""",
            (source,before_session,config.BASELINE_SESSIONS,source,config.BASELINE_MIN_BARS,
             config.MIN_BASELINE_SESSIONS,config.BASELINE_MIN_BARS,config.MIN_BASELINE_SESSIONS)).fetchall()
    return frozenset(row[0] for row in rows)


def fetch_security_metadata(source="ssi"):
    return _fetch_security_metadata_cached(source, int(time.monotonic() // 300))


@lru_cache(maxsize=8)
def _fetch_security_metadata_cached(source, _five_minute_bucket):
    with connect() as db:
        rows=db.execute("""SELECT c.symbol,c.board,c.name_vi,c.stock_type,
          (SELECT h.close_price FROM historical_prices h
           WHERE h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d'
           ORDER BY h.trading_date DESC LIMIT 1) AS latest_close
          FROM securities_catalog c WHERE c.source=?""",(source,)).fetchall()
    return {row["symbol"]:dict(row) for row in rows}


def fetch_company_metadata(source, symbol):
    with connect() as db:
        row=db.execute("""SELECT c.symbol,c.board,c.name_vi,c.name_en,c.stock_type,
          (SELECT h.close_price FROM historical_prices h
           WHERE h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d'
           ORDER BY h.trading_date DESC LIMIT 1) AS latest_close
          FROM securities_catalog c WHERE c.source=? AND c.symbol=?""",
          (source,symbol.upper())).fetchone()
    return dict(row) if row else {}


def update_stale_alert(source, stale, threshold_seconds, latest_data_at=None):
    now = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    with connect() as db:
        active = db.execute("SELECT id FROM system_alerts WHERE source=? AND alert_type='stale_data' AND status='active' ORDER BY id DESC LIMIT 1",
                            (source,)).fetchone()
        if stale and not active:
            db.execute("INSERT INTO system_alerts(source,alert_type,severity,triggered_at,status,threshold_value,last_data_at,explanation) "
                       "VALUES (?,?,?,?,?,?,?,?)",
                       (source, "stale_data", "system", now, "active", threshold_seconds, latest_data_at,
                        "Không nhận snapshot mới trong phiên liên tục; dữ liệu lịch sử không được xem là LIVE."))
        elif not stale and active:
            db.execute("UPDATE system_alerts SET status='resolved',ended_at=? WHERE id=?", (now, active["id"]))


def connect(timeout=30):
    timeout = max(5.0, min(float(timeout), 30.0))
    read_only = _READ_ONLY_DB.get()
    if read_only:
        db_uri = config.DB_PATH.resolve().as_uri() + "?mode=ro"
        db = sqlite3.connect(db_uri, uri=True, timeout=timeout, factory=_ClosingConnection)
    else:
        config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(config.DB_PATH, timeout=timeout, factory=_ClosingConnection)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    db.execute(f"PRAGMA busy_timeout = {max(config.SQLITE_BUSY_TIMEOUT_MS, int(timeout * 1000))}")
    db.execute("PRAGMA synchronous = NORMAL")
    db.execute("PRAGMA cache_size = -8192")
    if read_only:
        db.execute("PRAGMA query_only = ON")
    else:
        db.execute(f"PRAGMA wal_autocheckpoint = {config.SQLITE_WAL_AUTOCHECKPOINT_PAGES}")
        db.execute(f"PRAGMA journal_size_limit = {config.SQLITE_JOURNAL_SIZE_LIMIT_BYTES}")
    return db


def initialize():
    with connect() as db:
        # WAL is a database-level setting. Set it during initialization only;
        # repeating this pragma on every request connection can serialize
        # otherwise independent reads behind a writer.
        # journal_mode is a database-wide setting; changing it while the live
        # collector owns a write transaction can stall every web restart. Only
        # enable WAL for a new/non-WAL database.
        mode = db.execute("PRAGMA journal_mode").fetchone()[0]
        if str(mode).lower() != "wal":
            db.execute("PRAGMA journal_mode = WAL")
        db.executescript("""
        CREATE TABLE IF NOT EXISTS observations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT NOT NULL, source_timestamp TEXT, received_at_utc TEXT NOT NULL,
            source_delay_seconds REAL,
            bid_price_1 REAL, bid_volume_1 REAL, bid_price_2 REAL, bid_volume_2 REAL,
            bid_price_3 REAL, bid_volume_3 REAL, ask_price_1 REAL, ask_volume_1 REAL,
            ask_price_2 REAL, ask_volume_2 REAL, ask_price_3 REAL, ask_volume_3 REAL,
            raw_payload TEXT NOT NULL, payload_hash TEXT NOT NULL,
            validation_status TEXT NOT NULL, validation_reason TEXT,
            source TEXT NOT NULL CHECK(source IN ('demo','live','ssi')),
            UNIQUE(source, payload_hash)
        );
        CREATE INDEX IF NOT EXISTS ix_observations_symbol_time
            ON observations(source, symbol, received_at_utc);
        CREATE INDEX IF NOT EXISTS ix_observations_received
            ON observations(source, received_at_utc);
        CREATE TABLE IF NOT EXISTS metrics (
            observation_id INTEGER PRIMARY KEY REFERENCES observations(id) ON DELETE CASCADE,
            mid_price REAL, spread_bps REAL, bid_depth_qty REAL, ask_depth_qty REAL,
            total_depth_qty REAL, bid_depth_value REAL, ask_depth_value REAL,
            total_depth_value REAL, queue_imbalance REAL, value_imbalance REAL,
            depth_levels_used INTEGER, calculated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS ix_metrics_observation ON metrics(observation_id);
        CREATE TABLE IF NOT EXISTS alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            observation_id INTEGER NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
            symbol TEXT NOT NULL, alert_type TEXT NOT NULL, severity TEXT NOT NULL,
            metric_value REAL, threshold_value REAL, baseline_window INTEGER,
            triggered_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
            explanation TEXT NOT NULL, source TEXT NOT NULL,
            UNIQUE(observation_id, alert_type)
        );
        CREATE INDEX IF NOT EXISTS ix_alerts_symbol_time
            ON alerts(source, symbol, triggered_at);
        CREATE TABLE IF NOT EXISTS alert_evaluation_state (
            source TEXT NOT NULL, symbol TEXT NOT NULL, last_evaluated_minute TEXT NOT NULL,
            updated_at TEXT NOT NULL, PRIMARY KEY(source,symbol)
        );
        CREATE TABLE IF NOT EXISTS collector_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL,
            ended_at TEXT, status TEXT NOT NULL, messages_received INTEGER NOT NULL DEFAULT 0,
            rows_valid INTEGER NOT NULL DEFAULT 0, rows_invalid INTEGER NOT NULL DEFAULT 0,
            reconnect_count INTEGER NOT NULL DEFAULT 0, last_message_at TEXT
        );
        CREATE TABLE IF NOT EXISTS app_config (
            key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS bars_1m (
            id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, symbol TEXT NOT NULL,
            minute_vn TEXT NOT NULL, session_date TEXT NOT NULL, market TEXT NOT NULL,
            session_phase TEXT NOT NULL, baseline_bucket TEXT,
            spread_bps REAL, spread_ticks REAL, bid_depth_qty REAL, ask_depth_qty REAL,
            bid_depth_value REAL, ask_depth_value REAL, total_depth_value REAL,
            queue_imbalance REAL, n_snapshots INTEGER NOT NULL,
            coverage_status TEXT NOT NULL, UNIQUE(source,symbol,minute_vn)
        );
        CREATE INDEX IF NOT EXISTS ix_bars_symbol_minute ON bars_1m(source,symbol,minute_vn);
        CREATE INDEX IF NOT EXISTS ix_bars_minute_symbol ON bars_1m(source,minute_vn,symbol);
        CREATE INDEX IF NOT EXISTS ix_bars_session_baseline ON bars_1m(source,session_date,symbol,baseline_bucket);
        CREATE INDEX IF NOT EXISTS ix_bars_symbol_session_baseline ON bars_1m(source,symbol,session_date,baseline_bucket);
        CREATE TABLE IF NOT EXISTS historical_prices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL DEFAULT 'ssi', symbol TEXT NOT NULL,
            trading_date TEXT NOT NULL, timeframe TEXT NOT NULL DEFAULT '1d',
            open_price REAL, high_price REAL, low_price REAL, close_price REAL,
            volume REAL, value REAL, fetched_at TEXT NOT NULL,
            UNIQUE(source,symbol,timeframe,trading_date)
        );
        CREATE INDEX IF NOT EXISTS ix_historical_prices_symbol_date
            ON historical_prices(source,symbol,timeframe,trading_date);
        CREATE TABLE IF NOT EXISTS historical_backfill_state (
            source TEXT NOT NULL, symbol TEXT NOT NULL, requested_from TEXT NOT NULL,
            requested_to TEXT NOT NULL, status TEXT NOT NULL, pages_fetched INTEGER NOT NULL DEFAULT 0,
            rows_fetched INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
            PRIMARY KEY(source,symbol)
        );
        CREATE TABLE IF NOT EXISTS trade_ticks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL, symbol TEXT NOT NULL,
            source_timestamp TEXT, source_ts_vn TEXT,
            received_at_utc TEXT NOT NULL, received_at_vn TEXT NOT NULL,
            price REAL NOT NULL, quantity REAL NOT NULL, side TEXT,
            total_volume REAL, open_price REAL, high_price REAL, low_price REAL, average_price REAL,
            source_delay_seconds REAL, validation_status TEXT NOT NULL DEFAULT 'valid',
            payload_hash TEXT NOT NULL, UNIQUE(source,payload_hash)
        );
        CREATE INDEX IF NOT EXISTS ix_trade_ticks_symbol_time
            ON trade_ticks(source,symbol,received_at_vn);
        CREATE INDEX IF NOT EXISTS ix_trade_ticks_time
            ON trade_ticks(source,received_at_vn);
        CREATE TABLE IF NOT EXISTS trade_minute_symbol_agg (
            source TEXT NOT NULL, symbol TEXT NOT NULL, minute_vn TEXT NOT NULL,
            traded_value REAL NOT NULL DEFAULT 0, trade_count INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(source,symbol,minute_vn)
        );
        CREATE INDEX IF NOT EXISTS ix_trade_minute_agg_minute
            ON trade_minute_symbol_agg(source,minute_vn,symbol);
        CREATE TABLE IF NOT EXISTS trade_aggregate_sessions (
            source TEXT NOT NULL, session_date TEXT NOT NULL, active_from TEXT NOT NULL,
            PRIMARY KEY(source,session_date)
        );
        CREATE TABLE IF NOT EXISTS securities_catalog (
            source TEXT NOT NULL DEFAULT 'ssi', symbol TEXT NOT NULL,
            board TEXT, name_vi TEXT, name_en TEXT, stock_type TEXT,
            listed_shares REAL, first_trading_date TEXT, last_trading_date TEXT,
            updated_at TEXT NOT NULL, PRIMARY KEY(source,symbol)
        );
        CREATE INDEX IF NOT EXISTS ix_securities_catalog_name ON securities_catalog(source,name_vi);
        CREATE TABLE IF NOT EXISTS session_calendar (
            session_date TEXT NOT NULL, market TEXT NOT NULL, is_open INTEGER NOT NULL DEFAULT 1,
            note TEXT, PRIMARY KEY(session_date,market)
        );
        CREATE TABLE IF NOT EXISTS sessions (
            session_date TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'ssi', status TEXT NOT NULL,
            bar_count INTEGER NOT NULL DEFAULT 0, symbol_count INTEGER NOT NULL DEFAULT 0,
            expected_symbols INTEGER NOT NULL DEFAULT 0, coverage_ratio REAL NOT NULL DEFAULT 0,
            closed_at TEXT, ohlc_symbols INTEGER NOT NULL DEFAULT 0,
            ohlc_expected INTEGER NOT NULL DEFAULT 0, ohlc_synced_at TEXT,
            PRIMARY KEY(session_date,source)
        );
        CREATE TABLE IF NOT EXISTS about_stats (
            id INTEGER PRIMARY KEY CHECK(id=1), source TEXT NOT NULL,
            symbols_tracked INTEGER, sessions_collected INTEGER, orderbook_records INTEGER,
            last_session_coverage_pct REAL, last_session_date TEXT, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS session_coverage_bins (
            source TEXT NOT NULL, session_date TEXT NOT NULL, bin_index INTEGER NOT NULL,
            coverage_ratio REAL NOT NULL DEFAULT 0, bar_count INTEGER NOT NULL DEFAULT 0,
            snapshot_count INTEGER NOT NULL DEFAULT 0, expected_cells INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(source,session_date,bin_index)
        );
        CREATE TABLE IF NOT EXISTS session_quality (
            source TEXT NOT NULL, session_date TEXT NOT NULL, total_records INTEGER NOT NULL DEFAULT 0,
            valid_records INTEGER NOT NULL DEFAULT 0, invalid_records INTEGER NOT NULL DEFAULT 0,
            duplicate_records INTEGER NOT NULL DEFAULT 0, reason_counts TEXT NOT NULL DEFAULT '{}',
            ohlc_symbols INTEGER NOT NULL DEFAULT 0, ohlc_expected INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL, PRIMARY KEY(source,session_date)
        );
        CREATE TABLE IF NOT EXISTS collector_run_details (
            id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL, ended_at TEXT,
            status TEXT NOT NULL, messages_received INTEGER NOT NULL DEFAULT 0,
            rows_valid INTEGER NOT NULL DEFAULT 0, rows_invalid INTEGER NOT NULL DEFAULT 0,
            duplicate_messages INTEGER NOT NULL DEFAULT 0, reconnect_count INTEGER NOT NULL DEFAULT 0,
            queue_dropped INTEGER NOT NULL DEFAULT 0, last_message_at TEXT, last_error TEXT,
            worker_id TEXT, process_id INTEGER, heartbeat_at TEXT, connection_status TEXT,
            subscription_status TEXT, subscription_topics TEXT NOT NULL DEFAULT '[]',
            subscribed_boards TEXT NOT NULL DEFAULT '[]', subscription_ack_count INTEGER NOT NULL DEFAULT 0,
            subscription_error TEXT, quote_persistence_status TEXT,
            trade_subscription_status TEXT, trade_subscription_topics TEXT NOT NULL DEFAULT '[]',
            trade_persistence_status TEXT, last_persisted_at TEXT,
            trade_messages_received INTEGER NOT NULL DEFAULT 0, trade_messages_saved INTEGER NOT NULL DEFAULT 0,
            trade_messages_dropped INTEGER NOT NULL DEFAULT 0, trade_messages_filtered INTEGER NOT NULL DEFAULT 0,
            last_trade_received_at TEXT, last_trade_persisted_at TEXT,
            queue_depth INTEGER NOT NULL DEFAULT 0, trade_queue_depth INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS collector_worker_control (
            worker_id TEXT PRIMARY KEY, command TEXT NOT NULL, requested_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ingestion_errors (
            id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL,
            received_at_vn TEXT NOT NULL, symbol TEXT, reason TEXT NOT NULL,
            sanitized_payload TEXT
        );
        CREATE INDEX IF NOT EXISTS ix_ingestion_errors_time ON ingestion_errors(source,received_at_vn);
        CREATE TABLE IF NOT EXISTS system_alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, alert_type TEXT NOT NULL,
            severity TEXT NOT NULL, triggered_at TEXT NOT NULL, ended_at TEXT, status TEXT NOT NULL,
            threshold_value REAL, last_data_at TEXT, explanation TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS ix_system_alerts_status ON system_alerts(source,status,triggered_at);
        -- Single local profile: no account or user data is written to the repo.
        CREATE TABLE IF NOT EXISTS user_settings (
            profile_id TEXT PRIMARY KEY CHECK(profile_id='local'),
            standard_order_shares INTEGER NOT NULL DEFAULT 10000,
            order_value_million INTEGER NOT NULL DEFAULT 100,
            tolerance_bps INTEGER NOT NULL DEFAULT 30,
            order_side TEXT NOT NULL DEFAULT 'buy',
            favorable_spread_pctl REAL NOT NULL DEFAULT 25,
            stress_spread_pctl REAL NOT NULL DEFAULT 90,
            favorable_depth_pctl REAL NOT NULL DEFAULT 75,
            stress_depth_pctl REAL NOT NULL DEFAULT 10,
            quiet_start TEXT, quiet_end TEXT,
            notification_channel TEXT NOT NULL DEFAULT 'in_app',
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS watchlists (
            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS watchlist_items (
            watchlist_id INTEGER NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
            symbol TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL,
            PRIMARY KEY(watchlist_id,symbol)
        );
        CREATE INDEX IF NOT EXISTS ix_watchlist_items_order ON watchlist_items(watchlist_id,position,symbol);
        CREATE TABLE IF NOT EXISTS portfolio_positions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT NOT NULL,
            shares INTEGER NOT NULL CHECK(shares > 0 AND shares % 100 = 0),
            average_cost REAL NOT NULL CHECK(average_cost > 0),
            opened_on TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS ix_portfolio_positions_symbol ON portfolio_positions(symbol);
        """)
        db.execute("INSERT OR IGNORE INTO user_settings(profile_id,updated_at) VALUES('local',?)",
                   (datetime.now(config.TIMEZONE).isoformat(timespec='seconds'),))
        db.execute("""UPDATE user_settings SET favorable_spread_pctl=?,stress_spread_pctl=?,
                      favorable_depth_pctl=?,stress_depth_pctl=?""",
                   (config.FAVORABLE_SPREAD_PERCENTILE,config.STRESS_SPREAD_PERCENTILE,
                    config.FAVORABLE_DEPTH_PERCENTILE,config.STRESS_DEPTH_PERCENTILE))
        schema = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='observations'").fetchone()
        if schema and "'ssi'" not in (schema[0] or ""):
            db.execute("PRAGMA foreign_keys=OFF")
            columns = [row[1] for row in db.execute("PRAGMA table_info(observations)")]
            db.execute("""CREATE TABLE observations_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL,
                source_timestamp TEXT, received_at_utc TEXT NOT NULL, source_delay_seconds REAL,
                bid_price_1 REAL, bid_volume_1 REAL, bid_price_2 REAL, bid_volume_2 REAL,
                bid_price_3 REAL, bid_volume_3 REAL, ask_price_1 REAL, ask_volume_1 REAL,
                ask_price_2 REAL, ask_volume_2 REAL, ask_price_3 REAL, ask_volume_3 REAL,
                raw_payload TEXT NOT NULL, payload_hash TEXT NOT NULL,
                validation_status TEXT NOT NULL, validation_reason TEXT,
                source TEXT NOT NULL CHECK(source IN ('demo','live','ssi')),
                source_ts_vn TEXT, received_at_vn TEXT, market TEXT NOT NULL DEFAULT 'HOSE',
                session_phase TEXT NOT NULL DEFAULT 'UNKNOWN', flags TEXT NOT NULL DEFAULT '[]',
                ref_price REAL, ceiling_price REAL, floor_price REAL, last_price REAL,
                total_trading_value REAL, total_trading_volume REAL, UNIQUE(source,payload_hash))""")
            names = ",".join(columns)
            db.execute(f"INSERT INTO observations_new ({names}) SELECT {names} FROM observations")
            db.execute("DROP TABLE observations")
            db.execute("ALTER TABLE observations_new RENAME TO observations")
            db.execute("CREATE INDEX IF NOT EXISTS ix_observations_symbol_time ON observations(source,symbol,received_at_utc)")
            db.execute("CREATE INDEX IF NOT EXISTS ix_observations_received ON observations(source,received_at_utc)")
            db.execute("PRAGMA foreign_keys=ON")
        _backup_profile_before_inv_d_migration(db)
        _migrate_schema(db)
        # _refresh_bar filters by received_at_vn for each (source, symbol, minute).
        # The UTC-only indexes made every bar refresh scan the full observations table.
        db.execute("CREATE INDEX IF NOT EXISTS ix_observations_symbol_received_vn "
                   "ON observations(source,symbol,received_at_vn)")
    # Synthetic demo data is disabled; use SSI data only.


def migrate_datahub_summary_schema():
    """Explicit additive migration for compact session summaries used by the data hub."""
    with connect(timeout=15) as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS session_coverage_bins (
            source TEXT NOT NULL, session_date TEXT NOT NULL, bin_index INTEGER NOT NULL,
            coverage_ratio REAL NOT NULL DEFAULT 0, bar_count INTEGER NOT NULL DEFAULT 0,
            snapshot_count INTEGER NOT NULL DEFAULT 0, expected_cells INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(source,session_date,bin_index)
        );
        CREATE TABLE IF NOT EXISTS session_quality (
            source TEXT NOT NULL, session_date TEXT NOT NULL, total_records INTEGER NOT NULL DEFAULT 0,
            valid_records INTEGER NOT NULL DEFAULT 0, invalid_records INTEGER NOT NULL DEFAULT 0,
            duplicate_records INTEGER NOT NULL DEFAULT 0, reason_counts TEXT NOT NULL DEFAULT '{}',
            ohlc_symbols INTEGER NOT NULL DEFAULT 0, ohlc_expected INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL, PRIMARY KEY(source,session_date)
        );
        """)


def _migrate_schema(db):
    additions = {
        "observations": {
            "source_ts_vn": "TEXT", "received_at_vn": "TEXT", "source_delay_seconds": "REAL",
            "market": "TEXT NOT NULL DEFAULT 'HOSE'",
            "session_phase": "TEXT NOT NULL DEFAULT 'UNKNOWN'", "flags": "TEXT NOT NULL DEFAULT '[]'",
            "ref_price": "REAL", "ceiling_price": "REAL", "floor_price": "REAL",
            "last_price": "REAL", "total_trading_value": "REAL", "total_trading_volume": "REAL",
        },
        "metrics": {"spread_abs": "REAL", "spread_ticks": "REAL", "tick_size": "REAL"},
        "bars_1m": {"bid_depth_value": "REAL", "ask_depth_value": "REAL"},
        "alerts": {"bucket": "TEXT", "baseline_mode": "TEXT", "consecutive_bars": "INTEGER NOT NULL DEFAULT 1"},
        "collector_run_details": {
            "queue_dropped": "INTEGER NOT NULL DEFAULT 0", "worker_id": "TEXT",
            "process_id": "INTEGER", "heartbeat_at": "TEXT", "connection_status": "TEXT",
            "subscription_status": "TEXT", "subscription_topics": "TEXT NOT NULL DEFAULT '[]'",
            "subscribed_boards": "TEXT NOT NULL DEFAULT '[]'", "subscription_ack_count": "INTEGER NOT NULL DEFAULT 0",
            "subscription_error": "TEXT", "quote_persistence_status": "TEXT",
            "trade_subscription_status": "TEXT", "trade_subscription_topics": "TEXT NOT NULL DEFAULT '[]'",
            "trade_persistence_status": "TEXT", "last_persisted_at": "TEXT",
            "trade_messages_received": "INTEGER NOT NULL DEFAULT 0", "trade_messages_saved": "INTEGER NOT NULL DEFAULT 0",
            "trade_messages_dropped": "INTEGER NOT NULL DEFAULT 0", "trade_messages_filtered": "INTEGER NOT NULL DEFAULT 0",
            "last_trade_received_at": "TEXT", "last_trade_persisted_at": "TEXT",
            "queue_depth": "INTEGER NOT NULL DEFAULT 0", "trade_queue_depth": "INTEGER NOT NULL DEFAULT 0",
        },
        "user_settings": {"order_value_million": "INTEGER NOT NULL DEFAULT 100",
                          "tolerance_bps": "INTEGER NOT NULL DEFAULT 30", "order_side": "TEXT NOT NULL DEFAULT 'buy'"},
    }
    for table, fields in additions.items():
        existing = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
        for field, declaration in fields.items():
            if field not in existing:
                db.execute(f"ALTER TABLE {table} ADD COLUMN {field} {declaration}")


def _backup_profile_before_inv_d_migration(db):
    """Back up only the local profile before adding INV-D settings columns."""
    columns={row[1] for row in db.execute("PRAGMA table_info(user_settings)")}
    required={"order_value_million","tolerance_bps","order_side"}
    if not required-columns or not columns:return None
    row=db.execute("SELECT * FROM user_settings WHERE profile_id='local'").fetchone()
    lists=db.execute("SELECT id,name FROM watchlists ORDER BY id").fetchall()
    items=db.execute("SELECT watchlist_id,symbol,note FROM watchlist_items ORDER BY watchlist_id,position,symbol").fetchall()
    by_list={int(entry["id"]):[] for entry in lists}
    for item in items:by_list[int(item["watchlist_id"])].append({"symbol":item["symbol"],"note":item["note"]})
    payload={"format":"sli-local-profile-pre-inv-d-v1","settings":dict(row) if row else {},
             "watchlists":[{"name":entry["name"],"items":by_list[int(entry["id"])]} for entry in lists]}
    folder=config.DB_PATH.parent;folder.mkdir(parents=True,exist_ok=True)
    stamp=datetime.now(config.TIMEZONE).strftime("%Y%m%d-%H%M%S")
    target=folder/f"local-profile-before-inv-d-{stamp}.json"
    target.write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding="utf-8")
    return target


def migrate_inv_d_settings():
    """Apply the small additive INV-D profile migration without full DB bootstrap."""
    additions={"order_value_million":"INTEGER NOT NULL DEFAULT 100",
               "tolerance_bps":"INTEGER NOT NULL DEFAULT 30",
               "order_side":"TEXT NOT NULL DEFAULT 'buy'"}
    with connect(timeout=30) as db:
        exists=db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_settings'").fetchone()
        if not exists:return False
        columns={row[1] for row in db.execute("PRAGMA table_info(user_settings)")}
        missing={key:value for key,value in additions.items() if key not in columns}
        if not missing:return False
        _backup_profile_before_inv_d_migration(db)
        for field,declaration in missing.items():
            db.execute(f"ALTER TABLE user_settings ADD COLUMN {field} {declaration}")
    return True


def migrate_inv_c_positions():
    """Create the local positions table additively without full DB bootstrap."""
    with connect(timeout=30) as db:
        existed=db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='portfolio_positions'").fetchone()
        db.execute("""CREATE TABLE IF NOT EXISTS portfolio_positions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT NOT NULL,
            shares INTEGER NOT NULL CHECK(shares > 0 AND shares % 100 = 0),
            average_cost REAL NOT NULL CHECK(average_cost > 0),
            opened_on TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""")
        db.execute("CREATE INDEX IF NOT EXISTS ix_portfolio_positions_symbol ON portfolio_positions(symbol)")
    return not bool(existed)


def migrate_alert_evaluation_state():
    """Create the small alert freshness watermark without touching large data tables."""
    with connect(timeout=30) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS alert_evaluation_state (
            source TEXT NOT NULL, symbol TEXT NOT NULL, last_evaluated_minute TEXT NOT NULL,
            updated_at TEXT NOT NULL, PRIMARY KEY(source,symbol)
        )""")


def get_local_settings():
    with connect() as db:
        row=db.execute("SELECT * FROM user_settings WHERE profile_id='local'").fetchone()
    return dict(row) if row else {}


def update_local_settings(values):
    allowed={"standard_order_shares","order_value_million","tolerance_bps","order_side","quiet_start","quiet_end","notification_channel"}
    updates={key:value for key,value in values.items() if key in allowed}
    if not updates:return get_local_settings()
    updates["updated_at"]=datetime.now(config.TIMEZONE).isoformat(timespec='seconds')
    fields=",".join(f"{key}=?" for key in updates)
    with connect() as db:
        db.execute(f"UPDATE user_settings SET {fields} WHERE profile_id='local'",list(updates.values()))
        row=db.execute("SELECT * FROM user_settings WHERE profile_id='local'").fetchone()
    return dict(row) if row else {}


def fetch_local_watchlists():
    with connect() as db:
        lists=db.execute("SELECT id,name,created_at,updated_at FROM watchlists ORDER BY id").fetchall()
        items=db.execute("SELECT watchlist_id,symbol,position,note,added_at FROM watchlist_items ORDER BY watchlist_id,position,symbol").fetchall()
    grouped={int(row["id"]):[] for row in lists}
    for row in items:grouped[int(row["watchlist_id"])].append(dict(row))
    return [{**dict(row),"items":grouped[int(row["id"])],"item_count":len(grouped[int(row["id"])])} for row in lists]


def fetch_deepest_saved_symbols(source="ssi", limit=10):
    """Return symbols with deepest latest valid saved SSI 1-minute bars (starter data only)."""
    limit=max(1,min(int(limit),10))
    with connect() as db:
        rows=db.execute("""WITH latest AS (
            SELECT symbol,MAX(minute_vn) AS minute_vn FROM bars_1m
            WHERE source=? AND coverage_status='ok' GROUP BY symbol
        )
        SELECT b.symbol,COALESCE(b.bid_depth_value,0)+COALESCE(b.ask_depth_value,0) AS depth_value
        FROM latest l JOIN bars_1m b ON b.source=? AND b.symbol=l.symbol AND b.minute_vn=l.minute_vn
        JOIN securities_catalog c ON c.source=b.source AND c.symbol=b.symbol
        WHERE c.stock_type='stock' AND (b.bid_depth_value IS NOT NULL OR b.ask_depth_value IS NOT NULL)
        ORDER BY depth_value DESC,b.symbol LIMIT ?""",(source,source,limit)).fetchall()
    return [dict(row) for row in rows]


def create_local_watchlist(name):
    now=datetime.now(config.TIMEZONE).isoformat(timespec='seconds')
    with connect() as db:
        cursor=db.execute("INSERT INTO watchlists(name,created_at,updated_at) VALUES(?,?,?)",(name,now,now))
        return int(cursor.lastrowid)


def rename_local_watchlist(watchlist_id,name):
    with connect() as db:
        cursor=db.execute("UPDATE watchlists SET name=?,updated_at=? WHERE id=?",
                          (name,datetime.now(config.TIMEZONE).isoformat(timespec='seconds'),watchlist_id))
        return cursor.rowcount>0


def delete_local_watchlist(watchlist_id):
    with connect() as db:
        cursor=db.execute("DELETE FROM watchlists WHERE id=?",(watchlist_id,))
        return cursor.rowcount>0


def add_local_watchlist_item(watchlist_id,symbol,note=''):
    now=datetime.now(config.TIMEZONE).isoformat(timespec='seconds')
    with connect() as db:
        count=db.execute("SELECT COUNT(*) FROM watchlist_items WHERE watchlist_id=?",(watchlist_id,)).fetchone()[0]
        if count>=50:raise ValueError("Mỗi danh sách tối đa 50 mã cổ phiếu.")
        position=db.execute("SELECT COALESCE(MAX(position),-1)+1 FROM watchlist_items WHERE watchlist_id=?",(watchlist_id,)).fetchone()[0]
        db.execute("INSERT INTO watchlist_items(watchlist_id,symbol,position,note,added_at) VALUES(?,?,?,?,?)",
                   (watchlist_id,symbol,position,note,now))
        db.execute("UPDATE watchlists SET updated_at=? WHERE id=?",(now,watchlist_id))


def remove_local_watchlist_item(watchlist_id,symbol):
    with connect() as db:
        cursor=db.execute("DELETE FROM watchlist_items WHERE watchlist_id=? AND symbol=?",(watchlist_id,symbol.upper()))
        return cursor.rowcount>0


def update_local_watchlist_item_note(watchlist_id,symbol,note):
    with connect() as db:
        cursor=db.execute("UPDATE watchlist_items SET note=? WHERE watchlist_id=? AND symbol=?",
                          (note,watchlist_id,symbol.upper()))
        return cursor.rowcount>0


def reorder_local_watchlist(watchlist_id,symbols):
    now=datetime.now(config.TIMEZONE).isoformat(timespec='seconds')
    with connect() as db:
        current={row[0] for row in db.execute("SELECT symbol FROM watchlist_items WHERE watchlist_id=?",(watchlist_id,))}
        if set(symbols)!=current or len(symbols)!=len(current):raise ValueError("Thứ tự phải chứa đúng các mã đang có trong danh sách.")
        db.executemany("UPDATE watchlist_items SET position=? WHERE watchlist_id=? AND symbol=?",
                       [(index,watchlist_id,symbol) for index,symbol in enumerate(symbols)])
        db.execute("UPDATE watchlists SET updated_at=? WHERE id=?",(now,watchlist_id))


def fetch_local_positions():
    with connect() as db:
        rows=db.execute("SELECT * FROM portfolio_positions ORDER BY symbol,opened_on,id").fetchall()
    return [dict(row) for row in rows]


def add_local_position(symbol,shares,average_cost,opened_on,note=""):
    now=datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    with connect() as db:
        cursor=db.execute("""INSERT INTO portfolio_positions
            (symbol,shares,average_cost,opened_on,note,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?)""",(symbol.upper(),int(shares),float(average_cost),opened_on,note,now,now))
        return int(cursor.lastrowid)


def update_local_position(position_id,symbol,shares,average_cost,opened_on,note=""):
    now=datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    with connect() as db:
        cursor=db.execute("""UPDATE portfolio_positions SET symbol=?,shares=?,average_cost=?,
            opened_on=?,note=?,updated_at=? WHERE id=?""",
            (symbol.upper(),int(shares),float(average_cost),opened_on,note,now,int(position_id)))
        return cursor.rowcount>0


def delete_local_position(position_id):
    with connect() as db:
        cursor=db.execute("DELETE FROM portfolio_positions WHERE id=?",(int(position_id),))
        return cursor.rowcount>0


def replace_local_profile(settings,watchlists,positions=None):
    now=datetime.now(config.TIMEZONE).isoformat(timespec='seconds')
    with connect() as db:
        db.execute("SAVEPOINT import_local_profile")
        try:
            allowed={"standard_order_shares","order_value_million","tolerance_bps","order_side","quiet_start","quiet_end","notification_channel"}
            clean={key:value for key,value in settings.items() if key in allowed}
            if clean:
                assignments=",".join(f"{key}=?" for key in clean)
                db.execute(f"UPDATE user_settings SET {assignments},updated_at=? WHERE profile_id='local'",[*clean.values(),now])
            db.execute("DELETE FROM watchlists")
            for item in watchlists:
                cursor=db.execute("INSERT INTO watchlists(name,created_at,updated_at) VALUES(?,?,?)",(item["name"],now,now))
                list_id=cursor.lastrowid
                for position,entry in enumerate(item["items"]):
                    db.execute("INSERT INTO watchlist_items(watchlist_id,symbol,position,note,added_at) VALUES(?,?,?,?,?)",
                               (list_id,entry["symbol"],position,entry.get("note",''),now))
            if positions is not None:
                db.execute("DELETE FROM portfolio_positions")
                for position in positions:
                    db.execute("""INSERT INTO portfolio_positions
                        (symbol,shares,average_cost,opened_on,note,created_at,updated_at)
                        VALUES(?,?,?,?,?,?,?)""",(position["symbol"],position["shares"],position["average_cost"],
                        position["opened_on"],position.get("note", ""),now,now))
            db.execute("RELEASE SAVEPOINT import_local_profile")
        except Exception:
            db.execute("ROLLBACK TO SAVEPOINT import_local_profile")
            db.execute("RELEASE SAVEPOINT import_local_profile")
            raise


def backup_local_profile_json():
    """Save only the local user profile before an import replaces it."""
    import json
    from pathlib import Path
    settings=get_local_settings()
    allowed={"standard_order_shares","order_value_million","tolerance_bps","order_side","quiet_start","quiet_end","notification_channel"}
    payload={"format":"sli-local-profile-v1","settings":{key:settings[key] for key in allowed},
             "watchlists":[{"name":row["name"],"items":[{"symbol":item["symbol"],"note":item["note"]} for item in row["items"]]}
                           for row in fetch_local_watchlists()],
             "positions":[{key:row[key] for key in ("symbol","shares","average_cost","opened_on","note")}
                           for row in fetch_local_positions()]}
    folder=Path(config.DB_PATH).parent
    folder.mkdir(parents=True,exist_ok=True)
    stamp=datetime.now(config.TIMEZONE).strftime("%Y%m%d-%H%M%S")
    target=folder/f"local-profile-backup-{stamp}.json"
    target.write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding="utf-8")
    return target.name


def _insert(db, observation, source, refresh_bar=True, metrics=None):
    # Batch callers can pass the already calculated metrics so the hot writer
    # does not calculate the same observation twice.
    metrics = metrics if metrics is not None else calculate_metrics(observation)
    raw = sanitize_payload(observation.get("raw_payload") or {})
    received_vn = observation.get("received_at_vn") or _to_vietnam_time(observation.get("received_at_utc"))
    event_time = (observation.get("source_ts_vn") or observation.get("source_timestamp")
                  or observation.get("received_at_utc") or received_vn)
    book_state = {field: observation.get(field) for field in OBS_FIELDS}
    # Same book state at a later source event is a new observation; only a repeated
    # payload at the same event time is treated as a duplicate.
    digest = payload_hash({"symbol": observation["symbol"], "market": observation.get("market", "HOSE"),
                           "event_time": event_time, "book": book_state})
    # Keep only invalid payloads and a deterministic ~1% valid sample for audit.
    raw_text = json.dumps(raw, ensure_ascii=False, separators=(",", ":"))
    keep_raw = observation.get("validation_status") != "valid" or int(digest[:4], 16) < 656
    stored_raw = raw_text if keep_raw else "{}"
    columns = [
        "symbol", "source_timestamp", "source_ts_vn", "source_delay_seconds", "received_at_utc", "received_at_vn",
        "market", "session_phase", "flags", "ref_price", "ceiling_price", "floor_price",
        "last_price", "total_trading_value", "total_trading_volume", *OBS_FIELDS,
        "raw_payload", "payload_hash", "validation_status", "validation_reason", "source",
    ]
    values = [
        observation["symbol"], observation.get("source_timestamp"), observation.get("source_ts_vn"),
        observation.get("source_delay_seconds"), observation.get("received_at_utc"), received_vn,
        observation.get("market", "HOSE"), observation.get("session_phase", "UNKNOWN"),
        json.dumps(observation.get("flags", [])), observation.get("ref_price"),
        observation.get("ceiling_price"), observation.get("floor_price"), observation.get("last_price"),
        observation.get("total_trading_value"), observation.get("total_trading_volume"),
        *[observation.get(field) for field in OBS_FIELDS], stored_raw, digest,
        observation.get("validation_status", "valid"),
        observation.get("validation_reason"), source,
    ]
    cursor = db.execute(
        f"INSERT OR IGNORE INTO observations ({','.join(columns)}) VALUES ({','.join('?' for _ in columns)})",
        values,
    )
    if cursor.rowcount == 0:
        return None
    observation_id = cursor.lastrowid
    db.execute(
        f"INSERT INTO metrics (observation_id,{','.join(METRIC_FIELDS)}) VALUES ({','.join('?' for _ in range(len(METRIC_FIELDS)+1))})",
        [observation_id, *[metrics.get(field) for field in METRIC_FIELDS]],
    )
    if refresh_bar:
        _refresh_bar(db, observation, source, metrics, observation_id)
    return observation_id


def _to_vietnam_time(value):
    if not value:
        return None
    try:
        stamp = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return stamp.astimezone(config.TIMEZONE).isoformat(timespec="milliseconds")
    except ValueError:
        return None


def insert_observation(observation, source="live"):
    with connect() as db:
        observation_id = _insert(db, observation, source)
        return {"inserted": observation_id is not None, "duplicate": observation_id is None, "id": observation_id}


def _refresh_bar(db, observation, source, metrics, observation_id, evaluate_alerts=True,
                 alert_threshold_cache=None):
    received = observation.get("received_at_vn") or observation.get("received_at_utc")
    try:
        stamp = datetime.fromisoformat(received.replace("Z", "+00:00"))
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=config.TIMEZONE)
        stamp = stamp.astimezone(config.TIMEZONE)
    except (AttributeError, ValueError):
        return
    # Bars are grouped by the receive minute, so classify them against that same
    # timestamp and the exchange schedule. Persisted phase labels can come from
    # an older collector process and must not truncate otherwise valid sessions.
    phase = market_rules.session_phase(stamp, observation.get("market", "HOSE"))
    if phase not in {"CONTINUOUS_AM", "CONTINUOUS_PM"}:
        return
    if not is_session_open(stamp.date().isoformat(), observation.get("market", "HOSE"), db):
        return
    minute = stamp.replace(second=0, microsecond=0).isoformat(timespec="minutes")
    rows = db.execute("""
        SELECT o.flags, o.validation_status, m.spread_bps, m.spread_ticks,
               m.bid_depth_qty, m.ask_depth_qty, m.bid_depth_value, m.ask_depth_value,
               m.total_depth_value, m.queue_imbalance
        FROM observations o JOIN metrics m ON m.observation_id=o.id
        WHERE o.source=? AND o.symbol=? AND o.received_at_vn>=? AND o.received_at_vn<?
    """, (source, observation["symbol"], minute,
          (stamp.replace(second=0, microsecond=0) + timedelta(minutes=1)).isoformat(timespec="minutes"))).fetchall()
    eligible = []
    for row in rows:
        flags = set(json.loads(row["flags"] or "[]"))
        if row["validation_status"] == "valid" and not flags.intersection({"one_sided_limit", "auction_phase", "off_tick", "crossed_book", "late_message", "future_source_timestamp", "invalid_source_timestamp"}):
            eligible.append(row)
    if not eligible:
        return
    def med(field):
        values = [row[field] for row in eligible if row[field] is not None]
        return quantile(values, 50) if values else None
    bucket = market_rules.baseline_bucket(stamp, observation.get("market", "HOSE"))
    db.execute("""
        INSERT INTO bars_1m (source,symbol,minute_vn,session_date,market,session_phase,
          baseline_bucket,spread_bps,spread_ticks,bid_depth_qty,ask_depth_qty,bid_depth_value,ask_depth_value,
          total_depth_value,queue_imbalance,n_snapshots,coverage_status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(source,symbol,minute_vn) DO UPDATE SET
          session_date=excluded.session_date,market=excluded.market,
          session_phase=excluded.session_phase,baseline_bucket=excluded.baseline_bucket,
          spread_bps=excluded.spread_bps,spread_ticks=excluded.spread_ticks,
          bid_depth_qty=excluded.bid_depth_qty,ask_depth_qty=excluded.ask_depth_qty,
          bid_depth_value=excluded.bid_depth_value,ask_depth_value=excluded.ask_depth_value,
          total_depth_value=excluded.total_depth_value,queue_imbalance=excluded.queue_imbalance,
          n_snapshots=excluded.n_snapshots,coverage_status=excluded.coverage_status
    """, (source, observation["symbol"], minute, stamp.date().isoformat(),
          observation.get("market", "HOSE"), phase, bucket, med("spread_bps"), med("spread_ticks"),
          med("bid_depth_qty"), med("ask_depth_qty"), med("bid_depth_value"), med("ask_depth_value"),
          med("total_depth_value"), med("queue_imbalance"), len(eligible),
          "ok" if len(eligible) >= config.MIN_BAR_SNAPSHOTS else "sparse"))
    bar = db.execute("SELECT * FROM bars_1m WHERE source=? AND symbol=? AND minute_vn=?",
                     (source, observation["symbol"], minute)).fetchone()
    if evaluate_alerts:
        _evaluate_bar_alerts(db, bar, observation_id, alert_threshold_cache)
        evaluated_at = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
        db.execute("""INSERT INTO alert_evaluation_state(source,symbol,last_evaluated_minute,updated_at)
            VALUES(?,?,?,?) ON CONFLICT(source,symbol) DO UPDATE SET
            last_evaluated_minute=MAX(alert_evaluation_state.last_evaluated_minute,excluded.last_evaluated_minute),
            updated_at=excluded.updated_at""", (source, observation["symbol"], minute, evaluated_at))


def _baseline_bars(db, bar):
    prior_sessions = [row[0] for row in db.execute(
        "SELECT DISTINCT session_date FROM bars_1m WHERE source=? AND symbol=? AND session_date<? ORDER BY session_date DESC LIMIT ?",
        (bar["source"], bar["symbol"], bar["session_date"], config.BASELINE_SESSIONS),
    ).fetchall()]
    if not prior_sessions:
        return [], "insufficient"
    placeholders = ",".join("?" for _ in prior_sessions)
    args = [bar["source"], bar["symbol"], *prior_sessions]
    bucket_rows = db.execute(f"SELECT * FROM bars_1m WHERE source=? AND symbol=? AND market=? AND coverage_status='ok' AND session_date IN ({placeholders}) AND baseline_bucket=? AND spread_bps IS NOT NULL AND total_depth_value IS NOT NULL ORDER BY minute_vn",
                             (bar["source"],bar["symbol"],bar["market"],*prior_sessions,bar["baseline_bucket"])).fetchall() if bar["baseline_bucket"] else []

    def qualifies(rows):
        sessions_used=len({row["session_date"] for row in rows})
        return sessions_used >= config.MIN_BASELINE_SESSIONS and len(rows) >= config.BASELINE_MIN_BARS

    if qualifies(bucket_rows):
        return bucket_rows, "same_phase"
    pooled_rows=db.execute(f"SELECT * FROM bars_1m WHERE source=? AND symbol=? AND market=? AND coverage_status='ok' AND session_date IN ({placeholders}) AND baseline_bucket IS NOT NULL AND spread_bps IS NOT NULL AND total_depth_value IS NOT NULL ORDER BY minute_vn",
                           (bar["source"],bar["symbol"],bar["market"],*prior_sessions)).fetchall()
    if qualifies(pooled_rows):
        return pooled_rows, "pooled"
    return [], "insufficient"


def _evaluate_bar_alerts(db, bar, observation_id, threshold_cache=None):
    if bar["coverage_status"] != "ok" or bar["baseline_bucket"] is None:
        return
    cache_key = (bar["source"], bar["symbol"], bar["market"], bar["session_date"], bar["baseline_bucket"])
    if threshold_cache is not None and cache_key in threshold_cache:
        cached = threshold_cache[cache_key]
        if cached is None:
            return
        spread_limit, depth_limit, imbalance_limit, mode, baseline_count = cached
    else:
        baseline, mode = _baseline_bars(db, bar)
        if not baseline:
            if threshold_cache is not None:
                threshold_cache[cache_key] = None
            return
        spread_values = [r["spread_bps"] for r in baseline if r["spread_bps"] is not None]
        depth_values = [r["total_depth_value"] for r in baseline if r["total_depth_value"] is not None]
        imbalance_values = [abs(r["queue_imbalance"]) for r in baseline if r["queue_imbalance"] is not None]
        spread_limit = quantile(spread_values, config.SPREAD_PERCENTILE)
        depth_limit = quantile(depth_values, config.DEPTH_PERCENTILE)
        imbalance_limit = quantile(imbalance_values, config.ALERT_IMBALANCE_PERCENTILE)
        baseline_count = len(baseline)
        if threshold_cache is not None:
            threshold_cache[cache_key] = (spread_limit, depth_limit, imbalance_limit, mode, baseline_count)
    k = max(1, config.ALERT_CONSECUTIVE_BARS)
    recent = db.execute("SELECT * FROM bars_1m WHERE source=? AND symbol=? AND baseline_bucket=? AND minute_vn<=? ORDER BY minute_vn DESC LIMIT ?",
                        (bar["source"], bar["symbol"], bar["baseline_bucket"], bar["minute_vn"], k)).fetchall()
    recent = list(reversed(recent))
    spread_hit = spread_limit is not None and len(recent) == k and all(r["spread_bps"] is not None and r["spread_bps"] >= spread_limit for r in recent)
    depth_hit = depth_limit is not None and len(recent) == k and all(r["total_depth_value"] is not None and r["total_depth_value"] <= depth_limit for r in recent)
    imb_hit = imbalance_limit is not None and imbalance_limit > 0 and len(recent) == k and all(r["queue_imbalance"] is not None and abs(r["queue_imbalance"]) >= imbalance_limit for r in recent)
    triggers = []
    if spread_hit:
        triggers.append(("spread_widening", "medium", bar["spread_bps"], spread_limit, "Spread bar chạm hoặc vượt P90 baseline cùng mã/sàn/pha trong ba bar hợp lệ liên tiếp."))
    if depth_hit:
        triggers.append(("depth_drop", "medium", bar["total_depth_value"], depth_limit, "Depth top 3 chạm hoặc thấp hơn P10 baseline cùng mã/sàn/pha trong ba bar hợp lệ liên tiếp."))
    if spread_hit and depth_hit:
        triggers.append(("combined_liquidity_stress", "high", None, None, "Spread rộng và độ sâu mỏng đồng thời."))
    if imb_hit:
        triggers.append(("strong_queue_imbalance", "medium", bar["queue_imbalance"], imbalance_limit, f"Mất cân bằng khối lượng chờ tuyệt đối đạt P{config.ALERT_IMBALANCE_PERCENTILE:g} baseline của cùng mã/sàn/pha trong {k} bar liên tiếp; không phải dự báo giá."))
    now = datetime.fromisoformat(bar["minute_vn"])
    cooldown_since = (now - timedelta(minutes=config.ALERT_COOLDOWN_MIN)).isoformat(timespec="minutes")
    for alert_type, severity, value, threshold, explanation in triggers:
        exists = db.execute("SELECT 1 FROM alerts WHERE source=? AND symbol=? AND alert_type=? AND triggered_at>=? LIMIT 1",
                            (bar["source"], bar["symbol"], alert_type, cooldown_since)).fetchone()
        if exists:
            continue
        # A durable bar-spool item may be replayed after the primary DB commit
        # but before its spool acknowledgement. Ignore the alert uniqueness
        # conflict so the idempotent bar upsert can finish and the spool row
        # can be safely acknowledged.
        db.execute("""INSERT OR IGNORE INTO alerts (observation_id,symbol,alert_type,severity,metric_value,threshold_value,
            baseline_window,triggered_at,status,explanation,source,bucket,baseline_mode,consecutive_bars)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (observation_id, bar["symbol"], alert_type, severity, value, threshold, baseline_count,
             bar["minute_vn"], "active", explanation, bar["source"], bar["baseline_bucket"], mode, k))
    if len(recent) == k:
        safe = {
            "spread_widening": spread_limit is not None and all(r["spread_bps"] is not None and r["spread_bps"] <= spread_limit for r in recent),
            "depth_drop": depth_limit is not None and all(r["total_depth_value"] is not None and r["total_depth_value"] >= depth_limit for r in recent),
            "strong_queue_imbalance": imbalance_limit is not None and all(r["queue_imbalance"] is not None and abs(r["queue_imbalance"]) < imbalance_limit for r in recent),
        }
        safe["combined_liquidity_stress"] = safe["spread_widening"] and safe["depth_drop"]
        for alert_type, is_safe in safe.items():
            if is_safe and alert_type not in {trigger[0] for trigger in triggers}:
                db.execute("UPDATE alerts SET status='resolved' WHERE source=? AND symbol=? AND alert_type=? AND status='active'",
                           (bar["source"], bar["symbol"], alert_type))


def seed_demo_if_empty():
    with connect() as db:
        if db.execute("SELECT COUNT(*) FROM observations WHERE source='demo'").fetchone()[0]:
            return
        bases = {"FPT": 128000.0, "HPG": 27500.0, "VPB": 20500.0}
        now = datetime.now(timezone.utc)
        for symbol, base in bases.items():
            for index in range(120):
                drift = math.sin(index / 8) * base * 0.001
                bid1 = round(base + drift - (index % 4) * 10, 2)
                spread = max(10.0, base * (0.0004 + (index % 7) * 0.00003))
                ask1 = round(bid1 + spread, 2)
                bid_vols = [800 + (index * 37) % 1400, 1200 + (index * 29) % 1800, 1600 + (index * 19) % 2200]
                ask_vols = [700 + (index * 31) % 1500, 1100 + (index * 23) % 1900, 1500 + (index * 17) % 2300]
                received = (now - timedelta(minutes=119-index)).isoformat()
                raw = {
                    "symbol": symbol, "demo_sample": index,
                    "bidPrice1": bid1, "bidVol1": bid_vols[0],
                    "bidPrice2": round(bid1 - spread * 0.5, 2), "bidVol2": bid_vols[1],
                    "bidPrice3": round(bid1 - spread, 2), "bidVol3": bid_vols[2],
                    "askPrice1": ask1, "askVol1": ask_vols[0],
                    "askPrice2": round(ask1 + spread * 0.5, 2), "askVol2": ask_vols[1],
                    "askPrice3": round(ask1 + spread, 2), "askVol3": ask_vols[2],
                }
                observation = {
                    "symbol": symbol, "source_timestamp": None,
                    "received_at_utc": received, "validation_status": "valid",
                    "validation_reason": None, "raw_payload": raw,
                }
                for level in range(1, 4):
                    observation[f"bid_price_{level}"] = raw[f"bidPrice{level}"]
                    observation[f"bid_volume_{level}"] = raw[f"bidVol{level}"]
                    observation[f"ask_price_{level}"] = raw[f"askPrice{level}"]
                    observation[f"ask_volume_{level}"] = raw[f"askVol{level}"]
                _insert(db, observation, "demo")


def fetch_observations(source, symbol=None, limit=500, start_at=None, end_at=None, phase=None):
    limit = max(1, min(int(limit), 5000))
    query = """
        SELECT o.*, m.mid_price, m.spread_abs, m.spread_bps, m.spread_ticks, m.tick_size,
               m.bid_depth_qty, m.ask_depth_qty,
               m.total_depth_qty, m.bid_depth_value, m.ask_depth_value,
               m.total_depth_value, m.queue_imbalance, m.value_imbalance,
               m.depth_levels_used, m.calculated_at
        FROM observations o JOIN metrics m ON m.observation_id=o.id WHERE o.source=?
    """
    args = [source]
    if symbol:
        query += " AND o.symbol=?"
        args.append(symbol.upper())
    if start_at:
        query += " AND datetime(COALESCE(o.received_at_vn,o.received_at_utc))>=datetime(?)"
        args.append(start_at)
    if end_at:
        query += " AND datetime(COALESCE(o.received_at_vn,o.received_at_utc))<=datetime(?)"
        args.append(end_at)
    if phase:
        query += " AND o.session_phase=?"
        args.append(phase.upper())
    query += " ORDER BY o.received_at_utc DESC LIMIT ?"
    args.append(limit)
    with connect() as db:
        rows = db.execute(query, args).fetchall()
    return [dict(row) for row in rows]



def _observation_utc_bound(value):
    """Normalize an API timestamp to the UTC format used by the observation index."""
    if not value:
        return None
    stamp = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=config.TIMEZONE)
    return stamp.astimezone(timezone.utc).isoformat(timespec="seconds")


def fetch_recent_observations_by_symbol(source, limit=240, start_at=None, end_at=None, phase=None):
    """Fetch bounded observations through the source/symbol/time index."""
    limit = max(1, min(int(limit), 5000))
    start_utc = _observation_utc_bound(start_at)
    end_utc = _observation_utc_bound(end_at)
    time_clauses = []
    time_args = []
    if start_utc:
        time_clauses.append("o2.received_at_utc>=?")
        time_args.append(start_utc)
    if end_utc:
        time_clauses.append("o2.received_at_utc<=?")
        time_args.append(end_utc)
    if phase:
        time_clauses.append("o2.session_phase=?")
        time_args.append(phase.upper())
    subquery_filter = (" AND " + " AND ".join(time_clauses)) if time_clauses else ""
    select_columns = """o.id,o.symbol,o.received_at_utc,o.received_at_vn,o.source_ts_vn,
      o.market,o.session_phase,o.validation_status,o.validation_reason,o.last_price,
      o.bid_price_1,o.bid_volume_1,o.ask_price_1,o.ask_volume_1,
      m.mid_price,m.spread_bps,m.spread_ticks,m.bid_depth_qty,m.ask_depth_qty,
      m.bid_depth_value,m.ask_depth_value,m.total_depth_value,m.queue_imbalance"""

    with connect() as db:
        catalog = db.execute(
            "SELECT symbol FROM securities_catalog WHERE source=? ORDER BY symbol", (source,)
        ).fetchall()
        grouped = {}
        if limit == 1 and catalog:
            # One indexed latest-row lookup per catalog ticker; never scan each
            # ticker's full multi-year history to answer the dashboard KPI.
            sql = f"""SELECT {select_columns}
              FROM securities_catalog c
              JOIN observations o ON o.id=(
                SELECT o2.id FROM observations o2 INDEXED BY ix_observations_symbol_time
                WHERE o2.source=? AND o2.symbol=c.symbol{subquery_filter}
                ORDER BY o2.received_at_utc DESC,o2.id DESC LIMIT 1
              )
              JOIN metrics m ON m.observation_id=o.id
              WHERE c.source=? ORDER BY c.symbol"""
            rows = db.execute(sql, [source, *time_args, source]).fetchall()
            for row in rows:
                grouped.setdefault(row["symbol"], []).append(dict(row))
            return grouped

        symbols = [row["symbol"] for row in catalog]
        if not symbols:
            symbols = [row[0] for row in db.execute(
                "SELECT DISTINCT symbol FROM observations WHERE source=? ORDER BY symbol", (source,)
            )]
        for ticker in symbols:
            clauses = ["o.source=?", "o.symbol=?"]
            args = [source, ticker]
            if start_utc:
                clauses.append("o.received_at_utc>=?")
                args.append(start_utc)
            if end_utc:
                clauses.append("o.received_at_utc<=?")
                args.append(end_utc)
            if phase:
                clauses.append("o.session_phase=?")
                args.append(phase.upper())
            args.append(limit)
            sql = f"""SELECT {select_columns}
              FROM observations o JOIN metrics m ON m.observation_id=o.id
              WHERE {" AND ".join(clauses)}
              ORDER BY o.received_at_utc DESC,o.id DESC LIMIT ?"""
            rows = db.execute(sql, args).fetchall()
            if rows:
                grouped[ticker] = [dict(row) for row in reversed(rows)]
    return grouped

def fetch_recent_bars_by_symbol(source, limit=500, start_at=None, end_at=None, bucket=None):
    """Fetch a bounded recent bar window per symbol in one query."""
    limit=max(1,min(int(limit),10000))
    where=["source=?"]; args=[source]
    if start_at: where.append("datetime(minute_vn)>=datetime(?)"); args.append(start_at)
    if end_at: where.append("datetime(minute_vn)<=datetime(?)"); args.append(end_at)
    if bucket: where.append("baseline_bucket=?"); args.append(bucket.upper())
    args.append(limit)
    sql=f"""WITH ranked AS (SELECT *,ROW_NUMBER() OVER(PARTITION BY symbol ORDER BY minute_vn DESC) rn
      FROM bars_1m WHERE {' AND '.join(where)}) SELECT * FROM ranked WHERE rn<=? ORDER BY symbol,minute_vn"""
    with connect() as db: rows=db.execute(sql,args).fetchall()
    grouped={}
    for row in rows: grouped.setdefault(row['symbol'],[]).append(dict(row))
    return grouped

def fetch_detail_default_symbol(source="ssi"):
    """Choose the catalogued common stock with the broadest saved minute-bar coverage."""
    with connect() as db:
        rows=db.execute("""SELECT b.symbol,COUNT(*) AS n,c.stock_type
          FROM bars_1m b JOIN securities_catalog c ON c.source='ssi' AND c.symbol=b.symbol
          WHERE b.source=? GROUP BY b.symbol,c.stock_type ORDER BY n DESC,b.symbol ASC""",(source,)).fetchall()
    from .ranking import is_rankable_stock
    return next((row["symbol"] for row in rows if is_rankable_stock(row["symbol"],row["stock_type"])),None)


def count_historical_symbols(source='ssi'):
    return _count_historical_symbols_cached(source, int(datetime.now(config.TIMEZONE).timestamp() // 300))


def fetch_about_stats():
    """Read the precomputed project metrics only; never scan source tables here."""
    empty = {"symbols_tracked": None, "sessions_collected": None, "orderbook_records": None,
             "last_session_coverage_pct": None, "last_session_date": None, "updated_at": None}
    try:
        with read_only_scope():
            with connect(timeout=2) as db:
                row = db.execute("SELECT symbols_tracked,sessions_collected,orderbook_records,"
                                 "last_session_coverage_pct,last_session_date,updated_at "
                                 "FROM about_stats WHERE id=1").fetchone()
        if row is None:
            return empty
        return dict(row)
    except sqlite3.Error:
        return empty


def refresh_about_stats(source="ssi"):
    """Refresh the small about-page snapshot from indexed/summary tables after close."""
    now = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    with connect(timeout=30) as db:
        db.execute("CREATE TABLE IF NOT EXISTS about_stats (id INTEGER PRIMARY KEY CHECK(id=1), source TEXT NOT NULL, "
                   "symbols_tracked INTEGER, sessions_collected INTEGER, orderbook_records INTEGER, "
                   "last_session_coverage_pct REAL, last_session_date TEXT, updated_at TEXT NOT NULL)")
        symbols = int(db.execute("SELECT COUNT(*) FROM securities_catalog WHERE source=? AND lower(trim(stock_type))='stock'", (source,)).fetchone()[0] or 0)
        sessions = int(db.execute("SELECT COUNT(*) FROM sessions WHERE source=? AND bar_count>0", (source,)).fetchone()[0] or 0)
        orderbooks = int(db.execute("SELECT COUNT(*) FROM observations WHERE source=?", (source,)).fetchone()[0] or 0)
        latest = db.execute("SELECT session_date,coverage_ratio FROM sessions WHERE source=? AND bar_count>0 ORDER BY session_date DESC LIMIT 1", (source,)).fetchone()
        day = str(latest["session_date"]) if latest else None
        coverage = round(float(latest["coverage_ratio"] or 0) * 100, 2) if latest else None
        db.execute("INSERT INTO about_stats(id,source,symbols_tracked,sessions_collected,orderbook_records,"
                    "last_session_coverage_pct,last_session_date,updated_at) VALUES(1,?,?,?,?,?,?,?) "
                    "ON CONFLICT(id) DO UPDATE SET source=excluded.source,symbols_tracked=excluded.symbols_tracked,"
                    "sessions_collected=excluded.sessions_collected,orderbook_records=excluded.orderbook_records,"
                    "last_session_coverage_pct=excluded.last_session_coverage_pct,last_session_date=excluded.last_session_date,"
                    "updated_at=excluded.updated_at",
                    (source,symbols,sessions,orderbooks,coverage,day,now))
    return {"symbols_tracked":symbols,"sessions_collected":sessions,"orderbook_records":orderbooks,
            "last_session_coverage_pct":coverage,"last_session_date":day,"updated_at":now}


@lru_cache(maxsize=16)
def _count_historical_symbols_cached(source, _five_minute_bucket):
    with connect() as db:
        return db.execute("SELECT COUNT(DISTINCT symbol) FROM historical_prices WHERE source=? AND timeframe='1d'",(source,)).fetchone()[0]

def historical_backfill_states(source="ssi", requested_from=None):
    with connect() as db:
        rows=db.execute("SELECT symbol,requested_to,status FROM historical_backfill_state WHERE source=? AND requested_from=?",
                        (source,requested_from or config.HISTORY_START_DATE)).fetchall()
    return {row["symbol"]:dict(row) for row in rows}

def set_historical_backfill_state(symbol, requested_from, requested_to, status, pages_fetched, rows_fetched, source="ssi"):
    with connect() as db:
        db.execute("""INSERT INTO historical_backfill_state(
            source,symbol,requested_from,requested_to,status,pages_fetched,rows_fetched,updated_at)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(source,symbol) DO UPDATE SET
            requested_from=excluded.requested_from,requested_to=excluded.requested_to,status=excluded.status,
            pages_fetched=excluded.pages_fetched,rows_fetched=excluded.rows_fetched,updated_at=excluded.updated_at""",
            (source,symbol.upper(),requested_from,requested_to,status,int(pages_fetched),int(rows_fetched),
             datetime.now(config.TIMEZONE).isoformat(timespec="seconds")))

def upsert_historical_prices(symbol, bars, source="ssi"):
    fetched_at = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    saved = 0
    with connect() as db:
        for bar in bars:
            trading_date = str(getattr(bar, "trading_date", "") or "").replace("-", "/")[:10]
            if not trading_date:
                continue
            db.execute("""INSERT INTO historical_prices(
                source,symbol,trading_date,timeframe,open_price,high_price,low_price,
                close_price,volume,value,fetched_at) VALUES (?,?,?,'1d',?,?,?,?,?,?,?)
                ON CONFLICT(source,symbol,timeframe,trading_date) DO UPDATE SET
                open_price=excluded.open_price,high_price=excluded.high_price,
                low_price=excluded.low_price,close_price=excluded.close_price,
                volume=excluded.volume,value=excluded.value,fetched_at=excluded.fetched_at""",
                (source,symbol.upper(),trading_date,
                 getattr(bar,"open_price",None),getattr(bar,"high_price",None),
                 getattr(bar,"low_price",None),getattr(bar,"close_price",None),
                 getattr(bar,"volume",None),getattr(bar,"value",None),fetched_at))
            saved += 1
    return saved


def fetch_historical_prices(symbol=None, limit=90, source="ssi", exclude_date=None, start_date=None, end_date=None):
    query="SELECT symbol,trading_date,timeframe,open_price,high_price,low_price,close_price,volume,value,fetched_at FROM historical_prices WHERE source=? AND timeframe='1d'"
    args=[source]
    if symbol:
        query += " AND symbol=?"
        args.append(symbol.upper())
    if start_date:
        query += " AND replace(trading_date,'/','-')>=?"
        args.append(str(start_date).replace("/", "-")[:10])
    if end_date:
        query += " AND replace(trading_date,'/','-')<=?"
        args.append(str(end_date).replace("/", "-")[:10])
    if exclude_date:
        query += " AND trading_date<>?"
        args.append(str(exclude_date).replace("-","/")[:10])
    query += " ORDER BY trading_date DESC LIMIT ?"
    args.append(max(1,min(int(limit),10000)))
    with connect() as db:
        rows=db.execute(query,args).fetchall()
    return list(reversed([dict(row) for row in rows]))


def fetch_watchlist_daily_activity(symbols, as_of, source="ssi", in_session=False):
    """Return SSI traded-value context for watchlist symbols from stored trades/OHLC."""
    clean=sorted({str(symbol).strip().upper() for symbol in symbols if symbol})
    if not clean:return {}
    from datetime import datetime, timedelta
    clock=as_of if isinstance(as_of,datetime) else datetime.fromisoformat(str(as_of).replace("Z","+00:00"))
    day=clock.date().isoformat(); minute=clock.strftime("%H:%M")
    placeholders=",".join("?" for _ in clean)
    history_sql=f"""WITH ranked AS (
        SELECT symbol,replace(trading_date,'/','-') AS day,value,
          ROW_NUMBER() OVER(PARTITION BY symbol ORDER BY replace(trading_date,'/','-') DESC) AS rn
        FROM historical_prices WHERE source=? AND timeframe='1d' AND symbol IN ({placeholders})
          AND replace(trading_date,'/','-')<=? AND value IS NOT NULL
        ) SELECT symbol,day,value FROM ranked WHERE rn<=21 ORDER BY symbol,day DESC"""
    args=[source,*clean,day]
    with connect(timeout=10) as db:
        historical=db.execute(history_sql,args).fetchall()
    history_by_symbol={symbol:[] for symbol in clean}
    for row in historical:history_by_symbol.setdefault(row["symbol"],[]).append(dict(row))
    # Only the in-session calculation needs trade ticks. Outside the session,
    # use the same saved daily OHLC inputs without scanning ticks. For sessions
    # known to be fully covered by the minute aggregate, read the incremental
    # summary; fall back to raw trades for uncovered sessions so the historical
    # reference window and its values remain unchanged.
    trades=[]
    if in_session:
        trade_start=(clock.date()-timedelta(days=50)).isoformat()+"T00:00:00"
        trade_end=clock.isoformat(timespec="seconds")
        trade_start_day=(clock.date()-timedelta(days=50)).isoformat()
        with connect(timeout=10) as db:
            coverage=db.execute("""SELECT session_date,active_from FROM trade_aggregate_sessions
                WHERE source=? AND session_date>=? AND session_date<=?""",(source,trade_start_day,day)).fetchall()
            covered=sorted(str(row["session_date"]) for row in coverage
                           if str(row["active_from"] or "")<=f'{row["session_date"]}T09:15:00')
            if covered:
                marks=",".join("?" for _ in covered)
                trades.extend(db.execute(f"""SELECT symbol,substr(minute_vn,1,10) AS day,
                    substr(minute_vn,12,5) AS minute,SUM(traded_value) AS value
                    FROM trade_minute_symbol_agg
                    WHERE source=? AND symbol IN ({placeholders}) AND minute_vn>=? AND minute_vn<=?
                      AND substr(minute_vn,1,10) IN ({marks})
                    GROUP BY symbol,day,minute ORDER BY symbol,day,minute""",
                    (source,*clean,trade_start,trade_end,*covered)).fetchall())
            uncovered=[(clock.date()-timedelta(days=50)+timedelta(days=offset)).isoformat()
                       for offset in range(51) if (clock.date()-timedelta(days=50)+timedelta(days=offset)).isoformat() not in set(covered)]
            if uncovered:
                marks=",".join("?" for _ in uncovered)
                trade_sql=f"""SELECT symbol,substr(received_at_vn,1,10) AS day,substr(received_at_vn,12,5) AS minute,
            SUM(price*quantity) AS value FROM trade_ticks
            WHERE source=? AND symbol IN ({placeholders}) AND validation_status='valid'
              AND received_at_vn>=? AND received_at_vn<=?
              AND substr(received_at_vn,1,10) IN ({marks})
            GROUP BY symbol,day,minute ORDER BY symbol,day,minute"""
                trades.extend(db.execute(trade_sql,(source,*clean,trade_start,trade_end,*uncovered)).fetchall())
    trade_by_symbol={symbol:{} for symbol in clean}
    for row in trades:
        by_day=trade_by_symbol.setdefault(row["symbol"],{}).setdefault(row["day"],{})
        by_day[row["minute"]]=float(row["value"] or 0)
    result={}
    for symbol in clean:
        hist=history_by_symbol.get(symbol,[])
        prior=[float(row["value"]) for row in hist if row["day"]<day and row["value"] is not None][:20]
        today_rows=[row for row in hist if row["day"]==day and row["value"] is not None]
        symbol_trades=trade_by_symbol.get(symbol,{})
        today_trade=symbol_trades.get(day,{})
        running=sum(value for stamp,value in today_trade.items() if stamp<=minute) if today_trade else None
        same_time_by_date=sorted(((trade_day,sum(value for stamp,value in minutes.items() if stamp<=minute))
                                  for trade_day,minutes in symbol_trades.items() if trade_day<day and minutes),
                                 key=lambda item:item[0],reverse=True)[:20]
        same_time_values=[value for _,value in same_time_by_date]
        if in_session and running is not None:
            today_value=running
            if len(same_time_values)>=20:
                prior=same_time_values;basis="running_vs_same_time_20_sessions"
            else:
                basis="running_vs_20_full_sessions"
        elif today_rows:
            today_value=float(today_rows[0]["value"]); basis="daily_ohlc_value"
        elif in_session:
            today_value=None; basis="intraday_trade_value_unavailable"
        else:
            latest=next((row for row in hist if row["value"] is not None),None)
            today_value=float(latest["value"]) if latest else None
            basis="latest_completed_daily_ohlc"
            prior=[float(row["value"]) for row in hist if latest and row["day"]<latest["day"] and row["value"] is not None][:20]
        average=sum(prior)/len(prior) if prior else None
        ratio=(today_value/average*100) if today_value is not None and average and average>0 else None
        result[symbol]={"ratio":ratio,"avg20_value":average,"today_value":today_value,
                        "basis":basis,"sessions_used":len(prior),"window_label":f"Phiên {day}"}
    return result


def list_historical_symbols(source="ssi"):
    with connect() as db:
        rows=db.execute("SELECT DISTINCT symbol FROM historical_prices WHERE source=? ORDER BY symbol",(source,)).fetchall()
    return [row["symbol"] for row in rows]


def list_symbols(source):
    with connect() as db:
        rows = db.execute(
            "SELECT DISTINCT symbol FROM observations WHERE source=? ORDER BY symbol", (source,)
        ).fetchall()
    return [row["symbol"] for row in rows]


def fetch_alerts(source, limit=100, offset=0, symbol=None):
    ticker = str(symbol or "").strip().upper()
    # The alerts API may request one extra row to detect another page without
    # running a full-table COUNT(*).
    page_size = max(1, min(int(limit), 501))
    page_offset = max(0, int(offset))
    with connect() as db:
        if ticker:
            rows = db.execute("""
                SELECT id,symbol,alert_type,severity,metric_value,threshold_value,
                       baseline_window,triggered_at,status,explanation,bucket,baseline_mode,consecutive_bars
                FROM alerts WHERE source=? AND symbol=? ORDER BY triggered_at DESC LIMIT ? OFFSET ?
            """, (source, ticker, page_size, page_offset)).fetchall()
        else:
            rows = db.execute("""
                SELECT * FROM (
                    SELECT id,symbol,alert_type,severity,metric_value,threshold_value,
                           baseline_window,triggered_at,status,explanation,bucket,baseline_mode,consecutive_bars
                    FROM alerts WHERE source=?
                    UNION ALL
                    SELECT id, 'ALL' AS symbol, alert_type, severity,
                           NULL AS metric_value, threshold_value, NULL AS baseline_window, triggered_at,
                           status, explanation, NULL AS bucket, NULL AS baseline_mode, NULL AS consecutive_bars
                    FROM system_alerts WHERE source=?
                ) ORDER BY triggered_at DESC LIMIT ? OFFSET ?
            """, (source, source, page_size, page_offset)).fetchall()
    return [dict(row) for row in rows]


def count_alerts(source, symbol=None):
    ticker = str(symbol or "").strip().upper()
    with connect() as db:
        if ticker:
            return int(db.execute("SELECT COUNT(*) FROM alerts WHERE source=? AND symbol=?", (source, ticker)).fetchone()[0])
        alerts_count = db.execute("SELECT COUNT(*) FROM alerts WHERE source=?", (source,)).fetchone()[0]
        system_count = db.execute("SELECT COUNT(*) FROM system_alerts WHERE source=?", (source,)).fetchone()[0]
    return int(alerts_count) + int(system_count)


def fetch_active_alert_types_by_symbol(source, symbols):
    clean=sorted({str(symbol).upper() for symbol in symbols if symbol})
    if not clean:return {}
    placeholders=",".join("?" for _ in clean)
    with connect() as db:
        rows=db.execute(f"SELECT symbol,alert_type FROM alerts WHERE source=? AND status='active' AND symbol IN ({placeholders}) ORDER BY symbol,alert_type",
                        [source,*clean]).fetchall()
    grouped={}
    for row in rows:grouped.setdefault(row["symbol"],set()).add(row["alert_type"])
    return grouped


def count_active_alerts_by_symbol(source, symbols):
    clean=sorted({str(symbol).upper() for symbol in symbols if symbol})
    if not clean:return {}
    placeholders=",".join("?" for _ in clean)
    with connect() as db:
        rows=db.execute(f"SELECT symbol,COUNT(*) AS n FROM alerts WHERE source=? AND status='active' AND symbol IN ({placeholders}) GROUP BY symbol",
                         [source,*clean]).fetchall()
    return {row["symbol"]:int(row["n"]) for row in rows}
def add_demo_tick():
    """Append one clearly synthetic snapshot per default demo symbol."""
    import random

    bases = {"FPT": 128000.0, "HPG": 27500.0, "VPB": 20500.0}
    now = datetime.now(timezone.utc)
    inserted = 0
    with connect() as db:
        for symbol, base in bases.items():
            previous = db.execute("""
                SELECT bid_price_1 FROM observations
                WHERE source='demo' AND symbol=?
                ORDER BY received_at_utc DESC LIMIT 1
            """, (symbol,)).fetchone()
            last_bid = previous["bid_price_1"] if previous else base
            bid1 = round(max(1, last_bid + random.randint(-5, 5) * max(1, base * 0.0001)), 2)
            spread = max(1.0, round(base * random.uniform(0.00025, 0.0014), 2))
            ask1 = round(bid1 + spread, 2)
            bid_vols = [random.randint(100, 6000) for _ in range(3)]
            ask_vols = [random.randint(100, 6000) for _ in range(3)]
            received = now.isoformat()
            raw = {
                "symbol": symbol,
                "bidPrice1": bid1, "bidVol1": bid_vols[0],
                "bidPrice2": round(bid1 - spread * 0.5, 2), "bidVol2": bid_vols[1],
                "bidPrice3": round(bid1 - spread, 2), "bidVol3": bid_vols[2],
                "askPrice1": ask1, "askVol1": ask_vols[0],
                "askPrice2": round(ask1 + spread * 0.5, 2), "askVol2": ask_vols[1],
                "askPrice3": round(ask1 + spread, 2), "askVol3": ask_vols[2],
                "demo_generated_at": received,
            }
            observation = {
                "symbol": symbol,
                "source_timestamp": None,
                "received_at_utc": received,
                "validation_status": "valid",
                "validation_reason": None,
                "raw_payload": raw,
            }
            for level in range(1, 4):
                observation[f"bid_price_{level}"] = raw[f"bidPrice{level}"]
                observation[f"bid_volume_{level}"] = raw[f"bidVol{level}"]
                observation[f"ask_price_{level}"] = raw[f"askPrice{level}"]
                observation[f"ask_volume_{level}"] = raw[f"askVol{level}"]
            if _insert(db, observation, "demo") is not None:
                inserted += 1
    return inserted


def upsert_securities_catalog(records, source="ssi"):
    now = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
    saved = 0
    with connect() as db:
        for board, item in records:
            get = (lambda key, default=None: item.get(key, default)) if isinstance(item, dict) else (lambda key, default=None: getattr(item, key, default))
            symbol = str(get("symbol", "") or "").strip().upper()
            stock_type = str(get("stock_type", "") or "").strip()
            if not symbol or stock_type.lower() != "stock":
                continue
            db.execute("""INSERT INTO securities_catalog(source,symbol,board,name_vi,name_en,stock_type,listed_shares,first_trading_date,last_trading_date,updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source,symbol) DO UPDATE SET board=excluded.board,
                name_vi=excluded.name_vi,name_en=excluded.name_en,stock_type=excluded.stock_type,
                listed_shares=excluded.listed_shares,first_trading_date=excluded.first_trading_date,
                last_trading_date=excluded.last_trading_date,updated_at=excluded.updated_at""",
                (source,symbol,board,str(get("symbol_name_vi", "") or ""),
                 str(get("symbol_name_en", "") or ""),stock_type,
                 get("listed_shares"),str(get("first_trading_date", "") or ""),
                 str(get("last_trading_date", "") or ""),now))
            saved += 1
    return saved


def list_catalog_symbols(source="ssi"):
    with connect() as db:
        rows=db.execute("SELECT symbol FROM securities_catalog WHERE source=? ORDER BY symbol",(source,)).fetchall()
    return [row["symbol"] for row in rows]


def list_stock_symbols(source="ssi"):
    """Return catalogued common stocks without scanning historical prices."""
    with connect() as db:
        rows=db.execute("SELECT symbol FROM securities_catalog WHERE source=? AND lower(trim(stock_type))='stock' ORDER BY symbol",(source,)).fetchall()
    return {row["symbol"] for row in rows}


def fetch_latest_historical_page(search=None, page=1, page_size=50, source="ssi", exclude_date=None):
    """Return the newest OHLC row per catalog stock using the symbol/date index."""
    page=max(1,int(page)); page_size=max(1,min(int(page_size),200)); offset=(page-1)*page_size
    where=" WHERE c.source=?"; args=[source]
    if search:
        where += " AND (c.symbol LIKE ? OR c.name_vi LIKE ? OR c.name_en LIKE ?)"
        term=f"%{search.strip()}%"; args.extend([term,term,term])
    latest_filter=" AND candidate.trading_date<>?" if exclude_date else ""
    history_args=([str(exclude_date).replace("-","/")[:10]] if exclude_date else [])
    with connect() as db:
        total=db.execute("SELECT COUNT(*) FROM securities_catalog c"+where,args).fetchone()[0]
        rows=db.execute("""SELECT c.symbol,c.name_vi,c.name_en,c.board,
              h.trading_date,h.close_price,h.volume,h.fetched_at
          FROM securities_catalog c
          LEFT JOIN historical_prices h
            ON h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d'
           AND h.trading_date=(
              SELECT MAX(candidate.trading_date) FROM historical_prices candidate
              WHERE candidate.source=c.source AND candidate.symbol=c.symbol AND candidate.timeframe='1d'"""+latest_filter+""")"""+where+
          " ORDER BY c.symbol LIMIT ? OFFSET ?",[*history_args,*args,page_size,offset]).fetchall()
    return {"total":total,"page":page,"page_size":page_size,"rows":[dict(row) for row in rows]}


def insert_observation_batch(observations, source="ssi", evaluate_alerts=True, refresh_bars=True):
    counts={"inserted":0,"duplicate":0,"valid":0,"invalid":0,"last_persisted_at":None}
    if not observations:return counts
    # Keep write transactions bounded. The previous implementation inserted a
    # whole collector batch and rebuilt every affected bar before committing;
    # long batches held SQLite's single-writer lock and delayed heartbeats and
    # other writes. Small commits preserve the same rows and calculations while
    # allowing other short writes to make progress between chunks.
    chunk_size = max(200, min(2000, int(__import__("os").getenv("SSI_QUOTE_WRITE_BATCH_SIZE", "1000"))))
    deferred_bar_jobs={}
    for offset in range(0, len(observations), chunk_size):
        refresh_groups={}
        with connect() as db:
            for observation in observations[offset:offset + chunk_size]:
                metrics = calculate_metrics(observation)
                observation_id=_insert(db,observation,source,refresh_bar=False,metrics=metrics)
                if observation_id is None:
                    counts["duplicate"]+=1
                    if not refresh_bars:
                        received_vn=observation.get("received_at_vn") or _to_vietnam_time(observation.get("received_at_utc"))
                        event_time=(observation.get("source_ts_vn") or observation.get("source_timestamp")
                                    or observation.get("received_at_utc") or received_vn)
                        digest=payload_hash({"symbol":observation["symbol"],"market":observation.get("market","HOSE"),
                            "event_time":event_time,"book":{field:observation.get(field) for field in OBS_FIELDS}})
                        existing=db.execute("SELECT id FROM observations WHERE source=? AND payload_hash=?",
                                             (source,digest)).fetchone()
                        if existing:
                            stamp=observation.get("received_at_vn") or observation.get("received_at_utc") or ""
                            try:
                                minute=datetime.fromisoformat(stamp.replace("Z","+00:00")).astimezone(config.TIMEZONE).replace(
                                    second=0,microsecond=0).isoformat(timespec="minutes")
                            except (ValueError,TypeError):
                                minute=None
                            if minute:
                                refresh_groups[(observation["symbol"],minute)]=(observation,existing["id"],metrics)
                    continue
                counts["inserted"]+=1
                counts["valid" if observation.get("validation_status")=="valid" else "invalid"]+=1
                stamp=observation.get("received_at_vn") or observation.get("received_at_utc") or ""
                try:
                    minute=datetime.fromisoformat(stamp.replace("Z","+00:00")).astimezone(config.TIMEZONE).replace(second=0,microsecond=0).isoformat(timespec="minutes")
                except (ValueError,TypeError):
                    minute=None
                if minute:
                    refresh_groups[(observation["symbol"],minute)]=(observation,observation_id,metrics)
                counts["last_persisted_at"]=observation.get("received_at_utc") or counts["last_persisted_at"]
            # Keep each transaction atomic for its observations and bars. If a
            # later chunk must be retried, earlier chunks already have their
            # matching bars and this chunk rolls back as a unit.
            if refresh_bars:
                for observation,observation_id,metrics in refresh_groups.values():
                    _refresh_bar(db,observation,source,metrics,observation_id,
                                 evaluate_alerts=evaluate_alerts)
        if not refresh_bars:
            deferred_bar_jobs.update(refresh_groups)
    if not refresh_bars:
        # Raw observations and metrics are committed before derived bar work is
        # handed to the collector's coalescing materializer.
        counts["bar_refresh_jobs"]=list(deferred_bar_jobs.values())
    return counts


def refresh_observation_bar_batch(jobs, source="ssi", evaluate_alerts=True, alert_threshold_cache=None):
    """Materialize coalesced bars separately from the quote ingest transaction."""
    if not jobs:
        return 0
    if alert_threshold_cache is None:
        alert_threshold_cache = {}
    refreshed=0
    chunk_size=25
    for offset in range(0,len(jobs),chunk_size):
        with connect() as db:
            for observation,observation_id,metrics in jobs[offset:offset+chunk_size]:
                _refresh_bar(db,observation,source,metrics,observation_id,
                             evaluate_alerts=evaluate_alerts,
                             alert_threshold_cache=alert_threshold_cache)
                refreshed+=1
    return refreshed


def insert_trade_batch(trades, source="ssi"):
    counts={"inserted":0,"duplicate":0,"invalid":0,"last_persisted_at":None}
    if not trades:return counts
    minute_totals={}
    with connect() as db:
        for trade in trades:
            symbol=str(trade.get("symbol") or "").strip().upper()
            price=trade.get("price"); quantity=trade.get("quantity")
            if not symbol or price is None or quantity is None or float(price)<=0 or float(quantity)<=0:
                counts["invalid"]+=1
                continue
            digest=payload_hash({key:trade.get(key) for key in (
                "symbol","source_timestamp","price","quantity","side","total_volume"
            )})
            cursor=db.execute("""INSERT OR IGNORE INTO trade_ticks (
                source,symbol,source_timestamp,source_ts_vn,received_at_utc,received_at_vn,
                price,quantity,side,total_volume,open_price,high_price,low_price,average_price,
                source_delay_seconds,validation_status,payload_hash
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",(
                source,symbol,trade.get("source_timestamp"),trade.get("source_ts_vn"),
                trade["received_at_utc"],trade["received_at_vn"],float(price),float(quantity),
                trade.get("side"),trade.get("total_volume"),trade.get("open_price"),
                trade.get("high_price"),trade.get("low_price"),trade.get("average_price"),
                trade.get("source_delay_seconds"),trade.get("validation_status","valid"),digest
            ))
            if cursor.rowcount:
                counts["inserted"]+=1
                counts["last_persisted_at"]=trade["received_at_utc"]
                if trade.get("validation_status","valid")=="valid":
                    minute=str(trade.get("received_at_vn") or "")[:16]
                    if len(minute)==16 and minute[10]=="T":
                        key=(source,symbol,minute)
                        total=minute_totals.setdefault(key,[0.0,0])
                        total[0]+=float(price)*float(quantity)
                        total[1]+=1
            else:
                counts["duplicate"]+=1
        if minute_totals:
            db.executemany("""INSERT INTO trade_minute_symbol_agg
                (source,symbol,minute_vn,traded_value,trade_count) VALUES (?,?,?,?,?)
                ON CONFLICT(source,symbol,minute_vn) DO UPDATE SET
                    traded_value=trade_minute_symbol_agg.traded_value+excluded.traded_value,
                    trade_count=trade_minute_symbol_agg.trade_count+excluded.trade_count""",
                [(src,symbol,minute,total,count)
                 for (src,symbol,minute),(total,count) in minute_totals.items()])
    return counts


def fetch_recent_trades(source="ssi", symbol=None, limit=100):
    limit=max(1,min(int(limit),1000))
    sql="""SELECT symbol,source_timestamp,source_ts_vn,received_at_utc,received_at_vn,
        price,quantity,side,total_volume,open_price,high_price,low_price,average_price,
        source_delay_seconds,validation_status
        FROM trade_ticks WHERE source=?"""
    args=[source]
    if symbol:
        sql+=" AND symbol=?";args.append(symbol.upper())
    sql+=" ORDER BY received_at_vn DESC,id DESC LIMIT ?";args.append(limit)
    with connect() as db:
        rows=db.execute(sql,args).fetchall()
    return [dict(row) for row in reversed(rows)]


def latest_trade_timestamp(source="ssi"):
    """Latest persisted trade receipt time, using the source/time index."""
    with connect() as db:
        row=db.execute("SELECT received_at_vn FROM trade_ticks WHERE source=? ORDER BY received_at_vn DESC,id DESC LIMIT 1",(source,)).fetchone()
    return str(row[0]) if row and row[0] else None


def recent_trade_dates(source="ssi", before_date=None, limit=5):
    """Trading dates with persisted, valid prints, newest first.

    Step backwards through the source/time index instead of DISTINCT over the
    entire tick table; this stays bounded as the local tick archive grows.
    """
    limit=max(1,min(int(limit),30))
    cutoff=f"{str(before_date)[:10]}T00:00:00" if before_date else "9999-12-31T23:59:59"
    sql="""SELECT substr(received_at_vn,1,10) AS session_date
        FROM trade_ticks WHERE source=? AND received_at_vn<?
        ORDER BY received_at_vn DESC,id DESC LIMIT 1"""
    dates=[]
    with connect() as db:
        for _ in range(limit):
            row=db.execute(sql,(source,cutoff)).fetchone()
            if not row or not row["session_date"]:break
            day=str(row["session_date"])
            dates.append(day)
            cutoff=f"{day}T00:00:00"
    return dates


def fetch_trade_value_by_minute(source, board, session_dates):
    """Return exact persisted-trade aggregates, using incremental summaries only
    for sessions whose collector started before continuous trading.
    """
    dates=sorted({str(day).replace("/","-")[:10] for day in session_dates if day})
    if not dates:return []
    rows=[]
    with connect(timeout=10) as db:
        placeholders=",".join("?" for _ in dates)
        coverage=db.execute(f"""SELECT session_date,active_from FROM trade_aggregate_sessions
            WHERE source=? AND session_date IN ({placeholders})""",(source,*dates)).fetchall()
        covered={str(row["session_date"]) for row in coverage
                 if str(row["active_from"])<=f'{row["session_date"]}T09:15:00'}
        if covered:
            covered_dates=sorted(covered)
            covered_marks=",".join("?" for _ in covered_dates)
            agg_start=f"{covered_dates[0]}T00:00"
            agg_end=(datetime.fromisoformat(covered_dates[-1])+timedelta(days=1)).strftime("%Y-%m-%dT00:00")
            agg=db.execute(f"""SELECT substr(a.minute_vn,1,10) AS session_date,
                substr(a.minute_vn,12,5) AS minute,SUM(a.traded_value) AS traded_value,
                SUM(a.trade_count) AS trade_count
                FROM trade_minute_symbol_agg a JOIN securities_catalog c
                  ON c.source=a.source AND c.symbol=a.symbol
                WHERE a.source=? AND a.minute_vn>=? AND a.minute_vn<?
                  AND upper(c.board)=? AND lower(c.stock_type)='stock'
                  AND substr(a.minute_vn,1,10) IN ({covered_marks})
                GROUP BY session_date,minute ORDER BY session_date,minute""",
                (source,agg_start,agg_end,str(board).upper(),*covered_dates)).fetchall()
            rows.extend(dict(row) for row in agg)
        fallback=sorted(set(dates)-covered)
        if fallback:
            start=f"{fallback[0]}T00:00:00"
            end=(datetime.fromisoformat(fallback[-1])+timedelta(days=1)).strftime("%Y-%m-%dT00:00:00")
            fallback_marks=",".join("?" for _ in fallback)
            sql=f"""SELECT substr(t.received_at_vn,1,10) AS session_date,
                substr(t.received_at_vn,12,5) AS minute,
                SUM(t.price*t.quantity) AS traded_value,COUNT(*) AS trade_count
                FROM trade_ticks t JOIN securities_catalog c
                  ON c.source=t.source AND c.symbol=t.symbol
                WHERE t.source=? AND upper(c.board)=? AND lower(c.stock_type)='stock'
                  AND t.validation_status='valid' AND t.received_at_vn>=? AND t.received_at_vn<?
                  AND substr(t.received_at_vn,1,10) IN ({fallback_marks})
                GROUP BY session_date,minute ORDER BY session_date,minute"""
            args=[source,str(board).upper(),start,end,*fallback]
            rows.extend(dict(row) for row in db.execute(sql,args).fetchall())
    return sorted(rows,key=lambda row:(row["session_date"],row["minute"]))


def list_catalog_boards(source="ssi"):
    with connect() as db:
        rows=db.execute("SELECT DISTINCT board FROM securities_catalog WHERE source=? AND board IS NOT NULL ORDER BY board",(source,)).fetchall()
    return [row["board"] for row in rows]


def fetch_market_breadth(limit=90, source="ssi", start_date=None, end_date=None, board=None):
    limit=max(2,min(int(limit),10000))
    selected_board=str(board or "").strip().upper() or None
    start_db=str(start_date).replace("-","/")[:10] if start_date else None
    end_db=str(end_date).replace("-","/")[:10] if end_date else None
    date_filters=[]
    date_params=[]
    if start_db:
        date_filters.append("AND h.trading_date>=?")
        date_params.append(start_db)
    if end_db:
        date_filters.append("AND h.trading_date<=?")
        date_params.append(end_db)
    date_filter=" ".join(date_filters)
    prior_cte="prior AS (SELECT symbol,trading_date,close_price,volume FROM historical_prices WHERE 0)"
    prior_params=[]
    if start_db:
        prior_cte="""prior AS (
            SELECT h.symbol,h.trading_date,h.close_price,h.volume
            FROM universe u CROSS JOIN historical_prices h
            WHERE h.source=? AND h.symbol=u.symbol AND h.timeframe='1d'
              AND h.trading_date=(SELECT MAX(p.trading_date) FROM historical_prices p
                WHERE p.source=? AND p.symbol=h.symbol AND p.timeframe='1d'
                  AND p.trading_date<? AND p.close_price IS NOT NULL)
        )"""
        prior_params=[source,source,start_db]
    with connect() as db:
        rows=db.execute("""WITH universe AS (
            SELECT symbol,board FROM securities_catalog
            WHERE source=? AND lower(trim(stock_type))='stock'
              AND (? IS NULL OR upper(trim(board))=?)
        ), """+prior_cte+""", selected AS (
            SELECT h.symbol,h.trading_date,h.close_price,h.volume
            FROM universe u CROSS JOIN historical_prices h
            WHERE h.source=? AND h.symbol=u.symbol AND h.timeframe='1d'
              AND h.close_price IS NOT NULL """+date_filter+"""
            UNION ALL SELECT symbol,trading_date,close_price,volume FROM prior
        ), daily AS (
            SELECT symbol,trading_date,close_price,volume,
              LAG(close_price) OVER(PARTITION BY symbol ORDER BY trading_date) AS prior_close
            FROM selected
        ), breadth AS (
            SELECT trading_date,
              SUM(CASE WHEN close_price>prior_close THEN 1 ELSE 0 END) AS advancing,
              SUM(CASE WHEN close_price<prior_close THEN 1 ELSE 0 END) AS declining,
              SUM(CASE WHEN close_price=prior_close THEN 1 ELSE 0 END) AS unchanged,
              SUM(COALESCE(volume,0)) AS total_volume,
              COUNT(DISTINCT symbol) AS observed_symbols,
              SUM(CASE WHEN prior_close IS NULL THEN 1 ELSE 0 END) AS no_prior_close,
              (SELECT COUNT(*) FROM universe) AS total_symbols
            FROM daily WHERE prior_close IS NOT NULL
              AND (? IS NULL OR trading_date>=?) AND (? IS NULL OR trading_date<=?)
            GROUP BY trading_date
        ) SELECT * FROM breadth ORDER BY trading_date DESC LIMIT ?""",
          (source,selected_board,selected_board,*prior_params,source,*date_params,
           start_db,start_db,end_db,end_db,limit)).fetchall()
    return list(reversed([dict(row) for row in rows]))


def fetch_market_breadth_intraday(session_date, source="ssi", board=None):
    """Build minute-by-minute SSI market breadth from saved valid trades.

    Each point carries each symbol's most recent trade price in the session,
    compared with that symbol's last completed daily SSI close before the
    selected session. Symbols without a saved trade are not counted as flat.
    """
    day=str(session_date).replace("/","-")[:10]
    day_db=day.replace("-","/")
    next_day=(datetime.fromisoformat(day)+timedelta(days=1)).date().isoformat()
    selected_board=str(board or "").strip().upper() or None
    with connect(timeout=30) as db:
        universe=db.execute("""SELECT s.symbol,
            (SELECT h.close_price FROM historical_prices h
             WHERE h.source=? AND h.symbol=s.symbol AND h.timeframe='1d'
               AND h.trading_date<? AND h.close_price IS NOT NULL
             ORDER BY h.trading_date DESC LIMIT 1) AS prior_close
            FROM securities_catalog s
            WHERE s.source=? AND lower(trim(s.stock_type))='stock'
              AND (? IS NULL OR upper(trim(s.board))=?)
            ORDER BY s.symbol""",(source,day_db,source,selected_board,selected_board)).fetchall()
        prior_close={row["symbol"]:float(row["prior_close"]) for row in universe if row["prior_close"] is not None}
        cursor=db.execute("""SELECT t.symbol,substr(t.received_at_vn,12,5) AS minute,t.price
            FROM trade_ticks t JOIN securities_catalog s
              ON s.source=t.source AND s.symbol=t.symbol
            WHERE t.source=? AND t.validation_status='valid'
              AND t.received_at_vn>=? AND t.received_at_vn<?
              AND lower(trim(s.stock_type))='stock'
              AND (? IS NULL OR upper(trim(s.board))=?)
            ORDER BY t.received_at_vn,t.id""",
            (source,f"{day}T00:00:00",f"{next_day}T00:00:00",selected_board,selected_board))
        state={};counts={1:0,0:0,-1:0};points=[];current_minute=None;ticks=0
        def save_point(minute):
            observed=len(state)
            points.append({"minute":f"{day}T{minute}:00+07:00",
                "advancing":counts[1],"unchanged":counts[0],"declining":counts[-1],
                "observed_symbols":observed,"sample_count":observed,
                "total_symbols":len(universe),"no_comparison":max(0,len(universe)-observed)})
        for row in cursor:
            minute=row["minute"]
            if current_minute is not None and minute!=current_minute:
                save_point(current_minute)
            current_minute=minute;ticks+=1
            symbol=row["symbol"];close=prior_close.get(symbol)
            if close is None:continue
            price=float(row["price"]);direction=1 if price>close else -1 if price<close else 0
            old=state.get(symbol)
            if old is not None:counts[old]-=1
            state[symbol]=direction;counts[direction]+=1
        if current_minute is not None:save_point(current_minute)
    return {"source":source,"session_date":day,"board":selected_board or "ALL",
            "rows":points,"count":len(points),"trade_ticks":ticks,
            "symbols_with_prior_close":len(prior_close),"total_symbols":len(universe),
            "note":"Mỗi điểm là trạng thái cuối phút từ giao dịch khớp SSI đã lưu: giá khớp mới nhất của từng mã trong phiên so với giá đóng cửa OHLC SSI phiên trước. Giá được giữ nguyên giữa các phút chưa có giao dịch; mã chưa có giao dịch trong phiên không tính là đứng giá."}


def fetch_market_ohlc_sessions(limit=60, source="ssi", start_date=None, end_date=None, board=None):
    """Aggregate common-stock OHLC using indexed per-symbol date ranges."""
    limit=max(1,min(int(limit),10000))
    # SSI dates are zero-padded YYYY/MM/DD strings; normalize input once to
    # preserve index use on (source,symbol,timeframe,trading_date).
    start_db=str(start_date).replace("-","/")[:10] if start_date else None
    end_db=str(end_date).replace("-","/")[:10] if end_date else None
    selected_board=str(board or "").strip().upper() or None
    bounded_filters=[]
    range_params=[]
    if start_db:
        bounded_filters.append("AND h.trading_date>=?")
        range_params.append(start_db)
    if end_db:
        bounded_filters.append("AND h.trading_date<=?")
        range_params.append(end_db)
    bounded_filter=" ".join(bounded_filters)
    final_filters=[]
    final_params=[]
    if start_db:
        final_filters.append("trading_date>=?")
        final_params.append(start_db)
    if end_db:
        final_filters.append("trading_date<=?")
        final_params.append(end_db)
    final_filter=("WHERE "+" AND ".join(final_filters)) if final_filters else ""
    if start_db:
        prior_cte="""prior AS (
          SELECT h.symbol,h.trading_date,h.value,h.volume,h.fetched_at,h.close_price
          FROM securities s CROSS JOIN historical_prices h
          WHERE h.source=? AND h.symbol=s.symbol AND h.timeframe='1d'
            AND h.trading_date=(
              SELECT MAX(p.trading_date) FROM historical_prices p
              WHERE p.source=? AND p.symbol=s.symbol AND p.timeframe='1d'
                AND p.trading_date<?
            )
        )"""
        prior_params=[source,source,start_db]
    else:
        prior_cte="prior AS (SELECT symbol,trading_date,value,volume,fetched_at,close_price FROM historical_prices WHERE 0)"
        prior_params=[]
    query=f"""WITH securities AS (
          SELECT symbol FROM securities_catalog
          WHERE source=? AND lower(trim(stock_type))='stock'
            AND (? IS NULL OR upper(trim(board))=?)
        ), bounded AS (
          SELECT h.symbol,h.trading_date,h.value,h.volume,h.fetched_at,h.close_price
          FROM securities s CROSS JOIN historical_prices h
          WHERE h.source=? AND h.symbol=s.symbol AND h.timeframe='1d' {bounded_filter}
        ), {prior_cte}, selected_daily AS (
          SELECT * FROM bounded UNION ALL SELECT * FROM prior
        ), common_daily AS (
          SELECT symbol,trading_date,value,volume,fetched_at,close_price,
              LAG(close_price) OVER(PARTITION BY symbol ORDER BY trading_date) AS prior_close
          FROM selected_daily
        ), sessions AS (
          SELECT trading_date,
              SUM(value) AS total_value, SUM(volume) AS total_volume,
              SUM(CASE WHEN close_price>prior_close THEN 1 ELSE 0 END) AS advancing,
              SUM(CASE WHEN close_price<prior_close THEN 1 ELSE 0 END) AS declining,
              SUM(CASE WHEN close_price=prior_close THEN 1 ELSE 0 END) AS unchanged,
              COUNT(DISTINCT CASE WHEN value IS NOT NULL THEN symbol END) AS value_symbols,
              COUNT(DISTINCT CASE WHEN volume IS NOT NULL THEN symbol END) AS volume_symbols,
              COUNT(DISTINCT symbol) AS symbol_count, MAX(fetched_at) AS data_as_of
          FROM common_daily GROUP BY trading_date
        )
        SELECT * FROM sessions {final_filter}
        ORDER BY trading_date DESC LIMIT ?"""
    params=(source,selected_board,selected_board,source,*range_params,*prior_params,*final_params,limit)
    with connect() as db:
        rows=db.execute(query,params).fetchall()
    return list(reversed([dict(row) for row in rows]))


def historical_symbols_fetched_on(day, source="ssi"):
    prefix=str(day)+"%"
    with connect() as db:
        rows=db.execute("SELECT DISTINCT symbol FROM historical_prices WHERE source=? AND fetched_at LIKE ?",(source,prefix)).fetchall()
    return {row["symbol"] for row in rows}


def historical_symbols_with_date(trading_date, source="ssi"):
    """Return symbols with a daily OHLC row for the requested trading date."""
    day=str(trading_date).replace("-", "/")[:10]
    with connect() as db:
        rows=db.execute("SELECT DISTINCT symbol FROM historical_prices WHERE source=? AND timeframe='1d' AND trading_date=?",
                        (source,day)).fetchall()
    return {row["symbol"] for row in rows}


def historical_symbol_updates_for_date(trading_date, source="ssi"):
    """Return per-symbol OHLC date and fetched timestamp for one session."""
    day=str(trading_date).replace("-", "/")[:10]
    with connect(timeout=10) as db:
        rows=db.execute("""SELECT h.symbol,h.trading_date,h.fetched_at
            FROM historical_prices h JOIN securities_catalog c
              ON c.source=h.source AND c.symbol=h.symbol
            WHERE h.source=? AND h.timeframe='1d' AND h.trading_date=?
              AND lower(trim(c.stock_type))='stock'
            ORDER BY h.symbol""",(source,day)).fetchall()
    return {row["symbol"]:dict(row) for row in rows}


def historical_session_coverage(trading_date, source="ssi", board=None):
    day=str(trading_date).replace("-","/")[:10]
    selected_board=str(board or "").strip().upper() or None
    with connect() as db:
        row=db.execute("""SELECT COUNT(DISTINCT h.symbol) present,
            (SELECT COUNT(*) FROM securities_catalog c WHERE c.source=? AND lower(c.stock_type)='stock'
              AND (? IS NULL OR upper(trim(c.board))=?)) expected
            FROM securities_catalog c CROSS JOIN historical_prices h
            WHERE c.source=? AND lower(c.stock_type)='stock'
              AND (? IS NULL OR upper(trim(c.board))=?)
              AND h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d' AND h.trading_date=?""",
            (source,selected_board,selected_board,source,selected_board,selected_board,day)).fetchone()
    return {"present":int(row["present"] or 0),"expected":int(row["expected"] or 0)}


def reconcile_session_summaries(source="ssi", session_date=None):
    """Rebuild stored session bar counts from the authoritative bars_1m rows.

    This repairs summary drift after archive imports or historical bar rebuilds.
    It intentionally preserves OHLC status and closed_at metadata.
    """
    clauses = ["b.source=?", "lower(c.stock_type)='stock'"]
    args = [source]
    if session_date:
        clauses.append("b.session_date=?")
        args.append(str(session_date).replace("/", "-")[:10])
    with connect(timeout=30) as db:
        expected = int(db.execute(
            "SELECT COUNT(*) FROM securities_catalog WHERE source=? AND lower(stock_type)='stock'",
            (source,),
        ).fetchone()[0] or 0)
        rows = db.execute(f"""SELECT b.session_date,COUNT(*) AS bar_count,
                COUNT(DISTINCT b.symbol) AS symbol_count
            FROM bars_1m b JOIN securities_catalog c
              ON c.source=b.source AND c.symbol=b.symbol
            WHERE {' AND '.join(clauses)} GROUP BY b.session_date""", args).fetchall()
        now = datetime.now(config.TIMEZONE).isoformat(timespec="seconds")
        for row in rows:
            count = int(row["symbol_count"] or 0)
            db.execute("""INSERT INTO sessions
                (session_date,source,status,bar_count,symbol_count,expected_symbols,coverage_ratio,closed_at)
                VALUES(?,?,'closed_ohlc_pending',?,?,?,?,?)
                ON CONFLICT(session_date,source) DO UPDATE SET
                  bar_count=excluded.bar_count,symbol_count=excluded.symbol_count,
                  expected_symbols=excluded.expected_symbols,coverage_ratio=excluded.coverage_ratio""",
                (row["session_date"], source, int(row["bar_count"] or 0), count, expected,
                 count / expected if expected else 0, now))
    return {"sessions_reconciled": len(rows), "expected_symbols": expected}


def record_session_close(session_date, source="ssi"):
    with connect() as db:
        stats=db.execute("""SELECT COUNT(*) bars,COUNT(DISTINCT b.symbol) symbols
            FROM bars_1m b JOIN securities_catalog c ON c.source=b.source AND c.symbol=b.symbol
            WHERE b.source=? AND b.session_date=? AND lower(c.stock_type)='stock'""",(source,session_date)).fetchone()
        expected=db.execute("SELECT COUNT(*) FROM securities_catalog WHERE source=? AND lower(stock_type)='stock'",(source,)).fetchone()[0]
        db.execute("""INSERT INTO sessions(session_date,source,status,bar_count,symbol_count,expected_symbols,coverage_ratio,closed_at)
            VALUES(?,?,'closed_ohlc_pending',?,?,?,?,?)
            ON CONFLICT(session_date,source) DO UPDATE SET
            status=CASE WHEN sessions.status IN ('complete','ohlc_incomplete') THEN sessions.status ELSE 'closed_ohlc_pending' END,
            bar_count=excluded.bar_count,symbol_count=excluded.symbol_count,expected_symbols=excluded.expected_symbols,
            coverage_ratio=excluded.coverage_ratio,closed_at=excluded.closed_at""",
            (session_date,source,int(stats["bars"] or 0),int(stats["symbols"] or 0),int(expected or 0),
             (int(stats["symbols"] or 0)/int(expected)) if expected else 0,datetime.now(config.TIMEZONE).isoformat(timespec="seconds")))


def update_session_ohlc_status(session_date, source="ssi"):
    coverage=historical_session_coverage(session_date,source)
    complete=coverage["expected"]>0 and coverage["present"]>=coverage["expected"]
    with connect() as db:
        db.execute("""INSERT INTO sessions(session_date,source,status,ohlc_symbols,ohlc_expected,ohlc_synced_at)
            VALUES(?,?, ?,?,?,?) ON CONFLICT(session_date,source) DO UPDATE SET status=excluded.status,
            ohlc_symbols=excluded.ohlc_symbols,ohlc_expected=excluded.ohlc_expected,ohlc_synced_at=excluded.ohlc_synced_at""",
            (session_date,source,"complete" if complete else "ohlc_incomplete",coverage["present"],coverage["expected"],
             datetime.now(config.TIMEZONE).isoformat(timespec="seconds")))
    return {**coverage,"complete":complete}


def get_session_record(session_date, source="ssi"):
    with connect() as db:
        row=db.execute("SELECT * FROM sessions WHERE session_date=? AND source=?",(session_date,source)).fetchone()
    return dict(row) if row else None


def count_historical_prices(source="ssi"):
    with connect() as db:
        return db.execute("SELECT COUNT(*) FROM historical_prices WHERE source=?",(source,)).fetchone()[0]


def fetch_market_leaders(limit=20, source="ssi", as_of=None):
    """Rank the latest OHLC per catalog stock with indexed symbol/date seeks."""
    limit=max(5,min(int(limit),100))
    as_of_clause=" AND candidate.trading_date<=?" if as_of else ""
    params=(source,as_of,limit) if as_of else (source,limit)
    with connect() as db:
        rows=db.execute("""WITH latest_rows AS (
            SELECT c.symbol,c.name_vi,c.board,h.source,h.symbol AS history_symbol,
              h.trading_date,h.close_price,
              (SELECT previous.close_price FROM historical_prices previous
               WHERE previous.source=h.source AND previous.symbol=h.symbol
                 AND previous.timeframe='1d' AND previous.trading_date<h.trading_date
                 AND previous.close_price IS NOT NULL
               ORDER BY previous.trading_date DESC LIMIT 1) AS prior_close,
              h.volume,h.value
            FROM securities_catalog c CROSS JOIN historical_prices h
            WHERE c.source=? AND lower(trim(c.stock_type))='stock'
              AND h.source=c.source AND h.symbol=c.symbol AND h.timeframe='1d'
              AND h.close_price IS NOT NULL
              AND h.trading_date=(
                SELECT MAX(candidate.trading_date) FROM historical_prices candidate
                WHERE candidate.source=c.source AND candidate.symbol=c.symbol
                  AND candidate.timeframe='1d' AND candidate.close_price IS NOT NULL"""+as_of_clause+""")
        )
        SELECT symbol,name_vi,board,trading_date,close_price,prior_close,volume,
          COALESCE(value,close_price*volume) AS traded_value,
          CASE WHEN prior_close>0 THEN (close_price-prior_close)*100.0/prior_close END AS change_pct
        FROM latest_rows WHERE prior_close IS NOT NULL
        ORDER BY traded_value DESC LIMIT ?""",params).fetchall()
    return [dict(row) for row in rows]


