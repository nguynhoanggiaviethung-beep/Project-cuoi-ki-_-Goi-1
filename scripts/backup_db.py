"""Create and verify an online SQLite backup of the SLI database."""
from __future__ import annotations
import argparse
import shutil
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from src.sli import config


def tables(conn: sqlite3.Connection) -> list[str]:
    return [row[0] for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )]


def counts(conn: sqlite3.Connection, names: list[str]) -> dict[str, int]:
    result = {}
    for name in names:
        safe = '"' + name.replace('"', '""') + '"'
        result[name] = int(conn.execute(f"SELECT COUNT(*) FROM {safe}").fetchone()[0])
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--destination', type=Path)
    args = parser.parse_args()
    source_path = config.DB_PATH.resolve()
    if not source_path.is_file():
        raise SystemExit(f"Không tìm thấy database nguồn: {source_path}")
    target = (args.destination or source_path.with_name(
        f"{source_path.stem}.backup-before-write-hardening-{datetime.now(config.TIMEZONE):%Y%m%d-%H%M%S}{source_path.suffix}"
    )).resolve()
    if target == source_path or target.exists():
        raise SystemExit(f"Đích backup không hợp lệ hoặc đã tồn tại: {target}")
    source_size = source_path.stat().st_size
    free = shutil.disk_usage(source_path.parent).free
    print(f"source={source_path} bytes={source_size} free_bytes={free}", flush=True)
    if free < source_size:
        raise SystemExit("Dung lượng trống nhỏ hơn kích thước DB; dừng trước khi tạo backup.")
    source_uri = source_path.as_uri() + "?mode=ro"
    src = sqlite3.connect(source_uri, uri=True, timeout=30)
    dst = sqlite3.connect(target, timeout=30)
    try:
        def progress(status, remaining, total):
            if total and (remaining == 0 or remaining % 20000 == 0):
                print(f"backup_pages_remaining={remaining} total_pages={total}", flush=True)
        src.backup(dst, pages=4096, progress=progress, sleep=0.05)
        dst.commit()
        integrity = [row[0] for row in dst.execute("PRAGMA quick_check")]
        if integrity != ["ok"]:
            raise SystemExit(f"Backup quick_check thất bại: {integrity[:10]}")
        source_tables = tables(src)
        target_tables = tables(dst)
        if source_tables != target_tables:
            raise SystemExit("Danh sách bảng nguồn và backup không khớp.")
        source_counts = counts(src, source_tables)
        target_counts = counts(dst, target_tables)
        if source_counts != target_counts:
            mismatches = {key: (source_counts.get(key), target_counts.get(key))
                          for key in source_tables if source_counts.get(key) != target_counts.get(key)}
            raise SystemExit(f"Số dòng nguồn và backup không khớp: {mismatches}")
        print(f"backup={target} bytes={target.stat().st_size} quick_check=ok tables={len(source_tables)}", flush=True)
        for name in source_tables:
            print(f"table={name} source_rows={source_counts[name]} backup_rows={target_counts[name]}", flush=True)
    finally:
        dst.close()
        src.close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
