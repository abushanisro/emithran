from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np


def unit(v: np.ndarray) -> np.ndarray:
    length = float(np.linalg.norm(v))
    return v / length if length > 0.0 else v


def perpendicular(axis: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    helper = np.array([1.0, 0.0, 0.0]) if abs(axis[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
    u = unit(np.cross(axis, helper))
    return u, np.cross(axis, u)


@dataclass
class Surface:
    kind: str
    origin: np.ndarray
    axis: np.ndarray = field(default_factory=lambda: np.array([0.0, 0.0, 1.0]))
    radius: float = 0.0
    minor: float = 0.0
    angle: float = 0.0

    def _split(self, points: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        v = points - self.origin
        height = v @ self.axis
        radial = v - np.outer(height, self.axis)
        rho = np.linalg.norm(radial, axis=1)
        return v, height, rho, radial / np.where(rho > 0.0, rho, 1.0)[:, None]

    def distance(self, points: np.ndarray) -> np.ndarray:
        if self.kind == "plane":
            return (points - self.origin) @ self.axis
        if self.kind == "sphere":
            return np.linalg.norm(points - self.origin, axis=1) - self.radius
        _, height, rho, _ = self._split(points)
        if self.kind == "cylinder":
            return rho - self.radius
        if self.kind == "cone":
            return rho * math.cos(self.angle) - height * math.sin(self.angle)
        return np.hypot(rho - self.radius, height) - self.minor

    def normal(self, points: np.ndarray) -> np.ndarray:
        if self.kind == "plane":
            return np.tile(self.axis, (len(points), 1))
        if self.kind == "sphere":
            v = points - self.origin
            return v / np.linalg.norm(v, axis=1)[:, None]
        _, height, rho, radial = self._split(points)
        if self.kind == "cylinder":
            return radial
        if self.kind == "cone":
            return radial * math.cos(self.angle) - self.axis * math.sin(self.angle)
        across = np.hypot(rho - self.radius, height)
        across = np.where(across > 0.0, across, 1.0)
        return radial * ((rho - self.radius) / across)[:, None] + np.outer(height / across, self.axis)

    def off(self, points: np.ndarray) -> float:
        return float(np.abs(self.distance(points)).max()) if len(points) else 0.0


def _refined(residual, start: np.ndarray, steps: np.ndarray, rounds: int = 60) -> np.ndarray:
    p = start.astype(np.float64).copy()
    r = residual(p)
    cost = float(r @ r)
    damping = 1.0e-3
    for _ in range(rounds):
        jacobian = np.empty((len(r), len(p)))
        for j in range(len(p)):
            step = np.zeros(len(p))
            step[j] = steps[j]
            jacobian[:, j] = (residual(p + step) - residual(p - step)) / (2.0 * steps[j])
        normal_matrix = jacobian.T @ jacobian
        gradient = jacobian.T @ r
        scale = np.diag(normal_matrix).copy()
        scale[scale <= 0.0] = 1.0
        improved = False
        while damping < 1.0e12:
            try:
                delta = np.linalg.solve(normal_matrix + damping * np.diag(scale), -gradient)
            except np.linalg.LinAlgError:
                damping *= 10.0
                continue
            trial = residual(p + delta)
            trial_cost = float(trial @ trial)
            if trial_cost < cost:
                gain = cost - trial_cost
                p, r, cost = p + delta, trial, trial_cost
                damping = max(damping * 0.2, 1.0e-12)
                improved = gain > 1.0e-6 * cost + 1.0e-30
                break
            damping *= 10.0
        if not improved:
            break
    return p


def _circle(x: np.ndarray, y: np.ndarray) -> tuple[float, float, float] | None:
    if len(x) < 3:
        return None
    system = np.column_stack([2.0 * x, 2.0 * y, np.ones(len(x))])
    solution, _, rank, _ = np.linalg.lstsq(system, x * x + y * y, rcond=None)
    if rank < 3:
        return None
    square = solution[2] + solution[0] ** 2 + solution[1] ** 2
    return (float(solution[0]), float(solution[1]), math.sqrt(square)) if square > 0.0 else None


def cylinder_along(axis: np.ndarray, points: np.ndarray) -> Surface | None:
    u, v = perpendicular(axis)
    centre = points.mean(axis=0)
    local = points - centre
    found = _circle(local @ u, local @ v)
    if found is None:
        return None
    return Surface("cylinder", origin=centre + found[0] * u + found[1] * v, axis=axis, radius=found[2])


def fit_cylinder(points: np.ndarray, start: Surface) -> Surface:
    size = float(np.linalg.norm(points.max(axis=0) - points.min(axis=0))) or 1.0

    def made(p: np.ndarray) -> Surface:
        return Surface("cylinder", origin=p[0:3], axis=unit(p[3:6]), radius=abs(p[6]))

    best = _refined(lambda p: made(p).distance(points), np.r_[start.origin, start.axis, start.radius],
                    np.r_[[size * 1.0e-6] * 3, [1.0e-6] * 3, size * 1.0e-6])
    surface = made(best)
    surface.origin = surface.origin + ((points.mean(axis=0) - surface.origin) @ surface.axis) * surface.axis
    return surface


def cone_through(apex: np.ndarray, axis: np.ndarray, points: np.ndarray) -> Surface | None:
    v = points - apex
    height = v @ axis
    if abs(float(height.mean())) < 1.0e-12:
        return None
    if height.mean() < 0.0:
        axis, height = -axis, -height
    rho = np.linalg.norm(v - np.outer(height, axis), axis=1)
    angle = math.atan2(float(rho.mean()), float(height.mean()))
    return Surface("cone", origin=apex, axis=axis, angle=angle) if 1.0e-4 < angle < math.pi / 2 - 1.0e-4 else None


def fit_cone(points: np.ndarray, start: Surface) -> Surface | None:
    size = float(np.linalg.norm(points.max(axis=0) - points.min(axis=0))) or 1.0

    def made(p: np.ndarray) -> Surface:
        return Surface("cone", origin=p[0:3], axis=unit(p[3:6]), angle=p[6])

    best = _refined(lambda p: made(p).distance(points), np.r_[start.origin, start.axis, start.angle],
                    np.r_[[size * 1.0e-6] * 3, [1.0e-6] * 3, 1.0e-6])
    surface = made(best)
    return surface if 1.0e-4 < surface.angle < math.pi / 2 - 1.0e-4 else None


def sphere_through(points: np.ndarray) -> Surface | None:
    if len(points) < 4:
        return None
    centre = points.mean(axis=0)
    local = points - centre
    system = np.column_stack([2.0 * local, np.ones(len(local))])
    solution, _, rank, _ = np.linalg.lstsq(system, (local * local).sum(axis=1), rcond=None)
    if rank < 4:
        return None
    square = solution[3] + float(solution[:3] @ solution[:3])
    return Surface("sphere", origin=centre + solution[:3], radius=math.sqrt(square)) if square > 0.0 else None


def torus_about(origin: np.ndarray, axis: np.ndarray, points: np.ndarray) -> Surface | None:
    v = points - origin
    height = v @ axis
    rho = np.linalg.norm(v - np.outer(height, axis), axis=1)
    found = _circle(rho, height)
    if found is None:
        return None
    major, level, minor = found
    return Surface("torus", origin=origin + level * axis, axis=axis, radius=major, minor=minor)


def fit_torus(points: np.ndarray, start: Surface) -> Surface:
    size = float(np.linalg.norm(points.max(axis=0) - points.min(axis=0))) or 1.0

    def made(p: np.ndarray) -> Surface:
        return Surface("torus", origin=p[0:3], axis=unit(p[3:6]), radius=p[6], minor=abs(p[7]))

    best = _refined(lambda p: made(p).distance(points), np.r_[start.origin, start.axis, start.radius, start.minor],
                    np.r_[[size * 1.0e-6] * 3, [1.0e-6] * 3, size * 1.0e-6, size * 1.0e-6])
    return made(best)


def axis_of_revolution(points: np.ndarray, normals: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    centre = points.mean(axis=0)
    local = points - centre
    moments = np.cross(local, normals)
    aa, ab, bb = moments.T @ moments, moments.T @ normals, normals.T @ normals
    try:
        schur = aa - ab @ np.linalg.solve(bb, ab.T)
    except np.linalg.LinAlgError:
        return None
    values, vectors = np.linalg.eigh(schur)
    if values[1] <= 0.0 or values[0] > 1.0e-3 * values[1]:
        return None
    a = unit(vectors[:, 0])
    b = -np.linalg.solve(bb, ab.T @ a)
    return centre + np.cross(a, b), a
