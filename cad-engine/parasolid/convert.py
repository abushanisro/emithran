from __future__ import annotations

import logging
import os
import time
from dataclasses import dataclass, field
from typing import Any

from shared.built_solid import count as _count, measure as _measure
from shared.error_reporting import report_failure

logger = logging.getLogger(__name__)

PARASOLID_EXTENSIONS = {".x_t", ".x_b", ".xmt_txt", ".xmt_bin"}

MAX_TOLERANCE_MM = 0.1
MAX_SURFACE_FIT_MM = 0.05
REREAD_VOLUME_SHARE = 2.0e-3


class ParasolidRefused(Exception):

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class ParasolidUnavailable(Exception):
    pass


def looks_like_parasolid(header: bytes) -> bool:
    if header.startswith(b"**ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"):
        return True
    return header.startswith(b"PS") and b"TRANSMIT FILE" in header[:256]


def header_fields(path: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    try:
        with open(path, "rb") as source:
            head = source.read(4096)
    except OSError:
        return fields
    if not head.startswith(b"**ABCDEFGHIJKLMNOPQRSTUVWXYZ"):
        return fields
    text = head.decode("latin-1").split("**END_OF_HEADER", 1)[0]
    for line in text.splitlines():
        if "=" in line and not line.startswith("**"):
            key, _, value = line.partition("=")
            fields[key.strip()] = value.strip().rstrip(";").strip()
    return fields


@dataclass
class Conversion:
    step_path: str
    report: dict[str, Any] = field(default_factory=dict)


def body_faces(brep, body) -> list[int]:
    regions = {r.id: r for r in brep.regions}
    shells = {s.id: s for s in brep.shells}
    wanted: set[int] = set()
    for region_id in body.regions:
        region = regions[region_id]
        if getattr(region.kind, "value", region.kind) != "solid":
            continue
        for shell_id in region.shells:
            shell = shells[shell_id]
            wanted.update(shell.back_faces)
            wanted.update(shell.front_faces)
    return [f.id for f in brep.faces if f.id in wanted]


def build_solids(brep) -> tuple[Any, dict[str, Any]]:
    from OCC.Core.BRep import BRep_Builder
    from OCC.Core.TopoDS import TopoDS_Compound

    from parasolid.solid_builder import SolidBuilder

    if getattr(brep, "assemblies", ()) or getattr(brep, "instances", ()):
        raise ParasolidRefused("assembly", "The file is an assembly of placed parts, which is not read yet: export each part as its own Parasolid or STEP file.")
    if not brep.bodies:
        raise ParasolidRefused("no_body", "The file holds no body.")
    kinds = sorted({getattr(body.kind, "value", str(body.kind)) for body in brep.bodies})
    if kinds != ["solid"]:
        raise ParasolidRefused("not_solid", f"The file holds a {' and a '.join(kinds)} body: only solid bodies are read, as a cost needs a volume.")

    declared = max([e.tolerance or 0.0 for e in brep.edges] + [v.tolerance or 0.0 for v in brep.vertices] + [0.0]) * 1000.0
    allowed = max(MAX_TOLERANCE_MM, declared * 1.5)
    solids, bodies = [], []
    exact_blends = piped_blends = 0
    stray = 0.0
    for index, body in enumerate(brep.bodies, 1):
        face_ids = body_faces(brep, body)
        if not face_ids:
            raise ParasolidRefused("no_faces", f"Body {index} has no faces.")
        builder = SolidBuilder(brep, face_ids)
        shape = builder.build()
        measured = _measure(shape)
        where = f"Body {index} of {len(brep.bodies)}" if len(brep.bodies) > 1 else "The body"
        if builder.report.problems:
            raise ParasolidRefused("unbuilt", f"{where}: {builder.report.problems[0]}" + (f" (and {len(builder.report.problems) - 1} more)" if len(builder.report.problems) > 1 else ""))
        if measured["faces"] < len(face_ids) or measured["solids"] != 1 or measured["open_boundaries"] or not measured["valid"]:
            raise ParasolidRefused("not_a_solid", f"{where} did not close into one valid solid: {measured['faces']} of {len(face_ids)} faces, "
                                                  f"{measured['open_boundaries']} open boundaries, {'valid' if measured['valid'] else 'not valid'}.")
        if measured["max_tolerance_mm"] > allowed:
            raise ParasolidRefused("too_loose", f"{where} could only be closed with a tolerance of {measured['max_tolerance_mm']:.3f} mm (at most {allowed:.3f} mm is taken).")
        worst_fit = max(builder.report.surface_fit_mm.values(), default=0.0)
        if worst_fit > MAX_SURFACE_FIT_MM:
            raise ParasolidRefused("surface_off", f"{where}: a face's vertices are {worst_fit:.3f} mm from the surface built for it.")
        exact_blends += int(builder.stats.get("blends_from_their_supports", 0))
        piped_blends += int(builder.stats.get("blends_as_pipes", 0))
        stray = max(stray, builder.edges_stray())
        solids.append(shape)
        bodies.append({"faces": measured["faces"], "max_tolerance_mm": round(measured["max_tolerance_mm"], 5), "volume_mm3": round(measured["volume_mm3"], 4),
                       "plain_volume_mm3": round(measured["plain_volume_mm3"], 4), "area_mm2": round(measured["area_mm2"], 4), "box_mm": [round(x, 4) for x in measured["box_mm"]]})
    if len(solids) == 1:
        shape = solids[0]
    else:
        compound = TopoDS_Compound()
        maker = BRep_Builder()
        maker.MakeCompound(compound)
        for solid in solids:
            maker.Add(compound, solid)
        shape = compound
    report = {
        "bodies": len(bodies),
        "faces": sum(body["faces"] for body in bodies),
        "volume_mm3": round(sum(body["volume_mm3"] for body in bodies), 4),
        "area_mm2": round(sum(body["area_mm2"] for body in bodies), 4),
        "max_tolerance_mm": max(body["max_tolerance_mm"] for body in bodies),
        "source_tolerance_mm": round(declared, 5),
        "edges_stray_mm": round(stray, 5),
        "fillets_exact": exact_blends,
        "fillets_approximated": piped_blends,
        "body_details": bodies,
    }
    return shape, report


def write_step(shape, step_path: str, name: str) -> None:
    from OCC.Core.IFSelect import IFSelect_RetDone
    from OCC.Core.Interface import Interface_Static
    from OCC.Core.STEPControl import STEPControl_AsIs, STEPControl_Writer

    writer = STEPControl_Writer()
    Interface_Static.SetCVal("write.step.schema", "AP214IS")
    Interface_Static.SetCVal("write.step.unit", "MM")
    Interface_Static.SetCVal("write.step.product.name", name[:120] or "part")
    if writer.Transfer(shape, STEPControl_AsIs) != IFSelect_RetDone or writer.Write(step_path) != IFSelect_RetDone:
        raise ParasolidRefused("step_not_written", "The solid was built but could not be written as STEP.")


def reread(step_path: str) -> dict[str, Any]:
    from OCC.Core.BRepCheck import BRepCheck_Analyzer
    from OCC.Core.BRepGProp import brepgprop
    from OCC.Core.GProp import GProp_GProps
    from OCC.Core.IFSelect import IFSelect_RetDone
    from OCC.Core.STEPControl import STEPControl_Reader
    from OCC.Core.TopAbs import TopAbs_FACE, TopAbs_SOLID

    reader = STEPControl_Reader()
    if reader.ReadFile(step_path) != IFSelect_RetDone:
        raise ParasolidRefused("step_not_read", "The STEP written could not be read back.")
    reader.TransferRoots()
    shape = reader.OneShape()
    volume = GProp_GProps()
    brepgprop.VolumeProperties(shape, volume)
    return {"valid": bool(BRepCheck_Analyzer(shape).IsValid()), "solids": _count(shape, TopAbs_SOLID), "faces": _count(shape, TopAbs_FACE), "plain_volume_mm3": volume.Mass()}


def convert_to_step(source_path: str, step_path: str, name: str = "") -> Conversion:
    started = time.time()
    try:
        from parasolid_kit import ParasolidError, read_brep
    except ImportError as error:
        raise ParasolidUnavailable(str(error)) from error

    try:
        parsed = read_brep(source_path)
    except ParasolidError:
        raise ParasolidRefused("unreadable", f"The file could not be read as a Parasolid transmit file. {report_failure('Reading the Parasolid file', logger)}") from None
    brep = parsed.brep
    if not parsed.complete:
        kinds = sorted({str(getattr(d, "code", "") or "unknown") for d in (getattr(brep, "diagnostics", ()) or ())})[:5]
        logger.warning("Parasolid file not read completely: %s", [getattr(d, "message", "") for d in (getattr(brep, "diagnostics", ()) or ())][:20])
        raise ParasolidRefused("incomplete", "The file holds geometry this reader has no form for" + (f" ({', '.join(kinds)})." if kinds else "."))

    shape, report = build_solids(brep)
    write_step(shape, step_path, name or os.path.splitext(os.path.basename(source_path))[0])
    back = reread(step_path)
    plain = sum(body["plain_volume_mm3"] for body in report["body_details"])
    if not back["valid"] or back["solids"] != report["bodies"] or back["faces"] < report["faces"] or abs(back["plain_volume_mm3"] - plain) > REREAD_VOLUME_SHARE * max(abs(plain), 1.0e-9):
        try:
            os.unlink(step_path)
        except OSError:
            pass
        raise ParasolidRefused("reread_differs", f"The STEP written does not read back as the solid built ({back['solids']} solids, {back['faces']} faces, "
                                                 f"{'valid' if back['valid'] else 'not valid'}, volume {back['plain_volume_mm3']:.2f} against {plain:.2f} mm3).")
    fields = header_fields(source_path)
    for body in report["body_details"]:
        body.pop("plain_volume_mm3", None)
    report.update({
        "format": "parasolid",
        "written_by": fields.get("APPL", ""),
        "kernel_version": fields.get("FRU", ""),
        "schema": getattr(brep, "schema_key", "") or fields.get("SCH", ""),
        "step_bytes": os.path.getsize(step_path),
        "seconds": round(time.time() - started, 2),
    })
    return Conversion(step_path=step_path, report=report)
