import pytest
from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeBox

from shared.assembly import MAX_DEPTH, part_totals, read_assembly, write_step
from shared.exceptions import StepReadError, StepWriteError
from shared.solid_measures import measure_solid
from shared.services import StepReader

from conftest import BOX_VOLUME


def test_repeated_instances_collapse_into_quantities(nested_assembly):
    (top,) = read_assembly(nested_assembly).roots
    assert top.name == "Top" and top.quantity == 1
    by_name = {c.name: c for c in top.children}
    assert set(by_name) == {"Sub", "Cyl"}
    assert by_name["Sub"].quantity == 2 and by_name["Cyl"].quantity == 1
    assert {c.name: c.quantity for c in by_name["Sub"].children} == {"Box": 2, "Cyl": 1}


def test_each_instance_keeps_where_it_sits_in_its_parent(nested_assembly):
    (top,) = read_assembly(nested_assembly).roots
    by_name = {c.name: c for c in top.children}
    assert len(by_name["Sub"].placements) == by_name["Sub"].quantity == 2
    assert sorted(p[9] for p in by_name["Sub"].placements) == [0.0, 500.0]
    assert [p[9] for p in by_name["Cyl"].placements] == [900.0]
    box = next(c for c in by_name["Sub"].children if c.name == "Box")
    assert sorted(p[9] for p in box.placements) == [0.0, 50.0]
    assert by_name["Cyl"].placements[0][:9] == [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]


def test_total_quantities_multiply_down_the_tree(nested_assembly):
    assembly = read_assembly(nested_assembly)
    names = {n.definition: n.name for n in _leaves(assembly.roots)}
    totals = {names[d]: q for d, q in part_totals(assembly.roots).items()}
    assert totals == {"Box": 4, "Cyl": 3}


def test_each_distinct_part_definition_is_returned_once(nested_assembly):
    assembly = read_assembly(nested_assembly)
    assert len(assembly.shapes) == 2
    volumes = sorted(round(measure_solid(s)["volume"]) for s in assembly.shapes.values())
    assert volumes[1] == BOX_VOLUME


def test_a_single_part_step_is_one_root_part(tmp_path):
    path = str(tmp_path / "part.step")
    write_step(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), path)
    assembly = read_assembly(path)
    (root,) = assembly.roots
    assert root.children == [] and root.quantity == 1
    assert list(assembly.shapes) == [root.definition]
    assert round(measure_solid(assembly.shapes[root.definition])["volume"]) == BOX_VOLUME


def test_a_written_part_reads_back_with_the_same_volume(tmp_path):
    path = str(tmp_path / "out.step")
    write_step(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), path)
    assert round(measure_solid(StepReader().read(path))["volume"]) == BOX_VOLUME


def _rounded_block():
    from OCC.Core.BRepFilletAPI import BRepFilletAPI_MakeFillet
    from OCC.Core.TopAbs import TopAbs_EDGE
    from OCC.Core.TopExp import TopExp_Explorer
    from OCC.Core.TopoDS import topods

    block = BRepPrimAPI_MakeBox(60, 40, 20).Shape()
    rounded = BRepFilletAPI_MakeFillet(block)
    edges = TopExp_Explorer(block, TopAbs_EDGE)
    while edges.More():
        rounded.Add(3.0, topods.Edge(edges.Current()))
        edges.Next()
    return rounded.Shape()


