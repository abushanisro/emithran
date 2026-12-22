import math
import os
from types import SimpleNamespace as NS

os.environ.setdefault("NODE_ENV", "development")
os.environ["LOG_LEVEL"] = "WARNING"

import pytest  # noqa: E402

pytest.importorskip("parasolid_kit")

import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from parasolid_kit import CurveKind, Sense, SurfaceKind  # noqa: E402

from parasolid.convert import ParasolidRefused, body_faces, build_solids, convert_to_step, header_fields, looks_like_parasolid, reread, write_step  # noqa: E402

AUTH = {"X-API-Key": main._CAD_API_KEY}
P, N = Sense.POSITIVE, Sense.NEGATIVE
TEXT_HEADER = b"**ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz**************************\n**PARASOLID !\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~0123456789**************************\n"


def v3(x, y, z):
    return NS(x=float(x), y=float(y), z=float(z))


class Maker:

    def __init__(self):
        self.points, self.vertices, self.edges, self.fins, self.loops, self.faces, self.surfaces, self.curves = [], [], [], [], [], [], [], []
        self._edge_of = {}

    def vertex(self, x, y, z):
        self.points.append(NS(id=len(self.points), position=v3(x, y, z)))
        self.vertices.append(NS(id=len(self.vertices), point=len(self.points) - 1, tolerance=None))
        return len(self.vertices) - 1

    def curve(self, kind, definition, sense=P):
        self.curves.append(NS(id=len(self.curves), sense=sense, kind=kind, definition=definition))
        return len(self.curves) - 1

    def surface(self, kind, definition, sense=P):
        self.surfaces.append(NS(id=len(self.surfaces), sense=sense, kind=kind, definition=definition))
        return len(self.surfaces) - 1

    def line(self, a, b):
        key = (min(a, b), max(a, b))
        if key not in self._edge_of:
            pa, pb = self.points[self.vertices[key[0]].point].position, self.points[self.vertices[key[1]].point].position
            length = math.dist((pa.x, pa.y, pa.z), (pb.x, pb.y, pb.z))
            curve = self.curve(CurveKind.LINE, NS(point=pa, direction=v3((pb.x - pa.x) / length, (pb.y - pa.y) / length, (pb.z - pa.z) / length)))
            self.edges.append(NS(id=len(self.edges), half_edges=(), start_vertex=key[0], end_vertex=key[1], curve=curve, tolerance=None))
            self._edge_of[key] = len(self.edges) - 1
        return self._edge_of[key]

    def ring(self, centre, normal, x_axis, radius):
        curve = self.curve(CurveKind.CIRCLE, NS(center=centre, normal=normal, x_axis=x_axis, radius=radius))
        self.edges.append(NS(id=len(self.edges), half_edges=(), start_vertex=None, end_vertex=None, curve=curve, tolerance=None))
        return len(self.edges) - 1

    def fin(self, edge, sense, head=None):
        self.fins.append(NS(id=len(self.fins), loop=None, vertex=head, edge=edge, curve=None, sense=sense))
        self.edges[edge].half_edges += (len(self.fins) - 1,)
        return len(self.fins) - 1

    def face(self, surface, loops, sense=P):
        face_id = len(self.faces)
        loop_ids = []
        for fins in loops:
            self.loops.append(NS(id=len(self.loops), face=face_id, half_edges=tuple(fins)))
            for fin in fins:
                self.fins[fin].loop = len(self.loops) - 1
            loop_ids.append(len(self.loops) - 1)
        self.faces.append(NS(id=face_id, loops=tuple(loop_ids), surface=surface, sense=sense))
        return face_id

    def polygon(self, corners, normal, x_axis):
        origin = self.points[self.vertices[corners[0]].point].position
        surface = self.surface(SurfaceKind.PLANE, NS(point=origin, normal=normal, x_axis=x_axis))
        fins = [self.fin(self.line(a, b), P if a < b else N, head=b) for a, b in zip(corners, corners[1:] + corners[:1])]
        return surface, fins

    def brep(self, kind="solid"):
        faces = tuple(f.id for f in self.faces)
        return NS(points=tuple(self.points), vertices=tuple(self.vertices), edges=tuple(self.edges), half_edges=tuple(self.fins), loops=tuple(self.loops),
                  faces=tuple(self.faces), surfaces=tuple(self.surfaces), curves=tuple(self.curves),
                  bodies=(NS(id=0, kind=NS(value=kind), regions=(0, 1)),),
                  regions=(NS(id=0, kind=NS(value="void"), body=0, shells=(1,)), NS(id=1, kind=NS(value="solid"), body=0, shells=(0,))),
                  shells=(NS(id=0, region=1, back_faces=faces, front_faces=()), NS(id=1, region=0, back_faces=(), front_faces=faces)),
                  assemblies=(), instances=(), diagnostics=(), schema_key="SCH_TEST")


