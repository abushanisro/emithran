from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field

from parasolid_kit import CurveKind, Sense, SurfaceKind

from OCC.Core.BRep import BRep_Builder, BRep_Tool
from OCC.Core.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeVertex
from OCC.Core.BRepLib import breplib
from OCC.Core.Geom import (Geom_BSplineCurve, Geom_BSplineSurface, Geom_Circle, Geom_ConicalSurface, Geom_CylindricalSurface, Geom_Ellipse, Geom_Line,
                           Geom_OffsetSurface, Geom_Plane, Geom_SphericalSurface, Geom_SurfaceOfLinearExtrusion, Geom_SurfaceOfRevolution, Geom_ToroidalSurface,
                           Geom_TrimmedCurve)
from OCC.Core.Geom2d import Geom2d_BSplineCurve
from OCC.Core.GCPnts import GCPnts_AbscissaPoint
from OCC.Core.GeomAdaptor import GeomAdaptor_Curve
from OCC.Core.GeomAPI import GeomAPI_Interpolate, GeomAPI_PointsToBSplineSurface, GeomAPI_ProjectPointOnCurve
from OCC.Core.GeomFill import GeomFill_Pipe
from OCC.Core.ShapeAnalysis import ShapeAnalysis_Surface
from OCC.Core.ShapeFix import ShapeFix_Shape, ShapeFix_Solid
from OCC.Core.TColgp import TColgp_Array1OfPnt, TColgp_Array1OfPnt2d, TColgp_Array2OfPnt, TColgp_HArray1OfPnt
from OCC.Core.TColStd import TColStd_Array1OfInteger, TColStd_Array1OfReal, TColStd_Array2OfReal
from OCC.Core.TopoDS import TopoDS_Face, TopoDS_Shell, TopoDS_Wire, topods
from OCC.Core.gp import gp_Ax1, gp_Ax2, gp_Ax3, gp_Dir, gp_Pnt, gp_Pnt2d, gp_Vec

logger = logging.getLogger(__name__)

MM = 1000.0
BASE_TOLERANCE = 1.0e-4
ON = 1.0e-3


def pnt(v) -> gp_Pnt:
    return gp_Pnt(v.x * MM, v.y * MM, v.z * MM)


def direction(v) -> gp_Dir:
    return gp_Dir(v.x, v.y, v.z)


def reals(values) -> TColStd_Array1OfReal:
    array = TColStd_Array1OfReal(1, len(values))
    for i, value in enumerate(values, 1):
        array.SetValue(i, float(value))
    return array


def integers(values) -> TColStd_Array1OfInteger:
    array = TColStd_Array1OfInteger(1, len(values))
    for i, value in enumerate(values, 1):
        array.SetValue(i, int(value))
    return array


def _det3(m) -> float:
    return (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))


class Unbuildable(Exception):
    pass


@dataclass
class BuiltSurface:
    surface: object
    kind: SurfaceKind
    flipped: bool = False
    uv: tuple[float, float, bool] = (1.0, 1.0, False)


@dataclass
class Report:
    problems: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    surface_fit_mm: dict[str, float] = field(default_factory=dict)

    def problem(self, text: str) -> None:
        if len(self.problems) < 200:
            self.problems.append(text)

    def note(self, text: str) -> None:
        if len(self.notes) < 12:
            self.notes.append(text)