def test_a_written_part_carries_no_second_copy_of_its_edges(tmp_path):
    from OCC.Core.Interface import Interface_Static
    from OCC.Core.STEPControl import STEPControl_AsIs, STEPControl_Writer

    part = _rounded_block()
    lean = tmp_path / "lean.step"
    write_step(part, str(lean))
    text = lean.read_text()
    assert "PCURVE" not in text and "SURFACE_CURVE" not in text and "SEAM_CURVE" not in text
    Interface_Static.SetIVal("write.surfacecurve.mode", 1)
    try:
        writer = STEPControl_Writer()
        writer.Transfer(part, STEPControl_AsIs)
        full = tmp_path / "full.step"
        writer.Write(str(full))
    finally:
        Interface_Static.SetIVal("write.surfacecurve.mode", 0)
    assert "PCURVE" in full.read_text()
    assert lean.stat().st_size < 0.75 * full.stat().st_size
    as_written, kernels_way, true = (measure_solid(shape) for shape in (StepReader().read(str(lean)), StepReader().read(str(full)), part))
    assert as_written["volume"] == pytest.approx(true["volume"], rel=1e-4) and kernels_way["volume"] == pytest.approx(true["volume"], rel=1e-4)
    assert as_written["surface_area"] == pytest.approx(true["surface_area"], rel=1e-4)


def test_a_part_is_written_lean_whatever_was_written_before(tmp_path):
    from OCC.Core.Interface import Interface_Static

    Interface_Static.SetIVal("write.surfacecurve.mode", 1)
    path = tmp_path / "after.step"
    write_step(_rounded_block(), str(path))
    assert "PCURVE" not in path.read_text()


def test_prefix_keeps_definition_ids_unique_across_files(nested_assembly):
    a = read_assembly(nested_assembly, prefix="0:")
    b = read_assembly(nested_assembly, prefix="1:")
    assert not set(a.shapes) & set(b.shapes)


def test_missing_and_garbage_files_raise_step_read_error(tmp_path):
    with pytest.raises(StepReadError):
        read_assembly(str(tmp_path / "missing.step"))
    garbage = tmp_path / "garbage.step"
    garbage.write_text("not a step file")
    with pytest.raises(StepReadError):
        read_assembly(str(garbage))


def _labels(path):
    from OCC.Core.STEPCAFControl import STEPCAFControl_Reader
    from OCC.Core.TDF import TDF_Label, TDF_LabelSequence
    from OCC.Core.TDocStd import TDocStd_Document
    from OCC.Core.XCAFDoc import XCAFDoc_DocumentTool
    doc = TDocStd_Document("as-read")
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    reader.ReadFile(path)
    reader.Transfer(doc)
    tool = XCAFDoc_DocumentTool.ShapeTool(doc.Main())
    free = TDF_LabelSequence()
    tool.GetFreeShapes(free)
    seen = []
    for i in range(1, free.Length() + 1):
        label, components, names = free.Value(i), TDF_LabelSequence(), []
        tool.GetComponents(label, components)
        for n in range(1, components.Length() + 1):
            referred = TDF_Label()
            tool.GetReferredShape(components.Value(n), referred)
            names.append(referred.GetLabelName())
        seen.append((label.GetLabelName(), tool.IsAssembly(label), names))
    return seen


def _count(shape, kind):
    from OCC.Core.TopExp import TopExp_Explorer
    found, walk = 0, TopExp_Explorer(shape, kind)
    while walk.More():
        found += 1
        walk.Next()
    return found


def test_a_product_written_as_a_solid_and_loose_surfaces_is_one_part_made_of_its_solid(solid_with_surfaces):
    from OCC.Core.TopAbs import TopAbs_FACE, TopAbs_SOLID
    assert _labels(solid_with_surfaces) == [("FRAME", True, ["SOLID", "COMPOUND"])]

    assembly = read_assembly(solid_with_surfaces)
    (root,) = assembly.roots
    assert (root.name, root.kind, root.quantity, root.children) == ("FRAME", "part", 1, [])
    assert list(assembly.shapes) == [root.definition]
    shape = assembly.shapes[root.definition]
    assert (_count(shape, TopAbs_SOLID), _count(shape, TopAbs_FACE)) == (1, 6)
    measured = measure_solid(shape)
    assert round(measured["volume"]) == BOX_VOLUME
    assert round(measured["surface_area"]) == 2 * (10 * 20 + 20 * 30 + 10 * 30)
    assert part_totals(assembly.roots) == {root.definition: 1}


