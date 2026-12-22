from __future__ import annotations

import itertools
import logging
import os
import threading
import time
from typing import Callable, Dict, Iterator, Optional

from fastapi import HTTPException

logger = logging.getLogger(__name__)

EXIT_CODE_OVERDUE = 70


def _end_process() -> None:
    os._exit(EXIT_CODE_OVERDUE)


class AnalysisGate:
    def __init__(self, max_concurrent: int, wait_seconds: float, hard_limit_seconds: float,
                 on_overdue: Callable[[], None] = _end_process, clock: Callable[[], float] = time.monotonic):
        self._slots = threading.BoundedSemaphore(max_concurrent)
        self._wait = wait_seconds
        self._limit = hard_limit_seconds
        self._on_overdue = on_overdue
        self._clock = clock
        self._ids = itertools.count()
        self._started: Dict[int, float] = {}
        self._lock = threading.Lock()
        self.max_concurrent = max_concurrent

    def slot(self) -> Iterator[None]:
        if not self._slots.acquire(timeout=self._wait):
            raise HTTPException(status_code=429, detail="CAD engine busy, retry shortly", headers={"Retry-After": "15"})
        key = next(self._ids)
        with self._lock:
            self._started[key] = self._clock()
        try:
            yield
        finally:
            with self._lock:
                del self._started[key]
            self._slots.release()

    def running(self) -> int:
        with self._lock:
            return len(self._started)

    def oldest_seconds(self) -> float:
        with self._lock:
            return max((self._clock() - t for t in self._started.values()), default=0.0)

    def check(self) -> bool:
        if self._limit > 0 and self.oldest_seconds() > self._limit:
            logger.critical(f"[watchdog] an analysis has run for over {self._limit:.0f}s; ending the process so it restarts")
            self._on_overdue()
            return True
        return False

    def start_watchdog(self, interval_seconds: float = 30.0) -> Optional[threading.Thread]:
        if self._limit <= 0:
            return None

        def loop() -> None:
            while True:
                time.sleep(interval_seconds)
                self.check()

        thread = threading.Thread(target=loop, name="analysis-watchdog", daemon=True)
        thread.start()
        return thread
