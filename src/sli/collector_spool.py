"""Durable overflow spool for SSI collector batches (separate from the serving DB)."""
from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path

from . import config


class CollectorSpool:
    def __init__(self, path: Path | None = None):
        self.path = path or (config.DB_PATH.parent / "ssi-collector-spool.sqlite3")
        self._lock = threading.RLock()
        self._db = None

    def _connect(self):
        if self._db is not None:
            return self._db
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=5, check_same_thread=False)
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=FULL")
        db.execute("PRAGMA busy_timeout=5000")
        db.execute("""CREATE TABLE IF NOT EXISTS pending (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kind TEXT NOT NULL CHECK(kind IN ('quote','trade','bar')),
            payload TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        )""")
        db.execute("CREATE INDEX IF NOT EXISTS ix_spool_kind_id ON pending(kind,id)")
        db.commit()
        self._db = db
        return db

    def close(self):
        with self._lock:
            if self._db is not None:
                self._db.close()
                self._db = None

    def put(self, kind: str, item: dict) -> None:
        payload = json.dumps(item, ensure_ascii=False, separators=(",", ":"), default=str)
        with self._lock, self._connect() as db:
            db.execute("INSERT INTO pending(kind,payload) VALUES (?,?)", (kind, payload))

    def peek(self, kind: str, limit: int) -> list[tuple[int, dict]]:
        with self._lock, self._connect() as db:
            rows = db.execute("SELECT id,payload FROM pending WHERE kind=? ORDER BY id LIMIT ?",
                              (kind, max(1, int(limit)))).fetchall()
            return [(row[0], json.loads(row[1])) for row in rows]

    def ack(self, ids: list[int]) -> None:
        if not ids:
            return
        with self._lock, self._connect() as db:
            db.executemany("DELETE FROM pending WHERE id=?", [(int(item_id),) for item_id in ids])

    def requeue(self, kind: str, items: list[dict]) -> None:
        if not items:
            return
        with self._lock, self._connect() as db:
            db.executemany("INSERT INTO pending(kind,payload) VALUES (?,?)", [
                (kind, json.dumps(item, ensure_ascii=False, separators=(",", ":"), default=str))
                for item in items])

    def depth(self, kind: str | None = None) -> int:
        with self._lock, self._connect() as db:
            if kind:
                row = db.execute("SELECT count(*) FROM pending WHERE kind=?", (kind,)).fetchone()
            else:
                row = db.execute("SELECT count(*) FROM pending").fetchone()
            return int(row[0])

    @staticmethod
    def read_depths(path: Path | None = None) -> dict[str, int] | None:
        """Read durable queue depths without creating schema or taking a write lock."""
        spool_path = path or (config.DB_PATH.parent / "ssi-collector-spool.sqlite3")
        if not spool_path.is_file():
            return {"quote": 0, "trade": 0, "bar": 0}
        try:
            db = sqlite3.connect(spool_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.5)
            try:
                db.execute("PRAGMA query_only=ON")
                rows = db.execute("SELECT kind,COUNT(*) FROM pending GROUP BY kind").fetchall()
            finally:
                db.close()
        except sqlite3.Error:
            return None
        depths = {"quote": 0, "trade": 0, "bar": 0}
        depths.update({str(kind): int(count or 0) for kind, count in rows if kind in depths})
        return depths
