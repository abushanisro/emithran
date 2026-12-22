import os
import struct
import threading
import time

os.environ.setdefault("NODE_ENV", "development")
os.environ["MAX_CONCURRENT_ANALYSES"] = "1"
os.environ["QUEUE_WAIT_SECONDS"] = "1"
os.environ["LOG_LEVEL"] = "WARNING"

import main  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeBox  # noqa: E402
from OCC.Core.IFSelect import IFSelect_RetDone  # noqa: E402
from OCC.Core.IGESControl import IGESControl_Writer  # noqa: E402
from OCC.Core.STEPControl import STEPControl_AsIs, STEPControl_Writer  # noqa: E402
from shared.validators import looks_like_iges  # noqa: E402

AUTH = {"X-API-Key": main._CAD_API_KEY}


@pytest.fixture
def box_step(tmp_path) -> bytes:
    writer = STEPControl_Writer()
    writer.Transfer(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), STEPControl_AsIs)
    path = str(tmp_path / "box.step")
    assert writer.Write(path) == IFSelect_RetDone
    return open(path, "rb").read()


@pytest.fixture
def box_iges(tmp_path) -> bytes:
    writer = IGESControl_Writer()
    writer.AddShape(BRepPrimAPI_MakeBox(10, 20, 30).Shape())
    writer.ComputeModel()
    path = str(tmp_path / "box.igs")
    assert writer.Write(path)
    return open(path, "rb").read()


def _triangles(stl: bytes) -> int:
    count = struct.unpack("<I", stl[80:84])[0]
    assert len(stl) == 84 + 50 * count
    return count


def test_a_step_file_becomes_a_binary_stl(box_step):
    with TestClient(main.app) as client:
        r = client.post("/convert/step-to-stl", files={"file": ("box.step", box_step, "application/step")}, headers=AUTH)
    assert r.status_code == 200
    assert _triangles(r.content) == 12
    assert r.headers["x-stl-triangle-count"] == "12"


def test_an_iges_file_becomes_a_binary_stl(box_iges):
    assert looks_like_iges(box_iges[:512])
    with TestClient(main.app) as client:
        r = client.post("/convert/step-to-stl", files={"file": ("box.igs", box_iges, "application/octet-stream")}, headers=AUTH)
    assert r.status_code == 200
    assert _triangles(r.content) == 12


def test_a_file_that_is_not_iges_is_refused_by_its_content():
    assert not looks_like_iges(b"ISO-10303-21;\nHEADER;")
    assert not looks_like_iges(b"")
    with TestClient(main.app) as client:
        r = client.post("/convert/step-to-stl", files={"file": ("renamed.igs", b"MZ\x90\x00 not a model", "application/octet-stream")}, headers=AUTH)
    assert r.status_code == 400


def test_the_assembly_route_refuses_iges(box_iges):
    with TestClient(main.app) as client:
        r = client.post("/analyze/assembly", files=[("files", ("box.igs", box_iges, "application/octet-stream"))], headers=AUTH)
    assert r.status_code == 400


def test_health_answers_while_a_slow_conversion_is_running(monkeypatch, box_step):
    def slow_convert(self, step_path, stl_path):
        time.sleep(2)
        raise main.ConversionError("stop after the slow part")

    monkeypatch.setattr(main.ConversionService, "convert", slow_convert)
    with TestClient(main.app) as client:
        answered = {}
        worker = threading.Thread(target=lambda: answered.update(
            r=client.post("/convert/step-to-stl", files={"file": ("box.step", box_step, "application/step")}, headers=AUTH)))
        worker.start()
        time.sleep(0.3)
        started = time.monotonic()
        assert client.get("/health").status_code == 200
        assert time.monotonic() - started < 1.0
        assert client.get("/health").json()["load"]["analyses_running"] == 1
        worker.join()
        assert answered["r"].status_code == 422


def test_a_conversion_gets_a_retryable_429_when_every_slot_is_busy(box_step):
    with TestClient(main.app) as client:
        assert main.analysis_gate._slots.acquire(timeout=1)
        try:
            r = client.post("/convert/step-to-stl", files={"file": ("box.step", box_step, "application/step")}, headers=AUTH)
        finally:
            main.analysis_gate._slots.release()
    assert r.status_code == 429
    assert r.headers["retry-after"] == "15"
