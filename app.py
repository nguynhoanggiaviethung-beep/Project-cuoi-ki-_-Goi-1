import os

import uvicorn

from src.sli.logging_config import configure_logging

if __name__ == "__main__":
    configure_logging("api")
    uvicorn.run(
        "src.sli.api:app",
        host=os.getenv("SLI_HOST", "127.0.0.1"),
        port=int(os.getenv("SLI_PORT", "8000")),
        reload=False,
        # Keep the shared timestamp/level formatter configured above.
        log_config=None,
    )
