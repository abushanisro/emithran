from __future__ import annotations

from typing import Any


def count(shape, kind) -> int:
    from OCC.Core.TopExp import TopExp_Explorer
    n, explorer = 0, TopExp_Explorer(shape, kind)
    while explorer.More():
        n += 1
        explorer.Next()
    return n


def measure(shape) -> dict[str, Any]:
    from OCC.Core.Bnd import Bnd_Box
    from OCC.Core.BRepBndLib import brepbndlib
    from OCC.Core.BRepCheck import BRepCheck_Analyzer
    from OCC.Core.BRepGProp import brepgprop
    from OCC.Core.GProp import GProp_GProps
    from OCC.Core.ShapeAnalysis import ShapeAnalysis_FreeBounds, ShapeAnalysis_ShapeTolerance
    from OCC.Core.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_SOLID, TopAbs_VERTEX, TopAbs_WIRE

    volume, area, plain = GProp_GProps(), GProp_GProps(), GProp_GProps()
    brepgprop.VolumeProperties(shape, volume, 1.0e-6)
    brepgprop.SurfaceProperties(shape, area, 1.0e-6)
    brepgprop.VolumeProperties(shape, plain)
    box = Bnd_Box()
    brepbndlib.AddOptimal(shape, box, False, False)
    x0, y0, z0, x1, y1, z1 = box.Get()
    free = ShapeAnalysis_FreeBounds(shape, 1.0e-3, False, False)
    tolerance = ShapeAnalysis_ShapeTolerance()
    return {
        "valid": bool(BRepCheck_Analyzer(shape).IsValid()),
        "solids": count(shape, TopAbs_SOLID),
        "faces": count(shape, TopAbs_FACE),
        "open_boundaries": count(free.GetClosedWires(), TopAbs_WIRE) + count(free.GetOpenWires(), TopAbs_WIRE),
        "max_tolerance_mm": max(tolerance.Tolerance(shape, 1, TopAbs_VERTEX), tolerance.Tolerance(shape, 1, TopAbs_EDGE), tolerance.Tolerance(shape, 1, TopAbs_FACE)),
        "volume_mm3": volume.Mass(),
        "plain_volume_mm3": plain.Mass(),
        "area_mm2": area.Mass(),
        "box_mm": [x1 - x0, y1 - y0, z1 - z0],
    }