def block(a=0.010, b=0.020, c=0.030, hole=None):
    m = Maker()
    corner = {(i, j, k): m.vertex(a * i, b * j, c * k) for k in (0, 1) for j in (0, 1) for i in (0, 1)}
    sides = [
        ([(0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)], v3(0, 0, -1), v3(1, 0, 0)),
        ([(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)], v3(0, 0, 1), v3(1, 0, 0)),
        ([(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)], v3(0, -1, 0), v3(1, 0, 0)),
        ([(0, 1, 0), (0, 1, 1), (1, 1, 1), (1, 1, 0)], v3(0, 1, 0), v3(1, 0, 0)),
        ([(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)], v3(-1, 0, 0), v3(0, 1, 0)),
        ([(1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)], v3(1, 0, 0), v3(0, 1, 0)),
    ]
    built = [m.polygon([corner[key] for key in corners], normal, x_axis) for corners, normal, x_axis in sides]
    inner = {0: [], 1: []}
    if hole:
        axis, x_axis = v3(0, 0, 1), v3(1, 0, 0)
        low = m.ring(v3(a / 2, b / 2, 0), axis, x_axis, hole)
        high = m.ring(v3(a / 2, b / 2, c), axis, x_axis, hole)
        inner[1] = [m.fin(high, N)]
        inner[0] = [m.fin(low, P)]
        wall = m.surface(SurfaceKind.CYLINDER, NS(point=v3(a / 2, b / 2, 0), axis=axis, radius=hole, x_axis=x_axis))
    for index, (surface, fins) in enumerate(built):
        m.face(surface, [fins] + ([inner[index]] if index in inner and inner[index] else []))
    if hole:
        m.face(wall, [[m.fin(high, P)], [m.fin(low, N)]], sense=N)
    return m.brep()


def cylinder(radius=0.004, height=0.010):
    m = Maker()
    axis, x_axis = v3(0, 0, 1), v3(1, 0, 0)
    low = m.ring(v3(0, 0, 0), axis, x_axis, radius)
    high = m.ring(v3(0, 0, height), axis, x_axis, radius)
    m.face(m.surface(SurfaceKind.PLANE, NS(point=v3(0, 0, 0), normal=v3(0, 0, -1), x_axis=x_axis)), [[m.fin(low, N)]])
    m.face(m.surface(SurfaceKind.PLANE, NS(point=v3(0, 0, height), normal=axis, x_axis=x_axis)), [[m.fin(high, P)]])
    m.face(m.surface(SurfaceKind.CYLINDER, NS(point=v3(0, 0, 0), axis=axis, radius=radius, x_axis=x_axis)), [[m.fin(low, P)], [m.fin(high, N)]])
    return m.brep()


