from __future__ import annotations

import math
import time
from dataclasses import dataclass

import numpy as np

from mesh.surfaces import (Surface, axis_of_revolution, cone_through, cylinder_along, fit_cone, fit_cylinder, fit_torus, perpendicular,
                           sphere_through, torus_about, unit)
from mesh.triangles import Mesh

FLAT_ANGLE = math.radians(0.05)
SHARP_ANGLE = math.radians(50.0)
MIN_FACETS = 3
PRECISION_FACTOR = 16.0
EXACT_FACTOR = 1.5
EVEN_FACTOR = 0.5
NEAR_MM = 5.0e-3
NEAR_SHARE = 1.0e-4
FREEDOMS = {"cylinder": 5, "cone": 6, "sphere": 4, "torus": 7}


@dataclass
class Region:
    surface: Surface
    facets: list[int]
    inward: bool = False
    fitted: object = None
    depth: float = 0.0
    slack: float = 0.0


REFITS = {"cylinder": fit_cylinder, "cone": fit_cone, "torus": fit_torus, "sphere": lambda points, start: sphere_through(points)}
WEIGHT = {"cylinder": 1.5, "cone": 1.4, "sphere": 1.0, "torus": 1.0}


class OutOfTime(Exception):
    pass


class Regions:
    def __init__(self, mesh: Mesh, deadline: float | None = None) -> None:
        self.deadline = deadline
        self.mesh = mesh
        self.tolerance = max(mesh.precision * PRECISION_FACTOR, mesh.size * 1.0e-9)
        self.near = max(self.tolerance, min(NEAR_MM, NEAR_SHARE * mesh.size))
        self._bounds(exactly=True)
        self._make_facets()
        self._make_hinges()
        self.label = np.full(self.count, -1, dtype=np.int64)
        self.curved: list[Region | None] = []
        self.refused: list[Surface] = []
        self.refused_at: dict[int, list[int]] = {}

    def _bounds(self, exactly: bool) -> None:
        self.exactly = exactly
        if exactly:
            self.reach = self.tolerance
            self.exact = self.tolerance * EXACT_FACTOR / PRECISION_FACTOR
            self.even = self.tolerance * EVEN_FACTOR / PRECISION_FACTOR
        else:
            self.reach = self.exact = self.near
            self.even = self.near / 3.0

    def _make_facets(self) -> None:
        mesh, tol = self.mesh, self.tolerance
        points, triangles, normals = mesh.points, mesh.triangles, mesh.normals
        count = len(triangles)
        corners = points[triangles]
        edges = np.linalg.norm(np.roll(corners, -1, axis=1) - corners, axis=2)
        longest = edges.max(axis=1)
        height = 2.0 * mesh.areas / np.where(longest > 0.0, longest, 1.0)
        degenerate = height < tol

        t = np.repeat(np.arange(count), 3)
        k = np.tile(np.arange(3), count)
        u = mesh.across.reshape(-1)
        far_of_t = triangles[t, (k + 2) % 3]
        far_of_u = triangles[u, (mesh.mate.reshape(-1) + 2) % 3]
        tail = points[triangles[t, k]]
        off_t = np.abs(np.einsum("ij,ij->i", points[far_of_u] - tail, normals[t]))
        off_u = np.abs(np.einsum("ij,ij->i", points[far_of_t] - tail, normals[u]))
        off = np.where(height[t] >= height[u], off_t, off_u)
        turn = mesh.precision * 4.0 * (1.0 / np.maximum(height[t], tol) + 1.0 / np.maximum(height[u], tol))
        cosine = np.einsum("ij,ij->i", normals[t], normals[u])
        join = (off < tol) & (cosine > np.cos(np.minimum(FLAT_ANGLE + turn, 0.3)))
        join = join.reshape(count, 3)
        if degenerate.any():
            join[degenerate[:, None] | degenerate[mesh.across]] = False
            for index in np.flatnonzero(degenerate):
                edge = int(np.argmax(edges[index]))
                join[index, edge] = True
                join[mesh.across[index, edge], mesh.mate[index, edge]] = True
        both = join

        facet_of = np.full(count, -1, dtype=np.int64)
        members: list[list[int]] = []
        across = mesh.across
        for seed in range(count):
            if facet_of[seed] >= 0:
                continue
            index = len(members)
            facet_of[seed] = index
            group = [seed]
            stack = [seed]
            while stack:
                a = stack.pop()
                for edge in range(3):
                    if both[a, edge]:
                        b = across[a, edge]
                        if facet_of[b] < 0:
                            facet_of[b] = index
                            group.append(b)
                            stack.append(b)
            members.append(group)
        self.facet_of = facet_of
        self.count = len(members)
        self.triangles_of = [np.array(group, dtype=np.int64) for group in members]
        weighted = normals * mesh.areas[:, None]
        centres = corners.mean(axis=1) * mesh.areas[:, None]
        self.normal = np.zeros((self.count, 3))
        self.centre = np.zeros((self.count, 3))
        self.area = np.zeros(self.count)
        np.add.at(self.normal, facet_of, weighted)
        np.add.at(self.centre, facet_of, centres)
        np.add.at(self.area, facet_of, mesh.areas)
        lengths = np.linalg.norm(self.normal, axis=1)
        self.normal /= np.where(lengths > 0.0, lengths, 1.0)[:, None]
        self.centre /= np.where(self.area > 0.0, self.area, 1.0)[:, None]
        self.points_of = [np.unique(triangles[group]) for group in self.triangles_of]
        largest = np.array([group[int(np.argmax(mesh.areas[group]))] for group in self.triangles_of], dtype=np.int64)
        self.probe = corners[largest].mean(axis=1)
        self.probe_triangle = largest

    def _make_hinges(self) -> None:
        mesh = self.mesh
        a = np.repeat(self.facet_of, 3)
        b = self.facet_of[mesh.across.reshape(-1)]
        differs = a != b
        pairs = np.unique(np.column_stack([a[differs], b[differs]]), axis=0)
        starts = np.searchsorted(pairs[:, 0], np.arange(self.count + 1))
        self.near_to = [pairs[starts[f]:starts[f + 1], 1] for f in range(self.count)]

    def turn(self, f: int, g: int) -> float:
        return math.acos(max(-1.0, min(1.0, float(self.normal[f] @ self.normal[g]))))

    def bends(self, f: int) -> list[int]:
        return [int(g) for g in self.near_to[f] if self.label[g] < 0 and FLAT_ANGLE < self.turn(f, int(g)) < SHARP_ANGLE]

    def points(self, facets) -> np.ndarray:
        if len(facets) == 0:
            return np.empty((0, 3))
        ids = np.unique(np.concatenate([self.points_of[f] for f in facets]))
        return self.mesh.points[ids]

    def _side(self, surface: Surface, f: int) -> float:
        return float(surface.normal(self.probe[f][None, :])[0] @ self.normal[f])

    def grown(self, surface: Surface, start: list[int]) -> tuple[list[int], bool] | None:
        tol = self.reach
        sides = [self._side(surface, f) for f in start]
        inward = sides[0] < 0.0
        if any((side < 0.0) != inward or abs(side) < 0.7 for side in sides):
            return None
        depth = max(abs(float(surface.distance(self.probe[f][None, :])[0])) for f in start)
        limit = max(4.0 * depth, 10.0 * tol)
        taken = set(start)
        stack = list(start)
        while stack:
            f = stack.pop()
            for g in self.near_to[f]:
                g = int(g)
                if g in taken or self.label[g] >= 0 or self.turn(f, g) >= SHARP_ANGLE:
                    continue
                if surface.off(self.mesh.points[self.points_of[g]]) > tol:
                    continue
                side = self._side(surface, g)
                if (side < 0.0) != inward or abs(side) < 0.7:
                    continue
                if abs(float(surface.distance(self.probe[g][None, :])[0])) > limit:
                    continue
                taken.add(g)
                stack.append(g)
        return sorted(taken), inward

    def _even(self, surface: Surface, facets: list[int]) -> list[int]:
        if len(facets) < MIN_FACETS:
            return facets
        depth = np.abs(surface.distance(self.probe[facets]))
        regular = self.regular_depth(surface, facets)
        floor = 10.0 * self.reach
        pieces = [f for f, d in zip(facets, depth) if d <= max(4.0 * regular, floor)]
        if sum(1 for f, d in zip(facets, depth) if regular / 16.0 <= d <= max(4.0 * regular, floor)) < MIN_FACETS and regular > floor:
            return []
        return pieces if len(pieces) == len(facets) else self._largest_piece(pieces)

    def regular_depth(self, surface: Surface, facets: list[int]) -> float:
        depth = np.abs(surface.distance(self.probe[facets]))
        area = self.area[facets]
        order = np.argsort(depth)
        return float(depth[order][min(len(order) - 1, int(np.searchsorted(np.cumsum(area[order]), 0.5 * float(area.sum()))))])

    def _accept(self, surface: Surface, facets: list[int], inward: bool) -> int:
        index = len(self.curved)
        self.curved.append(Region(surface, facets, inward))
        self.label[facets] = index
        return index

    def _in_time(self) -> None:
        if self.deadline is not None and time.monotonic() > self.deadline:
            raise OutOfTime()

    def _try(self, surface: Surface | None, start: list[int], refit=None, least: int = MIN_FACETS) -> bool:
        if surface is None or surface.off(self.points(start)) > self.reach or self._refused_before(surface, start):
            return False
        self._in_time()
        facets, inward = start, False
        for _ in range(12):
            found = self.grown(surface, facets)
            if found is None:
                return False
            grew = len(found[0]) > len(facets)
            facets, inward = found
            if refit is None or not grew:
                break
            better = refit(self.points(facets), surface)
            if better is None or better.off(self.points(facets)) > self.reach:
                break
            surface = better
        gathered = facets
        for _ in range(6):
            on = [f for f in facets if surface.off(self.mesh.points[self.points_of[f]]) <= self.exact]
            on = self._even(surface, self._largest_piece(on)) if len(on) < len(facets) else self._even(surface, on)
            if len(on) < least:
                facets = on
                break
            settled = len(on) == len(facets)
            facets = on
            if settled:
                break
            if refit is not None:
                better = refit(self.points(facets), surface)
                if better is not None:
                    surface = better
        points = self.points(facets)
        distances = surface.distance(points) if len(points) else np.zeros(1)
        if (len(facets) < least or len(points) < FREEDOMS[surface.kind] + 2 or float(np.abs(distances).max()) > self.exact
                or float(np.sqrt((distances * distances).mean())) > self.even or (surface.kind == "torus" and not self._is_torus(surface, facets))
                or (not self.exactly and not self._all_round(surface, facets))):
            if len(gathered) > len(start):
                for f in gathered:
                    self.refused_at.setdefault(f, []).append(len(self.refused))
                self.refused.append(surface)
            return False
        self._accept(surface, facets, inward)
        return True

    def _is_torus(self, surface: Surface, facets: list[int]) -> bool:
        ids = np.unique(np.concatenate([self.points_of[f] for f in facets]))
        v = self.mesh.points[ids] - surface.origin
        height = v @ surface.axis
        rho = np.linalg.norm(v - np.outer(height, surface.axis), axis=1)
        round_tube = np.sort(np.arctan2(height, rho - surface.radius))
        gaps = np.diff(np.r_[round_tube, round_tube[0] + 2.0 * math.pi])
        start = (int(np.argmax(gaps)) + 1) % len(round_tube)
        along = np.r_[round_tube[start:], round_tube[:start] + 2.0 * math.pi]
        nearby = self.tolerance / max(surface.minor, self.tolerance)
        circles = [float(along[0])]
        for angle in along[1:]:
            if angle - circles[-1] > 4.0 * nearby:
                circles.append(float(angle))
        if len(circles) >= 5:
            return True
        if len(circles) < 4:
            return False
        step = (circles[-1] - circles[0]) / (len(circles) - 1)
        inside = set(facets)
        for f in facets:
            for g in self.near_to[f]:
                g = int(g)
                if g not in inside and FLAT_ANGLE < self.turn(f, g) < SHARP_ANGLE and self.turn(f, g) > 0.75 * step:
                    return False
        return True

    def _all_round(self, surface: Surface, facets: list[int]) -> bool:
        if surface.kind not in ("cylinder", "cone") or len(facets) < 6:
            return False
        u, v = perpendicular(surface.axis)
        local = self.points(facets) - surface.origin
        angles = np.sort(np.arctan2(local @ v, local @ u))
        free = float(np.diff(np.r_[angles, angles[0] + 2.0 * math.pi]).max())
        return free < 1.2 * SHARP_ANGLE or (len(facets) >= 8 and 2.0 * math.pi - free >= math.pi / 3.0)

    def _refused_before(self, surface: Surface, start: list[int]) -> bool:
        shared = set(self.refused_at.get(start[0], ()))
        for f in start[1:]:
            shared &= set(self.refused_at.get(f, ()))
        if not shared:
            return False
        probe = np.vstack([self.points(start), self.centre[start]])
        return any(float(np.abs(self.refused[k].distance(probe) - surface.distance(probe)).max()) <= self.reach for k in shared)

    def find_cylinders(self) -> None:
        for f in range(self.count):
            if self.label[f] >= 0:
                continue
            for g in self.bends(f):
                if self.label[f] >= 0:
                    break
                axis = unit(np.cross(self.normal[f], self.normal[g]))
                if self._try(cylinder_along(axis, self.points([f, g])), [f, g], refit=fit_cylinder):
                    break

    def find_cones(self) -> None:
        for f in range(self.count):
            if self.label[f] >= 0:
                continue
            bends = self.bends(f)
            done = False
            for i in range(len(bends)):
                for j in range(i + 1, len(bends)):
                    g, h = bends[i], bends[j]
                    if self.label[g] >= 0 or self.label[h] >= 0:
                        continue
                    if self._try(self._cone_of(g, f, h), [g, f, h], refit=fit_cone):
                        done = True
                        break
                if done:
                    break

    def _cone_of(self, g: int, f: int, h: int) -> Surface | None:
        normals = self.normal[[g, f, h]]
        if abs(float(np.linalg.det(normals))) < 1.0e-7:
            return None
        apex = np.linalg.solve(normals, np.einsum("ij,ij->i", normals, self.centre[[g, f, h]]))
        points = self.points([g, f, h])
        rays = points - apex
        lengths = np.linalg.norm(rays, axis=1)
        rays = rays[lengths > self.tolerance] / lengths[lengths > self.tolerance][:, None]
        if len(rays) < 4:
            return None
        _, spread, directions = np.linalg.svd(rays - rays.mean(axis=0), full_matrices=False)
        if spread[1] < 1.0e-9:
            return None
        start = cone_through(apex, unit(directions[2]), points)
        if start is None:
            return None
        off = start.off(points)
        if off <= self.reach:
            return start
        return fit_cone(points, start) if off <= 30.0 * self.reach else None

    def find_spheres(self) -> None:
        for f in range(self.count):
            if self.label[f] >= 0:
                continue
            for g in self.bends(f):
                if self.label[f] >= 0:
                    break
                points = self.points([f, g])
                if len(points) < 4:
                    continue
                if self._try(sphere_through(points), [f, g], refit=REFITS["sphere"], least=6):
                    region = self.curved[-1]
                    ring = self._ring(region)
                    if ring is not None:
                        kept = self._even(ring[0], region.facets)
                        self.label[region.facets] = -1
                        if len(kept) < MIN_FACETS:
                            self.curved[-1] = None
                        else:
                            region.surface, region.inward, region.facets = ring[0], ring[1], kept
                            self.label[kept] = len(self.curved) - 1
                    break

    def _ring(self, region: Region) -> tuple[Surface, bool] | None:
        facets = region.facets
        points, normals = self.points(facets), self.normal[facets]
        centre = region.surface.origin
        axes = [np.linalg.svd(normals - normals.mean(axis=0), full_matrices=False)[2][2], np.linalg.svd(points - points.mean(axis=0), full_matrices=False)[2][2]]
        line = axis_of_revolution(self.probe[facets], normals)
        if line is not None:
            axes.append(line[1])
        for axis in axes:
            axis = unit(axis)
            v = points - centre
            height = v @ axis
            rho = np.linalg.norm(v - np.outer(height, axis), axis=1)
            proposals = [fit_cylinder(points, Surface("cylinder", origin=centre, axis=axis, radius=float(np.mean(rho))))]
            if float(np.ptp(height)) > self.tolerance:
                proposals.append(self._cone_about((centre, axis), points))
            for surface in proposals:
                if surface is None:
                    continue
                distances = surface.distance(points)
                if float(np.abs(distances).max()) > self.exact or float(np.sqrt((distances * distances).mean())) > self.even:
                    continue
                sides = [self._side(surface, f) for f in facets]
                inward = sides[0] < 0.0
                if all((side < 0.0) == inward and abs(side) >= 0.7 for side in sides):
                    return surface, inward
        return None

    def merge_bands(self) -> None:
        tol, size = self.tolerance, self.mesh.size
        banded = [i for i, region in enumerate(self.curved) if region is not None and region.surface.kind in ("cone", "cylinder")]
        touching: dict[int, set[int]] = {i: set() for i in banded}
        for i in banded:
            for f in self.curved[i].facets:
                for g in self.near_to[f]:
                    other = int(self.label[g])
                    if other >= 0 and other != i and other in touching:
                        touching[i].add(other)
        for i in banded:
            for j in sorted(touching[i]):
                first, second = self.curved[i], self.curved[j]
                if first is None:
                    break
                if second is None or not self._same_axis(first.surface, second.surface):
                    continue
                points = self.points(first.facets + second.facets)
                chain = sorted(self._chain(i, touching))
                origin, axis = first.surface.origin, first.surface.axis
                for proposal in (self._sphere_on_axis(origin, axis, points), torus_about(origin, axis, points)):
                    if proposal is None or proposal.off(points) > tol:
                        continue
                    if proposal.kind == "torus" and not (proposal.minor * 1.001 < proposal.radius < 1.0e3 * size):
                        continue
                    members = [k for k in chain if proposal.off(self.points(self.curved[k].facets)) <= tol]
                    if i in members and j in members and len(members) >= (2 if proposal.kind == "sphere" else 3) and self._merge(members, proposal):
                        break

    def _chain(self, start: int, touching: dict[int, set[int]]) -> set[int]:
        seen = {start}
        stack = [start]
        while stack:
            for other in touching[stack.pop()]:
                if other not in seen and self.curved[other] is not None:
                    seen.add(other)
                    stack.append(other)
        return seen

    def _same_axis(self, a: Surface, b: Surface) -> bool:
        if abs(float(a.axis @ b.axis)) < 1.0 - 1.0e-9:
            return False
        across = b.origin - a.origin
        return float(np.linalg.norm(across - (across @ a.axis) * a.axis)) <= self.tolerance * 4.0

    @staticmethod
    def _sphere_on_axis(origin: np.ndarray, axis: np.ndarray, points: np.ndarray) -> Surface | None:
        v = points - origin
        height = v @ axis
        rho = np.linalg.norm(v - np.outer(height, axis), axis=1)
        system = np.column_stack([2.0 * height, np.ones(len(height))])
        solution, _, rank, _ = np.linalg.lstsq(system, rho * rho + height * height, rcond=None)
        if rank < 2:
            return None
        square = solution[1] + solution[0] ** 2
        return Surface("sphere", origin=origin + solution[0] * axis, axis=axis, radius=math.sqrt(square)) if square > 0.0 else None

    def _merge(self, members: list[int], surface: Surface) -> bool:
        kept = [self.curved[k] for k in members]
        facets = sorted(f for region in kept for f in region.facets)
        self.label[facets] = -1
        before = len(self.curved)
        if self._try(surface, facets, refit=REFITS[surface.kind]) and set(facets) <= set(self.curved[-1].facets):
            for k in members:
                self.curved[k] = None
            return True
        if len(self.curved) > before:
            self.label[self.curved[-1].facets] = -1
            self.curved.pop()
        for k, region in zip(members, kept):
            self.label[region.facets] = k
        return False

    def find_fitted(self, kinds: tuple[str, ...] = ("cylinder", "cone", "torus")) -> None:
        seen = np.zeros(self.count, dtype=bool)
        for seed in range(self.count):
            if seen[seed] or self.label[seed] >= 0:
                continue
            piece = [seed]
            seen[seed] = True
            stack = [seed]
            while stack:
                for g in self.bends(stack.pop()):
                    if not seen[g]:
                        seen[g] = True
                        piece.append(g)
                        stack.append(g)
            if len(piece) >= MIN_FACETS:
                self._fit_piece(piece, kinds)

    def _fit_piece(self, piece: list[int], kinds: tuple[str, ...]) -> None:
        tried = 0
        for seed in sorted(piece, key=lambda f: -len(self.bends(f))):
            if self.label[seed] >= 0:
                continue
            if tried >= 24:
                break
            tried += 1
            patch = self._patch(seed)
            if len(patch) < MIN_FACETS:
                continue
            points = self.points(patch)
            normals = self.normal[patch]
            if "cylinder" in kinds and len(points) >= 7:
                _, _, directions = np.linalg.svd(normals * self.area[patch][:, None], full_matrices=False)
                start = cylinder_along(unit(directions[2]), points)
                if start is not None and self._try(fit_cylinder(points, start), patch, refit=fit_cylinder):
                    continue
            line = axis_of_revolution(self.probe[patch], normals) if ("cone" in kinds or "torus" in kinds) else None
            if "cone" in kinds and len(points) >= 8:
                cone = self._cone_about(line, points) if line is not None else None
                if cone is None:
                    cone = self._cone_from(patch, points)
                if cone is not None and self._try(cone, patch, refit=fit_cone):
                    continue
            if "torus" in kinds and len(points) >= 10:
                torus = torus_about(line[0], line[1], points) if line is not None else None
                if torus is not None and torus.minor * 1.001 < torus.radius:
                    self._try(fit_torus(points, torus), patch, refit=fit_torus, least=6)

    @staticmethod
    def _cone_about(line: tuple[np.ndarray, np.ndarray], points: np.ndarray) -> Surface | None:
        origin, axis = line
        v = points - origin
        height = v @ axis
        rho = np.linalg.norm(v - np.outer(height, axis), axis=1)
        if float(np.ptp(height)) <= 0.0:
            return None
        slope, radius = np.polyfit(height, rho, 1)
        if abs(float(slope)) < 1.0e-6:
            return None
        start = cone_through(origin - (float(radius) / float(slope)) * axis, axis, points)
        return fit_cone(points, start) if start is not None else None

    def _patch(self, seed: int, rings: int = 2, most: int = 40) -> list[int]:
        patch = [seed]
        seen = {seed}
        edge = [seed]
        for _ in range(rings):
            following = []
            for f in edge:
                for g in self.bends(f):
                    if g not in seen and len(patch) < most:
                        seen.add(g)
                        patch.append(g)
                        following.append(g)
            edge = following
        return patch

    def _cone_from(self, patch: list[int], points: np.ndarray) -> Surface | None:
        normals = self.normal[patch]
        offsets = np.einsum("ij,ij->i", normals, self.centre[patch])
        apex, _, rank, _ = np.linalg.lstsq(normals, offsets, rcond=None)
        if rank < 3:
            return None
        _, _, directions = np.linalg.svd(normals - normals.mean(axis=0), full_matrices=False)
        start = cone_through(apex, unit(directions[2]), points)
        return fit_cone(points, start) if start is not None else None

    def absorb(self) -> None:
        order = sorted((i for i, region in enumerate(self.curved) if region is not None), key=lambda i: -len(self.curved[i].facets))
        for i in order:
            region = self.curved[i]
            if region is None:
                continue
            changed = True
            while changed:
                changed = False
                self.label[region.facets] = -1
                found = self._on(region.surface, region.facets, region.inward)
                self.label[found] = i
                if len(found) > len(region.facets):
                    region.facets, changed = found, True
                touching = {int(self.label[g]) for f in region.facets for g in self.near_to[f]} - {i, -1}
                for j in sorted(touching):
                    other = self.curved[j]
                    if other is None:
                        continue
                    surface = region.surface
                    off = surface.off(self.points(other.facets))
                    if off > self.exact:
                        if off > 50.0 * self.tolerance:
                            continue
                        union = self.points(region.facets + other.facets)
                        better = REFITS[surface.kind](union, surface)
                        if better is not None and better.off(union) <= self.exact:
                            surface = better
                        elif off > self.near or other.surface.kind != surface.kind:
                            continue
                    sides = [self._side(surface, f) for f in other.facets]
                    if any((side < 0.0) != region.inward or abs(side) < 0.7 for side in sides):
                        continue
                    region.surface = surface
                    region.facets = sorted(region.facets + other.facets)
                    self.label[other.facets] = i
                    self.curved[j] = None
                    changed = True

    def _on(self, surface: Surface, facets: list[int], inward: bool) -> list[int]:
        taken = set(facets)
        stack = list(facets)
        limit = max(4.0 * self.regular_depth(surface, facets), 10.0 * self.tolerance)
        while stack:
            f = stack.pop()
            for g in self.near_to[f]:
                g = int(g)
                if g in taken or self.label[g] >= 0 or self.turn(f, g) >= SHARP_ANGLE:
                    continue
                if surface.off(self.mesh.points[self.points_of[g]]) > self.exact:
                    continue
                side = self._side(surface, g)
                if (side < 0.0) != inward or abs(side) < 0.7:
                    continue
                if abs(float(surface.distance(self.probe[g][None, :])[0])) > limit:
                    continue
                taken.add(g)
                stack.append(g)
        return sorted(taken)

    def take_near(self) -> None:
        regular: dict[int, float] = {}
        for i, region in enumerate(self.curved):
            if region is None:
                continue
            regular[i] = self.regular_depth(region.surface, region.facets)
        waiting = [int(f) for f in np.flatnonzero(self.label < 0)]
        progress = True
        while progress:
            progress = False
            still = []
            for f in waiting:
                best: tuple[float, int] | None = None
                for g in self.near_to[f]:
                    i = int(self.label[int(g)])
                    if i < 0 or self.turn(f, int(g)) >= SHARP_ANGLE:
                        continue
                    region = self.curved[i]
                    off = region.surface.off(self.mesh.points[self.points_of[f]])
                    if off > self.near or (best is not None and off >= best[0]):
                        continue
                    side = self._side(region.surface, f)
                    if (side < 0.0) != region.inward or abs(side) < 0.7:
                        continue
                    if abs(float(region.surface.distance(self.probe[f][None, :])[0])) > max(4.0 * regular[i], 10.0 * self.near):
                        continue
                    best = (off, i)
                if best is None:
                    still.append(f)
                    continue
                self.label[f] = best[1]
                self.curved[best[1]].facets.append(f)
                progress = True
            waiting = still
        for region in self.curved:
            if region is not None:
                region.facets.sort()

    def find_near(self) -> None:
        self._bounds(exactly=False)
        self.refused, self.refused_at = [], {}
        try:
            self.find_cylinders()
            self.find_cones()
            self.find_fitted(("cylinder", "cone"))
        finally:
            self._bounds(exactly=True)

    def _proposed(self, *finders) -> list[Region]:
        self.label[:] = -1
        self.curved = []
        self.refused, self.refused_at = [], {}
        for finder in finders:
            finder()
        return [region for region in self.curved if region is not None]

    def _choose(self, proposals: list[Region]) -> None:
        self.label[:] = -1
        self.curved = []
        for region in sorted(proposals, key=lambda r: -len(r.facets) * WEIGHT[r.surface.kind]):
            free = [f for f in region.facets if self.label[f] < 0]
            if len(free) < len(region.facets):
                if len(free) < 0.8 * len(region.facets):
                    continue
                free = self._largest_piece(free)
                if len(free) < MIN_FACETS or len(self.points(free)) < FREEDOMS[region.surface.kind] + 2:
                    continue
            self._accept(region.surface, free, region.inward)

    def _largest_piece(self, facets: list[int]) -> list[int]:
        left = set(facets)
        best: list[int] = []
        while left:
            seed = left.pop()
            piece = [seed]
            stack = [seed]
            while stack:
                for g in self.near_to[stack.pop()]:
                    g = int(g)
                    if g in left:
                        left.discard(g)
                        piece.append(g)
                        stack.append(g)
            if len(piece) > len(best):
                best = piece
        return sorted(best)

    def unwound(self, region: Region) -> list[Region]:
        surface = region.surface
        if surface.kind not in ("cylinder", "cone") or len(region.facets) < 4:
            return [region]
        u, v = perpendicular(surface.axis)
        local = self.probe[region.facets] - surface.origin
        angle = dict(zip(region.facets, np.arctan2(local @ v, local @ u)))
        inside = set(region.facets)
        followed: dict[int, float] = {}
        for seed in region.facets:
            if seed in followed:
                continue
            followed[seed] = float(angle[seed])
            stack = [seed]
            while stack:
                f = stack.pop()
                for g in self.near_to[f]:
                    g = int(g)
                    if g in inside and g not in followed:
                        step = (angle[g] - angle[f] + math.pi) % (2.0 * math.pi) - math.pi
                        followed[g] = followed[f] + float(step)
                        stack.append(g)
        low = min(followed.values())
        if max(followed.values()) - low <= 2.0 * math.pi * 1.02:
            return [region]
        for f in region.facets:
            for g in self.near_to[f]:
                g = int(g)
                if g in inside and abs(followed[g] - followed[f]) > math.pi:
                    return [region]
        pieces: dict[int, list[int]] = {}
        for f, turned in followed.items():
            pieces.setdefault(int((turned - low) // math.pi), []).append(f)
        return [Region(surface, sorted(facets), region.inward) for _, facets in sorted(pieces.items())]

    def flat(self, f: int) -> Region:
        return Region(Surface("plane", origin=self.centre[f], axis=self.normal[f]), [int(f)])

    def find(self) -> list[Region]:
        proposals = (self._proposed(self.find_cylinders, lambda: self.find_fitted(("cylinder",)))
                     + self._proposed(self.find_cones, self.merge_bands, lambda: self.find_fitted(("cone",)))
                     + self._proposed(self.find_spheres)
                     + self._proposed(lambda: self.find_fitted(("torus",))))
        self._choose(proposals)
        self.find_fitted()
        self.absorb()
        self.find_near()
        self.take_near()
        self.absorb()
        regions = [piece for region in self.curved if region is not None for piece in self.unwound(region)]
        regions.extend(self.flat(int(f)) for f in np.flatnonzero(self.label < 0))
        return regions
