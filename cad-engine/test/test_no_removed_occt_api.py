import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]


def test_no_source_file_calls_the_removed_hashcode_method():
    offenders = [
        str(p.relative_to(ROOT))
        for p in ROOT.rglob("*.py")
        if "test" not in p.relative_to(ROOT).parts[:1] and ".HashCode(" in p.read_text(encoding="utf-8")
    ]
    assert offenders == []