class SolidBuilder:

    def __init__(self, brep, face_ids=None) -> None:
        self.brep = brep
        self.face_ids = [f.id for f in brep.faces] if face_ids is None else list(face_ids)
        self.points = {p.id: p for p in brep.points}
        self.vertices = {v.id: v for v in brep.vertices}
        self.edges = {e.id: e for e in brep.edges}
        self.fins = {h.id: h for h in brep.half_edges}
        self.loops = {l.id: l for l in brep.loops}
        self.faces = {f.id: f for f in brep.faces}
        self.surfaces = {s.id: s for s in brep.surfaces}
        self.curves = {c.id: c for c in brep.curves}
        self.builder = BRep_Builder()
        self.report = Report()
        self.stats: dict[str, float] = {}
        self._surface: dict[int, BuiltSurface] = {}
        self._analysis: dict[int, object] = {}
        self._curve: dict[int, object] = {}
        self._vertex: dict[int, object] = {}
        self._edge: dict[int, object] = {}
        self._piped: set[int] = set()
        self._dense: dict[int, list] = {}
        self.built_faces: dict[int, object] = {}
        self.context = None
        self.grid_v_fastest: bool | None = None

    def count(self, what: str, by: int = 1) -> None:
        self.stats[what] = self.stats.get(what, 0) + by

    def worst(self, what: str, value: float) -> None:
        self.stats[what] = max(self.stats.get(what, 0.0), value)

    def nurbs_curve(self, d):
        dim, rational, count = d.vertex_dimension, d.rational, d.control_vertex_count
        poles = TColgp_Array1OfPnt(1, count)
        weights = TColStd_Array1OfReal(1, count)
        for i, cv in enumerate(d.control_vertices, 1):
            w = cv[dim - 1] if rational else 1.0
            poles.SetValue(i, gp_Pnt(cv[0] / w * MM, cv[1] / w * MM, cv[2] / w * MM))
            weights.SetValue(i, w)
        curve = Geom_BSplineCurve(poles, weights, reals(d.knots), integers(d.knot_multiplicities), d.degree, False)
        if d.periodic:
            try:
                curve.SetPeriodic()
            except Exception:  # noqa: BLE001 a closed curve the kernel will not wrap stays as it is written
                pass
        return curve

    def nurbs_curve_2d(self, d, uv: tuple[float, float, bool]):
        su, sv, swap = uv
        rational, count = d.rational, d.control_vertex_count
        poles = TColgp_Array1OfPnt2d(1, count)
        weights = TColStd_Array1OfReal(1, count)
        for i, cv in enumerate(d.control_vertices, 1):
            w = cv[2] if rational else 1.0
            u, v = cv[0] / w, cv[1] / w
            if swap:
                u, v = v, u
            poles.SetValue(i, gp_Pnt2d(u * su, v * sv))
            weights.SetValue(i, w)
        return Geom2d_BSplineCurve(poles, weights, reals(d.knots), integers(d.knot_multiplicities), d.degree, False)

    def analysis(self, surface_id: int):
        if surface_id not in self._analysis:
            self._analysis[surface_id] = ShapeAnalysis_Surface(self.surface(surface_id).surface)
        return self._analysis[surface_id]

    def off(self, surface_id: int, point: gp_Pnt) -> float:
        analysis = self.analysis(surface_id)
        return analysis.Value(analysis.ValueOfUV(point, 1.0e-7)).Distance(point)

    def on_both(self, anchor: gp_Pnt, along: gp_Dir, first: int, second: int):
        q = anchor
        for _ in range(16):
            feet = []
            for sid in (first, second):
                analysis, surface = self.analysis(sid), self.surface(sid).surface
                uv = analysis.ValueOfUV(q, 1.0e-7)
                p, du, dv = gp_Pnt(), gp_Vec(), gp_Vec()
                surface.D1(uv.X(), uv.Y(), p, du, dv)
                normal = du.Crossed(dv)
                if normal.Magnitude() < 1.0e-12:
                    return None
                normal.Normalize()
                feet.append((p, normal))
            (p1, n1), (p2, n2) = feet
            if n1.Crossed(n2).Magnitude() < 1.0e-3:
                return None
            rows = ((n1.X(), n1.Y(), n1.Z()), (n2.X(), n2.Y(), n2.Z()), (along.X(), along.Y(), along.Z()))
            rhs = (n1.X() * p1.X() + n1.Y() * p1.Y() + n1.Z() * p1.Z(), n2.X() * p2.X() + n2.Y() * p2.Y() + n2.Z() * p2.Z(),
                   along.X() * anchor.X() + along.Y() * anchor.Y() + along.Z() * anchor.Z())
            det = _det3(rows)
            if abs(det) < 1.0e-12:
                return None
            solved = gp_Pnt(*(_det3(tuple(tuple(rhs[r] if c == k else rows[r][c] for c in range(3)) for r in range(3))) / det for k in range(3)))
            moved = solved.Distance(q)
            q = solved
            if moved < 1.0e-9 and max(q.Distance(p1), q.Distance(p2)) < 1.0e-7:
                return q
        return None

    def filled(self, points: list, surfaces) -> list:
        if len(points) < 2:
            return points
        touching = self.contact(points, surfaces)
        if touching is not None:
            return touching
        try:
            on = [max(self.off(surfaces[0], q), self.off(surfaces[1], q)) <= ON for q in points]
        except Exception:  # noqa: BLE001 a surface with no built form
            self.count("intersection_stretches_as_charted", len(points) - 1)
            return points
        between = max(2, min(24, math.ceil(96 / (len(points) - 1))))
        out = [points[0]]
        for i, (a, b) in enumerate(zip(points, points[1:])):
            chord = gp_Vec(a, b)
            extra = []
            if on[i] and on[i + 1] and chord.Magnitude() > 1.0e-6:
                along = gp_Dir(chord)
                for j in range(1, between):
                    anchor = gp_Pnt(a.X() + chord.X() * j / between, a.Y() + chord.Y() * j / between, a.Z() + chord.Z() * j / between)
                    found = self.on_both(anchor, along, surfaces[0], surfaces[1])
                    if found is None or found.Distance(anchor) > 0.5 * chord.Magnitude():
                        extra = []
                        break
                    extra.append(found)
            self.count("intersection_stretches_from_surfaces" if extra else "intersection_stretches_as_charted")
            out.extend(extra)
            out.append(b)
        return out

    @staticmethod
    def spline(points: list, closed: bool = False):
        kept = []
        for q in points:
            if not kept or kept[-1].Distance(q) > 1.0e-7:
                kept.append(q)
        if closed and len(kept) > 3 and kept[0].Distance(kept[-1]) <= 1.0e-6:
            kept = kept[:-1]
        else:
            closed = False
        if len(kept) < 2:
            raise Unbuildable("a curve through fewer than two distinct points")
        array = TColgp_HArray1OfPnt(1, len(kept))
        for i, q in enumerate(kept, 1):
            array.SetValue(i, q)
        fit = GeomAPI_Interpolate(array, closed, 1.0e-7)
        fit.Perform()
        if not fit.IsDone():
            raise Unbuildable("a curve's points could not be interpolated")
        return fit.Curve()

    @staticmethod
    def chart(d) -> list:
        kept = []
        for p in d.chart_points:
            q = pnt(p)
            if not kept or kept[-1].Distance(q) > 1.0e-7:
                kept.append(q)
        return kept

    def curve(self, curve_id: int):
        if curve_id in self._curve:
            return self._curve[curve_id]
        g = self.curves[curve_id]
        d, kind = g.definition, g.kind
        if kind == CurveKind.LINE:
            built = Geom_Line(pnt(d.point), direction(d.direction))
        elif kind == CurveKind.CIRCLE:
            built = Geom_Circle(gp_Ax2(pnt(d.center), direction(d.normal), direction(d.x_axis)), d.radius * MM)
        elif kind == CurveKind.ELLIPSE:
            built = Geom_Ellipse(gp_Ax2(pnt(d.center), direction(d.normal), direction(d.x_axis)), d.major_radius * MM, d.minor_radius * MM)
        elif kind == CurveKind.NURBS:
            built = self.nurbs_curve(d)
        elif kind == CurveKind.TRIMMED:
            built = self.curve(d.basis_curve)
        elif kind == CurveKind.INTERSECTION:
            points = self.dense(curve_id)
            built = self.spline(points, len(points) > 3 and points[0].Distance(points[-1]) <= 1.0e-6)
        elif kind == CurveKind.SURFACE_PARAMETRIC:
            built = self.lifted(curve_id)
        else:
            raise Unbuildable(f"curve kind {kind.value}")
        self._curve[curve_id] = built
        return built

    def dense(self, curve_id: int) -> list:
        if curve_id not in self._dense:
            d = self.curves[curve_id].definition
            self._dense[curve_id] = self.filled(self.chart(d), d.surfaces)
        return self._dense[curve_id]

    def runs_naturally(self, curve_id: int) -> bool:
        naturally = True
        seen = set()
        while curve_id is not None and curve_id not in seen:
            seen.add(curve_id)
            g = self.curves[curve_id]
            if g.sense == Sense.NEGATIVE:
                naturally = not naturally
            curve_id = g.definition.basis_curve if g.kind == CurveKind.TRIMMED else None
        return naturally

    def base(self, curve_id: int):
        g = self.curves[curve_id]
        while g.kind == CurveKind.TRIMMED:
            g = self.curves[g.definition.basis_curve]
        return g

    def lifted(self, curve_id: int):
        d = self.curves[curve_id].definition
        on = self.surface(d.surface)
        flat = self.nurbs_curve_2d(self.curves[d.parameter_curve].definition, on.uv)
        made = BRepBuilderAPI_MakeEdge(flat, on.surface)
        if not made.IsDone():
            raise Unbuildable("a parameter-space curve could not be laid on its surface")
        edge = made.Edge()
        breplib.BuildCurve3d(edge, 1.0e-5)
        curve, _first, _last = BRep_Tool.Curve(edge)
        if curve is None:
            raise Unbuildable("a parameter-space curve has no 3D form")
        return curve

    def nurbs_surface(self, d, v_fastest: bool):
        nu, nv, dim, rational = d.u_control_vertex_count, d.v_control_vertex_count, d.vertex_dimension, d.rational
        poles = TColgp_Array2OfPnt(1, nu, 1, nv)
        weights = TColStd_Array2OfReal(1, nu, 1, nv)
        for iu in range(nu):
            for iv in range(nv):
                cv = d.control_vertices[iu * nv + iv] if v_fastest else d.control_vertices[iv * nu + iu]
                w = cv[dim - 1] if rational else 1.0
                poles.SetValue(iu + 1, iv + 1, gp_Pnt(cv[0] / w * MM, cv[1] / w * MM, cv[2] / w * MM))
                weights.SetValue(iu + 1, iv + 1, w)
        surface = Geom_BSplineSurface(poles, weights, reals(d.u_knots), reals(d.v_knots), integers(d.u_knot_multiplicities), integers(d.v_knot_multiplicities),
                                      d.u_degree, d.v_degree, False, False)
        for wraps, wrap in ((d.u_periodic, surface.SetUPeriodic), (d.v_periodic, surface.SetVPeriodic)):
            if wraps:
                try:
                    wrap()
                except Exception:  # noqa: BLE001 a closed surface the kernel will not wrap stays as it is written
                    pass
        return surface

    def surface(self, surface_id: int) -> BuiltSurface:
        if surface_id in self._surface:
            return self._surface[surface_id]
        g = self.surfaces[surface_id]
        d, kind = g.definition, g.kind
        if kind == SurfaceKind.PLANE:
            built = BuiltSurface(Geom_Plane(gp_Ax3(pnt(d.point), direction(d.normal), direction(d.x_axis))), kind, uv=(MM, MM, False))
        elif kind == SurfaceKind.CYLINDER:
            built = BuiltSurface(Geom_CylindricalSurface(gp_Ax3(pnt(d.point), direction(d.axis), direction(d.x_axis)), d.radius * MM), kind, uv=(1.0, MM, False))
        elif kind == SurfaceKind.CONE:
            angle = math.atan2(d.sin_half_angle, d.cos_half_angle)
            built = BuiltSurface(Geom_ConicalSurface(gp_Ax3(pnt(d.point), direction(d.axis), direction(d.x_axis)), angle, d.radius * MM), kind,
                                 uv=(1.0, MM / d.cos_half_angle, False))
        elif kind == SurfaceKind.SPHERE:
            built = BuiltSurface(Geom_SphericalSurface(gp_Ax3(pnt(d.center), direction(d.axis), direction(d.x_axis)), d.radius * MM), kind)
        elif kind == SurfaceKind.TORUS:
            built = BuiltSurface(Geom_ToroidalSurface(gp_Ax3(pnt(d.center), direction(d.axis), direction(d.x_axis)), d.major_radius * MM, d.minor_radius * MM), kind)
        elif kind == SurfaceKind.NURBS:
            built = BuiltSurface(self.nurbs_surface(d, self.grid_v_fastest if self.grid_v_fastest is not None else True), kind)
        elif kind == SurfaceKind.OFFSET:
            basis = self.surface(d.basis_surface)
            along = -1.0 if (self.surfaces[d.basis_surface].sense == Sense.NEGATIVE) != basis.flipped else 1.0
            built = BuiltSurface(Geom_OffsetSurface(basis.surface, d.offset * MM * along), kind, flipped=basis.flipped, uv=basis.uv)
        elif kind == SurfaceKind.SWEPT:
            built = BuiltSurface(Geom_SurfaceOfLinearExtrusion(self.bounded(d.section), direction(d.direction)), kind, uv=(1.0, MM, False))
        elif kind == SurfaceKind.SPUN:
            built = BuiltSurface(Geom_SurfaceOfRevolution(self.bounded(d.profile), gp_Ax1(pnt(d.base), direction(d.axis))), kind, flipped=True, uv=(1.0, 1.0, True))
        elif kind == SurfaceKind.BLENDED_EDGE:
            built = BuiltSurface(self.pipe(d), kind)
        else:
            raise Unbuildable(f"surface kind {kind.value}")
        self._surface[surface_id] = built
        return built

    def bounded(self, curve_id: int):
        curve = self.curve(curve_id)
        span = self.interval(curve_id)
        if span is not None and abs(span[1] - span[0]) > 1.0e-9 and not curve.IsPeriodic():
            return Geom_TrimmedCurve(curve, min(span), max(span))
        return curve

    ARC_STATIONS = 13
    ARC_MARGIN = 0.1

    def foot(self, surface_id: int, point: gp_Pnt) -> gp_Pnt:
        analysis = self.analysis(surface_id)
        return analysis.Value(analysis.ValueOfUV(point, 1.0e-7))

    def pipe(self, d, as_pipe: bool = False):
        radius = abs(d.ranges[0]) * MM
        if radius <= 0.0 or abs(abs(d.ranges[0]) - abs(d.ranges[1])) > 1.0e-9:
            raise Unbuildable("a blend whose two offsets differ (not a rolling ball of one radius)")
        spine = self.bounded(d.spine_curve)
        if not as_pipe:
            try:
                surface = self.arcs(d, spine, radius)
                self.count("blends_from_their_supports")
                return surface
            except Unbuildable as why:
                self.report.note(f"a blend of radius {radius:.3f} mm as a pipe: {why.args[0] if why.args else 'no reason given'}")
        self.count("blends_as_pipes")
        pipe = GeomFill_Pipe(spine, radius)
        pipe.Perform(1.0e-5, False)
        surface = pipe.Surface()
        if surface is None:
            raise Unbuildable("a blend's pipe surface could not be built")
        self.worst("worst_pipe_error_mm", pipe.ErrorOnSurf())
        return surface

    END_STATIONS = 3

    def arcs(self, d, spine, radius: float):
        first, last = spine.FirstParameter(), spine.LastParameter()
        if math.isinf(first) or math.isinf(last):
            raise Unbuildable("its spine has no ends")
        for sid in d.supporting_surfaces:
            try:
                self.analysis(sid)
            except Unbuildable as error:
                raise Unbuildable(f"a supporting surface has no built form ({error})") from error
        length = GCPnts_AbscissaPoint.Length(GeomAdaptor_Curve(spine, first, last))
        along = int(min(240, max(16, math.ceil(length / max(0.2 * radius, 1.0e-3)))))
        step = (last - first) / along

        def centre_and_tangent(i: int) -> tuple[gp_Pnt, gp_Vec]:
            at = first + step * min(max(i, 0), along)
            point, tangent = gp_Pnt(), gp_Vec()
            spine.D1(at, point, tangent)
            past = (i - min(max(i, 0), along)) * step
            return gp_Pnt(point.X() + tangent.X() * past, point.Y() + tangent.Y() * past, point.Z() + tangent.Z() * past), tangent.Normalized()

        near = max(5.0e-3, 0.01 * radius)
        frames: list[tuple[gp_Pnt, gp_Vec, gp_Vec, float] | None] = []
        for i in range(along + 1):
            centre, _tangent = centre_and_tangent(i)
            feet = [self.foot(sid, centre) for sid in d.supporting_surfaces]
            frame = None
            if all(abs(foot.Distance(centre) - radius) <= near for foot in feet):
                e1 = gp_Vec(centre, feet[0]).Normalized()
                to_second = gp_Vec(centre, feet[1]).Normalized()
                cosine = max(-1.0, min(1.0, e1.Dot(to_second)))
                across_arc = to_second - e1 * cosine
                if across_arc.Magnitude() >= 1.0e-6:
                    frame = (centre, e1, across_arc.Normalized(), math.atan2(across_arc.Magnitude(), cosine))
            frames.append(frame)
        best, run = (0, 0), None
        for i, frame in enumerate(frames + [None]):
            if frame is not None and run is None:
                run = i
            if frame is None and run is not None:
                if i - run > best[1] - best[0]:
                    best = (run, i)
                run = None
        if best[1] - best[0] < 4:
            raise Unbuildable("the ball touches both supports at fewer than four stations of the spine")
        kept = frames[best[0]:best[1]]
        for side, index, outward in ((0, best[0], -1), (1, best[1] - 1, 1)):
            centre, e1, e2, angle = kept[0] if side == 0 else kept[-1]
            for n in range(1, self.END_STATIONS + 1):
                centre, tangent = centre_and_tangent(index + outward * n)
                e1 = e1 - tangent * e1.Dot(tangent)
                if e1.Magnitude() < 1.0e-9:
                    break
                e1 = e1.Normalized()
                e2 = e2 - tangent * e2.Dot(tangent) - e1 * e2.Dot(e1)
                if e2.Magnitude() < 1.0e-9:
                    break
                e2 = e2.Normalized()
                if side == 0:
                    kept.insert(0, (centre, e1, e2, angle))
                else:
                    kept.append((centre, e1, e2, angle))
        across = self.ARC_STATIONS
        grid = TColgp_Array2OfPnt(1, len(kept), 1, across)
        for i, (centre, e1, e2, angle) in enumerate(kept, 1):
            for j in range(across):
                turn = angle * (-self.ARC_MARGIN + (1.0 + 2.0 * self.ARC_MARGIN) * j / (across - 1))
                offset = e1 * (radius * math.cos(turn)) + e2 * (radius * math.sin(turn))
                grid.SetValue(i, j + 1, gp_Pnt(centre.X() + offset.X(), centre.Y() + offset.Y(), centre.Z() + offset.Z()))
        laid = GeomAPI_PointsToBSplineSurface()
        laid.Interpolate(grid)
        if not laid.IsDone():
            raise Unbuildable("the arcs could not be laid into a surface")
        return laid.Surface()

    def contact(self, points: list, surfaces):
        bound = next((self.surfaces[sid] for sid in surfaces if self.surfaces[sid].kind == SurfaceKind.BLEND_BOUNDARY), None)
        if bound is None:
            return None
        blend = self.surfaces[bound.definition.blend_surface].definition
        try:
            spine = self.bounded(blend.spine_curve)
            support = next(sid for sid in blend.supporting_surfaces if max(self.off(sid, q) for q in points) <= ON)
        except (StopIteration, Unbuildable):
            return None
        except Exception:  # noqa: BLE001 a kernel refusal on a construction surface
            return None
        between = max(2, min(24, math.ceil(96 / (len(points) - 1))))
        stations = [self.parameter(spine, q) for q in points]
        out = [points[0]]
        for (a, b), (ta, tb) in zip(zip(points, points[1:]), zip(stations, stations[1:])):
            chord = a.Distance(b)
            extra = []
            if chord > 1.0e-6 and abs(tb - ta) > 1.0e-12:
                for j in range(1, between):
                    found = self.foot(support, spine.Value(ta + (tb - ta) * j / between))
                    anchor = gp_Pnt(a.X() + (b.X() - a.X()) * j / between, a.Y() + (b.Y() - a.Y()) * j / between, a.Z() + (b.Z() - a.Z()) * j / between)
                    if found.Distance(anchor) > 0.5 * chord:
                        extra = []
                        break
                    extra.append(found)
            self.count("contact_stretches_from_the_blend" if extra else "intersection_stretches_as_charted")
            out.extend(extra)
            out.append(b)
        return out

    @staticmethod
    def parameter(curve, point: gp_Pnt) -> float:
        projection = GeomAPI_ProjectPointOnCurve(point, curve)
        if projection.NbPoints() == 0:
            first, last = curve.FirstParameter(), curve.LastParameter()
            return first if curve.Value(first).Distance(point) <= curve.Value(last).Distance(point) else last
        return projection.LowerDistanceParameter()

    def interval(self, curve_id: int):
        g = self.curves[curve_id]
        if g.kind != CurveKind.TRIMMED:
            return None
        d = g.definition
        curve = self.curve(curve_id)
        natural = self.runs_naturally(d.basis_curve)
        nested = self.interval(d.basis_curve) if self.curves[d.basis_curve].kind == CurveKind.TRIMMED else None
        scale = MM if self.base(d.basis_curve).kind == CurveKind.LINE else 1.0
        p1, p2 = pnt(d.start_point), pnt(d.end_point)
        best = None
        for a, b in (((d.start_parameter * scale, d.end_parameter * scale) if natural else (-d.start_parameter * scale, -d.end_parameter * scale)),
                     (d.start_parameter * scale, d.end_parameter * scale), (-d.start_parameter * scale, -d.end_parameter * scale)):
            try:
                miss = max(curve.Value(a).Distance(p1), curve.Value(b).Distance(p2))
            except Exception:  # noqa: BLE001 a parameter outside a bounded curve
                continue
            if miss <= ON and abs(a - b) > 1.0e-12:
                best = (a, b)
                break
        if best is None:
            a, b = self.parameter(curve, p1), self.parameter(curve, p2)
            if self.wraps(curve):
                period = curve.LastParameter() - curve.FirstParameter()
                if natural and b <= a + 1.0e-12:
                    b += period
                if not natural and a <= b + 1.0e-12:
                    a += period
            elif nested is not None:
                lo, hi = min(nested), max(nested)
                a, b = min(max(a, lo), hi), min(max(b, lo), hi)
            best = (a, b)
            self.count("trims_projected")
        else:
            self.count("trims_as_stored")
        return best if g.sense != Sense.NEGATIVE else (best[1], best[0])

    @staticmethod
    def wraps(curve) -> bool:
        if curve.IsPeriodic():
            return True
        first, last = curve.FirstParameter(), curve.LastParameter()
        if math.isinf(first) or math.isinf(last):
            return False
        return curve.Value(first).Distance(curve.Value(last)) <= 1.0e-4

    @staticmethod
    def within(curve, point: gp_Pnt, lo: float, hi: float) -> float:
        candidates = [(curve.Value(lo).Distance(point), lo), (curve.Value(hi).Distance(point), hi)]
        projection = GeomAPI_ProjectPointOnCurve(point, curve)
        period = (curve.LastParameter() - curve.FirstParameter()) if curve.IsPeriodic() else 0.0
        for i in range(1, projection.NbPoints() + 1):
            t = projection.Parameter(i)
            if period > 0.0:
                t += math.ceil((lo - t) / period - 1.0e-12) * period
                if t > hi + 1.0e-9:
                    continue
            if lo - 1.0e-9 <= t <= hi + 1.0e-9:
                candidates.append((projection.Distance(i), min(max(t, lo), hi)))
        return min(candidates)[1]

    def vertex(self, vertex_id: int):
        if vertex_id not in self._vertex:
            v = self.vertices[vertex_id]
            made = BRepBuilderAPI_MakeVertex(pnt(self.points[v.point].position)).Vertex()
            self.builder.UpdateVertex(made, max(BASE_TOLERANCE, (v.tolerance or 0.0) * MM))
            self._vertex[vertex_id] = made
        return self._vertex[vertex_id]

    def point_of(self, vertex_id: int) -> gp_Pnt:
        return pnt(self.points[self.vertices[vertex_id].point].position)

    def stretch(self, curve_id: int, first: gp_Pnt, last: gp_Pnt) -> list:
        chart = self.dense(curve_id)
        if len(chart) < 2:
            return [first, last]

        def place(point: gp_Pnt) -> tuple[int, float]:
            best = (float("inf"), 0, 0.0)
            for i, (a, b) in enumerate(zip(chart, chart[1:])):
                chord = gp_Vec(a, b)
                length = chord.Magnitude()
                f = 0.0 if length < 1.0e-12 else min(1.0, max(0.0, gp_Vec(a, point).Dot(chord) / (length * length)))
                at = gp_Pnt(a.X() + chord.X() * f, a.Y() + chord.Y() * f, a.Z() + chord.Z() * f)
                best = min(best, (at.Distance(point), i, f))
            self.worst("worst_vertex_gap_mm", best[0])
            return best[1], best[2]

        (i, f), (j, g) = place(first), place(last)
        closed = len(chart) > 3 and chart[0].Distance(chart[-1]) <= 1.0e-6
        if (i, f) < (j, g):
            inner = chart[i + 1:j + 1]
        elif closed:
            inner = chart[i + 1:] + chart[1:j + 1]
        else:
            raise Unbuildable("an edge runs against its intersection curve")
        return [first] + [q for q in inner if q.Distance(first) > 1.0e-6 and q.Distance(last) > 1.0e-6] + [last]

    def edge(self, edge_id: int):
        if edge_id in self._edge:
            return self._edge[edge_id]
        e = self.edges[edge_id]
        curve_id, along = e.curve, True
        if curve_id is None:
            fins = [self.fins[h] for h in e.half_edges if self.fins[h].curve is not None]
            if not fins:
                raise Unbuildable(f"edge {edge_id} has no curve and no fin curve")
            fin = next((f for f in fins if f.sense == Sense.POSITIVE), fins[0])
            curve_id, along = fin.curve, fin.sense == Sense.POSITIVE
        base = self.base(curve_id)
        ring = e.start_vertex is None or e.end_vertex is None
        if base.kind == CurveKind.INTERSECTION and not ring and e.start_vertex != e.end_vertex:
            start, end = (e.start_vertex, e.end_vertex) if along else (e.end_vertex, e.start_vertex)
            forward = self.runs_naturally(curve_id)
            first, last = (start, end) if forward else (end, start)
            points = self.stretch(base.id, self.point_of(first), self.point_of(last))
            if len(points) < 24:
                points = self.filled(points, base.definition.surfaces)
            curve = self.spline(points)
            made = BRepBuilderAPI_MakeEdge(curve, self.vertex(first), self.vertex(last))
            if not made.IsDone():
                raise Unbuildable(f"edge {edge_id} could not be made on its intersection curve (error {made.Error()})")
            edge = made.Edge()
            oriented = edge if forward else topods.Edge(edge.Reversed())
            if not along:
                oriented = topods.Edge(oriented.Reversed())
            if e.tolerance:
                self.builder.UpdateEdge(edge, max(BASE_TOLERANCE, e.tolerance * MM))
            self._edge[edge_id] = oriented
            return oriented
        curve = self.curve(curve_id)
        span = self.interval(curve_id)
        runs_with_curve = (span[0] < span[1]) if span is not None else self.runs_naturally(curve_id)
        if ring:
            made = BRepBuilderAPI_MakeEdge(curve)
            if span is not None and not self.wraps(curve):
                made = BRepBuilderAPI_MakeEdge(curve, max(min(span), curve.FirstParameter()), min(max(span), curve.LastParameter()))
            if not made.IsDone():
                raise Unbuildable(f"ring edge {edge_id} could not be made (error {made.Error()})")
            edge = made.Edge()
            oriented = edge if runs_with_curve else topods.Edge(edge.Reversed())
        else:
            start, end = (e.start_vertex, e.end_vertex) if along else (e.end_vertex, e.start_vertex)
            if span is not None:
                lo, hi = min(span), max(span)
                a, b = self.within(curve, self.point_of(start), lo, hi), self.within(curve, self.point_of(end), lo, hi)
                if abs(a - b) <= 1.0e-12 and start == end:
                    a, b = span
                forward = a < b
            else:
                a, b = self.parameter(curve, self.point_of(start)), self.parameter(curve, self.point_of(end))
                closed = self.wraps(curve)
                period = (curve.LastParameter() - curve.FirstParameter()) if closed else 0.0
                forward = runs_with_curve if (closed or abs(a - b) < 1.0e-12) else a < b
                if closed:
                    if forward and b <= a + 1.0e-12:
                        b += period
                    if not forward and a <= b + 1.0e-12:
                        a += period
                    if not curve.IsPeriodic():
                        first, last = curve.FirstParameter(), curve.LastParameter()
                        a, b = min(max(a, first), last), min(max(b, first), last)
            low, high, v_low, v_high = (a, b, start, end) if forward else (b, a, end, start)
            if high - low <= 1.0e-12:
                raise Unbuildable(f"edge {edge_id} has no length on its curve")
            gap = max(curve.Value(low).Distance(self.point_of(v_low)), curve.Value(high).Distance(self.point_of(v_high)))
            self.worst("worst_vertex_gap_mm", gap)
            if gap > 0.1:
                raise Unbuildable(f"edge {edge_id}: its vertices are {gap:.3f} mm from its built curve")
            for vid, at in ((v_low, low), (v_high, high)):
                reach = curve.Value(at).Distance(self.point_of(vid))
                if reach > BRep_Tool.Tolerance(self.vertex(vid)):
                    self.builder.UpdateVertex(self.vertex(vid), reach * 1.05 + BASE_TOLERANCE)
            made = BRepBuilderAPI_MakeEdge(curve, self.vertex(v_low), self.vertex(v_high), low, high)
            if not made.IsDone():
                raise Unbuildable(f"edge {edge_id} could not be made on its curve (error {made.Error()})")
            edge = made.Edge()
            oriented = edge if forward else topods.Edge(edge.Reversed())
            if not along:
                oriented = topods.Edge(oriented.Reversed())
        if e.tolerance:
            self.builder.UpdateEdge(edge, max(BASE_TOLERANCE, e.tolerance * MM))
        self._edge[edge_id] = oriented
        return oriented

    def face(self, face_id: int):
        f = self.faces[face_id]
        if f.surface is None:
            raise Unbuildable(f"face {face_id} has no surface")
        on = self.surface(f.surface)
        if on.kind == SurfaceKind.BLENDED_EDGE and f.surface not in self._piped and self.fit(face_id) > 0.02:
            self._piped.add(f.surface)
            self.stats["blends_from_their_supports"] = self.stats.get("blends_from_their_supports", 1) - 1
            self._analysis.pop(f.surface, None)
            self._surface[f.surface] = on = BuiltSurface(self.pipe(self.surfaces[f.surface].definition, as_pipe=True), on.kind)
        face = TopoDS_Face()
        self.builder.MakeFace(face, on.surface, BASE_TOLERANCE)
        reverse = (f.sense == Sense.NEGATIVE) != (self.surfaces[f.surface].sense == Sense.NEGATIVE) != on.flipped
        for loop_id in f.loops:
            wire = TopoDS_Wire()
            self.builder.MakeWire(wire)
            count = 0
            for fin_id in self.loops[loop_id].half_edges:
                fin = self.fins[fin_id]
                if fin.edge is None:
                    continue
                edge = self.edge(fin.edge)
                self.builder.Add(wire, edge if fin.sense != Sense.NEGATIVE else edge.Reversed())
                count += 1
            if count:
                self.builder.Add(face, wire.Reversed() if reverse else wire)
        return topods.Face(face.Reversed()) if reverse else face

    def fit(self, face_id: int) -> float:
        f = self.faces[face_id]
        worst = 0.0
        for loop_id in f.loops:
            for fin_id in self.loops[loop_id].half_edges:
                fin = self.fins[fin_id]
                if fin.vertex is not None:
                    worst = max(worst, self.off(f.surface, self.point_of(fin.vertex)))
        return worst

    def calibrate_grid(self) -> None:
        for f in (self.faces[face_id] for face_id in self.face_ids):
            if f.surface is None or self.surfaces[f.surface].kind != SurfaceKind.NURBS:
                continue
            d = self.surfaces[f.surface].definition
            if d.u_control_vertex_count == d.v_control_vertex_count and d.u_degree == d.v_degree and tuple(d.u_knots) == tuple(d.v_knots):
                continue
            fits = {}
            for v_fastest in (True, False):
                try:
                    self._surface[f.surface] = BuiltSurface(self.nurbs_surface(d, v_fastest), SurfaceKind.NURBS)
                    fits[v_fastest] = self.fit(f.id)
                except Exception:  # noqa: BLE001 the wrong order can be an impossible surface
                    fits[v_fastest] = float("inf")
                self._surface.pop(f.surface, None)
                self._analysis.pop(f.surface, None)
            if min(fits.values()) < 1.0e-2 < max(fits.values()):
                self.grid_v_fastest = fits[True] < fits[False]
                self.report.notes.append(f"NURBS control grid: {'v' if self.grid_v_fastest else 'u'} runs fastest (fit {min(fits.values()):.2e} mm against {max(fits.values()):.2e} mm)")
                return

    def build(self):
        self.calibrate_grid()
        shell = TopoDS_Shell()
        self.builder.MakeShell(shell)
        built = 0
        for f in (self.faces[face_id] for face_id in self.face_ids):
            try:
                face = self.face(f.id)
                worst = self.fit(f.id)
                kind = self.surfaces[f.surface].kind.value
                self.report.surface_fit_mm[kind] = max(self.report.surface_fit_mm.get(kind, 0.0), worst)
                if worst > 0.05:
                    self.report.problem(f"face {f.id} ({kind}): its vertices are {worst:.4f} mm off its built surface")
                self.builder.Add(shell, face)
                self.built_faces[f.id] = face
                built += 1
            except Unbuildable as why:
                self.report.problem(f"face {f.id}: {why.args[0] if why.args else 'could not be built'}")
            except Exception:  # noqa: BLE001 a kernel refusal is a finding, not a crash
                kind = self.surfaces[f.surface].kind.value if f.surface is not None else "no surface"
                logger.warning("the kernel refused face %s (%s)", f.id, kind, exc_info=True)
                self.report.problem(f"face {f.id} ({kind}) was refused by the kernel")
        self.stats["faces_built"] = built
        fix = ShapeFix_Shape(shell)
        fix.SetPrecision(BASE_TOLERANCE)
        fix.SetMaxTolerance(0.05)
        fix.Perform()
        self.context = fix.Context()
        healed = fix.Shape()
        try:
            return ShapeFix_Solid().SolidFromShell(topods.Shell(healed))
        except Exception:  # noqa: BLE001 healing can leave several shells: the caller measures what there is
            return healed

    def edges_stray(self, stations: int = 8) -> float:
        worst = 0.0
        for edge_id, edge in self._edge.items():
            curve, first, last = BRep_Tool.Curve(edge)
            if curve is None:
                continue
            for fin_id in self.edges[edge_id].half_edges:
                fin = self.fins[fin_id]
                if fin.loop is None or self.loops[fin.loop].face not in self.built_faces:
                    continue
                surface_id = self.faces[self.loops[fin.loop].face].surface
                for k in range(1, stations):
                    worst = max(worst, self.off(surface_id, curve.Value(first + (last - first) * k / stations)))
        return worst
