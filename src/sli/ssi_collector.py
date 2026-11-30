"""SSI FastConnect market data collector for the full listed-stock universe."""
import dataclasses
from collections import deque
import logging
import os
import queue
import sqlite3
import threading
import time
from datetime import datetime, timedelta, time as datetime_time, timezone

from ssi_sdk import Auth, Config, Data, Stream
from ssi_sdk.enums import Board
from ssi_sdk.exceptions import AuthenticationError, ReauthenticationRequired
from ssi_sdk.models.streaming import QuoteMessage, TradeMessage

from . import config, database, daily_archive
from .collector_spool import CollectorSpool
from .analytics import map_message, number_or_none, _to_local_timestamp
from .market_clock import get_market_state


_LOG = logging.getLogger(__name__)

def _enable_automatic_data_reauthentication(auth):
    """Retry SSI FastConnect Data login when an SDK refresh token expires.

    The Data API authenticates with the configured consumer credentials. The SDK's
    generic token manager otherwise stops and asks for OTP when refresh is rejected.
    Keep OTP out of the worker and retry login once through the SDK's normal auth API.
    """
    manager = auth.token_manager
    original_refresh = manager.refresh
    original_ensure = manager.ensure_authenticated
    lock = threading.RLock()

    def authenticate_again():
        with lock:
            # A parallel REST/stream callback may already have renewed the token.
            if manager.access_token and not manager.is_token_expired:
                return manager.token
            token = auth.authenticate()
            _LOG.info("SSI FastConnect Data access token renewed; restoring stream.")
            return token

    def refresh_with_login_fallback():
        try:
            return original_refresh()
        except ReauthenticationRequired:
            return authenticate_again()

    def ensure_with_login_fallback(*args, **kwargs):
        try:
            return original_ensure(*args, **kwargs)
        except ReauthenticationRequired:
            return authenticate_again().access_token
        except AuthenticationError:
            # A failed refresh can clear the SDK token before the stream asks again.
            if manager.token is None:
                return authenticate_again().access_token
            raise

    manager.refresh = refresh_with_login_fallback
    manager.ensure_authenticated = ensure_with_login_fallback
    return auth


