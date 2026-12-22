from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from dev_server import STARTED_AFTER_SECONDS, Supervised, starts_again  # noqa: E402


def test_a_process_that_ended_after_having_started_is_started_again():
    assert starts_again(alive=False, lived_seconds=STARTED_AFTER_SECONDS)
    assert starts_again(alive=False, lived_seconds=3600.0)


def test_a_running_process_is_left_alone():
    assert not starts_again(alive=True, lived_seconds=3600.0)


def test_a_process_that_never_started_waits_for_the_next_change_of_a_file():
    assert not starts_again(alive=False, lived_seconds=0.4)


class _Process:
    def __init__(self, alive: bool):
        self._alive, self.exitcode = alive, None if alive else -9

    def is_alive(self) -> bool:
        return self._alive


def test_the_reloader_asks_for_a_restart_when_the_process_has_died(monkeypatch):
    from uvicorn.supervisors.watchfilesreload import WatchFilesReload

    monkeypatch.setattr(WatchFilesReload, "should_restart", lambda self: None)
    dead = Supervised.__new__(Supervised)
    dead.process, dead._started_at = _Process(False), 0.0
    assert dead.should_restart() == [Path("the server process, which ended")]
    running = Supervised.__new__(Supervised)
    running.process, running._started_at = _Process(True), 0.0
    assert running.should_restart() is None


def test_a_changed_file_is_still_the_reloaders_own_reason(monkeypatch):
    from uvicorn.supervisors.watchfilesreload import WatchFilesReload

    monkeypatch.setattr(WatchFilesReload, "should_restart", lambda self: [Path("main.py")])
    reloader = Supervised.__new__(Supervised)
    reloader.process, reloader._started_at = _Process(True), 0.0
    assert reloader.should_restart() == [Path("main.py")]
