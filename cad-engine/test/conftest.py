import os

import pytest

os.environ.setdefault("CAD_ENGINE_API_KEY", "test-key-for-the-cad-engine-tests")
import re

from OCC.Core.BRep import BRep_Builder
from OCC.Core.BRepBuilderAPI import BRepBuilderAPI_MakeFace
from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCC.Core.gp import gp_Dir, gp_Pln, gp_Pnt, gp_Trsf, gp_Vec
from OCC.Core.IFSelect import IFSelect_RetDone
from OCC.Core.Interface import Interface_Static
from OCC.Core.STEPCAFControl import STEPCAFControl_Writer
from OCC.Core.STEPControl import STEPControl_AsIs, STEPControl_Writer
from OCC.Core.TopoDS import TopoDS_Compound
from OCC.Core.TDataStd import TDataStd_Name
from OCC.Core.TDocStd import TDocStd_Document
from OCC.Core.TopLoc import TopLoc_Location
from OCC.Core.XCAFDoc import XCAFDoc_DocumentTool

BOX_VOLUME = 10 * 20 * 30


def _at(x: float) -> TopLoc_Location:
    t = gp_Trsf()
    t.SetTranslation(gp_Vec(x, 0, 0))
    return TopLoc_Location(t)


def _write(doc, path: str) -> str:
    writer = STEPCAFControl_Writer()
    writer.Transfer(doc)
    assert writer.Write(path) == IFSelect_RetDone
    return path


@pytest.fixture
def nested_assembly(tmp_path) -> str:
    doc = TDocStd_Document("test-assembly")
    tool = XCAFDoc_DocumentTool.ShapeTool(doc.Main())
    box = tool.AddShape(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), False)
    cyl = tool.AddShape(BRepPrimAPI_MakeCylinder(5, 40).Shape(), False)
    sub, top = tool.NewShape(), tool.NewShape()
    for label, name in ((box, "Box"), (cyl, "Cyl"), (sub, "Sub"), (top, "Top")):
        TDataStd_Name.Set(label, name)
    tool.AddComponent(sub, box, _at(0))
    tool.AddComponent(sub, box, _at(50))
    tool.AddComponent(sub, cyl, _at(100))
    tool.AddComponent(top, sub, _at(0))
    tool.AddComponent(top, sub, _at(500))
    tool.AddComponent(top, cyl, _at(900))
    tool.UpdateAssemblies()
    return _write(doc, str(tmp_path / "assembly.step"))


@pytest.fixture
def assembly_with_specification(tmp_path) -> str:
    doc = TDocStd_Document("test-assembly")
    tool = XCAFDoc_DocumentTool.ShapeTool(doc.Main())
    empty = TopoDS_Compound()
    BRep_Builder().MakeCompound(empty)
    box = tool.AddShape(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), False)
    spec, top = tool.AddShape(empty, False), tool.NewShape()
    for label, name in ((box, "Box"), (spec, "Spec"), (top, "Top")):
        TDataStd_Name.Set(label, name)
    tool.AddComponent(top, box, _at(0))
    tool.AddComponent(top, spec, _at(0))
    tool.UpdateAssemblies()
    return _write(doc, str(tmp_path / "assembly-with-spec.step"))


@pytest.fixture
def named_box(tmp_path) -> str:
    doc = TDocStd_Document("test-part")
    tool = XCAFDoc_DocumentTool.ShapeTool(doc.Main())
    TDataStd_Name.Set(tool.AddShape(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), False), "Box")
    return _write(doc, str(tmp_path / "box.step"))


def compound_of(*shapes):
    whole, builder = TopoDS_Compound(), BRep_Builder()
    builder.MakeCompound(whole)
    for shape in shapes:
        builder.Add(whole, shape)
    return whole


def loose_surfaces(count: int = 3):
    return compound_of(*[BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(50 + 10 * i, 0, 0), gp_Dir(0, 0, 1)), 0, 1, 0, 1).Face() for i in range(count)])


def write_as_bodies(shape, path: str, product: str, one_solid_each: bool = False) -> str:
    writer = STEPControl_Writer()
    was = Interface_Static.IVal("write.step.assembly")
    assert Interface_Static.SetIVal("write.step.assembly", 0)
    try:
        assert writer.Transfer(shape, STEPControl_AsIs) == IFSelect_RetDone
        assert writer.Write(path) == IFSelect_RetDone
    finally:
        Interface_Static.SetIVal("write.step.assembly", was)
    with open(path) as handle:
        text = handle.read()
    text, named = re.subn(r"=\s*PRODUCT\s*\(\s*'[^']*'\s*,\s*'[^']*'", f"= PRODUCT('{product}','{product}'", text, count=1)
    assert named == 1
    kinds = dict(re.findall(r"#(\d+)\s*=\s*([A-Z0-9_]+)\s*\(", text))
    found = next(m for m in re.finditer(r"#(\d+)\s*=\s*SHAPE_REPRESENTATION\s*\(\s*'[^']*'\s*,\s*\(([^)]*)\)\s*,\s*(#\d+)\s*\)\s*;", text)
                 if any(kinds.get(item.strip()[1:]) == "MANIFOLD_SOLID_BREP" for item in m.group(2).split(",")))
    own, items, context = found.group(1), [item.strip() for item in found.group(2).split(",")], found.group(3)
    held = lambda kind: [item for item in items if kinds.get(item[1:]) == kind]
    solids, surfaces = held("MANIFOLD_SOLID_BREP"), held("SHELL_BASED_SURFACE_MODEL")
    groups = [("ADVANCED_BREP_SHAPE_REPRESENTATION", [solid]) for solid in solids] if one_solid_each else [("ADVANCED_BREP_SHAPE_REPRESENTATION", solids)]
    groups += [("MANIFOLD_SURFACE_SHAPE_REPRESENTATION", surfaces)] if surfaces else []
    next_id = max(int(number) for number in kinds) + 1
    lines = [f"#{own} = SHAPE_REPRESENTATION('',({','.join(held('AXIS2_PLACEMENT_3D'))}),{context});"]
    for n, (kind, members) in enumerate(groups):
        lines.append(f"#{next_id + 2 * n} = {kind}('',({','.join(members)}),{context});")
        lines.append(f"#{next_id + 2 * n + 1} = SHAPE_REPRESENTATION_RELATIONSHIP('','',#{own},#{next_id + 2 * n});")
    with open(path, "w") as handle:
        handle.write(text[:found.start()] + "\n".join(lines) + text[found.end():])
    return path


@pytest.fixture
def solid_with_surfaces(tmp_path) -> str:
    return write_as_bodies(compound_of(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), loose_surfaces()), str(tmp_path / "frame.step"), "FRAME")
