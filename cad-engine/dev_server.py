from __future__ import annotations

import logging
import os
import time
from pathlib import Path
from typing import List, Optional

import uvicorn
from uvicorn.supervisors.watchfilesreload import WatchFilesReload

logger = logging.getLogger("uvicorn.error")

STARTED_AFTER_SECONDS = 10.0


def starts_again(alive: bool, lived_seconds: float) -> bool:
    return not alive and lived_seconds >= STARTED_AFTER_SECONDS


class Supervised(WatchFilesReload):

    _started_at = time.monotonic()

    def startup(self) -> None:
        super().startup()
        self._started_at = time.monotonic()

    def restart(self) -> None:
        super().restart()
        self._started_at = time.monotonic()

    def should_restart(self) -> Optional[List[Path]]:
        changed = super().should_restart()
        if changed:
            return changed
        if starts_again(self.process.is_alive(), time.monotonic() - self._started_at):
            logger.warning("The server process ended by itself (exit code %s): starting it again", self.process.exitcode)
            return [Path("the server process, which ended")]
        return None


def main() -> None:
    config = uvicorn.Config("main:app", host=os.getenv("HOST", "0.0.0.0"), port=int(os.getenv("PORT", "5055")), reload=True)
    server = uvicorn.Server(config)
    Supervised(config, target=server.run, sockets=[config.bind_socket()]).run()


if __name__ == "__main__":
    main()
