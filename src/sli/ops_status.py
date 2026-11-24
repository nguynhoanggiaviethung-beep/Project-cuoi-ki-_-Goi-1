"""Atomic, low-volume operational heartbeat kept outside the hot SQLite DB."""
from __future__ import annotations

import json
import os
import tempfile
from datetime import datetime

from . import config


OPS_DIR = config.DB_PATH.parent / "ops"
HEARTBEAT_PATH = OPS_DIR / "collector-heartbeat.json"
_LAST_HEARTBEAT_MINUTE = None


def write_collector_heartbeat(run_id, process_id, state):
    global _LAST_HEARTBEAT_MINUTE
    OPS_DIR.mkdir(parents=True, exist_ok=True)
    now = datetime.now(config.TIMEZONE)
    payload = {
        "run_id": run_id,
        "process_id": process_id,
        "heartbeat_at": now.isoformat(timespec="seconds"),
        "state": state,
    }
    fd, temp_name = tempfile.mkstemp(prefix="collector-heartbeat-", suffix=".tmp", dir=OPS_DIR)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(payload, stream, ensure_ascii=False, separators=(",", ":"), default=str)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp_name, HEARTBEAT_PATH)
        # Retain one small liveness marker per minute for same-session coverage
        # audits; never write per-quote state or credentials to this file.
        minute_key = (str(run_id), now.strftime("%Y%m%d-%H%M"))
        if minute_key != _LAST_HEARTBEAT_MINUTE:
            history_path = OPS_DIR / f"collector-heartbeat-{now:%Y%m%d}.jsonl"
            with history_path.open("a", encoding="utf-8") as history:
                history.write(json.dumps({"run_id": run_id, "heartbeat_at": payload["heartbeat_at"]},
                                         separators=(",", ":")) + "\n")
                history.flush()
                os.fsync(history.fileno())
            _LAST_HEARTBEAT_MINUTE = minute_key
    finally:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass


def read_collector_heartbeat():
    try:
        with HEARTBEAT_PATH.open("r", encoding="utf-8") as stream:
            payload = json.load(stream)
        return payload if isinstance(payload, dict) else None
    except (OSError, ValueError, TypeError):
        return None
