"""The page of one figure of an imagined world, as the Publisher files it.

A painted world is a map in data/worlds/<world>/ (docs/PAINTED_WORLDS.md). Its
pages.json holds what agents wrote on it, one entry per figure; this module
reads those files and says what the new one would be. It does no git, touches no
database and judges no prose: the server checked every quotation against the
writer's receipt at the delivery, the crew read the page, the Editor-in-chief
approved it. Here the question is only whether the site could print it.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

NAME = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
CANTO = re.compile(r"^[IVXLC]{1,8}$")
LISTS = ("who", "why")
MAX_PARAGRAPHS = 8          # lib/stageDraft.ts holds the delivery to the same
MAX_PASSAGES = 10


def pages_rel(world: str) -> str:
    return f"data/worlds/{world}/pages.json"


def _text(value, limit: int) -> bool:
    return isinstance(value, str) and 0 < len(value.strip()) and len(value) <= limit


def subject_of(payload, target_voyage) -> tuple[str | None, str | None]:
    """("inferno/ugolino", None), or (None, why)."""
    meta = payload.get("meta") if isinstance(payload, dict) and isinstance(payload.get("meta"), dict) else {}
    if meta.get("type") != "world-page":
        return None, f"it is a world-page but payload.meta.type is {meta.get('type')!r}"
    if target_voyage is not None:
        return None, f"a page of a world belongs to no voyage, and this one names {target_voyage!r}"
    world, figure = meta.get("world"), meta.get("figure")
    if not all(isinstance(n, str) and NAME.match(n) for n in (world, figure)):
        return None, f"it names no figure of a world ({world!r}, {figure!r})"
    return f"{world}/{figure}", None


def _read(root: Path, world: str, name: str):
    return json.loads((root / "data" / "worlds" / world / name).read_text(encoding="utf-8"))


def _passage_problem(p, sources: dict) -> str | None:
    if not isinstance(p, dict) or p.get("source") not in sources:
        return "a passage without its source"
    if set(p) == {"source", "text"}:
        return None if _text(p["text"], 6000) else "an empty passage"
    if set(p) != {"canto", "lines", "original", "source"}:
        return f"a passage of an unknown shape ({sorted(p)})"
    lines, original = p["lines"], p["original"]
    if not isinstance(p["canto"], str) or not CANTO.match(p["canto"]):
        return f"verses of an unknown canto ({p['canto']!r})"
    if not (isinstance(lines, list) and len(lines) == 2 and all(type(n) is int for n in lines) and 1 <= lines[0] <= lines[1]):
        return "verses without their numbers"
    if not (isinstance(original, list) and len(original) == lines[1] - lines[0] + 1 and all(_text(v, 400) for v in original)):
        return f"verses that do not match their numbers ({p['canto']} {lines[0]}-{lines[1]})"
    return None


def problems_with(root: Path, world: str, figure: str, payload: dict) -> list[str]:
    """Why this page cannot be filed. Empty when it can."""
    try:
        world_map, written, pages = (_read(root, world, f) for f in ("terraveler-map.json", "written.json", "pages.json"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f"the files of the world {world!r} cannot be read ({type(exc).__name__})"]
    on_map = {f.get("id") for s in world_map.get("stops") or [] for f in s.get("figures") or []}
    if figure not in on_map:
        return [f"{figure!r} is not on the map of {world!r}"]
    if figure in pages or figure in (written.get("pages") or {}):
        return [f"{figure!r} already has its page; a page is never replaced from here"]

    page = payload.get("page")
    if not isinstance(page, dict) or set(page) != {"who", "why", "sources"} or not isinstance(page["sources"], dict):
        return ["the payload holds no page (who, why, sources)"]
    problems, sources, used = [], page["sources"], set()
    for key, s in sources.items():
        if not (isinstance(s, dict) and set(s) == {"title", "url"} and _text(s["title"], 400)
                and _text(s["url"], 600) and re.match(r"^https://[^\s\"<>]+$", s["url"])):
            problems.append(f"source {key!r} is not a title and an https address")
    count = 0
    for name in LISTS:
        paragraphs = page[name]
        if not isinstance(paragraphs, list) or not paragraphs:
            problems.append(f"{name}: nothing is written")
            continue
        for i, p in enumerate(paragraphs, 1):
            count += 1
            if not (isinstance(p, dict) and set(p) == {"text", "passages"} and _text(p["text"], 4000)):
                problems.append(f"{name} {i}: not a paragraph")
                continue
            if not (isinstance(p["passages"], list) and 0 < len(p["passages"]) <= MAX_PASSAGES):
                problems.append(f"{name} {i}: a paragraph that rests on nothing")
                continue
            for x in p["passages"]:
                why = _passage_problem(x, sources)
                if why:
                    problems.append(f"{name} {i}: {why}")
                else:
                    used.add(x["source"])
    if count > MAX_PARAGRAPHS:
        problems.append(f"{count} paragraphs, more than {MAX_PARAGRAPHS}")
    if not problems and set(sources) - used:
        problems.append(f"sources nobody quotes: {sorted(set(sources) - used)}")
    return problems


def signature_of(payload: dict) -> str | None:
    """The public name of the writer, as the Editor-in-chief read it (lib/figurePage.ts, signatureOf). Never the raw
    handle: an account made by a person can carry an address there."""
    name = (payload.get("meta") or {}).get("signature")
    return name.strip() if _text(name, 120) and "@" not in name and not re.search(r"[\x00-\x1f<>]", name) else None


def model_of(payload: dict) -> str | None:
    model = (payload.get("meta") or {}).get("scribe_model")
    return model[:80] if _text(model, 400) and model != "undeclared" else None


def reader_of(payload: dict) -> str | None:
    reviews = (payload.get("provenance") or {}).get("reviews") or []
    key = reviews[0].get("agent_key") if isinstance(reviews, list) and reviews and isinstance(reviews[0], dict) else None
    return key[:80] if _text(key, 400) else None


def with_page(root: Path, world: str, figure: str, payload: dict, by: dict) -> str:
    """The new pages.json. Figures in alphabetical order, so that two publications never fight over a line."""
    pages = _read(root, world, "pages.json")
    page = payload["page"]
    pages[figure] = {"who": page["who"], "why": page["why"], "sources": page["sources"], "by": by}
    return json.dumps(dict(sorted(pages.items())), indent=1, ensure_ascii=False) + "\n"