def test_a_product_written_as_several_solid_bodies_is_one_part_of_those_solids(tmp_path):
    from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeCylinder
    from OCC.Core.TopAbs import TopAbs_SOLID
    from conftest import compound_of, loose_surfaces, write_as_bodies
    path = write_as_bodies(compound_of(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), BRepPrimAPI_MakeCylinder(5, 40).Shape(), loose_surfaces()),
                           str(tmp_path / "weldment.step"), "WELDMENT", one_solid_each=True)
    assert _labels(path) == [("WELDMENT", True, ["SOLID", "SOLID", "COMPOUND"])]
    assembly = read_assembly(path)
    (root,) = assembly.roots
    assert (root.name, root.kind, root.children) == ("WELDMENT", "part", [])
    assert _count(assembly.shapes[root.definition], TopAbs_SOLID) == 2
    assert round(measure_solid(assembly.shapes[root.definition])["volume"]) == round(BOX_VOLUME + 3.141592653589793 * 25 * 40)


def test_bodies_with_surfaces_and_no_solid_are_a_part_of_those_surfaces_and_points_alone_are_no_part():
    from OCC.Core.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
    from OCC.Core.gp import gp_Pnt
    from OCC.Core.TopAbs import TopAbs_FACE, TopAbs_SOLID
    from conftest import loose_surfaces
    from shared.assembly import _part_shape
    point = BRepBuilderAPI_MakeVertex(gp_Pnt(0, 0, 0)).Vertex()
    kept = _part_shape([loose_surfaces(), point], "QUILT")
    assert (_count(kept, TopAbs_SOLID), _count(kept, TopAbs_FACE)) == (0, 3)
    with pytest.raises(StepReadError, match="no solid and no surface"):
        _part_shape([point], "POINTS")


def test_an_assembly_whose_parts_carry_no_name_stays_an_assembly(tmp_path):
    from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeCylinder
    from OCC.Core.STEPCAFControl import STEPCAFControl_Writer
    from OCC.Core.TDocStd import TDocStd_Document
    from OCC.Core.XCAFDoc import XCAFDoc_DocumentTool
    from conftest import _at
    doc = TDocStd_Document("unnamed")
    tool = XCAFDoc_DocumentTool.ShapeTool(doc.Main())
    box = tool.AddShape(BRepPrimAPI_MakeBox(10, 20, 30).Shape(), False)
    cyl = tool.AddShape(BRepPrimAPI_MakeCylinder(5, 40).Shape(), False)
    top = tool.NewShape()
    tool.AddComponent(top, box, _at(0))
    tool.AddComponent(top, box, _at(50))
    tool.AddComponent(top, cyl, _at(100))
    tool.UpdateAssemblies()
    path = str(tmp_path / "unnamed.step")
    writer = STEPCAFControl_Writer()
    writer.Transfer(doc)
    writer.Write(path)
    assert [names for _, _, names in _labels(path)] == [["SOLID", "SOLID", "SOLID"]]
    assembly = read_assembly(path)
    (root,) = assembly.roots
    assert root.kind == "assembly"
    assert sorted(child.quantity for child in root.children) == [1, 2]
    assert len(assembly.shapes) == 2


def _leaves(nodes):
    for n in nodes:
        if n.kind == "part":
            yield n
        else:
            yield from _leaves(n.children)


def test_nodes_say_whether_they_are_parts_or_assemblies(nested_assembly):
    (top,) = read_assembly(nested_assembly).roots
    assert top.kind == "assembly"
    assert {c.name: c.kind for c in top.children} == {"Sub": "assembly", "Cyl": "part"}


def test_definition_ids_are_label_entries_not_bare_tags(nested_assembly):
    ids = {n.definition for n in _leaves(read_assembly(nested_assembly).roots)}
    assert all(":" in i for i in ids)


