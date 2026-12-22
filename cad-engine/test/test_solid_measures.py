import math

import pytest

pytest.importorskip("OCC")

from OCC.Core.BRepAlgoAPI import BRepAlgoAPI_Cut  # noqa: E402
from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder  # noqa: E402
from OCC.Core.gp import gp_Ax2, gp_Dir, gp_Pnt  # noqa: E402

from shared.solid_measures import measure_solid  # noqa: E402


def test_box_volume_area_and_sorted_extents():
    m = measure_solid(BRepPrimAPI_MakeBox(20.0, 50.0, 40.0).Shape())
    assert m["volume"] == pytest.approx(40_000.0, rel=1e-9)
    assert m["surface_area"] == pytest.approx(2 * (20 * 50 + 20 * 40 + 50 * 40), rel=1e-9)
    assert [m["bounding_box"][k] for k in ("length", "width", "height")] == [50.0, 40.0, 20.0]


def test_a_through_hole_takes_its_volume_and_adds_its_wall():
    box = BRepPrimAPI_MakeBox(50.0, 40.0, 20.0).Shape()
    hole = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(25, 20, -1), gp_Dir(0, 0, 1)), 5.0, 22.0).Shape()
    m = measure_solid(BRepAlgoAPI_Cut(box, hole).Shape())
    assert m["volume"] == pytest.approx(50 * 40 * 20 - math.pi * 25 * 20, rel=1e-6)
    assert m["surface_area"] == pytest.approx(2 * (50 * 40 + 50 * 20 + 40 * 20) - 2 * math.pi * 25 + 2 * math.pi * 5 * 20, rel=1e-6)
    assert m["bounding_box"]["length"] == 50.0


def _domed_block():
    from OCC.Core.BRepAlgoAPI import BRepAlgoAPI_Common
    from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeSphere

    box = BRepPrimAPI_MakeBox(gp_Pnt(-125, -60, 0), 250.0, 120.0, 90.0).Shape()
    return BRepAlgoAPI_Common(box, BRepPrimAPI_MakeSphere(gp_Pnt(0, 0, 90 - 719.0), 719.0).Shape()).Shape()


def test_a_domed_part_is_measured_on_its_true_surfaces_not_on_the_reach_of_its_sphere():
    m = measure_solid(_domed_block())
    assert [m["bounding_box"][k] for k in ("length", "width", "height")] == pytest.approx([250.0, 120.0, 90.0], abs=1e-3)


def test_the_size_is_the_same_whether_or_not_the_shape_was_meshed_first():
    from OCC.Core.BRepMesh import BRepMesh_IncrementalMesh

    shape = _domed_block()
    BRepMesh_IncrementalMesh(shape, 0.1, False, 0.5, True).Perform()
    m = measure_solid(shape)
    assert [m["bounding_box"][k] for k in ("length", "width", "height")] == pytest.approx([250.0, 120.0, 90.0], abs=1e-3)

