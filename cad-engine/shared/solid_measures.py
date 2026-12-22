from __future__ import annotations

from typing import Any, Dict, List, Tuple

Vec = Tuple[float, float, float]


def measure_solid(shape: Any) -> Dict[str, Any]:
    from OCC.Core.Bnd import Bnd_Box  # type: ignore
    from OCC.Core.BRepBndLib import brepbndlib  # type: ignore
    from OCC.Core.BRepGProp import brepgprop  # type: ignore
    from OCC.Core.GProp import GProp_GProps  # type: ignore

    volume_props = GProp_GProps()
    surface_props = GProp_GProps()
    brepgprop.VolumeProperties(shape, volume_props)
    brepgprop.SurfaceProperties(shape, surface_props)

    bbox = Bnd_Box()
    brepbndlib.AddOptimal(shape, bbox, False, False)
    xmin, ymin, zmin, xmax, ymax, zmax = bbox.Get()
    extents = sorted([round(xmax - xmin, 4), round(ymax - ymin, 4), round(zmax - zmin, 4)], reverse=True)
    return {
        "volume_props": volume_props,
        "volume": max(volume_props.Mass(), 0.0),
        "surface_area": max(surface_props.Mass(), 0.0),
        "bounding_box": {
            "length": extents[0],
            "width": extents[1],
            "height": extents[2],
            "diagonal": round(((xmax - xmin) ** 2 + (ymax - ymin) ** 2 + (zmax - zmin) ** 2) ** 0.5, 4),
        },
    }


def principal_axes(shape: Any) -> Tuple[Vec, List[Vec]]:
    from OCC.Core.BRepGProp import brepgprop  # type: ignore
    from OCC.Core.GProp import GProp_GProps  # type: ignore

    def vec(p: Any) -> Vec:
        return (float(p.X()), float(p.Y()), float(p.Z()))

    def unit(v: Vec) -> Vec:
        m = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) ** 0.5
        if m < 1e-12:
            raise ValueError("a direction cannot be the zero vector")
        return (v[0] / m, v[1] / m, v[2] / m)

    props = GProp_GProps()
    brepgprop.VolumeProperties(shape, props)
    pp = props.PrincipalProperties()
    moments = pp.Moments()
    axes = [vec(pp.FirstAxisOfInertia()), vec(pp.SecondAxisOfInertia()), vec(pp.ThirdAxisOfInertia())]
    order = sorted(range(3), key=lambda i: moments[i])
    return vec(props.CentreOfMass()), [unit(axes[i]) for i in order]
