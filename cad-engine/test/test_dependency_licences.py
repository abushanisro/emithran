from __future__ import annotations

import importlib.metadata as md
import re

_DECLARED_ELSEWHERE = {
    "vtk": "BSD-3-Clause (Kitware VTK, from conda-forge with pythonocc-core)",
}

_COPYLEFT = re.compile(r"\bA?GPL|GNU (AFFERO )?GENERAL PUBLIC", re.I)
_LESSER = re.compile(r"\bLGPL|LESSER GENERAL PUBLIC|LIBRARY GENERAL PUBLIC", re.I)


def _licence_of(dist: md.Distribution) -> str:
    meta = dist.metadata
    classifiers = [c.split("::")[-1].strip() for c in (meta.get_all("Classifier") or []) if c.startswith("License")]
    return " | ".join(x for x in [meta.get("License-Expression") or "", (meta.get("License") or "")[:200], *classifiers] if x)


def _installed() -> dict[str, str]:
    return {(d.metadata.get("Name") or "").lower(): _licence_of(d) for d in md.distributions()}


def test_no_gpl_or_agpl_library_is_installed():
    copyleft = {name: lic for name, lic in _installed().items() if _COPYLEFT.search(lic) and not _LESSER.search(lic)}
    assert copyleft == {}, f"copyleft libraries in the engine image: {copyleft}"


def test_every_library_states_its_licence_or_is_listed():
    unknown = sorted(name for name, lic in _installed().items() if not lic.strip() and name not in _DECLARED_ELSEWHERE)
    assert unknown == [], f"no licence in their metadata, check at the source and list in _DECLARED_ELSEWHERE: {unknown}"


def test_pymupdf_is_gone():
    names = _installed()
    assert "pymupdf" not in names
