"""Start normal application entry points with an isolated uploads directory."""

import os
import runpy
import sys
from pathlib import Path

import uvicorn

from app.ingestion import storage

if __name__ == "__main__":
    storage.DATA_DIR = Path(os.environ["DOCUMIND_TEST_UPLOADS"])
    if sys.argv[1] == "api":
        uvicorn.run("app.main:app", host="127.0.0.1", port=0)
    else:
        runpy.run_module("app.worker", run_name="__main__")
