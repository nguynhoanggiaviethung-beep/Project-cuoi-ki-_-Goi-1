"""Create compact data-hub summary tables without running full database bootstrap."""
import os
import sys

sys.path.insert(0, str(__file__).replace("\\scripts\\migrate_datahub_summaries.py", "\\src"))
from sli import database


def main():
    run = database.latest_collector_run(timeout=5)
    if run and run.get("ended_at") is None:
        pid = run.get("process_id")
        if pid:
            try:
                os.kill(int(pid), 0)
            except (OSError, ValueError):
                pass
            else:
                raise SystemExit("Collector còn chạy; chưa tạo schema tổng hợp để tránh tranh chấp SQLite.")
    database.migrate_datahub_summary_schema()
    print("Đã tạo bảng session_coverage_bins và session_quality (chỉ thêm bảng, không sửa dữ liệu hiện có).")


if __name__ == "__main__":
    main()