class TestWhatAFileIs:
    def test_a_text_and_a_binary_transmit_file_are_known_by_their_first_bytes(self):
        assert looks_like_parasolid(TEXT_HEADER)
        assert looks_like_parasolid(b"PS\x00\x00\x00?: TRANSMIT FILE (deltas) created by modeller version 3201255")
        assert not looks_like_parasolid(b"ISO-10303-21;\nHEADER;")
        assert not looks_like_parasolid(b"PS and nothing more")
        assert not looks_like_parasolid(b"")

    def test_the_text_header_says_which_system_wrote_the_file(self, tmp_path):
        path = tmp_path / "part.x_t"
        path.write_bytes(TEXT_HEADER + b"**PART1;\nMC=AMD64;\nFRU=Parasolid Version 32.1, build 255,  1- 1-2021;\nAPPL=SOLIDWORKS 2021-2021301;\nFORMAT=text;\n**PART2;\nSCH=SCH_3201255_32001;\n**END_OF_HEADER*****\nT51 : TRANSMIT FILE")
        fields = header_fields(str(path))
        assert fields["APPL"] == "SOLIDWORKS 2021-2021301"
        assert fields["FRU"].startswith("Parasolid Version 32.1")
        assert fields["SCH"] == "SCH_3201255_32001"
        binary = tmp_path / "part.x_b"
        binary.write_bytes(b"PS\x00\x00\x00?: TRANSMIT FILE")
        assert header_fields(str(binary)) == {}


class TestTheSolidBuilt:
    def test_a_block_is_one_valid_closed_solid_of_its_exact_volume(self):
        shape, report = build_solids(block())
        assert report["bodies"] == 1 and report["faces"] == 6
        assert report["volume_mm3"] == pytest.approx(10 * 20 * 30, rel=1e-9)
        assert report["area_mm2"] == pytest.approx(2 * (10 * 20 + 20 * 30 + 10 * 30), rel=1e-9)
        assert report["body_details"][0]["box_mm"] == pytest.approx([10, 20, 30], abs=1e-6)
        assert report["max_tolerance_mm"] <= 1e-3 and report["edges_stray_mm"] <= 1e-6

    def test_whole_circles_with_no_vertex_bound_a_round_bar(self):
        shape, report = build_solids(cylinder())
        assert report["faces"] == 3
        assert report["volume_mm3"] == pytest.approx(math.pi * 4 ** 2 * 10, rel=1e-6)
        assert report["area_mm2"] == pytest.approx(2 * math.pi * 4 ** 2 + 2 * math.pi * 4 * 10, rel=1e-6)

    def test_a_hole_is_an_inner_loop_and_a_wall_whose_normal_is_against_its_surface(self):
        shape, report = build_solids(block(hole=0.003))
        assert report["faces"] == 7
        assert report["volume_mm3"] == pytest.approx(10 * 20 * 30 - math.pi * 3 ** 2 * 30, rel=1e-6)
        assert report["area_mm2"] == pytest.approx(2 * (10 * 20 + 20 * 30 + 10 * 30) - 2 * math.pi * 3 ** 2 + 2 * math.pi * 3 * 30, rel=1e-6)

    def test_the_step_written_reads_back_as_the_same_solid(self, tmp_path):
        shape, report = build_solids(block(hole=0.003))
        path = str(tmp_path / "block.step")
        write_step(shape, path, "block with a hole")
        back = reread(path)
        assert back["valid"] and back["solids"] == 1 and back["faces"] == 7
        assert back["plain_volume_mm3"] == pytest.approx(report["volume_mm3"], rel=1e-6)
        assert "block with a hole" in open(path, encoding="latin-1").read()

    def test_a_body_is_built_from_its_own_faces_only(self):
        brep = block()
        assert body_faces(brep, brep.bodies[0]) == [0, 1, 2, 3, 4, 5]
        other = block(0.005, 0.005, 0.005)
        assert body_faces(other, other.bodies[0]) == [0, 1, 2, 3, 4, 5]


