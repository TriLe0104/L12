"""Argus team documents Mona reads, and the Knowledge page serves."""

from __future__ import annotations

from pathlib import Path

_DIR = Path(__file__).resolve().parent.parent / "data" / "knowledge"
_MAX = 14_000


def _title(text: str, fallback: str) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("# "):
            return stripped[2:].strip()[:200]
    return fallback


def _summary(text: str) -> str:
    parts: list[str] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or stripped.startswith("|") or stripped.startswith("```"):
            continue
        parts.append(stripped)
        if len(" ".join(parts)) > 220:
            break
    return " ".join(parts)[:240]


def _docs() -> list[tuple[str, str]]:
    if not _DIR.is_dir():
        return []
    rows = []
    for path in sorted(_DIR.glob("*.md")):
        rows.append((path.stem, path.read_text(encoding="utf-8")))
    return rows


def list_docs() -> list[dict[str, str]]:
    out = []
    for stem, text in _docs():
        out.append(
            {
                "id": stem,
                "title": _title(text, stem),
                "summary": _summary(text),
                "filename": f"{stem}.md",
            }
        )
    return out


def read_doc(doc_id: str | None = None, title: str | None = None) -> dict[str, str] | None:
    needle = (doc_id or title or "").strip().lower()
    if not needle:
        return None
    rows = _docs()
    hit: tuple[str, str] | None = None
    for stem, text in rows:
        name = _title(text, stem).lower()
        if needle in {stem.lower(), name, f"{stem}.md".lower()}:
            hit = (stem, text)
            break
    if hit is None:
        for stem, text in rows:
            name = _title(text, stem).lower()
            if needle in stem.lower() or needle in name:
                hit = (stem, text)
                break
    if hit is None:
        return None
    stem, text = hit
    body = text if len(text) <= _MAX else text[:_MAX] + "\n\n[truncated]"
    return {"id": stem, "title": _title(text, stem), "filename": f"{stem}.md", "text": body}
