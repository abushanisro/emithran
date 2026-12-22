from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set

from OCC.Core.BRep import BRep_Builder
from OCC.Core.IFSelect import IFSelect_RetDone
from OCC.Core.Interface import Interface_Static
from OCC.Core.STEPCAFControl import STEPCAFControl_Reader
from OCC.Core.STEPControl import STEPControl_AsIs, STEPControl_Writer
from OCC.Core.TCollection import TCollection_AsciiString
from OCC.Core.TDF import TDF_Label, TDF_LabelSequence, TDF_Tool
from OCC.Core.TDocStd import TDocStd_Document
from OCC.Core.TopAbs import TopAbs_FACE, TopAbs_SOLID
from OCC.Core.TopExp import TopExp_Explorer
from OCC.Core.TopoDS import TopoDS_Compound, TopoDS_Shape
from OCC.Core.XCAFDoc import XCAFDoc_DocumentTool

from shared.exceptions import StepReadError, StepWriteError

MAX_DEPTH = 64

BODY_NAMES = ("COMPOUND", "COMPSOLID", "SOLID", "SHELL", "FACE", "WIRE", "EDGE", "VERTEX")
_PRODUCT_NAME = re.compile(rb"=\s*PRODUCT\s*\(\s*'(" + "|".join(BODY_NAMES).encode() + rb")'")


@dataclass
class Node:
    definition: str
    name: str
    kind: str
    quantity: int = 1
    children: List["Node"] = field(default_factory=list)
    placements: List[List[float]] = field(default_factory=list)


@dataclass
class Assembly:
    roots: List[Node]
    shapes: Dict[str, TopoDS_Shape]


def read_assembly(step_path: str, prefix: str = "") -> Assembly:
    if not os.path.exists(step_path):
        raise StepReadError(f"STEP file does not exist: {step_path}")

    doc = TDocStd_Document("emithran-assembly")
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    if reader.ReadFile(step_path) != IFSelect_RetDone:
        raise StepReadError("Failed to read STEP file")
    if not reader.Transfer(doc):
        raise StepReadError("Failed to transfer STEP file to the assembly document")

    tool = XCAFDoc_DocumentTool.ShapeTool(doc.Main())
    shapes: Dict[str, TopoDS_Shape] = {}
    products_named_as_bodies = _products_named_as_bodies(step_path)

    def entry(label: TDF_Label) -> str:
        text = TCollection_AsciiString()
        TDF_Tool.Entry(label, text)
        return f"{prefix}{text.ToCString()}"

    def build(label: TDF_Label, depth: int) -> Node:
        if depth > MAX_DEPTH:
            raise StepReadError(f"Assembly nested deeper than {MAX_DEPTH} levels")
        definition = TDF_Label()
        if tool.IsReference(label):
            tool.GetReferredShape(label, definition)
        else:
            definition = label
        key = entry(definition)
        name = definition.GetLabelName() or key

        if not tool.IsAssembly(definition):
            shape = tool.GetShape(definition)
            if shape is None or shape.IsNull() or not (_holds(shape, TopAbs_SOLID) or _holds(shape, TopAbs_FACE)):
                return Node(key, name, "specification")
            shapes.setdefault(key, shape)
            return Node(key, name, "part")

        components = TDF_LabelSequence()
        tool.GetComponents(definition, components)
        if components.Length() == 0:
            return Node(key, name, "empty_assembly")

        bodies = _bodies(tool, components, products_named_as_bodies)
        if bodies is not None:
            shapes.setdefault(key, _part_shape(bodies, name))
            return Node(key, name, "part")

        children: List[Node] = []
        by_definition: Dict[str, Node] = {}
        for i in range(1, components.Length() + 1):
            component = components.Value(i)
            child = build(component, depth + 1)
            placement = _placement(tool, component)
            if child.definition in by_definition:
                by_definition[child.definition].quantity += 1
                by_definition[child.definition].placements.append(placement)
            else:
                child.placements.append(placement)
                by_definition[child.definition] = child
                children.append(child)
        return Node(key, name, "assembly", children=children)

    free = TDF_LabelSequence()
    tool.GetFreeShapes(free)
    if free.Length() == 0:
        raise StepReadError("STEP file contains no shapes")
    return Assembly([build(free.Value(i), 0) for i in range(1, free.Length() + 1)], shapes)


def _placement(tool, label: TDF_Label) -> List[float]:
    return placement_numbers(tool.GetLocation(label).Transformation())


def placement_numbers(trsf) -> List[float]:
    return [round(trsf.Value(r, c), 9) for r in (1, 2, 3) for c in (1, 2, 3)] + [round(trsf.Value(r, 4), 6) for r in (1, 2, 3)]


def _products_named_as_bodies(step_path: str) -> Set[str]:
    with open(step_path, "rb") as handle:
        return {found.group(1).decode() for found in _PRODUCT_NAME.finditer(handle.read())}


def _holds(shape: TopoDS_Shape, kind) -> bool:
    return TopExp_Explorer(shape, kind).More()


def _bodies(tool, components: TDF_LabelSequence, products_named_as_bodies: Set[str]) -> Optional[List[TopoDS_Shape]]:
    bodies: List[TopoDS_Shape] = []
    for i in range(1, components.Length() + 1):
        component, body = components.Value(i), TDF_Label()
        if not tool.IsReference(component) or not tool.GetReferredShape(component, body) or tool.IsAssembly(body):
            return None
        shape = tool.GetShape(component)
        if shape is None or shape.IsNull():
            return None
        kind, name = int(shape.ShapeType()), body.GetLabelName()
        if kind >= len(BODY_NAMES) or name != BODY_NAMES[kind] or name in products_named_as_bodies:
            return None
        bodies.append(shape)
    return bodies


def _part_shape(bodies: List[TopoDS_Shape], name: str) -> TopoDS_Shape:
    kept = [body for body in bodies if _holds(body, TopAbs_SOLID)] or [body for body in bodies if _holds(body, TopAbs_FACE)]
    if not kept:
        raise StepReadError(f"Part '{name}' has no solid and no surface")
    if len(kept) == 1:
        return kept[0]
    whole, builder = TopoDS_Compound(), BRep_Builder()
    builder.MakeCompound(whole)
    for body in kept:
        builder.Add(whole, body)
    return whole


def part_totals(roots: List[Node]) -> Dict[str, int]:
    totals: Dict[str, int] = {}

    def walk(node: Node, factor: int) -> None:
        factor *= node.quantity
        if node.kind == "part":
            totals[node.definition] = totals.get(node.definition, 0) + factor
        for child in node.children:
            walk(child, factor)

    for root in roots:
        walk(root, 1)
    return totals


def write_step(shape: TopoDS_Shape, path: str) -> None:
    if shape.IsNull():
        raise StepWriteError("Cannot write a null shape")
    Interface_Static.SetIVal("write.surfacecurve.mode", 0)
    writer = STEPControl_Writer()
    if writer.Transfer(shape, STEPControl_AsIs) != IFSelect_RetDone:
        raise StepWriteError("Failed to transfer the shape to the STEP model")
    if writer.Write(path) != IFSelect_RetDone:
        raise StepWriteError(f"Failed to write STEP file: {path}")
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        raise StepWriteError(f"STEP file was not created: {path}")
