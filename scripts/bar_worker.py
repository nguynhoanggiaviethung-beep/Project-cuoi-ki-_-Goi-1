"""Materialize SSI minute bars in a process separate from the WebSocket collector."""
from __future__ import annotations

import signal
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.sli import config, database
from src.sli.collector_spool import CollectorSpool
from src.sli.worker_lock import CollectorWorkerLock, WorkerAlreadyRunning


def main() -> int:
    stop = threading.Event()
    for signum in (signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, lambda *_: stop.set())
    lock = CollectorWorkerLock(str(config.DB_PATH) + ".bar")
    try:
        lock.acquire()
    except WorkerAlreadyRunning:
        print("SSI bar worker đã chạy; bỏ qua lần khởi động trùng.", flush=True)
        return 0
    spool = CollectorSpool()
    delay = 0.25
    # Baseline thresholds depend on the symbol/session/phase, not the current
    # minute. Reuse the compact thresholds across spool batches so backlog
    # recovery does not rescan months of history for every minute bar.
    alert_threshold_cache = {}
    try:
        while True:
            # Raw quote/trade writes have priority. Bar materialization waits
            # while the durable live-ingest journal contains pending rows.
            raw_backlog = spool.depth("quote") + spool.depth("trade")
            if raw_backlog:
                if stop.is_set():
                    break
                stop.wait(0.1)
                continue
            rows = spool.peek("bar", 100)
            if not rows:
                if stop.is_set():
                    break
                stop.wait(0.5)
                continue
            jobs = [(row[1]["observation"], row[1]["observation_id"], row[1]["metrics"])
                    for row in rows]
            try:
                database.refresh_observation_bar_batch(
                    jobs, "ssi", alert_threshold_cache=alert_threshold_cache)
                spool.ack([row[0] for row in rows])
                delay = 0.25
            except Exception as exc:
                print(f"Bar worker chưa ghi được lô; giữ nguyên trong spool: {type(exc).__name__}: {exc}", flush=True)
                if stop.wait(delay):
                    # Leave the durable rows for the next scheduled worker.
                    break
                delay = min(delay * 2, 5.0)
    finally:
        spool.close()
        lock.release()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
