from __future__ import annotations

import logging
import os
import time
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from mesh.regions import OutOfTime, Regions
from mesh.triangles import NotAMesh, looks_like_stl, read_mesh
from shared.built_solid import count, measure
from shared.error_reporting import report_failure

logger = logging.getLogger(__name__)

MESH_EXTENSIONS = {".stl"}
UNITS = {"mm": 1.0, "cm": 10.0, "m": 1000.0, "in": 25.4, "ft": 304.8}
MAX_TRIANGLES = 200_000
FACES_SECONDS = 480.0
MAX_FACES = 6000
MAX_PIECES_LEFT = 150
REBUILDS = 8
REREAD_VOLUME_SHARE = 2.0e-3


class MeshRefused(Exception):

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class Conversion:
    step_path: str
    report: dict[str, Any] = field(default_factory=dict)


def _plural(n: int, one: str, many: str | None = None) -> str:
    return f"{n:,} {one if n == 1 else (many or one + 's')}"


def _too_many_pieces(left_flat: int) -> str:
    return (f"{left_flat:,} small flat pieces of the mesh belong to curved faces that could not be rebuilt (a thread, a free-form surface; up to "
            f"{MAX_PIECES_LEFT} such pieces are let through). The features found on such a part would be wrong: export the part from its CAD system as STEP.")


def build_solid(data: bytes, unit: str = "mm") -> tuple[Any, dict[str, Any]]:
    if unit not in UNITS:
        raise MeshRefused("unknown_unit", f"The unit must be one of {', '.join(UNITS)}.")
    if not looks_like_stl(data):
        raise MeshRefused("not_stl", "The file is not an STL file.")
    try:
        mesh = read_mesh(data, scale=UNITS[unit])
    except NotAMesh as refused:
        raise MeshRefused("unreadable", refused.args[0]) from None
    triangles = len(mesh.triangles)
    if triangles > MAX_TRIANGLES:
        raise MeshRefused("too_many_triangles", f"The mesh has {triangles:,} triangles; up to {MAX_TRIANGLES:,} are read. Export it more coarsely, or export the part as STEP.")
    if not mesh.closed:
        found = []
        if mesh.open_edges:
            found.append(f"{_plural(mesh.open_edges, 'edge')} with a triangle on one side only")
        if mesh.crowded_edges:
            found.append(f"{_plural(mesh.crowded_edges, 'edge')} shared by more than two triangles")
        raise MeshRefused("not_closed", f"The mesh is not a closed skin ({' and '.join(found)}), so it has no volume to cost a part from. "
                                        "Export the part again as a solid (watertight) STL, or as STEP.")
    if not any(volume > 0.0 for volume in mesh.skin_volumes):
        raise MeshRefused("no_volume", "The mesh encloses no volume.")

    regions = Regions(mesh, deadline=time.monotonic() + FACES_SECONDS)
    try:
        faces = regions.find()
    except OutOfTime:
        raise MeshRefused("too_slow", f"The mesh's faces were not all found within {FACES_SECONDS / 60:.0f} minutes: it has more small curved pieces than are rebuilt. "
                                      "Export the part more coarsely, or export it as STEP.") from None
    from mesh.freeform import free_faces, pieces_left
    from mesh.solid_builder import SolidBuilder, Unbuildable
    faces, free_form = free_faces(regions, faces)
    left_flat = pieces_left(regions, faces)
    if left_flat > MAX_PIECES_LEFT:
        raise MeshRefused("free_form", _too_many_pieces(left_flat))
    if len(faces) > MAX_FACES:
        raise MeshRefused("free_form", f"The mesh is a free-form shape: {len(faces):,} pieces of it lie on no face that could be found (up to {MAX_FACES:,} "
                                       "faces are rebuilt). A scanned or sculpted mesh has no faces to find features on; export the part from its CAD system as STEP.")
    straight: set[tuple[int, int]] = set()
    plainer = 0
    try:
        for _ in range(REBUILDS):
            builder = SolidBuilder(regions, faces, straight)
            built = builder.build()
            if not built.wrong_faces:
                break
            flattened, changed = [], False
            for index in built.wrong_faces:
                doubted = ([name for name in builder.round_chains(index, found_only=True) if name not in straight]
                           or [name for name in builder.round_chains(index, found_only=False) if name not in straight])
                if doubted:
                    straight.update(doubted)
                    changed = True
                elif faces[index].surface.kind != "plane":
                    flattened.append(index)
            if not changed and not flattened:
                break
            plainer += len(built.wrong_faces)
            if flattened:
                gone = set(flattened)
                faces = [face for index, face in enumerate(faces) if index not in gone] + [regions.flat(f) for index in flattened for f in faces[index].facets]
    except Unbuildable as why:
        raise MeshRefused("not_a_solid", f"The faces found in the mesh do not make a solid: {why.args[0]}.") from None
    except Exception:  # noqa: BLE001 a kernel refusal is a finding, not a crash
        raise MeshRefused("not_a_solid", f"The faces found in the mesh could not be built into a solid. {report_failure('Building the solid from the mesh', logger)}") from None
    kinds: dict[str, int] = {}
    for face in faces:
        kinds[face.surface.kind] = kinds.get(face.surface.kind, 0) + 1
    left_flat = pieces_left(regions, faces)
    if left_flat > MAX_PIECES_LEFT:
        raise MeshRefused("free_form", _too_many_pieces(left_flat))

    measured = measure(built.shape)
    mesh_volume = float(sum(mesh.skin_volumes))
    slack = 0.0
    for face in faces:
        if face.surface.kind == "free":
            slack += face.slack
        elif face.surface.kind != "plane":
            deep = np.minimum(np.abs(face.surface.distance(regions.probe[face.facets])), 4.0 * regions.regular_depth(face.surface, face.facets))
            slack += float((regions.area[face.facets] * deep).sum())
    allowed = 1.5 * slack + 1.0e-6 * abs(mesh_volume)
    problems = []
    if not measured["valid"]:
        problems.append("the kernel does not accept it as valid")
    if measured["solids"] != built.bodies:
        problems.append(f"{_plural(measured['solids'], 'solid')} for {_plural(built.bodies, 'body', 'bodies')}")
    if measured["open_boundaries"]:
        problems.append(f"{_plural(measured['open_boundaries'], 'open boundary', 'open boundaries')}")
    if built.wrong_faces:
        problems.append(f"{_plural(len(built.wrong_faces), 'face')} not covering what its triangles cover")
    if abs(measured["volume_mm3"] - mesh_volume) > allowed:
        problems.append(f"a volume of {measured['volume_mm3']:.3f} mm3 against the mesh's {mesh_volume:.3f}")
    if problems:
        logger.warning("mesh conversion refused: %s", problems)
        raise MeshRefused("not_a_solid", f"The faces found in the mesh do not make the solid the mesh encloses: {'; '.join(problems)}.")

    area = float(mesh.areas.sum())
    curved_area = float(sum(regions.area[face.facets].sum() for face in faces if face.surface.kind != "plane"))
    report = {
        "format": "stl",
        "unit": unit,
        "triangles": triangles,
        "faces": len(faces),
        "faces_by_kind": dict(sorted(kinds.items())),
        "edges_by_kind": dict(sorted(built.edges.items())),
        "bodies": built.bodies,
        "cavities": built.cavities,
        "curved_area_share": round(curved_area / area, 4) if area > 0.0 else 0.0,
        "volume_mm3": round(measured["volume_mm3"], 4),
        "mesh_volume_mm3": round(mesh_volume, 4),
        "area_mm2": round(measured["area_mm2"], 4),
        "box_mm": [round(v, 4) for v in measured["box_mm"]],
        "max_tolerance_mm": round(measured["max_tolerance_mm"], 6),
        "chord_edge_mm": round(built.worst_chord_mm, 6),
        "faces_made_plainer": plainer,
        "pieces_left_flat": left_flat,
        "precision_mm": float(f"{mesh.precision:.3g}"),
        "gaps_closed_mm": float(f"{mesh.stitched:.3g}"),
        "slits_closed": mesh.filled,
        "triangles_turned": mesh.flipped,
        "triangles_dropped": mesh.dropped,
        "plain_volume_mm3": measured["plain_volume_mm3"],
    }
    return built.shape, report


