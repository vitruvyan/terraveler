"""The Publisher, as a Motus graph.

`docs/SHIPS_OFFICERS.md` §4.2/§6 ratifies this commission and its node
order: `load_approved -> guard_verdict -> assemble_bundle -> write_bundle ->
update_atlas -> commit_push -> record_published`. This is that graph, not a
new design — it turns an `approved` submission into a published voyage, and
nothing else. Authority is `propose`->execute (§4.2): it acts only on an
authorization (a real `approve` verdict already in `audit_log`) that
already exists, and adds no judgment of its own.

Rebuilt from scratch. The previous implementation (`orchestration/`) was
lost in a 2026-09-13 incident — deliberately left uncommitted across
several sessions, which is exactly what let one unrelated directory
deletion take it with nothing to recover from. This version is committed
from the moment it exists. A known bug from the lost version, recorded in
the handoff that survived (`~/terraveler-content-handoff.md`, outside the
wiped directory): `commit_push` ran a bare `git push`, which pushes the
CURRENT branch to its own upstream — publishing from any branch other than
`main` landed on a Vercel Preview, not Production, while still reporting
"pushed": true. Fixed here by pushing explicitly to `origin HEAD:main`,
never the ambient branch.

Scope: `new-voyage`, `waypoint-enrichment` and `world-page` submissions. A
`world-page` is the page of one figure of an imagined world: it is filed in
data/worlds/<world>/pages.json and nowhere else (world_page.py) — no voyage, no
Postgres rows, no index. A
`waypoint-enrichment` adds stops (and optionally references, an editorial
and plates) to a voyage that is already published: its waypoints are MERGED
into the existing bundle in chronological order and later stops renumbered
(publisher_assembly.assemble_enrich), the bundle and data/gazetteer.json are
committed, and only after the push are the voyage's Postgres rows rewritten —
rows, (voyage, seq) pointers and the renumbering ledger in one transaction
(waypoint_store). The same rewrite is tried first in a transaction that is
rolled back, so a database that would refuse it refuses the run before any
file is written or pushed. `content-suggestion` and `idea` are a different
shape of write; `load_approved` refuses any other type by name.

Stage enrichments (orchestration/enrich.py): a waypoint-enrichment whose waypoint carries an
integer `target_seq` matches ONLY that published stop (publisher_assembly.merge_waypoints), and one
whose `meta.enrichment` fills a field the stop already carries is refused, never overwritten. The
editor-in-chief's approve is the authorization, unchanged. The `auto-publisher`'s approve counts only
when AUTO_PUBLISH_ENRICHMENTS == '1', the Carta in force is >= 0.10 (numeric compare), the submission
is registered in editorial_stage_enrichments, the editor-in-chief has no row on it (human_ruled)
and the payload is one image plate XOR one quoted claim on one stop (self_auto_refusal). The pin check applies to both.

Also deliberately not attempted here: image matching (`_match_images` in
the lost version, matching `rag_docs` images to a waypoint's place name).
The content handoff that survived records its own real yield as very low
(0-1 photo per voyage even when it worked) and every relaxation tried
produced a false positive on real data. A published voyage with zero
images is correct and safe; a wrongly-attributed one is not. Add it back
deliberately, with the same care, not as a side effect of this rebuild.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg2
import psycopg2.extras

from vitruvyan_motus import (
    Decision, EffectDescriptor, Fact, GraphSpec, Rejection, Runtime, State,
)
from vitruvyan_motus.effects import EffectClass

from orchestration.motus.nodes import publisher_assembly as A  # noqa: F401 (re-exported for callers)
from orchestration.motus.nodes import waypoint_store as WS
from orchestration.motus.nodes import world_page as W

RECORDED = EffectClass.RECORDED_EFFECT

# The checkout the code itself sits in. Used ONLY as a read-only fallback for a
# dry run; a real run never derives its repo root from __file__ (see
# resolve_repo_root).
CODE_ROOT = Path(__file__).resolve().parent.parent.parent.parent
# The live checkout is mounted by running containers; no git operation and no
# file write may ever target it. Overridable only so tests can aim the guard
# at a temp dir.
LIVE_CHECKOUT = Path("/home/caravaggio/terraveler")
REPO_ROOT_ENV = "TERRAVELER_PUBLISH_REPO"
# Leading letter: the slug becomes a JS identifier in lib/data.ts.
SLUG_RE = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
PUBLISHABLE_TYPES = ("new-voyage", "waypoint-enrichment", "world-page")
# The note printed beside a quotation whose licence could not be read as open
# (the Curator's default profile, ingest/licence.py). Kept identical to
# scripts/publish_submission.py::RIGHTS_NOTE by a test.
RIGHTS_NOTE = "rights not verified — brief quotation under Carta §3.2"


def _excerpt_of(span: dict, evidence: dict):
    """(reading, raw, rights, citation) for one waypoint's quotation.

    The verified span is the ONLY source of the excerpt — never the
    contributor's own `excerpt`/`quote`, which nothing has checked against the
    source. A claim with no span was refused (absent, fabricated, or over the cap
    its source's rights allow — Carta 3.2) and prints no excerpt; the editor sees
    that at the Desk and resubmits. Mirrors scripts/publish_submission.py
    (citation_of / rights_of), which has always refused this fallback."""
    reading = span.get("reading_span")
    raw = span.get("raw_span")
    rights = span.get("rights") or None
    citation = evidence.get("source_title")
    if (rights or {}).get("profile") == "quote-only":
        citation = f"{citation} ({RIGHTS_NOTE})" if citation else RIGHTS_NOTE.capitalize()
    return reading, raw, rights, citation
# Approval alone is not enough per se; §4.2 requires the verdict live in
# audit_log under the roles that may issue one, not merely a status column
# an operator could hand-edit.
# The Curator's `curator-desk` approve is a mechanical pass, not an editorial
# authorization: only the editor's own approve may publish (Phase 1).
APPROVING_ACTORS = ("editor-in-chief",)

# The one machine approve that may authorize (docs/AGENT_TASK_QUEUE.md): the
# auto-publisher's verdict on a narrow stage enrichment (one empty image or one
# verbatim quotation on one published stop, accepted by the crew reviewer). It
# counts only while EVERY condition in self_auto_refusal() holds; anything else
# leaves it a verdict the Publisher refuses by name.
AUTO_ACTOR = "auto-publisher"
AUTO_ENV = "AUTO_PUBLISH_ENRICHMENTS"
AUTO_MIN_CARTA = "0.10"
ENRICHMENT_FIELDS = {"image": "media", "quotation": "diary_excerpt"}


def carta_tuple(version) -> tuple | None:
    """'0.10' -> (0, 10). Numeric, never lexical: a string compare says '0.9' >
    '0.10'. None for anything that is not MAJOR.MINOR[.PATCH]."""
    m = re.fullmatch(r"(\d+)\.(\d+)(?:\.(\d+))?", str(version or "").strip())
    return tuple(int(g or 0) for g in m.groups()) if m else None


def carta_at_least(version, minimum: str) -> bool:
    a, b = carta_tuple(version), carta_tuple(minimum)
    return a is not None and b is not None and a >= b


def auto_publish_problem(payload) -> str | None:
    """Why this payload is not narrow enough for the auto-publisher, or None.
    Exactly one stop, an explicit integer target, and exactly one image plate XOR
    one verbatim-quoted claim whose class matches the field it fills; no prose
    (no claim text) and no voyage-level section."""
    if not isinstance(payload, dict):
        return "the payload is not an object"
    meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
    enr = meta.get("enrichment")
    if not isinstance(enr, dict):
        return "payload.meta.enrichment is missing"
    cls = enr.get("class")
    if cls not in ENRICHMENT_FIELDS or enr.get("field") != ENRICHMENT_FIELDS[cls]:
        return f"enrichment class {cls!r} does not match field {enr.get('field')!r}"
    for section in ("diary", "editorial", "plates", "references"):
        if payload.get(section) not in (None, [], {}):
            return f"the payload carries a top-level {section} section"
    wps = payload.get("waypoints")
    if not isinstance(wps, list) or len(wps) != 1 or not isinstance(wps[0], dict):
        return "the payload does not carry exactly one waypoint"
    wp = wps[0]
    target = wp.get("target_seq")
    if not isinstance(target, int) or isinstance(target, bool):
        return "the waypoint has no integer target_seq"
    plates, claims = wp.get("plates") or [], wp.get("claims") or []
    if not isinstance(plates, list) or not isinstance(claims, list):
        return "plates and claims must be lists"
    if cls == "image":
        if len(plates) != 1 or claims:
            return "an image enrichment carries exactly one plate and no claim"
    else:
        if plates or len(claims) != 1 or not isinstance(claims[0], dict):
            return "a quotation enrichment carries exactly one claim and no plate"
        if not ((claims[0].get("evidence") or {}).get("quote")):
            return "the claim carries no quotation"
        if claims[0].get("text"):
            return "the claim carries prose (an enrichment never touches the event text)"
    return None

SPEC = GraphSpec.from_dict({
    "schema_version": "1.0.0",
    "name": "terraveler-publisher",
    "version": "1.1.0",
    "entry": "load_approved",
    # update_atlas -> commit_push -> update_atlas is a cycle in the graph's
    # shape only: `mode` is decided once, in load_approved, so a run takes
    # one of the two edges out of each, never both. The limit is the safety
    # net R11 asks for, well above the longest real path (10 nodes).
    "max_transitions": 20,
    "nodes": [
        {"name": "load_approved", "effect_class": "recorded_effect",
         "reads_declared": ["submission_id"],
         "writes_declared": ["sub_type", "target_voyage", "payload", "queue", "mode", "writer"]},
        {"name": "guard_verdict", "effect_class": "recorded_effect",
         # payload: the auto-publisher's approve is judged against the payload's narrowness
         "reads_declared": ["submission_id", "payload"],
         "writes_declared": ["verdict_ok", "verdict", "payload_sha256", "authorization"]},
        {"name": "prepare_clone", "effect_class": "recorded_effect",
         "reads_declared": ["submission_id"],
         "writes_declared": ["base_sha", "clone"]},
        {"name": "assemble_bundle", "effect_class": "recorded_effect",
         "reads_declared": ["mode", "submission_id", "payload", "target_voyage", "verdict",
                            "payload_sha256", "run_id", "base_sha", "writer"],
         "writes_declared": ["bundle", "atlas_entry", "data_file", "original_bundle_text",
                             "gazetteer", "merge", "assembly",
                             # the merge's own observations, one Decision each
                             *A.MERGE_NOTE_NAMES]},
        {"name": "write_bundle", "effect_class": "recorded_effect",
         "reads_declared": ["mode", "target_voyage", "bundle", "atlas_entry", "data_file", "gazetteer"],
         "writes_declared": ["files_written", "write"]},
        {"name": "update_atlas", "effect_class": "recorded_effect",
         "reads_declared": ["mode", "target_voyage", "bundle", "files_written", "atlas_entry"],
         "writes_declared": ["navigator_id", "voyage_id", "rewrite", "atlas"]},
        {"name": "commit_push", "effect_class": "recorded_effect",
         "reads_declared": ["mode", "sub_type", "target_voyage", "files_written", "submission_id",
                            "verdict", "merge", "payload_sha256", "run_id"],
         "writes_declared": ["commit_sha", "pushed"]},
        {"name": "index_rag", "effect_class": "recorded_effect",
         "reads_declared": ["target_voyage", "bundle"],
         "writes_declared": ["indexed"]},
        {"name": "record_published", "effect_class": "recorded_effect",
         "reads_declared": ["submission_id", "target_voyage", "commit_sha", "mode", "atlas",
                            "merge", "rewrite", "indexed", "data_file"],
         "writes_declared": ["published", "outcome"]},
        # A refused submission ends here. Pure and effect-free on purpose.
        {"name": "refuse", "effect_class": "pure",
         "reads_declared": ["submission_id", "rejections"], "writes_declared": ["refusal"]},
    ],
    "transitions": {
        # Every guard records a Decision and the graph ROUTES on it. A refusal
        # (a Rejection alone does not stop a run: State.fact() returns None for
        # a missing fact and a `next` would carry on) goes to `refuse`, which is
        # terminal, so nothing after a guard ever runs on a refused submission.
        "load_approved": {"kind": "route", "on": "queue",
                          "map": {"loaded": "guard_verdict", "refused": "refuse"},
                          "default": "refuse"},
        "guard_verdict": {"kind": "route", "on": "authorization",
                          "map": {"granted": "prepare_clone", "refused": "refuse"},
                          "default": "refuse"},
        "prepare_clone": {"kind": "route", "on": "clone",
                          "map": {"ready": "assemble_bundle", "refused": "refuse"},
                          "default": "refuse"},
        "assemble_bundle": {"kind": "route", "on": "assembly",
                            "map": {"ok": "write_bundle", "refused": "refuse"},
                            "default": "refuse"},
        # create: files -> Postgres -> git (the order the first publishes used).
        # enrich: files -> git -> Postgres. The read path is DB-first, so an
        # enrichment's renumbering reaches the site only once its bundle is in
        # git; the rewrite was already tried (and rolled back) in
        # assemble_bundle, so the database refusing it after the push is not
        # expected — and if it happens anyway the publication is recorded with
        # the projection pending, never silently dropped.
        "write_bundle": {"kind": "route", "on": "write",
                         # page: files -> git, and there is no third place.
                         "map": {"written": "update_atlas", "written-enrich": "commit_push",
                                 "written-page": "commit_push",
                                 "refused": "refuse"},
                         "default": "refuse"},
        "update_atlas": {"kind": "route", "on": "atlas",
                         "map": {"updated": "commit_push", "projected": "index_rag",
                                 "pending": "record_published", "refused": "refuse"},
                         "default": "refuse"},
        "commit_push": {"kind": "route", "on": "mode",
                        "map": {"create": "record_published", "enrich": "update_atlas",
                                "page": "record_published"},
                        "default": "record_published"},
        "index_rag": {"kind": "next", "to": "record_published"},
        "record_published": {"kind": "terminal"},
        "refuse": {"kind": "terminal"},
    },
})


@dataclass(frozen=True)
class PublishConfig:
    pg: dict[str, Any]
    carta: str
    dry_run: bool = False
    # Explicit configuration, never derived from __file__. None means "read
    # TERRAVELER_PUBLISH_REPO"; a real run with neither is refused.
    repo_root: Path | None = None
    # Preview: the editor's "what would this do" before approving. Accepts a
    # submission that is still awaiting the verdict and skips the
    # authorization — so it is only ever allowed with dry_run (load_approved
    # refuses the combination otherwise).
    preview: bool = False


def _common_git_dir(path: Path) -> Path | None:
    """The shared .git of a checkout, read from files (no git call): the .git
    dir itself, or for a linked worktree the `commondir` its gitdir points at."""
    dot = path / ".git"
    if dot.is_dir():
        return dot.resolve()
    if dot.is_file():
        text = dot.read_text(encoding="utf-8", errors="replace").strip()
        if text.startswith("gitdir:"):
            gitdir = Path(text[len("gitdir:"):].strip())
            if not gitdir.is_absolute():
                gitdir = path / gitdir
            common = gitdir / "commondir"
            if common.is_file():
                return (gitdir / common.read_text().strip()).resolve()
            return gitdir.resolve()
    return None


def _is_live_checkout(path: Path) -> bool:
    """True for the live checkout, anything inside it, and any git worktree of
    it (a worktree shares the live repo's object store and refs)."""
    try:
        live = LIVE_CHECKOUT.resolve()
        resolved = path.resolve()
        if resolved == live or resolved.is_relative_to(live):
            return True
        if path.exists() and LIVE_CHECKOUT.exists() and path.samefile(LIVE_CHECKOUT):
            return True
        return _common_git_dir(resolved) == (live / ".git").resolve()
    except OSError:
        return True  # cannot tell -> treat as unsafe


def resolve_repo_root(cfg: PublishConfig) -> tuple[Path | None, str | None]:
    """(root, None) or (None, why-refused).

    The repo root comes from configuration (cfg.repo_root or
    TERRAVELER_PUBLISH_REPO). It must be a git checkout and must not be the live
    checkout, which running containers mount. A dry run may fall back to the
    code's own checkout, because it only reads."""
    raw = cfg.repo_root or os.environ.get(REPO_ROOT_ENV)
    if not raw:
        if cfg.dry_run:
            return CODE_ROOT, None
        return None, (f"no repo root configured (set PublishConfig.repo_root or "
                      f"{REPO_ROOT_ENV}); the Publisher never derives it from its own location")
    root = Path(raw)
    if _is_live_checkout(root):
        if cfg.dry_run:
            return root, None  # reads only: no write and no git call happens
        return None, (f"{root} is the live checkout (mounted by running containers); "
                      f"the Publisher never writes or runs git there")
    if not (root / ".git").exists():
        return None, f"{root} is not a git checkout"
    return root, None


def _slugify(text: str) -> str:
    import unicodedata
    folded = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", folded.lower()).strip("-")
    return slug or "navigator"


def _run_git(repo_root: Path, *args: str) -> str:
    # Last line of defence: whatever the caller believed, no git call may
    # target the live checkout.
    if _is_live_checkout(Path(repo_root)):
        raise RuntimeError(f"refusing git {' '.join(args)}: {repo_root} is the live checkout")
    result = subprocess.run(
        ["git", *args], cwd=repo_root, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout.strip()


# Jenkins shares its two build places with other repositories: a build takes
# about 20 minutes alone, 45 next to another one, and may queue for hours. A
# run that gives up leaves its PR open, and the next one resumes it (see
# _resumable_pr), so the PR keeps its place in the queue.
# The run holds the bridge's lock while it waits, so runs never overlap.
CHECKS_TIMEOUT_SECONDS = 7200


# Right after `gh pr create`, or after main was merged into the branch, the CI
# has not registered its check yet: that is "not yet", not "failed". GitHub says
# "no checks reported" in the first seconds, and "no required checks reported"
# once another check (Vercel's) is there.
CHECKS_APPEAR_SECONDS = 600
CHECKS_POLL_SECONDS = 15
NO_CHECKS_YET = ("no required checks reported", "no checks reported")


def _wait_for_required_checks(repo_root: Path, pr: str, *, sleep=None, clock=None) -> None:
    """Return once every required check of the PR has passed. Raise when one
    fails, or when none has started within CHECKS_APPEAR_SECONDS.

    It is one question, asked again while the answer is "not yet". It used to be
    two, "has a check registered?" and then the watch: on PR 317 the first let
    the run go on and the second, a moment later, found no required check. That
    counted as a failure, and the PR stayed open with good tests to come."""
    import time
    sleep = sleep or time.sleep
    clock = clock or time.monotonic
    deadline = clock() + CHECKS_APPEAR_SECONDS
    while True:
        try:
            _run_gh(repo_root, "pr", "checks", pr, "--watch", "--required", "--fail-fast", "-i", "20",
                    timeout=CHECKS_TIMEOUT_SECONDS)
            return
        except RuntimeError as exc:
            if not any(words in str(exc) for words in NO_CHECKS_YET):
                raise
            if clock() >= deadline:
                raise RuntimeError(f"no required check registered on PR {pr} within {CHECKS_APPEAR_SECONDS}s") from exc
        sleep(CHECKS_POLL_SECONDS)


def _run_gh(repo_root: Path, *args: str, timeout: int = 120) -> str:
    """The GitHub CLI, from the publish checkout only (same guard as
    _run_git)."""
    if _is_live_checkout(Path(repo_root)):
        raise RuntimeError(f"refusing gh {' '.join(args[:2])}: {repo_root} is the live checkout")
    try:
        result = subprocess.run(["gh", *args], cwd=repo_root, capture_output=True, text=True,
                                check=False, timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(f"gh {' '.join(args[:2])} timed out after {timeout}s") from exc
    if result.returncode != 0:
        raise RuntimeError(f"gh {' '.join(args[:2])} failed: {(result.stderr or result.stdout).strip()[-500:]}")
    return result.stdout.strip()


# GitHub may show the old head for a moment after main was merged into the branch.
HEAD_MOVES_SECONDS = 60


def _head_after_update(repo_root: Path, pr: str, old: str, *, sleep=None, clock=None) -> str:
    """The PR's head once it is no longer `old`, whose checks say nothing about
    the new one. A branch that was already level with main keeps its head."""
    import time
    sleep = sleep or time.sleep
    clock = clock or time.monotonic
    deadline = clock() + HEAD_MOVES_SECONDS
    while True:
        head = _run_gh(repo_root, "pr", "view", pr, "--json", "headRefOid", "-q", ".headRefOid")
        if head != old or clock() >= deadline:
            return head
        sleep(5)


MERGE_ATTEMPTS = 3
BEHIND_MARKERS = ("not up to date", "behind", "required status check", "base branch was modified")


def _merge_when_current(repo_root: Path, pr: str, pr_url: str, sha: str) -> None:
    """Merge the publication PR, catching up with main when it moved.

    main requires branches to be up to date with it. When another PR merges
    while the Publisher waits for its checks, the merge is refused as behind.
    The branch is then brought up to date (a merge of main into it — the
    content commit and its trailers are untouched), its required checks are
    waited for again, and the merge retried against the new head. A conflict
    or a failed check raises and nothing reaches main. (In enrich mode the
    database is projected only after this node; in create mode update_atlas
    has already run.)"""
    head = sha
    for attempt in range(MERGE_ATTEMPTS):
        try:
            _run_gh(repo_root, "pr", "merge", pr, "--merge", "--match-head-commit", head)
            return
        except RuntimeError as exc:
            if attempt == MERGE_ATTEMPTS - 1 or not any(m in str(exc).lower() for m in BEHIND_MARKERS):
                raise RuntimeError(f"merge of {pr_url} failed — nothing merged into main; the "
                                   f"next run resumes or replaces that PR. {exc}") from exc
        try:
            _run_gh(repo_root, "pr", "update-branch", pr)
            head = _head_after_update(repo_root, pr, head)
        except RuntimeError as exc:
            raise RuntimeError(f"could not bring {pr_url} up to date with main (a conflict?) — "
                               f"nothing merged into main; the next run replaces that PR. {exc}") from exc
        try:
            _wait_for_required_checks(repo_root, pr)
        except RuntimeError as exc:
            raise RuntimeError(f"required checks did not pass on {pr_url} after catching up with "
                               f"main — nothing merged into main; the next run resumes or replaces that PR. "
                               f"{exc}") from exc


# What a voyage crosses, and the renderer the site draws it with (lib/voyages.ts, resolveRender).
RENDER_OF_KIND = {"earth": "earth", "surface": "surface", "space": "orbital"}
SURFACE_BODIES = ("moon", "mars")


def _comparable(text: str, sid) -> object:
    """A published bundle without the two provenance fields that differ between
    two runs of the same publication: the run id and the commit it started from."""
    data = json.loads(text)
    for entry in data.get("provenance") or []:
        if isinstance(entry, dict) and entry.get("submission_id") == sid:
            entry.pop("publish_run_id", None)
            entry.pop("commit_parent", None)
    return data


def _content_commit(repo_root: Path, head: str, trailers: list[str]) -> str | None:
    """The PR's one content commit, if it publishes exactly this verdict and
    payload. Merges of main into the branch are not content."""
    commits = _run_git(repo_root, "log", "origin/main.." + head, "--no-merges", "--format=%H").split()
    if len(commits) != 1:
        return None
    lines = _run_git(repo_root, "log", "-1", "--format=%B", commits[0]).splitlines()
    return commits[0] if all(t in lines for t in trailers) else None


def _same_result(repo_root: Path, head: str, sha: str, files: list[str], sid) -> bool:
    """True when merging the PR into today's main gives what this run built.
    The merge is only tried in the publish checkout, then thrown away."""
    try:
        _run_git(repo_root, "checkout", "--detach", "origin/main")
        _run_git(repo_root, "merge", "--no-ff", "--no-commit", head)
        changed = _run_git(repo_root, "diff", "--cached", "--name-only", "origin/main").splitlines()
        if sorted(changed) != sorted(files):
            return False
        for rel in files:
            theirs = (Path(repo_root) / rel).read_text(encoding="utf-8")
            ours = _run_git(repo_root, "show", f"{sha}:{rel}")
            if rel == GAZETTEER_REL:
                if theirs.strip() != ours.strip():
                    return False
            elif _comparable(theirs, sid) != _comparable(ours, sid):
                return False
        return True
    except (RuntimeError, OSError, ValueError):
        return False                                  # a conflict, or not a bundle: not resumable
    finally:
        _run_git(repo_root, "reset", "--hard", "origin/main")
        _run_git(repo_root, "checkout", "--detach", sha)


def _checks_failed(repo_root: Path, pr: str) -> bool:
    """True when a required check of the PR has failed (not merely pending)."""
    try:
        _run_gh(repo_root, "pr", "checks", pr, "--required")
    except RuntimeError as exc:
        return any(f"\t{word}\t" in str(exc) for word in ("fail", "cancel"))
    return False


def _resumable_pr(repo_root: Path, sid, sha: str, files: list[str],
                  trailers: list[str]) -> tuple[dict | None, list[dict]]:
    """(the open PR an earlier run left for this publication, the other open
    PRs of the same submission).

    A run that gives up waiting leaves its PR open. Opening another would send
    the publication to the back of the CI queue and leave a duplicate, so the
    PR is taken up again when it carries the same verdict and payload, gives
    the same result on today's main, and its checks have not failed."""
    listed = json.loads(_run_gh(
        repo_root, "pr", "list", "--state", "open", "--base", "main", "--limit", "200",
        "--json", "number,url,headRefName,headRefOid,isCrossRepository") or "[]")
    mine = sorted((p for p in listed if not p["isCrossRepository"]
                   and p["headRefName"].startswith(f"publish/submission-{sid}-")),
                  key=lambda p: p["number"])
    chosen = None
    for pr in mine:                                   # the oldest has waited longest
        head = pr["headRefOid"]
        try:
            _run_git(repo_root, "fetch", "origin", f"refs/heads/{pr['headRefName']}")
            content = _content_commit(repo_root, head, trailers)
        except RuntimeError:
            continue
        if (content and not _checks_failed(repo_root, str(pr["number"]))
                and _same_result(repo_root, head, sha, files, sid)):
            chosen = {**pr, "content": content}
            break
    return chosen, [p for p in mine if chosen is None or p["number"] != chosen["number"]]


def _refused(state: State, now, decision: str, what: str, reason: str, evidence: dict) -> State:
    """A refusal is a Rejection (why) AND a Decision (which the graph routes on).
    Either alone is not enough: the Rejection does not stop a run, the Decision
    does not say why."""
    return (state.with_rejection(Rejection(what, reason, now, evidence=evidence))
            .with_decision(Decision(decision, "refused", now, reason=reason)))


def _bundle_text(bundle: dict) -> str:
    return json.dumps(bundle, indent=2, ensure_ascii=False) + "\n"


def _registry_insertions(target_voyage: str, atlas_entry: dict) -> dict:
    """The exact text write_bundle inserts into each registry file. Kept in
    one place so a refused run can take out exactly that, and nothing else."""
    var_name = re.sub(r"[^a-zA-Z0-9]", "_", target_voyage)
    entry_ts = (
        "  {\n"
        f'    slug: "{atlas_entry["slug"]}",\n'
        f'    visualProfile: "{atlas_entry["visualProfile"]}",\n'
        f'    href: "{atlas_entry["href"]}",\n'
        f'    title: {json.dumps(atlas_entry["title"], ensure_ascii=False)},\n'
        f'    navigator: {json.dumps(atlas_entry["navigator"], ensure_ascii=False)},\n'
        f'    years: "{atlas_entry["years"]}",\n'
        f'    blurb:\n      {json.dumps(atlas_entry["blurb"], ensure_ascii=False)},\n'
        + (f'    kind: "{atlas_entry["kind"]}",\n' if atlas_entry.get("kind") else "")
        + "  },\n"
    )
    return {"import_line": f'import {var_name} from "@/data/{target_voyage}.json";\n',
            "local_entry": f'  "{target_voyage}": {var_name},\n',
            "entry_ts": entry_ts}


def _undo_written(cfg: "PublishConfig", target_voyage: str, bundle, atlas_entry, files: list) -> list:
    """Take back exactly what write_bundle wrote, and nothing else: the data
    file only if it still holds the bundle this run wrote, and in each registry
    file only the lines this run inserted (each removed only where it occurs
    exactly once). Any other edit in those files survives — a `git checkout`
    would have discarded it. Never the live checkout (resolve_repo_root
    refuses it)."""
    root, _why = resolve_repo_root(cfg)
    if root is None or not files or not isinstance(atlas_entry, dict):
        return []
    undone = []
    data_rel = f"data/{target_voyage}.json"
    data_path = root / data_rel
    if data_rel in files and data_path.exists() and bundle is not None \
            and data_path.read_text(encoding="utf-8") == _bundle_text(bundle):
        data_path.unlink()
        undone.append(data_rel)
    ins = _registry_insertions(target_voyage, atlas_entry)
    for rel, pieces in (("lib/data.ts", (ins["import_line"], ins["local_entry"])),
                        ("lib/voyages.ts", (ins["entry_ts"],))):
        path = root / rel
        if rel not in files or not path.exists():
            continue
        text = path.read_text(encoding="utf-8")
        new = text
        for piece in pieces:
            if new.count(piece) == 1:
                new = new.replace(piece, "", 1)
        if new != text:
            path.write_text(new, encoding="utf-8")
            undone.append(rel)
    return undone


# The waypoint-row rewrite is shared with scripts/load_bundles.py: the one
# place the site's numbering changes, and therefore the one place the DB's
# (voyage, seq) pointers move (see waypoint_store.py).
WAYPOINT_COLUMNS = WS.WAYPOINT_COLUMNS
WaypointRewriteRefused = WS.WaypointRewriteRefused


def rewrite_waypoints(cur, voyage_id: int, slug: str, bundle: dict) -> dict:
    return WS.rewrite_voyage_waypoints(cur, voyage_id, slug, bundle, applied_by="publisher")


GAZETTEER_REL = "data/gazetteer.json"


def _jsonable(value):
    """Facts are canonical JSON: map keys must be strings (a renumbering is
    {old seq: new seq} with int keys in Python)."""
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return value


def resolve_data_file(root: Path, slug: str) -> tuple[str | None, str | None]:
    """(relative path of the bundle that holds voyage `slug`, None) or
    (None, why). The filename is not the slug (data/bougainville.json holds
    boudeuse-1766): lib/data.ts's LOCAL map is read as a lead and the file's
    own voyage.slug must agree; without a lead, exactly one data/*.json may
    claim the slug. Same rule as scripts/publish_submission.py."""
    lib = root / "lib" / "data.ts"
    lead = None
    if lib.exists():
        text = lib.read_text(encoding="utf-8")
        name_to_file = dict(re.findall(r'import\s+(\w+)\s+from\s+"@/data/([\w.-]+)\.json";', text))
        block = re.search(r"const LOCAL:[^=]*=\s*\{(.*?)\n\};", text, re.S)
        slug_to_name = dict(re.findall(r'"([\w-]+)":\s*(\w+),', block.group(1))) if block else {}
        name = slug_to_name.get(slug)
        if name in name_to_file:
            lead = f"data/{name_to_file[name]}.json"
    candidates = [lead] if lead else [
        str(f.relative_to(root)) for f in sorted((root / "data").glob("*.json"))]
    found = []
    for rel in candidates:
        try:
            doc = json.loads((root / rel).read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(doc, dict) and (doc.get("voyage") or {}).get("slug") == slug:
            found.append(rel)
    if len(found) == 1:
        return found[0], None
    if not found:
        return None, (f"no data/*.json holds voyage {slug!r}"
                      + (f" ({lead} is LOCAL's lead but its voyage.slug differs)" if lead else ""))
    return None, f"{len(found)} bundles claim voyage {slug!r} ({found}); refusing to guess"


def _preflight_rewrite(cfg: "PublishConfig", slug: str, bundle: dict) -> tuple[dict | None, str | None]:
    """Try the voyage's row rewrite and roll it back: (what it would do, None)
    or (None, why the database would refuse it). Nothing is committed — the
    transaction is rolled back on every path, and closing the connection
    would roll it back anyway."""
    conn = None
    try:
        conn = psycopg2.connect(**cfg.pg)
        with conn.cursor() as cur:
            # Never wait long behind a concurrent load_bundles: a preflight
            # that cannot take its locks quickly refuses instead.
            cur.execute("set local lock_timeout = '5s'")
            cur.execute("select id from voyages where slug = %s", (slug,))
            row = cur.fetchone()
            if not row:
                return None, f"Postgres holds no voyage {slug!r} to enrich"
            plan = WS.rewrite_voyage_waypoints(cur, row[0], slug, bundle, applied_by="publisher-preflight")
        return plan, None
    except (WaypointRewriteRefused, psycopg2.Error) as exc:
        return None, str(exc)
    finally:
        if conn is not None:
            try:
                conn.rollback()
            finally:
                conn.close()


def self_auto_refusal(cfg: PublishConfig, sid, payload) -> str | None:
    """None when the auto-publisher's approve on `sid` may authorize; else why not.
    All of: the live switch, a Carta that has the rule (numeric compare), a
    submission registered by the enrichment bridge, and a payload narrow enough."""
    if os.environ.get(AUTO_ENV) != "1":
        return f"{AUTO_ENV} is not '1'"
    if not carta_at_least(cfg.carta, AUTO_MIN_CARTA):
        return f"the Carta in force ({cfg.carta}) is older than {AUTO_MIN_CARTA}"
    conn = psycopg2.connect(**cfg.pg)
    try:
        with conn.cursor() as cur:
            cur.execute("select 1 from editorial_stage_enrichments where submission_id = %s", (sid,))
            registered = cur.fetchone()
            # A human who has ruled on it owns the decision: the machine's approve no longer counts.
            cur.execute("select 1 from audit_log where submission_id = %s and actor = 'editor-in-chief' limit 1", (sid,))
            human_ruled = cur.fetchone()
    finally:
        conn.close()
    if not registered:
        return f"submission #{sid} is not registered in editorial_stage_enrichments"
    if human_ruled:
        return f"human_ruled: the editor-in-chief has a row on submission #{sid}"
    return auto_publish_problem(payload)


def make_nodes(cfg: PublishConfig) -> dict:

    def load_approved(state: State, ctx) -> State:
        sid = state.fact("submission_id")
        now = ctx.now()
        if cfg.preview and not cfg.dry_run:
            return _refused(state, now, "queue", "preview with writes",
                            "a preview skips the authorization, so it is only ever a dry run",
                            {"submission_id": sid})
        root, why = resolve_repo_root(cfg)
        if root is None:
            return _refused(state, now, "queue", "publish from an unsafe repo root", why,
                            {"submission_id": sid})
        conn = psycopg2.connect(**cfg.pg)
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                cur.execute(
                    "select type, status, target_voyage, payload from submissions where id = %s",
                    (sid,))
                row = cur.fetchone()
                in_db = published = writer = None
                if row and isinstance(row.get("target_voyage"), str):
                    # new-voyage: a slug Postgres already holds is not new —
                    # update_atlas would replace that voyage's rows. enrich:
                    # the voyage must already be there. Both decided here,
                    # before any file is written.
                    cur.execute("select id from voyages where slug = %s", (row["target_voyage"],))
                    in_db = cur.fetchone()
                if row:
                    # Idempotency: one publication per submission. A rerun
                    # after a crash is the editor's call, not a silent repeat.
                    cur.execute("select id from audit_log where submission_id = %s "
                                "and action = 'publish' limit 1", (sid,))
                    published = cur.fetchone()
                if row and row["type"] == "world-page":
                    # The page is somebody's: the account the database holds. It is signed with the
                    # public name of that account, which the editor read in the payload.
                    cur.execute("select c.handle from contributors c join submissions s "
                                "on s.contributor_id = c.id where s.id = %s", (sid,))
                    writer = (cur.fetchone() or {}).get("handle")
        finally:
            conn.close()

        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"read submissions#{sid}: {'found' if row else 'not found'}"))

        if not row:
            return _refused(state, now, "queue", "publish this submission",
                            f"submission #{sid} not found", {"submission_id": sid})
        allowed = ("approved", "human-review") if cfg.preview else ("approved",)
        if row["status"] not in allowed:
            return _refused(
                state, now, "queue", "publish this submission",
                f"submission #{sid} is '{row['status']}', not 'approved' — "
                f"the Publisher acts only on an existing approval, never grants one",
                {"submission_id": sid, "status": row["status"]})
        if row["type"] not in PUBLISHABLE_TYPES:
            return _refused(
                state, now, "queue", "publish this submission",
                f"submission #{sid} is type '{row['type']}' — the Publisher handles "
                f"{PUBLISHABLE_TYPES} only in this version",
                {"submission_id": sid, "type": row["type"]})
        if published:
            return _refused(
                state, now, "queue", "publish a submission twice",
                f"submission #{sid} already has a 'publish' row in audit_log — one publication "
                f"per submission; a correction is a new submission",
                {"submission_id": sid})
        if row["type"] == "world-page":
            target, why = W.subject_of(row["payload"], row["target_voyage"])
            if not why and not writer:
                why = "its writer has no name in the database"
            signature = None if why else W.signature_of(row["payload"])
            if not why and not signature:
                why = "it carries no public name to sign it with"
            if why:
                return _refused(state, now, "queue", "publish a page without a clean subject",
                                f"submission #{sid}: {why}", {"submission_id": sid})
            return (state
                    .with_fact(Fact("sub_type", row["type"], "load_approved", now))
                    .with_fact(Fact("target_voyage", target, "load_approved", now))
                    .with_fact(Fact("payload", row["payload"], "load_approved", now))
                    .with_fact(Fact("writer", signature, "load_approved", now))
                    .with_decision(Decision("mode", "page", now, reason="type world-page"))
                    .with_decision(Decision("queue", "loaded", now,
                                            reason=f"#{sid} {row['status']}, the page {target}")))
        target = row["target_voyage"]
        enrich = row["type"] == "waypoint-enrichment"
        if not isinstance(target, str) or not SLUG_RE.match(target):
            return _refused(
                state, now, "queue", "publish without a clean target voyage",
                f"submission #{sid} has target_voyage {target!r}: a "
                f"{'published' if enrich else 'new'} voyage needs a lowercase-hyphenated slug, "
                f"and nothing is written without one",
                {"submission_id": sid, "target_voyage": target})
        payload = row["payload"] if isinstance(row["payload"], dict) else {}
        meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
        if enrich:
            if meta.get("type") != row["type"]:
                return _refused(
                    state, now, "queue", "publish a submission that disagrees with itself",
                    f"submission #{sid} is a {row['type']} but payload.meta.type is "
                    f"{meta.get('type')!r}", {"submission_id": sid})
            if meta.get("target_voyage") not in (None, target):
                return _refused(
                    state, now, "queue", "publish a submission that disagrees with itself",
                    f"submission #{sid}: target_voyage is {target!r} but payload.meta.target_voyage "
                    f"is {meta.get('target_voyage')!r}; refusing rather than guessing which governs",
                    {"submission_id": sid})
            if not in_db:
                return _refused(
                    state, now, "queue", "enrich a voyage that is not published",
                    f"submission #{sid} enriches {target!r}, but Postgres holds no such voyage",
                    {"submission_id": sid, "target_voyage": target})
        elif in_db:
            return _refused(
                state, now, "queue", "publish a new voyage over an existing one",
                f"submission #{sid} is a new-voyage for {target!r}, but Postgres already holds a "
                f"voyage with that slug — the Publisher escalates a slug collision (§4.2), it "
                f"never replaces a published voyage's rows",
                {"submission_id": sid, "target_voyage": target})

        mode = "enrich" if enrich else "create"
        return (state
                .with_fact(Fact("sub_type", row["type"], "load_approved", now))
                .with_fact(Fact("target_voyage", target, "load_approved", now))
                .with_fact(Fact("payload", row["payload"], "load_approved", now))
                .with_decision(Decision("mode", mode, now, reason=f"type {row['type']}"))
                .with_decision(Decision("queue", "loaded", now,
                                        reason=f"#{sid} {row['status']}, type {row['type']}")))

    def guard_verdict(state: State, ctx) -> State:
        sid = state.fact("submission_id")
        now = ctx.now()
        conn = psycopg2.connect(**cfg.pg)
        try:
            with conn.cursor() as cur:
                # The approve must be the LATEST verdict on the submission: an
                # approve followed by a reject or a request for changes is no
                # longer an authorization.
                cur.execute(
                    "select actor, verdict, subject_sha256, id, carta_version, created_at "
                    "from audit_log where submission_id = %s "
                    "and action = 'verdict' order by id desc limit 1", (sid,))
                latest = cur.fetchone()
                # The pin: the database's own fingerprint of payload + spans
                # NOW. An approval covers the text that was approved
                # (supabase/publisher_ledger.sql), not whatever the row holds
                # later.
                cur.execute("select submission_subject_sha256(%s)", (sid,))
                current = cur.fetchone()
                current_sha = current[0] if current else None
        finally:
            conn.close()

        approved = bool(latest and latest[1] == "approve" and latest[0] in APPROVING_ACTORS)
        auto_refusal = None
        if latest and latest[1] == "approve" and latest[0] == AUTO_ACTOR:
            auto_refusal = self_auto_refusal(cfg, sid, state.fact("payload"))
            approved = auto_refusal is None
        pin = latest[2] if latest and len(latest) > 2 else None
        verdict = None
        if latest and len(latest) > 5:
            verdict = {"audit_id": latest[3], "actor": latest[0], "carta_version": latest[4],
                       "approved_at": latest[5].isoformat() if hasattr(latest[5], "isoformat") else latest[5]}

        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"checked audit_log for an approve verdict on #{sid}: "
                        f"{'present' if approved else 'ABSENT'}; pin "
                        f"{'matches' if pin and pin == current_sha else 'does not match'}"))

        if cfg.preview:
            return (state.with_fact(Fact("verdict_ok", False, "guard_verdict", now))
                    .with_fact(Fact("verdict", verdict, "guard_verdict", now))
                    .with_fact(Fact("payload_sha256", current_sha, "guard_verdict", now))
                    .with_decision(Decision(
                        "authorization", "granted", now,
                        reason=f"PREVIEW: authorization not checked (it would be "
                               f"{'present' if approved and pin == current_sha else 'ABSENT'}); "
                               f"a dry run writes nothing")))
        if not approved:
            if auto_refusal:
                return _refused(
                    state, now, "authorization", "publish on the auto-publisher's approve",
                    f"the latest verdict on #{sid} is the auto-publisher's, and it does not authorize: "
                    f"{auto_refusal}", {"submission_id": sid})
            return _refused(
                state, now, "authorization", "publish without a recorded approval",
                f"the latest verdict on #{sid} is not an approve from {APPROVING_ACTORS} "
                f"in audit_log — a status column alone is not §4.2's authorization",
                {"submission_id": sid})
        if not pin or pin != current_sha:
            return _refused(
                state, now, "authorization", "publish text that was not the text approved",
                (f"the approve on #{sid} carries no payload pin (it predates the pin): re-approve "
                 f"to publish" if not pin else
                 f"#{sid} changed after its approval (payload or verified spans no longer hash to "
                 f"the approve's pin): re-review and re-approve to publish"),
                {"submission_id": sid, "pin": pin, "current": current_sha})
        return (state.with_fact(Fact("verdict_ok", True, "guard_verdict", now))
                .with_fact(Fact("verdict", verdict, "guard_verdict", now))
                .with_fact(Fact("payload_sha256", current_sha, "guard_verdict", now))
                .with_decision(Decision("authorization", "granted", now,
                                        reason=f"latest verdict on #{sid} is an approve, pinned to "
                                               f"the current payload")))

    def prepare_clone(state: State, ctx) -> State:
        """Put the publish checkout exactly at origin/main before anything is
        read from it: the bundle an enrichment merges into must be the
        published one, and a commit must never carry whatever an earlier
        crashed run left behind. Only ever the configured publish checkout —
        resolve_repo_root refuses the live one and every worktree of it."""
        now = ctx.now()
        root, why = resolve_repo_root(cfg)
        if root is None:
            return _refused(state, now, "clone", "prepare the publish checkout", why, {})
        if cfg.dry_run:
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED, description=f"DRY RUN: reading {root} as it stands"))
            return (state.with_fact(Fact("base_sha", None, "prepare_clone", now))
                    .with_decision(Decision("clone", "ready", now, reason="dry run")))
        _run_git(root, "fetch", "origin", "main")
        _run_git(root, "checkout", "--detach", "origin/main")
        _run_git(root, "reset", "--hard", "origin/main")
        _run_git(root, "clean", "-fd")
        base = _run_git(root, "rev-parse", "HEAD")
        sid = state.fact("submission_id")
        # Idempotency beyond the ledger: a run that pushed and then died
        # before writing its 'publish' row left a commit carrying this
        # submission's trailer. Re-merging would push a second commit and a
        # duplicate provenance entry; the editor records or retracts it.
        already = _run_git(root, "log", "origin/main", "--format=%H",
                           "--grep", f"^Submission-Id: {sid}$")
        if already.strip():
            sha = already.split()[0]
            return _refused(
                state, now, "clone", "publish a submission twice",
                f"origin/main already carries submission #{sid} (commit {sha[:12]}) but audit_log "
                f"has no 'publish' row: an earlier run pushed and stopped before recording. "
                f"Check that commit and record or revert it; it is not published again",
                {"submission_id": sid, "commit": sha})
        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED, description=f"publish checkout reset to origin/main {base[:8]}"))
        return (state.with_fact(Fact("base_sha", base, "prepare_clone", now))
                .with_decision(Decision("clone", "ready", now, reason=f"at origin/main {base[:8]}")))

    def assemble_page(state: State, ctx) -> State:
        """world-page: the world's pages.json with one more page in it. A page
        that is already there is never replaced."""
        sid = state.fact("submission_id")
        target = state.fact("target_voyage")
        world, figure = target.split("/")
        verdict = state.fact("verdict") or {}
        now = ctx.now()
        root, why = resolve_repo_root(cfg)
        if root is None:
            return _refused(state, now, "assembly", "read the world's pages", why, {"page": target})
        payload = state.fact("payload")
        problems = W.problems_with(root, world, figure, payload)
        if problems:
            return _refused(state, now, "assembly", "file the page on its map",
                            "; ".join(problems[:12]), {"page": target})
        text = W.with_page(root, world, figure, payload, by={
            "agent": state.fact("writer"), "model": W.model_of(payload), "read_by": W.reader_of(payload),
            "approved_on": str(verdict.get("approved_at") or "")[:10] or None, "submission": sid})
        ctx.record_effect(EffectDescriptor(effect_class=RECORDED, description=f"assembled the page {target}"))
        return (state
                .with_fact(Fact("bundle", text, "assemble_bundle", now))
                .with_fact(Fact("atlas_entry", None, "assemble_bundle", now))
                .with_fact(Fact("data_file", W.pages_rel(world), "assemble_bundle", now))
                .with_decision(Decision("assembly", "ok", now, reason=f"one page for {target}")))

    def assemble_enrichment(state: State, ctx) -> State:
        """waypoint-enrichment: merge the submission into the PUBLISHED bundle
        (publisher_assembly.assemble_enrich — matching, chronological
        insertion, renumbering, sections, provenance), validate it, remap the
        gazetteer, and try the database rewrite in a rolled-back transaction.
        Every refusal is decided here, before a file is written."""
        sid = state.fact("submission_id")
        payload = state.fact("payload") or {}
        slug = state.fact("target_voyage")
        verdict = state.fact("verdict") or {}
        now = ctx.now()

        root, why = resolve_repo_root(cfg)
        if root is None:
            return _refused(state, now, "assembly", "read the published bundle", why, {"slug": slug})
        rel, why = resolve_data_file(root, slug)
        if rel is None:
            return _refused(state, now, "assembly", "read the published bundle", why, {"slug": slug})
        original_text = (root / rel).read_text(encoding="utf-8")
        existing = json.loads(original_text)

        conn = psycopg2.connect(**cfg.pg)
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                cur.execute("select spans from verified_spans where submission_id = %s", (sid,))
                row = cur.fetchone()
        finally:
            conn.close()
        spans = (row["spans"] if row else {}) or {}

        meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
        provenance = A.build_provenance(
            sid, meta, carta_version=verdict.get("carta_version"),
            approved_at=verdict.get("approved_at"),
            trusted={"verdict_audit_id": verdict.get("audit_id"),
                     "approving_actor": verdict.get("actor"),
                     "payload_sha256": state.fact("payload_sha256"),
                     "publish_run_id": state.fact("run_id"),
                     "commit_parent": state.fact("base_sha")},
            declared=payload.get("provenance"))
        result = A.assemble_enrich(existing, payload, spans, provenance, submission_id=sid)
        for note in result.decisions:
            # A note name the graph does not declare would be an undeclared
            # write (STRICT runtime: a crash, not a refusal); record it under
            # the catch-all key instead of losing it.
            name = note.name if note.name in A.MERGE_NOTE_NAMES else "merge_note"
            reason = note.reason if name == note.name else f"[{note.name}] {note.reason}"
            state = state.with_decision(Decision(name, note.value, now, reason=reason))
        if not result.ok:
            first = result.refusals[0]
            return _refused(state, now, "assembly", "merge the enrichment into the published voyage",
                            "; ".join(f"{r.code}: {r.reason}" for r in result.refusals),
                            {"slug": slug, "codes": [r.code for r in result.refusals],
                             "detail": first.detail})
        problems = A.validate_bundle(result.bundle, mode="enrich", touched_seqs=result.touched_seqs)
        if problems:
            return _refused(state, now, "assembly", "validate the merged bundle",
                            "; ".join(f"{r.code}: {r.reason}" for r in problems),
                            {"slug": slug, "codes": [r.code for r in problems]})

        gazetteer = None
        if result.old_to_new and any(o != n for o, n in result.old_to_new.items()):
            gpath = root / GAZETTEER_REL
            if gpath.exists():
                new_gaz, moved = A.remap_gazetteer(
                    json.loads(gpath.read_text(encoding="utf-8")), slug, result.old_to_new)
                if moved:
                    gazetteer = {"text": json.dumps(new_gaz, ensure_ascii=False, indent=1) + "\n",
                                 "original": gpath.read_text(encoding="utf-8"), "moved": moved}

        plan, why = _preflight_rewrite(cfg, slug, result.bundle)
        if plan is None:
            return _refused(state, now, "assembly", "rewrite the voyage's rows in Postgres",
                            f"the database would refuse this publication, so nothing is written: {why}",
                            {"slug": slug})

        renumbered = {o: n for o, n in result.old_to_new.items() if o != n}
        merge = {"existing": len(existing.get("waypoints") or []),
                 "total": len(result.bundle["waypoints"]),
                 "inserted": list(result.inserted),
                 "enriched": sum(1 for _, _, is_new in result.matches if not is_new),
                 "renumbered": {str(o): n for o, n in sorted(renumbered.items())},
                 "gazetteer_moved": gazetteer["moved"] if gazetteer else 0,
                 "db_plan": _jsonable({k: plan.get(k) for k in ("deleted", "inserted", "pointers", "renumbered")
                                       if k in plan}),
                 "notes": list(result.notes)}
        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"merged #{sid} into {rel}: {merge['existing']} -> {merge['total']} stop(s), "
                        f"inserted {merge['inserted']}, renumbered {merge['renumbered'] or 'nothing'}; "
                        f"database rewrite tried and rolled back"))
        return (state
                .with_fact(Fact("bundle", result.bundle, "assemble_bundle", now))
                .with_fact(Fact("atlas_entry", None, "assemble_bundle", now))
                .with_fact(Fact("data_file", rel, "assemble_bundle", now))
                .with_fact(Fact("original_bundle_text", original_text, "assemble_bundle", now))
                .with_fact(Fact("gazetteer", gazetteer, "assemble_bundle", now))
                .with_fact(Fact("merge", merge, "assemble_bundle", now))
                .with_decision(Decision("assembly", "ok", now,
                                        reason=f"{len(result.inserted)} stop(s) inserted, "
                                               f"{merge['enriched']} enriched, "
                                               f"{len(renumbered)} renumbered")))

    def assemble_bundle(state: State, ctx) -> State:
        if state.decision("mode") == "enrich":
            return assemble_enrichment(state, ctx)
        if state.decision("mode") == "page":
            return assemble_page(state, ctx)
        sid = state.fact("submission_id")
        payload = state.fact("payload") or {}
        target_voyage = state.fact("target_voyage")
        now = ctx.now()

        voyage_in = payload.get("voyage") or {}
        navigator_name = voyage_in.get("navigator") or "Unknown"
        navigator_slug = _slugify(navigator_name)

        conn = psycopg2.connect(**cfg.pg)
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                cur.execute("select spans from verified_spans where submission_id = %s", (sid,))
                row = cur.fetchone()
        finally:
            conn.close()
        spans = (row["spans"] if row else {}) or {}
        # No verified_spans row and a draft that quotes: the Desk never verified
        # (or refused) those quotations, so there is nothing to print. Say so
        # rather than publishing waypoints that silently lack them —
        # scripts/publish_submission.py refuses the same case.
        quoted = sum(1 for wp in payload.get("waypoints") or []
                     for c in (wp.get("claims") or [])[:1]
                     if (c.get("evidence") or {}).get("quote"))
        # `excerpt` alone is the contributor's pointer to the passage a claim rests
        # on: never printed (see _excerpt_of), so there is nothing to have verified.
        if row is None and quoted:
            return _refused(
                state, now, "assembly", "quotations with no verified spans",
                f"#{sid} quotes {quoted} claim(s) but has no verified_spans row: the Desk has not verified "
                f"them, and the contributor's own text is never printed in their place (Carta 3.4). "
                f"Run the Desk (scripts/desk_review.py {sid}) or resubmit.",
                {"submission_id": sid, "quoted_claims": quoted})

        kind = voyage_in.get("kind") or "earth"
        if kind not in RENDER_OF_KIND or (kind == "surface") != (voyage_in.get("body") in SURFACE_BODIES):
            return _refused(state, now, "assembly", "place the voyage", "voyage.kind and voyage.body do not name a world this atlas can draw",
                            {"slug": target_voyage, "kind": kind, "body": voyage_in.get("body")})
        waypoints = []
        for wp in payload.get("waypoints") or []:
            seq = wp.get("seq")
            claims = wp.get("claims") or []
            claim = claims[0] if claims else {}
            evidence = claim.get("evidence") or {}
            span = spans.get(f"{seq}.1") or {}
            # Provenance (§4.2, §8.5): the raw span as submitted and the reading
            # span as verified against the live source travel together, not
            # collapsed into one. The verified span is the only source of the
            # excerpt (see _excerpt_of).
            reading, raw, rights, citation = _excerpt_of(span, evidence)
            waypoints.append({
                "seq": seq,
                "place_historical": wp.get("place_historical"),
                "place_modern": wp.get("place_modern"),
                "latitude": wp.get("latitude"),
                "longitude": wp.get("longitude"),
                "arrival_date": wp.get("arrival_date"),
                "departure_date": wp.get("departure_date"),
                "date_note": wp.get("date_note"),
                "event": claim.get("text"),
                "diary_excerpt": reading,
                "diary_excerpt_raw": raw,
                "diary_excerpt_transformations": span.get("transformations") or None,
                "diary_source_citation": citation,
                "diary_source_url": evidence.get("source_url"),
                "diary_source_rights": rights,
                "confidence": wp.get("confidence") or "certain",
                "media_url": None,
                "media": [],
            })
            if kind == "space":
                # A probe's stop is a body and a heliocentric position, as in data/voyager2.json (SpaceWaypoint).
                stop = waypoints[-1]
                for f in ("place_historical", "place_modern", "latitude", "longitude"):
                    del stop[f]
                stop.update(body=wp.get("place_historical"), r_au=wp.get("r_au"), theta_deg=wp.get("theta_deg"),
                            is_flyby=wp.get("is_flyby") is True)

        bundle = {
            "navigator": {
                "slug": navigator_slug,
                "name": navigator_name,
                "nationality": None,
                "birth_year": None,
                "death_year": None,
                "portrait_url": None,
                "bio": None,
            },
            "voyage": {
                "slug": target_voyage,
                "title": voyage_in.get("title"),
                "ships": voyage_in.get("ships"),
                "sponsor": voyage_in.get("sponsor"),
                "purpose": voyage_in.get("purpose"),
                "start_date": waypoints[0]["arrival_date"] if waypoints else None,
                "end_date": waypoints[-1]["arrival_date"] if waypoints else None,
                "summary": voyage_in.get("summary"),
                "evidence_basis": voyage_in.get("evidence_basis"),
                "what_was_lost": voyage_in.get("what_was_lost"),
                **({} if kind == "earth" else {"kind": kind, "render": RENDER_OF_KIND[kind]}),
                **({"body": voyage_in["body"]} if kind == "surface" else {}),
            },
            "waypoints": waypoints,
        }

        # References, the opening page and who made the voyage travel with it, by
        # the same assembly and the same trusted fields an enrichment uses.
        verdict = state.fact("verdict") or {}
        sections, problems, refusals = A.assemble_sections(
            payload, {wp["seq"]: wp["seq"] for wp in waypoints}, None, sid)
        if problems or refusals:
            return _refused(state, now, "assembly", "assemble the voyage's references and opening page",
                            "; ".join(problems[:12] + [f"{r.code}: {r.reason}" for r in refusals]),
                            {"slug": target_voyage, "codes": ["invalid_content"] if problems else [r.code for r in refusals]})
        bundle.update(sections)
        meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
        bundle["provenance"] = [A.provenance_entry(A.build_provenance(
            sid, meta, carta_version=verdict.get("carta_version"), approved_at=verdict.get("approved_at"),
            trusted={"verdict_audit_id": verdict.get("audit_id"), "approving_actor": verdict.get("actor"),
                     "payload_sha256": state.fact("payload_sha256"), "publish_run_id": state.fact("run_id"),
                     "commit_parent": state.fact("base_sha")},
            declared=payload.get("provenance")), "new-voyage", [wp["seq"] for wp in waypoints])]

        years_start = (waypoints[0]["arrival_date"] or "")[:4] if waypoints else ""
        years_end = (waypoints[-1]["arrival_date"] or "")[:4] if waypoints else ""
        atlas_entry = {
            "slug": target_voyage,
            # Required by AtlasEntry. "unillustrated" is the only profile that
            # claims nothing: the editor assigns a real one when image
            # eligibility is decided, never the machine.
            "visualProfile": "unillustrated",
            "href": f"/voyage/{target_voyage}",
            "title": voyage_in.get("title") or target_voyage,
            "navigator": navigator_name,
            "years": f"{years_start}–{years_end}" if years_start else "",
            "blurb": ((voyage_in.get("summary") or "")[:180]),
            **({} if kind == "earth" else {"kind": kind}),
        }

        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"assembled bundle for {target_voyage}: {len(waypoints)} waypoint(s), "
                        f"navigator {navigator_slug!r}"))

        return (state
                .with_fact(Fact("bundle", bundle, "assemble_bundle", now))
                .with_fact(Fact("atlas_entry", atlas_entry, "assemble_bundle", now))
                .with_decision(Decision("assembly", "ok", now,
                                        reason=f"{len(waypoints)} waypoint(s) assembled")))

    def write_page(state: State, ctx) -> State:
        now = ctx.now()
        rel = state.fact("data_file")
        root, why = resolve_repo_root(cfg)
        if root is None:
            return _refused(state, now, "write", "write the world's pages", why, {"path": rel})
        if not cfg.dry_run:
            (root / rel).write_text(state.fact("bundle"), encoding="utf-8")
        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED, description=f"{'DRY RUN: would write' if cfg.dry_run else 'wrote'} {rel}"))
        return (state.with_fact(Fact("files_written", [] if cfg.dry_run else [rel], "write_bundle", now))
                .with_decision(Decision("write", "written-page", now, reason="one file")))

    def write_enrichment(state: State, ctx) -> State:
        """Overwrite the published bundle with the merged one, and the
        gazetteer when the renumbering moved visits. The checkout was reset
        to origin/main by prepare_clone, so these are the only changes the
        commit can carry."""
        now = ctx.now()
        rel = state.fact("data_file")
        bundle = state.fact("bundle")
        gazetteer = state.fact("gazetteer")
        root, why = resolve_repo_root(cfg)
        if root is None:
            return _refused(state, now, "write", "write the merged bundle", why, {"path": rel})
        files = [rel] + ([GAZETTEER_REL] if gazetteer else [])
        if cfg.dry_run:
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED, description=f"DRY RUN: would write {files}"))
            return (state.with_fact(Fact("files_written", [], "write_bundle", now))
                    .with_decision(Decision("write", "written-enrich", now, reason="dry run")))
        (root / rel).write_text(_bundle_text(bundle), encoding="utf-8")
        if gazetteer:
            (root / GAZETTEER_REL).write_text(gazetteer["text"], encoding="utf-8")
        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED, description=f"wrote {files}"))
        return (state.with_fact(Fact("files_written", files, "write_bundle", now))
                .with_decision(Decision("write", "written-enrich", now,
                                        reason=f"{len(files)} file(s) written")))

    def write_bundle(state: State, ctx) -> State:
        if state.decision("mode") == "enrich":
            return write_enrichment(state, ctx)
        if state.decision("mode") == "page":
            return write_page(state, ctx)
        target_voyage = state.fact("target_voyage")
        bundle = state.fact("bundle")
        atlas_entry = state.fact("atlas_entry")
        now = ctx.now()

        root, why = resolve_repo_root(cfg)
        if root is None:
            return _refused(state, now, "write", "write a new bundle file", why,
                            {"slug": target_voyage})

        data_path = root / "data" / f"{target_voyage}.json"
        if data_path.exists():
            return _refused(
                state, now, "write", "write a new bundle file",
                f"data/{target_voyage}.json already exists — the Publisher must escalate "
                f"a slug collision (§4.2), never overwrite previously verified content",
                {"path": str(data_path)})

        data_ts_path = root / "lib" / "data.ts"
        voyages_ts_path = root / "lib" / "voyages.ts"
        data_ts = data_ts_path.read_text(encoding="utf-8")
        voyages_ts = voyages_ts_path.read_text(encoding="utf-8")
        if f'"{target_voyage}"' in data_ts or f'"{target_voyage}"' in voyages_ts:
            return _refused(
                state, now, "write", "write a new bundle file",
                f"{target_voyage!r} already referenced in lib/data.ts or lib/voyages.ts",
                {"slug": target_voyage})

        if cfg.dry_run:
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED,
                description=f"DRY RUN: would write data/{target_voyage}.json, "
                            f"lib/data.ts, lib/voyages.ts"))
            return (state.with_fact(Fact("files_written", [], "write_bundle", now))
                    .with_decision(Decision("write", "written", now, reason="dry run")))

        data_path.write_text(_bundle_text(bundle), encoding="utf-8")

        ins = _registry_insertions(target_voyage, atlas_entry)
        last_import = list(re.finditer(r'^import .+;\n', data_ts, re.MULTILINE))[-1]
        data_ts = data_ts[:last_import.end()] + ins["import_line"] + data_ts[last_import.end():]
        close_brace = data_ts.index("\n};", data_ts.index("const LOCAL"))
        data_ts = data_ts[:close_brace + 1] + ins["local_entry"] + data_ts[close_brace + 1:]
        data_ts_path.write_text(data_ts, encoding="utf-8")

        marker = "] as const satisfies readonly AtlasEntry[];"
        idx = voyages_ts.index(marker)
        voyages_ts = voyages_ts[:idx] + ins["entry_ts"] + voyages_ts[idx:]
        voyages_ts_path.write_text(voyages_ts, encoding="utf-8")

        files = [str(data_path.relative_to(root)), "lib/data.ts", "lib/voyages.ts"]
        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"wrote {len(files)} file(s) for {target_voyage}"))
        return (state.with_fact(Fact("files_written", files, "write_bundle", now))
                .with_decision(Decision("write", "written", now,
                                        reason=f"{len(files)} file(s) written")))

    def project_enrichment(state: State, ctx) -> State:
        """After the push: rewrite the voyage's rows from the committed
        bundle — rows, (voyage, seq) pointers and the renumbering ledger in
        one transaction (waypoint_store). It was tried and rolled back before
        any file was written; if it fails now anyway, the publication is
        still recorded (it IS in git), with the projection pending and the
        command that finishes it."""
        slug = state.fact("target_voyage")
        bundle = state.fact("bundle")
        now = ctx.now()
        if cfg.dry_run:
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED, description="DRY RUN: would rewrite the voyage's rows"))
            return (state.with_fact(Fact("rewrite", None, "update_atlas", now))
                    .with_decision(Decision("atlas", "projected", now, reason="dry run")))
        conn = None
        try:
            conn = psycopg2.connect(**cfg.pg)
            with conn, conn.cursor() as cur:
                cur.execute("select id from voyages where slug = %s", (slug,))
                voyage_id = cur.fetchone()[0]
                rewrite = rewrite_waypoints(cur, voyage_id, slug, bundle)
        except (WaypointRewriteRefused, psycopg2.Error, TypeError) as exc:
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED,
                description=f"projection of {slug} FAILED after the push: {exc}"))
            return (state
                    .with_fact(Fact("rewrite", {"error": str(exc)}, "update_atlas", now))
                    .with_decision(Decision(
                        "atlas", "pending", now,
                        reason=f"committed but not projected ({exc}); finish with "
                               f"scripts/load_bundles.py --voyage {slug} once the cause is fixed")))
        finally:
            if conn is not None:
                conn.close()
        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"rewrote {slug}'s rows: {rewrite['deleted']} -> {rewrite['inserted']}, "
                        f"pointers moved {rewrite['pointers']}, renumbered {rewrite.get('renumbered') or 'nothing'}"))
        return (state.with_fact(Fact("voyage_id", voyage_id, "update_atlas", now))
                .with_fact(Fact("rewrite", _jsonable({k: rewrite.get(k) for k in
                                                      ("deleted", "inserted", "pointers", "renumbered")}),
                                "update_atlas", now))
                .with_decision(Decision("atlas", "projected", now,
                                        reason=f"{rewrite['inserted']} waypoint row(s)")))

    def update_atlas(state: State, ctx) -> State:
        if state.decision("mode") == "enrich":
            return project_enrichment(state, ctx)
        target_voyage = state.fact("target_voyage")
        bundle = state.fact("bundle")
        now = ctx.now()

        if cfg.dry_run:
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED, description="DRY RUN: would upsert Postgres voyages/navigators and replace the voyage's waypoints"))
            return (state
                    .with_fact(Fact("navigator_id", None, "update_atlas", now))
                    .with_fact(Fact("voyage_id", None, "update_atlas", now))
                    .with_decision(Decision("atlas", "updated", now, reason="dry run")))

        nav = bundle["navigator"]
        voyage = bundle["voyage"]
        conn = None
        try:
            conn = psycopg2.connect(**cfg.pg)
            with conn, conn.cursor() as cur:
                cur.execute(
                    "insert into navigators (slug, name, nationality, birth_year, death_year, "
                    "portrait_url, bio) values (%s,%s,%s,%s,%s,%s,%s) "
                    "on conflict (slug) do update set name = excluded.name "
                    "returning id",
                    (nav["slug"], nav["name"], nav["nationality"], nav["birth_year"],
                     nav["death_year"], nav["portrait_url"], nav["bio"]))
                navigator_id = cur.fetchone()[0]

                cur.execute(
                    "insert into voyages (navigator_id, slug, title, ships, sponsor, purpose, "
                    "start_date, end_date, summary, evidence_basis, what_was_lost, kind, render, body) "
                    "values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) "
                    "on conflict (slug) do update set title = excluded.title "
                    "returning id",
                    (navigator_id, voyage["slug"], voyage["title"], voyage["ships"],
                     voyage["sponsor"], voyage["purpose"], voyage["start_date"],
                     voyage["end_date"], voyage["summary"], voyage["evidence_basis"],
                     voyage["what_was_lost"], voyage.get("kind"), voyage.get("render"), voyage.get("body")))
                voyage_id = cur.fetchone()[0]

                rewrite = rewrite_waypoints(cur, voyage_id, voyage["slug"], bundle)
        except (WaypointRewriteRefused, psycopg2.Error) as exc:
            # The transaction rolled back (a refusal, or the database itself
            # failing). Undo write_bundle's files too, so a refused run leaves
            # the publish checkout as it found it and a rerun is not refused
            # for a file this run left behind.
            undone = _undo_written(cfg, target_voyage, bundle, state.fact("atlas_entry"),
                                   state.fact("files_written") or [])
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED,
                description=f"update_atlas refused for {target_voyage}; rolled back; undid {undone}"))
            return _refused(state, now, "atlas", "write the voyage's rows to Postgres", str(exc),
                            {"slug": target_voyage, "undone": undone})
        finally:
            if conn is not None:
                conn.close()

        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"upserted voyage {target_voyage} (navigator #{navigator_id}, "
                        f"voyage #{voyage_id}) into Postgres; waypoints replaced: "
                        f"{rewrite['deleted']} -> {rewrite['inserted']}, "
                        f"seq pointers remapped: {rewrite['pointers']}"))
        return (state
                .with_fact(Fact("navigator_id", navigator_id, "update_atlas", now))
                .with_fact(Fact("voyage_id", voyage_id, "update_atlas", now))
                .with_decision(Decision("atlas", "updated", now,
                                        reason=f"{rewrite['inserted']} waypoint row(s)")))

    def commit_push(state: State, ctx) -> State:
        target_voyage = state.fact("target_voyage")
        files = state.fact("files_written") or []
        now = ctx.now()

        if cfg.dry_run or not files:
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED, description="DRY RUN or nothing to commit — skipping git"))
            return (state
                    .with_fact(Fact("commit_sha", None, "commit_push", now))
                    .with_fact(Fact("pushed", False, "commit_push", now)))

        root, why = resolve_repo_root(cfg)
        if root is None:
            raise RuntimeError(f"refusing to commit: {why}")
        _run_git(root, "add", *files)
        sid = state.fact("submission_id")
        verdict = state.fact("verdict") or {}
        if state.decision("mode") in ("enrich", "page"):
            merge = state.fact("merge") or {}
            summary = ("the page of one figure" if state.decision("mode") == "page" else
                       f"{len(merge.get('inserted') or [])} stop(s) inserted, "
                       f"{merge.get('enriched', 0)} enriched"
                       + (f", stops renumbered {merge['renumbered']}" if merge.get("renumbered") else ""))
            message = (f"content: publish submission #{sid} — {target_voyage}\n\n"
                       f"{state.fact('sub_type')} via the Publisher (orchestration/publish.py): {summary}.\n\n"
                       f"Submission-Id: {sid}\n"
                       f"Publisher-Verdict: {verdict.get('audit_id')}\n"
                       f"Payload-Sha256: {state.fact('payload_sha256')}\n"
                       f"Motus-Run-Id: {state.fact('run_id')}")
        else:
            message = f"feat(atlas): publish {target_voyage}\n\nvia the Publisher (orchestration/publish.py)"
        _run_git(root, "commit", "-m", message)
        sha = _run_git(root, "rev-parse", "HEAD")
        # main is protected: it takes no direct push, only a merged pull
        # request whose required checks passed. So the publication travels
        # as one: push the commit to its own branch (never a bare `git push`,
        # never a force), open the PR against main, wait for the required
        # checks, merge with a merge commit — the content commit and its
        # trailers land on main unchanged, which is what prepare_clone's
        # idempotency check greps for. A failed check raises: nothing reaches
        # main, the database is untouched, and the PR stays open for the next
        # run to resume, or for the editor to read.
        resumed, leftovers = None, []
        if state.decision("mode") in ("enrich", "page"):
            resumed, leftovers = _resumable_pr(root, sid, sha, files, [
                f"Submission-Id: {sid}", f"Publisher-Verdict: {verdict.get('audit_id')}",
                f"Payload-Sha256: {state.fact('payload_sha256')}"])
        stamp = re.sub(r"[^0-9A-Za-z]", "", str(state.fact("run_id") or sha[:12]))[-20:]
        branch = f"publish/submission-{sid}-{stamp}"
        if resumed:
            branch, pr_url, pr = resumed["headRefName"], resumed["url"], str(resumed["number"])
            sha, head = resumed["content"], resumed["headRefOid"]
        else:
            head = sha
            _run_git(root, "push", "origin", f"HEAD:refs/heads/{branch}")
            pr_url = _run_gh(root, "pr", "create", "--base", "main", "--head", branch,
                             "--title", message.splitlines()[0],
                             "--body", message + "\n\nOpened by the Publisher; merged automatically "
                                                 "once the required checks pass.")
            pr = pr_url.strip().rstrip("/").rsplit("/", 1)[-1]
        for old in leftovers:                         # one open PR per submission
            try:
                _run_gh(root, "pr", "close", str(old["number"]))
            except RuntimeError:
                pass                                  # a leftover PR merges nothing by itself
        try:
            _wait_for_required_checks(root, pr)
        except RuntimeError as exc:
            raise RuntimeError(f"required checks did not pass on {pr_url} — nothing merged, the "
                               f"database is untouched; the next run resumes or replaces that PR. {exc}") from exc
        _merge_when_current(root, pr, pr_url, head)
        try:
            _run_gh(root, "api", "-X", "DELETE", f"repos/{{owner}}/{{repo}}/git/refs/heads/{branch}")
        except RuntimeError:
            pass                                      # a leftover branch is harmless

        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"committed {sha[:8]}, merged into main via {pr_url}"
                        + (" (opened by an earlier run)" if resumed else "")))
        return (state
                .with_fact(Fact("commit_sha", sha, "commit_push", now))
                .with_fact(Fact("pushed", True, "commit_push", now)))

    def record_published(state: State, ctx) -> State:
        sid = state.fact("submission_id")
        target_voyage = state.fact("target_voyage")
        commit_sha = state.fact("commit_sha")
        now = ctx.now()

        if cfg.dry_run:
            ctx.record_effect(EffectDescriptor(
                effect_class=RECORDED, description="DRY RUN — no audit_log row written"))
            return state.with_fact(Fact("published", False, "record_published", now))

        findings = [["INFO", 0, f"published {target_voyage} at commit {commit_sha}"]]
        pending = state.decision("mode") == "enrich" and state.decision("atlas") == "pending"
        if state.decision("mode") == "enrich":
            merge = state.fact("merge") or {}
            findings.append(["INFO", 0,
                             f"waypoint-enrichment: {merge.get('existing')} -> {merge.get('total')} stop(s); "
                             f"inserted at {merge.get('inserted')}; {merge.get('enriched')} enriched; "
                             f"renumbered {merge.get('renumbered') or 'nothing'}"])
            for note in merge.get("notes") or []:
                findings.append(["INFO", 0, str(note)[:500]])
            if pending:
                findings.append(["WARN", 0, f"database projection pending: "
                                 f"{(state.fact('rewrite') or {}).get('error')} — run "
                                 f"scripts/load_bundles.py --voyage {target_voyage}"])
            indexed = state.fact("indexed") or {}
            findings.append(["INFO" if indexed.get("ok") else "WARN", 0,
                             f"RAG index: {indexed.get('detail') or 'not run — repeat with scripts/embed_published.py --bundle ' + str(state.fact('data_file')) + ' --slug ' + str(target_voyage)}"])
        conn = psycopg2.connect(**cfg.pg)
        try:
            with conn, conn.cursor() as cur:
                cur.execute(
                    "insert into audit_log (submission_id, actor, action, verdict, findings, "
                    "carta_version) values (%s, %s, %s, %s, %s, %s)",
                    (sid, "publisher", "publish", None, json.dumps(findings), cfg.carta))
        finally:
            conn.close()

        ctx.record_effect(EffectDescriptor(
            effect_class=RECORDED,
            description=f"recorded publish of #{sid} ({target_voyage}) in audit_log"))
        return (state
                .with_fact(Fact("published", True, "record_published", now))
                .with_decision(Decision("outcome", "published-db-pending" if pending else "published", now,
                                        reason=f"{target_voyage} live at {commit_sha}"
                                               + (" (database projection pending)" if pending else ""))))

    def index_rag(state: State, ctx) -> State:
        """Re-embed the voyage's narrative and verified-span rows from the
        FULL merged bundle (embed_published.bundle_docs), never from the
        submission payload: an enrichment's payload is a fraction of the
        voyage, and the replace-by-slug upsert would erase the rest. Failure
        does not undo a publication that is already in git and Postgres — it
        is recorded, and `scripts/embed_published.py --bundle` repeats it."""
        slug = state.fact("target_voyage")
        bundle = state.fact("bundle")
        now = ctx.now()
        if cfg.dry_run:
            return state.with_fact(Fact("indexed", {"ok": True, "detail": "dry run"}, "index_rag", now))
        try:
            import embed_published as EP          # scripts/ is on sys.path via orchestration/publish.py
            docs = EP.bundle_docs(slug, bundle)
            rows = EP.embed(docs) if docs else []
            conn = psycopg2.connect(**cfg.pg)
            try:
                EP.upsert(conn, slug, rows, dry_run=False)
            finally:
                conn.close()
            detail, ok = f"{len(rows)} chunk(s) embedded from the merged bundle", True
        except Exception as exc:                  # noqa: BLE001 — recorded, never fatal
            detail, ok = (f"FAILED ({type(exc).__name__}: {str(exc)[:200]}); repeat with "
                          f"scripts/embed_published.py --bundle <data file> --slug {slug}"), False
        ctx.record_effect(EffectDescriptor(effect_class=RECORDED, description=f"RAG index: {detail}"))
        return state.with_fact(Fact("indexed", {"ok": ok, "detail": detail}, "index_rag", now))

    def refuse(state: State, ctx) -> State:
        """Terminal. Whatever refused has already said why, in the trace."""
        sid = state.fact("submission_id")
        now = ctx.now()
        return state.with_fact(Fact(
            "refusal", f"#{sid} refused: " + "; ".join(r.reason for r in state.rejections),
            "refuse", now))

    return {
        "refuse": refuse, "load_approved": load_approved, "guard_verdict": guard_verdict,
        "assemble_bundle": assemble_bundle, "write_bundle": write_bundle,
        "update_atlas": update_atlas, "commit_push": commit_push,
        "record_published": record_published, "prepare_clone": prepare_clone,
        "index_rag": index_rag,
    }


def run_publish(cfg: PublishConfig, submission_id: int, *, run_id: str | None = None, sink=None, ts=None):
    """Execute the Publisher graph on Motus. Returns the RunResult.

    submission_id is seeded as a Fact, not metadata — metadata reaches only
    the trace header, and a Fact lands in run_started.initial_state, inside
    the stream itself (same reasoning as scripts/desk_graph.py's
    initial_state()).
    """
    from datetime import datetime, timezone
    ts = ts or datetime.now(timezone.utc)
    runtime = Runtime(SPEC, make_nodes(cfg), sink=sink)
    return runtime.run(
        State.new(f"publish:{submission_id}",
                 facts=[Fact("submission_id", submission_id, "caller", ts),
                        Fact("run_id", run_id, "caller", ts)]),
        run_id=run_id,
    )
