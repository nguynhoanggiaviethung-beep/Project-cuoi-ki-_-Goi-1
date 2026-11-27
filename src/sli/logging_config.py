"""Consistent console logging for API and SSI worker processes."""
from __future__ import annotations

import logging
import sys


def configure_logging(component: str) -> None:
    """Write timestamped, leveled logs to stderr for the process launcher to capture."""
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter(
        f"%(asctime)s %(levelname)s [{component}] %(name)s: %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    ))
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    logging.captureWarnings(True)