def write_step(shape, step_path: str, name: str) -> None:
    from OCC.Core.IFSelect import IFSelect_RetDone
    from OCC.Core.Interface import Interface_Static
    from OCC.Core.STEPControl import STEPControl_AsIs, STEPControl_Writer

    writer = STEPControl_Writer()
    Interface_Static.SetCVal("write.step.schema", "AP214IS")
    Interface_Static.SetCVal("write.step.unit", "MM")
    Interface_Static.SetCVal("write.step.product.name", name[:120] or "part")
    if writer.Transfer(shape, STEPControl_AsIs) != IFSelect_RetDone or writer.Write(step_path) != IFSelect_RetDone:
        raise MeshRefused("step_not_written", "The solid was built but could not be written as STEP.")


def read_back(step_path: str) -> dict[str, Any]:
    from OCC.Core.BRepCheck import BRepCheck_Analyzer
    from OCC.Core.BRepGProp import brepgprop
    from OCC.Core.GProp import GProp_GProps
    from OCC.Core.IFSelect import IFSelect_RetDone
    from OCC.Core.STEPControl import STEPControl_Reader
    from OCC.Core.TopAbs import TopAbs_FACE, TopAbs_SOLID

    reader = STEPControl_Reader()
    if reader.ReadFile(step_path) != IFSelect_RetDone:
        raise MeshRefused("step_not_read", "The STEP written could not be read back.")
    reader.TransferRoots()
    shape = reader.OneShape()
    volume = GProp_GProps()
    brepgprop.VolumeProperties(shape, volume)
    return {"valid": bool(BRepCheck_Analyzer(shape).IsValid()), "solids": count(shape, TopAbs_SOLID), "faces": count(shape, TopAbs_FACE), "plain_volume_mm3": volume.Mass()}


def convert_to_step(source_path: str, step_path: str, name: str = "", unit: str = "mm") -> Conversion:
    started = time.time()
    with open(source_path, "rb") as source:
        data = source.read()
    shape, report = build_solid(data, unit)
    write_step(shape, step_path, name or os.path.splitext(os.path.basename(source_path))[0])
    back = read_back(step_path)
    plain = report.pop("plain_volume_mm3")
    if not back["valid"] or back["solids"] != report["bodies"] or back["faces"] < report["faces"] or abs(back["plain_volume_mm3"] - plain) > REREAD_VOLUME_SHARE * max(abs(plain), 1.0e-9):
        try:
            os.unlink(step_path)
        except OSError:
            pass
        raise MeshRefused("reread_differs", f"The STEP written does not read back as the solid built ({back['solids']} solids, {back['faces']} faces, "
                                            f"{'valid' if back['valid'] else 'not valid'}, volume {back['plain_volume_mm3']:.2f} against {plain:.2f} mm3).")
    report.update({"step_bytes": os.path.getsize(step_path), "seconds": round(time.time() - started, 2)})
    return Conversion(step_path=step_path, report=report)