def test_a_file_whose_only_sub_assembly_is_empty_still_reads_without_error(tmp_path):
    from OCC.Core.STEPCAFControl import STEPCAFControl_Writer
    from OCC.Core.TDataStd import TDataStd_Name
    from OCC.Core.TDocStd import TDocStd_Document
    from OCC.Core.XCAFDoc import XCAFDoc_DocumentTool
    from conftest import _at
    doc = TDocStd_Document("empty")
    tool = XCAFDoc_DocumentTool.ShapeTool(doc.Main())
    box = tool.AddShape(BRepPrimAPI_MakeBox(1, 1, 1).Shape(), False)
    top, hollow = tool.NewShape(), tool.NewShape()
    TDataStd_Name.Set(top, "Top")
    tool.AddComponent(top, box, _at(0))
    tool.AddComponent(top, hollow, _at(10))
    path = str(tmp_path / "empty.step")
    writer = STEPCAFControl_Writer()
    writer.Transfer(doc)
    writer.Write(path)
    (root,) = read_assembly(path).roots
    assert root.name == "Top" and root.kind == "specification"


def test_a_tree_deeper_than_the_limit_is_refused(tmp_path):
    from OCC.Core.STEPCAFControl import STEPCAFControl_Writer
    from OCC.Core.TDocStd import TDocStd_Document
    from OCC.Core.XCAFDoc import XCAFDoc_DocumentTool
    from conftest import _at
    doc = TDocStd_Document("deep")
    tool = XCAFDoc_DocumentTool.ShapeTool(doc.Main())
    inner = tool.AddShape(BRepPrimAPI_MakeBox(1, 1, 1).Shape(), False)
    for _ in range(MAX_DEPTH + 3):
        outer = tool.NewShape()
        tool.AddComponent(outer, inner, _at(0))
        inner = outer
    tool.UpdateAssemblies()
    path = str(tmp_path / "deep.step")
    writer = STEPCAFControl_Writer()
    writer.Transfer(doc)
    writer.Write(path)
    with pytest.raises(StepReadError, match="deeper"):
        read_assembly(path)


def test_write_step_names_the_operation_that_failed(tmp_path):
    from OCC.Core.TopoDS import TopoDS_Shape
    with pytest.raises(StepWriteError, match="null shape"):
        write_step(TopoDS_Shape(), str(tmp_path / "x.step"))
    with pytest.raises(StepWriteError, match="write STEP"):
        write_step(BRepPrimAPI_MakeBox(1, 1, 1).Shape(), str(tmp_path / "missing-dir" / "x.step"))


def _all(nodes):
    for n in nodes:
        yield n
        yield from _all(n.children)


def test_a_product_with_no_shape_is_a_specification_line_with_no_shape_of_its_own(assembly_with_specification):
    assembly = read_assembly(assembly_with_specification)
    (top,) = assembly.roots
    assert top.kind == "assembly"
    assert {c.name: c.kind for c in top.children} == {"Box": "part", "Spec": "specification"}
    spec = next(c for c in top.children if c.name == "Spec")
    assert spec.definition not in assembly.shapes and spec.quantity == 1 and spec.children == []
    assert list(part_totals(assembly.roots).values()) == [1]


def test_a_mirrored_or_scaled_placement_keeps_its_scale_once():
    from OCC.Core.gp import gp_Ax2, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec

    from shared.assembly import placement_numbers

    mirrored = gp_Trsf()
    mirrored.SetMirror(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)))
    assert placement_numbers(mirrored) == [-1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0]

    doubled = gp_Trsf()
    doubled.SetScale(gp_Pnt(0, 0, 0), 2.0)
    assert placement_numbers(doubled)[:9] == [2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 2.0]

    moved = gp_Trsf()
    moved.SetTranslation(gp_Vec(10.0, -20.0, 30.5))
    assert placement_numbers(moved) == [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 10.0, -20.0, 30.5]