class TestWhatIsRefused:
    def test_a_body_with_a_face_missing_does_not_close_and_is_refused(self):
        brep = block()
        brep.shells = (NS(id=0, region=1, back_faces=(0, 1, 2, 3, 4), front_faces=()), brep.shells[1])
        with pytest.raises(ParasolidRefused) as refused:
            build_solids(brep)
        assert refused.value.code == "not_a_solid"
        assert "5 of 5 faces" in refused.value.message and "open boundaries" in refused.value.message

    def test_a_sheet_body_is_refused_as_a_cost_needs_a_volume(self):
        with pytest.raises(ParasolidRefused) as refused:
            build_solids(block_as("sheet"))
        assert refused.value.code == "not_solid"

    def test_an_assembly_is_refused_until_placed_parts_are_read(self):
        brep = block()
        brep.instances = (NS(id=0),)
        with pytest.raises(ParasolidRefused) as refused:
            build_solids(brep)
        assert refused.value.code == "assembly"

    def test_a_face_on_a_surface_its_vertices_are_not_on_is_refused(self):
        brep = block()
        brep.surfaces[1].definition.point = v3(0, 0, 0.031)
        with pytest.raises(ParasolidRefused) as refused:
            build_solids(brep)
        assert refused.value.code in {"unbuilt", "surface_off", "not_a_solid", "too_loose"}

    def test_a_file_that_is_not_parasolid_inside_is_refused_with_the_reason(self, tmp_path):
        path = tmp_path / "broken.x_t"
        path.write_bytes(TEXT_HEADER + b"**PART1;\nFORMAT=text;\n**PART2;\nSCH=SCH_3201255_32001;\n**PART3;\n**END_OF_HEADER*****\nthis is not a transmit stream\n")
        with pytest.raises(ParasolidRefused) as refused:
            convert_to_step(str(path), str(tmp_path / "broken.step"))
        assert refused.value.code == "unreadable"
        assert not (tmp_path / "broken.step").exists()


def block_as(kind):
    brep = block()
    brep.bodies = (NS(id=0, kind=NS(value=kind), regions=(0, 1)),)
    return brep


class TestTheRoute:
    def test_a_file_named_parasolid_that_is_not_one_is_a_bad_request(self):
        with TestClient(main.app) as client:
            answer = client.post("/convert/parasolid-to-step", headers=AUTH, files={"file": ("part.x_t", b"ISO-10303-21;\nHEADER;\n", "application/octet-stream")})
        assert answer.status_code == 400
        assert "Parasolid" in answer.json()["detail"]

    def test_another_extension_is_refused_before_anything_is_read(self):
        with TestClient(main.app) as client:
            answer = client.post("/convert/parasolid-to-step", headers=AUTH, files={"file": ("part.step", TEXT_HEADER, "application/octet-stream")})
        assert answer.status_code == 400

    def test_a_broken_transmit_file_is_a_refusal_with_its_code_not_a_server_error(self):
        with TestClient(main.app) as client:
            answer = client.post("/convert/parasolid-to-step", headers=AUTH,
                                 files={"file": ("part.x_t", TEXT_HEADER + b"**PART1;\n**PART2;\nSCH=SCH_3201255_32001;\n**PART3;\n**END_OF_HEADER*****\nnot a stream\n", "application/octet-stream")})
        assert answer.status_code == 422
        assert answer.json()["detail"]["code"] == "unreadable"

    def test_the_route_needs_the_engine_key(self):
        with TestClient(main.app) as client:
            answer = client.post("/convert/parasolid-to-step", files={"file": ("part.x_t", TEXT_HEADER, "application/octet-stream")})
        assert answer.status_code in (401, 403)

    def test_health_names_the_reader(self):
        with TestClient(main.app) as client:
            parasolid = client.get("/health").json()["parasolid"]
        assert ".x_t" in parasolid["extensions"] and ".x_b" in parasolid["extensions"]
        assert parasolid["parser"] != "unknown"


SAMPLES = os.environ.get("PARASOLID_SAMPLES", "")


@pytest.mark.skipif(not SAMPLES, reason="PARASOLID_SAMPLES names no directory of real Parasolid files")
def test_every_real_file_given_converts_and_reads_back(tmp_path):
    names = sorted(n for n in os.listdir(SAMPLES) if os.path.splitext(n)[1].lower() in {".x_t", ".x_b"})
    assert names, "no .x_t or .x_b file in PARASOLID_SAMPLES"
    for name in names:
        made = convert_to_step(os.path.join(SAMPLES, name), str(tmp_path / (os.path.splitext(name)[0] + ".step")))
        report = made.report
        assert report["faces"] > 0 and report["volume_mm3"] > 0, name
        assert report["max_tolerance_mm"] <= max(0.1, report["source_tolerance_mm"] * 1.5), name