class SsiCollector:
    BOARDS = (Board.HOSE, Board.HNX, Board.UPCOM)

    def __init__(self, runtime, worker_id=None, process_bars=True):
        self.runtime=runtime; self._stop=threading.Event(); self._thread=None
        self.worker_id=worker_id; self._process_bars=bool(process_bars)
        self._stream=None; self._lock=threading.Lock(); self._writer=None
        queue_limit=max(1000,int(os.getenv("SSI_QUEUE_MAX_ITEMS","20000")))
        self._history_thread=None; self._pending_quotes=queue.Queue(maxsize=queue_limit)
        self._pending_signal=threading.Event(); self._pending_trades=queue.Queue(maxsize=queue_limit)
        self._spool=CollectorSpool(); self._spool_lock=threading.RLock()
        self._metrics_lock=threading.Lock()
        self._latency_windows={name:deque(maxlen=256) for name in ("spool","quote_db","trade_db")}
        self._spool_depth={"quote":self._spool.depth("quote"),"trade":self._spool.depth("trade"),"bar":self._spool.depth("bar")}
        self._spilling={kind:depth>0 for kind,depth in self._spool_depth.items()}
        self._board_by_symbol={}

    def start(self):
        with self._lock:
            if self._thread and self._thread.is_alive(): return False
            self._stop.clear()
            self._clear_queue(self._pending_quotes)
            self._clear_queue(self._pending_trades)
            self._pending_signal.clear()
            self.runtime.update(mode="ssi",connection_status="connecting",provider="SSI FastConnect · all listed stocks",
                last_error=None,messages_received=0,rows_valid=0,rows_invalid=0,duplicate_messages=0,queue_dropped=0,reconnect_count=0,
                queue_depth=0,queue_coalesced=0,last_message_at=None,last_persisted_at=None,
                quote_messages_filtered=0,
                trade_messages_received=0,trade_messages_saved=0,trade_messages_dropped=0,trade_messages_filtered=0,
                last_trade_received_at=None,last_trade_persisted_at=None,trade_queue_depth=0,
                drain_complete=False,drain_status="collecting",
                quote_persistence_status="pending",trade_persistence_status="pending",
                historical_prices_rows=0,historical_symbols_total=0,historical_symbols_processed=0,
                watchlist=config.WATCHLIST,universe_status="loading",subscription_status="pending",
                subscription_ack_count=0,subscription_topics=[],subscribed_boards=[],subscription_error=None,
                trade_subscription_status="pending",trade_subscription_topics=[])
            self.runtime.update(queue_depth=self._spool_depth["quote"],trade_queue_depth=self._spool_depth["trade"],bar_queue_depth=self._spool_depth["bar"])
            self._thread=threading.Thread(target=self._run,name="sli-ssi-stream",daemon=True);self._thread.start();return True

    def stop(self):
        self._stop.set()
        if self._stream:
            try:self._stream.disconnect()
            except Exception:pass
        if self.runtime.snapshot().get("mode")=="ssi":self.runtime.update(connection_status="disconnected")

    @staticmethod
    def _clear_queue(pending):
        while True:
            try: pending.get_nowait()
            except queue.Empty: return

    def _record_write_latency(self, name, elapsed_ms):
        with self._metrics_lock:
            samples=self._latency_windows[name]
            samples.append(max(0.0,float(elapsed_ms)))
            ordered=sorted(samples)
            p95=ordered[min(len(ordered)-1,int((len(ordered)-1)*0.95))]
            count=len(samples)
        prefix={"spool":"spool_write","quote_db":"quote_db_write","trade_db":"trade_db_write"}[name]
        self.runtime.update(**{f"{prefix}_latency_ms_last":round(elapsed_ms,2),
                               f"{prefix}_latency_ms_p95":round(p95,2),
                               f"{prefix}_latency_sample_count":count})

    def _enqueue_pending(self, kind, pending, item):
        """Durably journal each accepted stream message before the primary DB writer."""
        started=time.perf_counter()
        try:
            with self._spool_lock:
                self._spool.put(kind, item)
                self._spool_depth[kind] += 1
                self._spilling[kind] = True
                self.runtime.increment("spooled_quote_count" if kind == "quote" else "spooled_trade_count")
            self._record_write_latency("spool",(time.perf_counter()-started)*1000)
            return "spooled"
        except Exception as exc:
            counter = "queue_dropped" if kind == "quote" else "trade_messages_dropped"
            self.runtime.increment(counter)
            self.runtime.increment("spool_write_errors")
            self.runtime.update(last_error=f"Không ghi được message {kind} vào spool bền: {type(exc).__name__}: {str(exc)[:160]}",
                                quote_persistence_status="spool_error" if kind == "quote" else self.runtime.snapshot().get("quote_persistence_status"),
                                trade_persistence_status="spool_error" if kind == "trade" else self.runtime.snapshot().get("trade_persistence_status"))
            _LOG.exception("Không thể ghi message %s vào spool bền; collector sẽ ngừng nhận để tránh báo đã lưu.", kind)
            self._stop.set()
            return "failed"

    def _next_spooled(self, kind, limit):
        with self._spool_lock:
            rows=self._spool.peek(kind,limit)
            if not rows:
                self._spilling[kind]=False
            return rows

    def _spool_remaining_memory(self, kind, pending):
        drained=[]
        while True:
            try:drained.append(pending.get_nowait())
            except queue.Empty:break
        if drained:
            with self._spool_lock:
                self._spilling[kind]=True
                self._spool.requeue(kind,drained)
                self._spool_depth[kind]+=len(drained)

    @staticmethod
    def _make_config():
        key=os.getenv("SSI_API_KEY","").strip();secret=os.getenv("SSI_API_SECRET","").strip()
        if not key or not secret: raise RuntimeError("Thiếu SSI_API_KEY hoặc SSI_API_SECRET trong file .env.")
        return Config(api_key=key,api_secret=secret,auto_reconnect=True)

    def _load_catalog(self, auth):
        md=Data(auth).market_data; records=[]
        for board in self.BOARDS:
            if self._stop.is_set(): break
            items=md.get_securities_info_by_board(board)
            records.extend((board.value,item) for item in items)
        count=database.upsert_securities_catalog(records,source="ssi")
        self._board_by_symbol={}
        for board,item in records:
            symbol=str(getattr(item,"symbol","") or "").upper()
            if symbol and str(getattr(item,"stock_type","") or "").lower()=="stock":self._board_by_symbol[symbol]=board
        symbols=database.list_catalog_symbols("ssi")
        self.runtime.update(universe_status="ready",universe_symbols=len(symbols),catalog_updated_at=datetime.now(config.TIMEZONE).isoformat(timespec="seconds"))
        return symbols

    @staticmethod
    def _retryable_history_error(exc):
        response=getattr(exc,"response",None)
        status=getattr(exc,"status_code",None) or getattr(response,"status_code",None)
        try: status=int(status) if status is not None else None
        except (TypeError,ValueError): status=None
        text=(type(exc).__name__+" "+str(exc)).lower()
        transient=status==429 or (status is not None and 500<=status<600) or any(
            token in text for token in ("timeout","timed out","connection reset","connection aborted",
                                        "connecterror","networkerror","remoteprotocolerror",
                                        "temporarily unavailable","rate limit","too many requests","http 429")
        )
        return transient,response

    def _fetch_history_with_retry(self, market_data, symbol, start, end, page=1, size=None):
        size=size or config.HISTORY_REST_PAGE_SIZE
        for attempt in range(config.HISTORY_REST_MAX_RETRIES+1):
            try:
                return market_data.get_ohlc_1day_historical(
                    symbol,from_date=start,to_date=end,page=page,size=size
                )
            except Exception as exc:
                retryable,response=self._retryable_history_error(exc)
                if not retryable or attempt>=config.HISTORY_REST_MAX_RETRIES:
                    raise
                retry_after=None
                headers=getattr(response,"headers",None)
                if headers:
                    try: retry_after=float(headers.get("Retry-After"))
                    except (TypeError,ValueError): retry_after=None
                backoff=min(2**attempt,config.HISTORY_REST_MAX_BACKOFF_SECONDS)
                delay=max(backoff,retry_after or 0.0)
                if self._stop.wait(delay):
                    raise RuntimeError("Đã dừng đồng bộ OHLC trong lúc chờ retry.") from exc

    def _sync_history(self, auth, symbols):
        md=Data(auth).market_data
        today=datetime.now(config.TIMEZONE).date()
        full_history_start=config.HISTORY_START_DATE
        end=today.strftime("%Y/%m/%d 23:59:59")
        today_key=today.isoformat()
        today_data_key=today.strftime("%Y/%m/%d")
        next_session=today+timedelta(days=1)
        while next_session.weekday()>=5 or next_session.isoformat() in config.MARKET_HOLIDAYS:
            next_session+=timedelta(days=1)

        def live_session_nearby():
            now=datetime.now(config.TIMEZONE)
            return now.date()>next_session or (now.date()==next_session and now.time()>=datetime_time(8,45))

        def sync_symbols(target_symbols, skip_fetched_today=False):
            already_fetched=(database.historical_symbols_fetched_on(today_key,source="ssi")
                             if skip_fetched_today else set())
            backfill_states=database.historical_backfill_states("ssi",full_history_start)
            full_history_done={symbol for symbol,item in backfill_states.items() if item["status"]=="complete"}
            self.runtime.update(historical_symbols_total=len(target_symbols),historical_symbols_processed=0,
                                historical_prices_rows=database.count_historical_prices("ssi"),
                                historical_backfill_start=full_history_start,
                                historical_backfill_page_size=config.HISTORY_REST_PAGE_SIZE,
                                historical_backfill_max_pages=config.HISTORY_REST_MAX_PAGES)
            last_request_at=None
            processed=0
            for index,symbol in enumerate(target_symbols,1):
                if self._stop.is_set() or live_session_nearby():break
                full_backfill=symbol not in full_history_done
                if full_backfill or symbol not in already_fetched:
                    # First pass starts at market inception. Later passes resume
                    # from the last date that SSI history was requested through.
                    request_start=full_history_start if full_backfill else backfill_states[symbol]["requested_to"]
                    if len(request_start)==10 and request_start[4]=="/":
                        request_start += " 00:00:00"
                    request_end=end
                    max_pages=config.HISTORY_REST_MAX_PAGES
                    collected=[];pages_fetched=0;page_limit_reached=False
                    try:
                        for page in range(1,max_pages+1):
                            if self._stop.is_set() or live_session_nearby():break
                            if last_request_at is not None:
                                remaining=config.HISTORY_REST_MIN_INTERVAL_SECONDS-(time.monotonic()-last_request_at)
                                if remaining>0 and self._stop.wait(remaining):break
                            try:
                                page_rows=self._fetch_history_with_retry(md,symbol,request_start,request_end,
                                    page=page,size=config.HISTORY_REST_PAGE_SIZE)
                            finally:
                                last_request_at=time.monotonic()
                            page_rows=list(page_rows or []);pages_fetched+=1;collected.extend(page_rows)
                            if len(page_rows)<config.HISTORY_REST_PAGE_SIZE:
                                break
                            if page==max_pages:
                                page_limit_reached=True
                        if self._stop.is_set():
                            break
                        if live_session_nearby():
                            self.runtime.update(historical_sync_phase="deferred_until_after_close")
                            return
                        self._persist_with_retry("SSI OHLC batch", lambda: database.upsert_historical_prices(symbol,collected,source="ssi"))
                        if full_backfill:
                            status="page_limit_reached" if page_limit_reached else "complete"
                            self._persist_with_retry("SSI OHLC backfill state", lambda: database.set_historical_backfill_state(symbol,full_history_start,today_data_key,status,
                                pages_fetched,len(collected),source="ssi"))
                            if page_limit_reached:
                                self._persist_with_retry("SSI OHLC page-limit log", lambda: database.log_ingestion_error(
                                    f"ssi_history_page_limit_reached: SSI trả đủ {max_pages} trang; chưa thể xác nhận đã hết lịch sử.",
                                    symbol=symbol,source="ssi"))
                            full_history_done.add(symbol) if not page_limit_reached else None
                        elif not page_limit_reached:
                            self._persist_with_retry("SSI OHLC backfill state", lambda: database.set_historical_backfill_state(symbol,full_history_start,today_data_key,"complete",
                                pages_fetched,len(collected),source="ssi"))
                        else:
                            self._persist_with_retry("SSI OHLC page-limit log", lambda: database.log_ingestion_error(
                                f"ssi_history_incremental_page_limit_reached: SSI trả đủ {max_pages} trang trong lần cập nhật tăng dần.",
                                symbol=symbol,source="ssi"))
                    except Exception as exc:
                        if full_backfill:
                            self._persist_with_retry("SSI OHLC backfill error state", lambda: database.set_historical_backfill_state(symbol,full_history_start,today_data_key,"error",
                                pages_fetched,len(collected),source="ssi"))
                        if not self._stop.is_set():
                            self._persist_with_retry("SSI OHLC error log", lambda: database.log_ingestion_error(f"ssi_history_{type(exc).__name__}: {str(exc)[:180]}",symbol=symbol,source="ssi"))
                processed=index
                if index%10==0 or index==len(target_symbols):
                    self.runtime.update(historical_symbols_processed=index,historical_prices_rows=database.count_historical_prices("ssi"),
                        historical_prices_updated_at=datetime.now(config.TIMEZONE).isoformat(timespec="seconds"),historical_last_symbol=symbol)
            self.runtime.update(historical_symbols_processed=processed,historical_prices_rows=database.count_historical_prices("ssi"),
                historical_prices_updated_at=datetime.now(config.TIMEZONE).isoformat(timespec="seconds"))

        sync_symbols(symbols,skip_fetched_today=True)

        # Historical REST work must always yield before the next live session.
        # Keep quotes/trades on the shared SQLite writer's priority path.
        if live_session_nearby():
            self.runtime.update(historical_sync_phase="deferred_until_after_close")
            return

        # The first history pass can finish before the exchange publishes the
        # final daily bar (for example, when the worker starts during lunch).
        # After the session closes, backfill only symbols that still lack today's
        # OHLC row. Keep this in the collector worker and preserve REST pacing.
        session_calendar=database.session_calendar_overrides(today_key,today_key)
        session_day=get_market_state(
            datetime.combine(today,datetime_time(12,0),tzinfo=config.TIMEZONE),
            "ALL",calendar=session_calendar)
        if self._stop.is_set() or not session_day.get("is_trading_day"):
            return
        refresh_after=datetime.combine(today,datetime_time(15,0),tzinfo=config.TIMEZONE)
        wait_seconds=max(0.0,(refresh_after-datetime.now(config.TIMEZONE)).total_seconds())
        if wait_seconds and self._stop.wait(wait_seconds):
            return
        database.record_session_close(today_key,source="ssi")
        retry_slots=[datetime.combine(today,datetime_time(hour,minute),tzinfo=config.TIMEZONE)
                     for hour,minute in ((15,0),(15,30),(16,0),(17,0),(18,0))]
        next_morning=next_session
        retry_slots.append(datetime.combine(next_morning,datetime_time(9,0),tzinfo=config.TIMEZONE))
        now=datetime.now(config.TIMEZONE)
        first_attempt=True
        for retry_at in retry_slots:
            if self._stop.is_set():break
            if retry_at<=now:
                if not first_attempt:continue
            else:
                if self._stop.wait((retry_at-now).total_seconds()):break
            missing_symbols=sorted(set(symbols)-database.historical_symbols_with_date(today_data_key,source="ssi"))
            if not missing_symbols:
                sync=database.update_session_ohlc_status(today_key,source="ssi")
                self.runtime.update(historical_sync_phase="complete" if sync["complete"] else "ohlc_incomplete",
                                    historical_symbols_processed=sync["present"],historical_symbols_total=sync["expected"])
                return
            self.runtime.update(historical_sync_phase="after_close_retry",historical_symbols_processed=0,
                                historical_symbols_total=len(missing_symbols),historical_retry_at=retry_at.isoformat(timespec="seconds"))
            sync_symbols(missing_symbols)
            sync=database.update_session_ohlc_status(today_key,source="ssi")
            if sync["complete"]:
                self.runtime.update(historical_sync_phase="complete",historical_symbols_processed=sync["present"],
                                    historical_symbols_total=sync["expected"])
                return
            first_attempt=False
            now=datetime.now(config.TIMEZONE)
        self.runtime.update(historical_sync_phase="awaiting_next_session" if not self._stop.is_set() else "stopped")

    def _history_scheduler(self, auth, symbols):
        """Run OHLC backfill after all exchanges close to protect live writes."""
        last_sync_date = None
        while not self._stop.is_set():
            now = datetime.now(config.TIMEZONE)
            session_date = now.date().isoformat()
            is_weekday = now.weekday() < 5
            is_configured_holiday = session_date in config.MARKET_HOLIDAYS
            if is_weekday and not is_configured_holiday and session_date != last_sync_date:
                # Full-history paging writes thousands of rows to the same SQLite
                # file as the live collector. Start only after UPCoM closes.
                after_all_sessions = now.time() >= datetime_time(15, 5)
                if not after_all_sessions:
                    self.runtime.update(historical_sync_phase="deferred_until_after_close")
                    if self._stop.wait(30):
                        break
                    continue
                state=self.runtime.snapshot()
                live_writes_pending=(
                    int(state.get("queue_depth") or 0)>0
                    or int(state.get("trade_queue_depth") or 0)>0
                    or state.get("quote_persistence_status") in {"pending","writing","retrying"}
                    or state.get("trade_persistence_status") in {"pending","writing","retrying"}
                )
                if live_writes_pending:
                    # Do not let the daily OHLC backfill compete with a live
                    # ingestion backlog for SQLite's single writer.
                    self.runtime.update(historical_sync_phase="deferred_until_ingestion_caught_up")
                    if self._stop.wait(30):
                        break
                    continue
                _LOG.info("Bắt đầu đồng bộ OHLC SSI cho ngày %s.", session_date)
                try:
                    self._sync_history(auth, symbols)
                    last_sync_date = session_date
                except Exception as exc:
                    message = f"SSI OHLC daily sync {type(exc).__name__}: {str(exc)[:180]}"
                    _LOG.exception("Đồng bộ OHLC SSI ngày %s thất bại; sẽ thử lại sau 5 phút.", session_date)
                    self._persist_with_retry("SSI OHLC scheduler error log", lambda: database.log_ingestion_error(message, source="ssi"))
                    self.runtime.update(historical_sync_phase="retry_pending", last_error=message)
                    if self._stop.wait(300):
                        break
            self._stop.wait(30)

    @staticmethod
    def _quote_dict(message):
        q=dataclasses.asdict(message) if dataclasses.is_dataclass(message) else message if isinstance(message,dict) else None
        if not q:return None
        symbol=str(q.get("symbol") or "").strip().upper()
        if not symbol:return None
        item={"symbol":symbol,"timestamp":q.get("trading_time") or q.get("timestamp")}
        for side in ("bid","ask"):
            prices=q.get(f"{side}_prices") or [];volumes=q.get(f"{side}_volumes") or []
            for level in range(1,4):
                i=level-1; item[f"{side}Price{level}"]=prices[i] if i<len(prices) else None;item[f"{side}Vol{level}"]=volumes[i] if i<len(volumes) else None
        return item

    @staticmethod
    def _trade_dict(message):
        q=dataclasses.asdict(message) if dataclasses.is_dataclass(message) else message if isinstance(message,dict) else None
        if not q:return None
        symbol=str(q.get("symbol") or "").strip().upper()
        price=number_or_none(q.get("price"));quantity=number_or_none(q.get("quantity"))
        if not symbol or price is None or quantity is None or price<=0 or quantity<=0:return None
        source_timestamp=q.get("trading_time") or q.get("timestamp")
        source_ts_vn=_to_local_timestamp(source_timestamp)
        received_utc=datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        received_vn=datetime.now(config.TIMEZONE).isoformat(timespec="milliseconds")
        delay=None
        if source_ts_vn:
            try:delay=(datetime.fromisoformat(received_vn)-datetime.fromisoformat(source_ts_vn)).total_seconds()
            except ValueError:pass
        side=q.get("side")
        if hasattr(side,"value"):side=side.value
        return {"symbol":symbol,"source_timestamp":source_timestamp,"source_ts_vn":source_ts_vn,
            "received_at_utc":received_utc,"received_at_vn":received_vn,"price":price,
            "quantity":quantity,"side":str(side) if side is not None else None,
            "total_volume":number_or_none(q.get("total_volume")),
            "open_price":number_or_none(q.get("open")),"high_price":number_or_none(q.get("high")),
            "low_price":number_or_none(q.get("low")),"average_price":number_or_none(q.get("avg")),
            "source_delay_seconds":delay,"validation_status":"valid" if source_ts_vn else "missing_source_timestamp"}

    def _write_loop(self):
        while (not self._stop.is_set() or not self._pending_quotes.empty() or not self._pending_trades.empty()
               or self._spool_depth["quote"]>0 or self._spool_depth["trade"]>0
               or (self._process_bars and self._spool_depth["bar"]>0)):
            failed_batch=False
            self._pending_signal.wait(timeout=.25)
            batch=[]
            for _ in range(1000):
                try: batch.append(self._pending_quotes.get_nowait())
                except queue.Empty: break
            quote_spool_ids=[]
            if not batch:
                spooled=self._next_spooled("quote",1000)
                quote_spool_ids=[row[0] for row in spooled]
                batch=[row[1] for row in spooled]
            depth=self._pending_quotes.qsize()+self._spool_depth["quote"]
            trade_batch=[]
            for _ in range(500):
                try:trade_batch.append(self._pending_trades.get_nowait())
                except queue.Empty:break
            trade_spool_ids=[]
            if not trade_batch:
                spooled=self._next_spooled("trade",500)
                trade_spool_ids=[row[0] for row in spooled]
                trade_batch=[row[1] for row in spooled]
            self._pending_signal.clear()
            if not self._pending_quotes.empty() or not self._pending_trades.empty():
                self._pending_signal.set()
            self.runtime.update(queue_depth=depth)
            self.runtime.update(trade_queue_depth=self._pending_trades.qsize()+self._spool_depth["trade"])
            self.runtime.update(bar_queue_depth=self._spool_depth["bar"])
            if batch:
                self.runtime.update(quote_persistence_status="writing")
                try:
                    counts=self._persist_with_retry("SQLite quote batch", lambda: database.insert_observation_batch(
                        batch,"ssi",refresh_bars=False))
                    if counts is not None:
                        bar_jobs=counts.pop("bar_refresh_jobs",[])
                        for observation,observation_id,metrics in bar_jobs:
                            try:
                                self._spool.put("bar",{"observation":observation,"observation_id":observation_id,"metrics":metrics})
                                self._spool_depth["bar"]+=1
                            except Exception as exc:
                                failed_batch=True
                                self.runtime.update(last_error=f"Không lưu được job bar/cảnh báo vào spool: {str(exc)[:160]}")
                                _LOG.exception("Không thể ghi job bar/cảnh báo vào spool bền.")
                                break
                        self.runtime.update(bar_queue_depth=self._spool_depth["bar"])
                        self._persist_with_retry("daily quote archive", lambda: daily_archive.persist_quote_batch(batch))
                        self.runtime.increment("duplicate_messages",counts["duplicate"])
                        self.runtime.increment("rows_valid",counts["valid"]);self.runtime.increment("rows_invalid",counts["invalid"])
                        # Advance the persisted watermark only after both SQLite
                        # stores have accepted the batch. On retry, rows may be
                        # duplicates in the primary DB but newly committed to
                        # the daily archive, so use the batch receipt timestamp.
                        persisted_at=max((str(row.get("received_at_utc") or "") for row in batch),default="")
                        if persisted_at:
                            quote_state="saved" if counts["valid"] else "saved_invalid_only" if counts["invalid"] else "duplicate_only"
                            self.runtime.update(last_persisted_at=persisted_at,quote_persistence_status=quote_state)
                        else:
                            self.runtime.update(quote_persistence_status="duplicate_only" if counts["duplicate"] else "failed")
                        if quote_spool_ids:
                            self._spool.ack(quote_spool_ids)
                            self._spool_depth["quote"]=max(0,self._spool_depth["quote"]-len(quote_spool_ids))
                    else:
                        if not quote_spool_ids:
                            self._spool.requeue("quote",batch)
                            self._spool_depth["quote"]+=len(batch)
                            self._spilling["quote"]=True
                        self.runtime.update(quote_persistence_status="failed")
                except Exception as exc:
                    if not quote_spool_ids:
                        self._spool.requeue("quote",batch)
                        self._spool_depth["quote"]+=len(batch)
                    else:
                        self._spilling["quote"]=True
                    time.sleep(1)
                    failed_batch=True
                    self.runtime.update(quote_persistence_status="failed",last_error=f"SQLite quote batch: {str(exc)[:180]}")
            if trade_batch:
                self.runtime.update(trade_persistence_status="writing")
                try:
                    counts=self._persist_with_retry("SQLite trade batch", lambda: database.insert_trade_batch(trade_batch,"ssi"))
                    if counts is not None:
                        self._persist_with_retry("daily trade archive", lambda: daily_archive.persist_trade_batch(trade_batch))
                        self.runtime.increment("trade_messages_saved",counts["inserted"])
                        self.runtime.increment("trade_messages_dropped",counts["invalid"])
                        persisted_at=max((str(row.get("received_at_utc") or "") for row in trade_batch),default="")
                        if persisted_at:
                            trade_state="saved" if counts["inserted"] else "duplicate_only" if counts["duplicate"] else "saved_invalid_only"
                            self.runtime.update(last_trade_persisted_at=persisted_at,trade_persistence_status=trade_state)
                        else:
                            self.runtime.update(trade_persistence_status="duplicate_only" if counts["duplicate"] else "failed")
                        if trade_spool_ids:
                            self._spool.ack(trade_spool_ids)
                            self._spool_depth["trade"]=max(0,self._spool_depth["trade"]-len(trade_spool_ids))
                    else:
                        if not trade_spool_ids:
                            self._spool.requeue("trade",trade_batch)
                            self._spool_depth["trade"]+=len(trade_batch)
                            self._spilling["trade"]=True
                        self.runtime.update(trade_persistence_status="failed")
                except Exception as exc:
                    if not trade_spool_ids:
                        self._spool.requeue("trade",trade_batch)
                        self._spool_depth["trade"]+=len(trade_batch)
                    else:
                        self._spilling["trade"]=True
                    time.sleep(1)
                    failed_batch=True
                    self.runtime.update(trade_persistence_status="failed",last_error=f"SQLite trade batch: {str(exc)[:180]}")
            bar_spool_rows=self._next_spooled("bar",100) if self._process_bars else []
            if bar_spool_rows:
                bar_ids=[row[0] for row in bar_spool_rows]
                bar_jobs=[]
                for _,payload in bar_spool_rows:
                    observation=payload.get("observation") or {}
                    observation_id=payload.get("observation_id")
                    metrics=payload.get("metrics") or {}
                    if observation and observation_id is not None:
                        bar_jobs.append((observation,observation_id,metrics))
                try:
                    self._persist_with_retry("SQLite bar/alert batch",lambda:database.refresh_observation_bar_batch(bar_jobs,"ssi",evaluate_alerts=True))
                    self._spool.ack(bar_ids)
                    self._spool_depth["bar"]=max(0,self._spool_depth["bar"]-len(bar_ids))
                    self.runtime.update(bar_queue_depth=self._spool_depth["bar"])
                except Exception as exc:
                    # Leave failed jobs in the durable spool. Quote and trade
                    # writers remain primary; a later loop retries this batch.
                    failed_batch=True
                    self.runtime.update(bar_queue_depth=self._spool_depth["bar"],last_error=f"SQLite bar/alert batch: {str(exc)[:180]}")
            if self._stop.is_set() and failed_batch:
                self._spool_remaining_memory("quote",self._pending_quotes)
                self._spool_remaining_memory("trade",self._pending_trades)
                break
        # A stopped worker is only a clean drain when both the bounded RAM
        # queues and the durable spool are empty. Never leave the last sampled
        # pre-write queue depth looking like the final state.
        try:
            self._spool_depth["quote"]=self._spool.depth("quote")
            self._spool_depth["trade"]=self._spool.depth("trade")
            self._spool_depth["bar"]=self._spool.depth("bar")
        except Exception as exc:
            self.runtime.update(last_error=f"Không đối soát được spool sau khi ghi: {type(exc).__name__}")
        quote_remaining=self._pending_quotes.qsize()+self._spool_depth["quote"]
        trade_remaining=self._pending_trades.qsize()+self._spool_depth["trade"]
        bar_remaining=self._spool_depth["bar"]
        drained=quote_remaining==0 and trade_remaining==0 and bar_remaining==0
        self.runtime.update(queue_depth=quote_remaining,trade_queue_depth=trade_remaining,
            bar_queue_depth=bar_remaining,drain_complete=drained,drain_status="complete" if drained else "incomplete")

    def _persist_with_retry(self, label, write):
        delay=.25
        max_attempts=max(1,int(os.getenv("SSI_WRITE_RETRY_ATTEMPTS","5")))
        latency_key="trade_db" if "trade" in label.lower() else "quote_db" if "quote" in label.lower() else None
        for attempt in range(max_attempts):
            started=time.perf_counter()
            try:
                result=write()
                if latency_key:self._record_write_latency(latency_key,(time.perf_counter()-started)*1000)
                return result
            except sqlite3.OperationalError as exc:
                if latency_key:self._record_write_latency(latency_key,(time.perf_counter()-started)*1000)
                message=str(exc).lower()
                retryable = any(token in message for token in (
                    "locked", "busy", "disk i/o error", "unable to open database file"
                ))
                if not retryable:
                    self.runtime.update(last_error=f"{label}: {str(exc)[:180]}")
                    _LOG.exception("Lỗi ghi %s; chuyển batch sang spool bền.", label)
                    raise
                status_key="trade_persistence_status" if "trade" in label.lower() else "quote_persistence_status" if "quote" in label.lower() else None
                if status_key:self.runtime.update(**{status_key:"retrying"})
                self.runtime.update(last_error=f"{label}: SQLite tạm thời không ghi được; đang giữ batch và thử lại")
                _LOG.warning("SQLite chưa ghi được %s (%s); giữ batch, thử lại sau %.2f giây.", label, str(exc)[:120], delay)
                time.sleep(delay)
                delay=min(delay*2,5.0)
                if attempt+1>=max_attempts:
                    raise
            except Exception as exc:
                self.runtime.update(last_error=f"{label}: {str(exc)[:180]}")
                _LOG.exception("Lỗi ghi %s; chuyển batch sang spool bền.", label)
                raise
        raise RuntimeError(f"Đã hết số lần thử ghi {label}; batch được giữ trong spool.")

    def _run(self):
        auth=None;stream=None;run_id=database.start_collector_run(self.worker_id,os.getpid());run_status="failed"
        self.runtime.update(collector_run_id=run_id,worker_id=self.worker_id)
        try:
            auth=Auth(self._make_config());auth.authenticate()
            _enable_automatic_data_reauthentication(auth)
            symbols=self._load_catalog(auth)
            if not symbols:raise RuntimeError("SSI catalog không trả về cổ phiếu thường; không dùng dữ liệu giả lập.")
            self._writer=threading.Thread(target=self._write_loop,name="sli-ssi-db-writer",daemon=True);self._writer.start()
            stream=Stream(auth);client=stream.streaming;self._stream=client
            def on_connection(event):
                state=getattr(event,"state","")
                if state=="reconnected":self.runtime.increment("reconnect_count")
                if state in {"connected","reconnected"}:self.runtime.update(connection_status="connected",last_error=None)
                elif state=="disconnected" and not self._stop.is_set():
                    error=getattr(event,"error",None);self.runtime.update(connection_status="reconnecting",last_error=str(error)[:240] if error else None)
                elif state=="failed" and not self._stop.is_set():
                    error=getattr(event,"error",None);self.runtime.update(connection_status="error",last_error=str(error)[:240] if error else None)
            def on_data(message):
                if isinstance(message,TradeMessage) or (isinstance(message,dict) and {"symbol","price","quantity"}.issubset(message)):
                    self.runtime.increment("trade_messages_received")
                    trade=self._trade_dict(message)
                    if not trade:
                        self.runtime.increment("trade_messages_dropped");return
                    # SSI also publishes index aggregates on trade topics. Keep only listed stocks.
                    if trade["symbol"] not in self._board_by_symbol:
                        self.runtime.increment("trade_messages_filtered");return
                    self._enqueue_pending("trade",self._pending_trades,trade)
                    self.runtime.update(last_trade_received_at=trade["received_at_utc"],
                        trade_queue_depth=self._pending_trades.qsize()+self._spool_depth["trade"])
                    self._pending_signal.set();return
                # SSI shares many event types on one callback; only order-book quotes and public trades are stored.
                if not isinstance(message,QuoteMessage) and not (isinstance(message,dict) and ("bids" in message or "bid_prices" in message)):return
                self.runtime.increment("messages_received")
                item=self._quote_dict(message)
                if not item:self.runtime.increment("rows_invalid");return
                observation_list=map_message({"channel":"quote","data":item})
                if not observation_list:self.runtime.increment("rows_invalid");return
                for observation in observation_list:
                    board=self._board_by_symbol.get(observation["symbol"])
                    if board is None:
                        # SSI board feeds can include covered warrants and other
                        # instruments; this dashboard's universe is common stocks.
                        self.runtime.increment("quote_messages_filtered")
                        continue
                    observation["market"]=board
                    symbol=observation["symbol"]
                    self._enqueue_pending("quote",self._pending_quotes,observation)
                    depth=self._pending_quotes.qsize()+self._spool_depth["quote"]
                    self.runtime.update(last_message_at=observation["received_at_utc"],queue_depth=depth)
                    self._pending_signal.set()
            client.on_connection=on_connection;client.on_data=on_data;client.connect()
            ack_lock=threading.Lock(); ack_messages=[]
            def on_subscription_ack(payload):
                # SSI sends these on its ACK route; keep only response metadata, never credentials.
                with ack_lock:
                    ack_messages.append(payload)
                    recent=ack_messages[-9:]
                self.runtime.update(subscription_ack_count=len(ack_messages),subscription_acks=recent)
            self.runtime.update(subscription_status="subscribing",subscription_error=None)
            client.subscribe_board(list(self.BOARDS),on_response=on_subscription_ack)
            try:
                subscriptions=client.list_subscription(timeout_ms=5000)
                data_topics=[str(topic) for topic in subscriptions.get("data",[])]
                quote_topics=[topic for topic in data_topics if topic.lower().startswith("quote.")]
                trade_topics=[topic for topic in data_topics if topic.lower().startswith("trade.")]
                accepted=[board.value for board in self.BOARDS if any(board.value.lower() in topic.lower() for topic in quote_topics)]
                accepted_trade=[board.value for board in self.BOARDS if any(board.value.lower() in topic.lower() for topic in trade_topics)]
                expected=[board.value for board in self.BOARDS]
                subscription_status="confirmed" if set(accepted)==set(expected) else "partial" if accepted else "unconfirmed"
                trade_subscription_status="confirmed" if set(accepted_trade)==set(expected) else "partial" if accepted_trade else "unconfirmed"
                self.runtime.update(subscription_status=subscription_status,subscription_topics=data_topics,
                    subscribed_boards=accepted,subscription_error=None if subscription_status=="confirmed" else "SSI không xác nhận đầy đủ quote cho cả ba sàn.",
                    trade_subscription_status=trade_subscription_status,trade_subscription_topics=trade_topics)
            except Exception as exc:
                self.runtime.update(subscription_status="unverified",subscription_error=f"Không đọc được danh sách subscription SSI: {str(exc)[:180]}")
            # Daily OHLC is fetched per symbol; run incrementally while the stream remains active.
            self._history_thread=threading.Thread(target=self._history_scheduler,args=(auth,symbols),name="sli-ssi-history",daemon=True);self._history_thread.start()
            self.runtime.update(connection_status="connected",last_error=None)
            database.set_collector_run_status(run_id,"running")
            run_status="stopped"
            while not self._stop.is_set():
                client.wait(timeout_ms=1000)
                if not client.is_connected and not self._stop.is_set() and client.last_error:
                    self.runtime.update(connection_status="reconnecting",last_error=str(client.last_error)[:240])
        except Exception as exc:
            run_status="failed"
            if not self._stop.is_set():self.runtime.update(connection_status="error",last_error=str(exc)[:240]);database.log_ingestion_error(str(exc)[:240],source="ssi")
        finally:
            self._stop.set()
            if stream:
                try:stream.streaming.disconnect()
                except Exception:pass
            if self._history_thread and self._history_thread.is_alive():self._history_thread.join()
            if self._writer and self._writer.is_alive():self._writer.join()
            try:
                quote_remaining=self._pending_quotes.qsize()+self._spool.depth("quote")
                trade_remaining=self._pending_trades.qsize()+self._spool.depth("trade")
                bar_remaining=self._spool.depth("bar")
            except Exception as exc:
                quote_remaining=self._pending_quotes.qsize()+self._spool_depth["quote"]
                trade_remaining=self._pending_trades.qsize()+self._spool_depth["trade"]
                bar_remaining=self._spool_depth["bar"]
                self.runtime.update(last_error=f"Không đối soát được spool khi dừng: {type(exc).__name__}")
            drained=quote_remaining==0 and trade_remaining==0 and bar_remaining==0
            if not drained:
                run_status="drain_incomplete"
                self.runtime.update(queue_depth=quote_remaining,trade_queue_depth=trade_remaining,
                    bar_queue_depth=bar_remaining,
                    drain_complete=False,drain_status="incomplete",
                    last_error=self.runtime.snapshot().get("last_error") or "Phiên đã dừng nhưng còn dữ liệu trong spool; chưa xác nhận lưu hoàn tất.")
            else:
                self.runtime.update(queue_depth=0,trade_queue_depth=0,bar_queue_depth=0,drain_complete=True,drain_status="complete")
            daily_archive.close_all()
            self._spool.close()
            if auth:
                try:auth.close()
                except Exception:pass
            self._stream=None
            if self.runtime.snapshot().get("mode")=="ssi" and self._stop.is_set():self.runtime.update(connection_status="disconnected")
            database.finish_collector_run(run_id,run_status,self.runtime.snapshot())
