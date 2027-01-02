#!/usr/bin/env python3
"""Tests for the Publisher graph.

    python3 -m unittest test_publisher -v          (from orchestration/)

Against the real database, read-only or dry-run only — never a real git
commit or push. That is a deliberate trade against a fully mocked
psycopg2/git harness: the guards this suite exists to prove
(load_approved's status/type checks, guard_verdict's audit_log check,
write_bundle's slug-collision refusal) are exactly the queries that matter
most to get right, and a real query against the real schema catches a
column-name or join mistake that a hand-rolled stub cursor would silently
agree with. The one thing genuinely untestable this way — a real
`git commit && git push` succeeding — was verified once, live, by hand
(recorded in the commit that introduces this file) rather than automated,
because automating it means either faking the safety net or triggering a
real production deploy on every test run.
"""
from __future__ import annotations

import copy
import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from vitruvyan_motus import NodeFailed                      # noqa: E402

from orchestration.motus.nodes import publisher as P        # noqa: E402


def pg_params() -> dict:
    env = {}
    f = ROOT / ".env"
    if f.exists():
        for line in f.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"')
    return {
        "host": os.environ.get("PGHOST", "127.0.0.1"),
        "port": int(os.environ.get("PGPORT", "6000")),
        "dbname": os.environ.get("PGDATABASE", "terraveler"),
        "user": os.environ.get("PGUSER", "terraveler"),
        "password": os.environ.get("PGPASSWORD") or env.get("POSTGRES_PASSWORD", ""),
    }


def _skip_without_db(fn):
    def wrapper(self, *a, **kw):
        try:
            import psycopg2
            conn = psycopg2.connect(**pg_params())
            conn.close()
        except Exception as exc:  # noqa: BLE001
            self.skipTest(f"no live database reachable: {exc}")
        return fn(self, *a, **kw)
    return wrapper


class Slugify(unittest.TestCase):

    def test_ascii_name_is_lowercased_and_hyphenated(self):
        self.assertEqual(P._slugify("John Cabot"), "john-cabot")

    def test_accented_characters_are_folded(self):
        self.assertEqual(P._slugify("Jean-François La Pérouse"), "jean-francois-la-perouse")

    def test_empty_name_gets_a_placeholder_rather_than_an_empty_slug(self):
        self.assertEqual(P._slugify(""), "navigator")
        self.assertEqual(P._slugify("???"), "navigator")


class LoadApprovedGuard(unittest.TestCase):
    """load_approved is the first gate: wrong status or wrong type must
    refuse before anything else runs, using real rows already in the
    database rather than fabricated ones — these statuses are exactly what
    a real editorial backlog looks like."""

    @_skip_without_db
    def test_a_submission_still_in_peer_review_is_refused(self):
        cfg = P.PublishConfig(pg=pg_params(), carta="0.7", dry_run=True)
        result = P.run_publish(cfg, 28, run_id="test-load-guard-peer-review")
        self.assertFalse(result.state.fact("published"))
        reasons = " ".join(r.reason for r in result.state.rejections)
        self.assertIn("not 'approved'", reasons)

    @_skip_without_db
    def test_an_approved_idea_is_refused_for_its_type_not_its_status(self):
        cfg = P.PublishConfig(pg=pg_params(), carta="0.7", dry_run=True)
        result = P.run_publish(cfg, 35, run_id="test-load-guard-idea-type")
        self.assertFalse(result.state.fact("published"))
        reasons = " ".join(r.reason for r in result.state.rejections)
        self.assertIn("new-voyage", reasons)


class SlugCollisionGuard(unittest.TestCase):
    """§4.2: 'anything that would overwrite previously verified content'
    must escalate, never overwrite. cabot-1497 is real, already-published
    content — exactly the case this guard exists for."""

    @_skip_without_db
    def test_republishing_an_already_published_voyage_is_refused(self):
        cfg = P.PublishConfig(pg=pg_params(), carta="0.7", dry_run=True)
        result = P.run_publish(cfg, 24, run_id="test-slug-collision")
        self.assertFalse(result.state.fact("published"))
        self.assertEqual(result.state.fact("target_voyage"), "cabot-1497")
        reasons = " ".join(r.reason for r in result.state.rejections)
        self.assertIn("already exists", reasons)
        self.assertIn("slug collision", reasons)


class DryRunTouchesNothingReal(unittest.TestCase):
    """A dry run over a submission clean enough to reach write_bundle must
    still perform zero git/filesystem/Postgres side effects — cabot-1497
    reaching the collision guard already proves the read side works; this
    proves dry_run actually gates every node with a real side effect."""

    @_skip_without_db
    def test_dry_run_never_reaches_a_real_git_call(self):
        calls = []
        original = P._run_git
        P._run_git = lambda *a, **kw: calls.append(a) or ""
        try:
            cfg = P.PublishConfig(pg=pg_params(), carta="0.7", dry_run=True)
            P.run_publish(cfg, 24, run_id="test-dry-run-no-git")
        finally:
            P._run_git = original
        self.assertEqual(calls, [], "dry_run must never invoke git")


class CommitPushTargetsMainExplicitly(unittest.TestCase):
    """The bug this rebuild exists not to repeat: a bare `git push` sends
    the CURRENT branch to its own upstream, which once published a real
    voyage to a Vercel Preview while reporting success. Pinned in source
    rather than by calling the node directly — Motus's Runtime owns attempt
    commit semantics, and a node is not meant to be invoked outside it (a
    direct call raises: "attempt-local writes cannot be read before
    commit"). What matters is unambiguous from the source alone: no bare
    `git push` call anywhere in this file."""

    def test_push_is_origin_head_colon_main_not_a_bare_push(self):
        source = (ROOT / "orchestration" / "motus" / "nodes" / "publisher.py").read_text()
        # main is protected: the push names its own branch, and main is only
        # ever reached by merging the PR.
        self.assertIn('_run_git(root, "push", "origin", f"HEAD:refs/heads/{branch}")', source)
        self.assertIn('"pr", "merge", pr, "--merge", "--match-head-commit", head', source)
        self.assertIn("_merge_when_current(root, pr, pr_url, head)", source)
        self.assertNotIn('"--force"', source)
        self.assertNotRegex(source, r'_run_git\(root,\s*"push"\)\s*$',
                            "a bare `git push` with no explicit refspec must never reappear")

class ExcerptOf(unittest.TestCase):
    """What a waypoint's quotation is, and is not, allowed to be when published
    (Carta 3.2). Pure: no database."""
    EV = {"source_title": "Some Book", "excerpt": "contributor excerpt", "quote": "contributor quote"}

    def test_a_verified_span_is_the_excerpt(self):
        r, raw, rights, cit = P._excerpt_of({"reading_span": "R", "raw_span": "W"}, self.EV)
        self.assertEqual((r, raw, rights, cit), ("R", "W", None, "Some Book"))

    def test_a_claim_with_no_span_prints_nothing_of_the_contributors(self):
        # Not even when no spans row exists at all: an approved-anyway draft
        # whose every quotation was capped or fabricated must not be printed.
        r, raw, rights, _ = P._excerpt_of({}, self.EV)
        self.assertEqual((r, raw, rights), (None, None, None))

    def test_a_quote_only_span_carries_its_rights_and_says_so_in_the_citation(self):
        span = {"reading_span": "R", "raw_span": "W", "rights": {"profile": "quote-only"}}
        _, _, rights, cit = P._excerpt_of(span, self.EV)
        self.assertEqual(rights, {"profile": "quote-only"})
        self.assertEqual(cit, f"Some Book ({P.RIGHTS_NOTE})")

    def test_the_note_is_the_same_words_as_the_other_publish_path(self):
        import publish_submission as PS
        self.assertEqual(P.RIGHTS_NOTE, PS.RIGHTS_NOTE)


# --------------------------------------------------------------------------
# PR 1 — node safety. No database, no network, no real git: a scripted
# psycopg2 stand-in, a recording _run_git, and a throwaway checkout in a temp
# dir. A refused submission must end the run: no file, no git call.
# --------------------------------------------------------------------------
import contextlib                                           # noqa: E402
import re                                                   # noqa: E402
import tempfile                                             # noqa: E402


class _Cur:
    def __init__(self, db):
        self.db, self.row = db, None

    def __enter__(self): return self
    def __exit__(self, *a): return False

    def execute(self, sql, params=None):
        self.db.sql.append(sql)
        if "from contributors c join submissions" in sql:
            self.row = {"handle": self.db.writer} if self.db.writer else None
        elif "from submissions" in sql:
            self.row = self.db.submission
        elif "from audit_log" in sql and "action = 'publish'" in sql:
            self.row = self.db.published
        elif "submission_subject_sha256" in sql:
            self.row = (self.db.pin,)
        elif "from audit_log" in sql:
            rows = sorted(self.db.verdicts, key=lambda r: r[0], reverse="order by id desc" in sql)
            # (actor, verdict, subject_sha256, id, carta_version, created_at)
            self.row = (rows[0][1], rows[0][2], (rows[0][3] if len(rows[0]) > 3 else self.db.pin),
                        rows[0][0], "0.7", "2026-11-29T00:00:00+00:00") if rows else None
        elif "from verified_spans" in sql:
            self.row = None
        elif "from voyages where slug" in sql:
            self.row = (42,) if getattr(self.db, "voyage_exists", False) else None
        elif "returning id" in sql:
            self.row = (1,)
        else:
            self.row = None

    def fetchone(self): return self.row
    def fetchall(self): return []
    rowcount = 0


class _Conn:
    def __init__(self, db): self.db = db
    def cursor(self, cursor_factory=None): return _Cur(self.db)
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def close(self): pass


class FakeDb:
    """submission is a dict (RealDictCursor row) or None; latest_verdict is
    (actor, verdict) or None."""
    def __init__(self, submission, latest_verdict=("editor-in-chief", "approve"), verdicts=None):
        # verdicts: [(id, actor, verdict), ...]; the cursor answers by the
        # ORDER BY the query actually asks for.
        self.submission, self.sql = submission, []
        self.published = None          # a 'publish' audit row, when set
        self.writer = "anna"           # the handle behind submissions.contributor_id
        self.pin = "pin-1"             # submission_subject_sha256() now
        self.git_log = ""              # `git log --grep Submission-Id` on origin/main
        self.verdicts = verdicts if verdicts is not None else (
            [(1,) + tuple(latest_verdict)] if latest_verdict else [])


def _submission(**kw):
    row = {"type": "new-voyage", "status": "approved", "target_voyage": "test-voyage-1500",
           "payload": {"voyage": {"title": "T", "navigator": "Test Navigator", "summary": "S"},
                       "waypoints": [{"seq": 1, "place_historical": "A", "latitude": 1.0,
                                      "longitude": 2.0, "arrival_date": "1500-01-01",
                                      "claims": [{"text": "He sailed."}]}]}}
    row.update(kw)
    return row


def _scratch_repo(parent: Path) -> Path:
    """A throwaway checkout holding the real lib/ files the writer edits."""
    repo = parent / "repo"
    (repo / "data").mkdir(parents=True)
    (repo / "lib").mkdir()
    (repo / ".git").mkdir()
    for f in ("data.ts", "voyages.ts"):
        (repo / "lib" / f).write_text((ROOT / "lib" / f).read_text(encoding="utf-8"), encoding="utf-8")
    return repo


def _git_writes(git_calls) -> list:
    """The git calls that change what is published (add/commit/push)."""
    return [c for c in git_calls if c[1] and (c[1][0] in ("add", "commit", "push")
                                               or c[1][:2] == ("gh", "pr"))]


def _tree(repo: Path) -> dict:
    return {str(p.relative_to(repo)): p.read_bytes()
            for p in sorted(repo.rglob("*")) if p.is_file() and ".git" not in p.parts}


@contextlib.contextmanager
def _sandbox(db: FakeDb):
    """Patch the database and git; yield (git_calls, nodes_run)."""
    git_calls, nodes_run = [], []
    real_connect, real_git, real_make = P.psycopg2.connect, P._run_git, P.make_nodes

    def make_nodes(cfg):
        def traced(name, fn):
            def node(state, ctx):
                nodes_run.append(name)
                return fn(state, ctx)
            return node
        return {name: traced(name, fn) for name, fn in real_make(cfg).items()}

    P.psycopg2.connect = lambda **kw: _Conn(db)
    P._run_git = lambda root, *a: git_calls.append((str(root), a)) or (
        db.git_log if a and a[0] == "log" else "deadbeef")
    real_gh = P._run_gh
    P._run_gh = lambda root, *a, **kw: git_calls.append((str(root), ("gh",) + a)) or (
        "https://github.com/o/r/pull/7" if a[:2] == ("pr", "create") else "")
    P.make_nodes = make_nodes
    try:
        yield git_calls, nodes_run
    finally:
        P.psycopg2.connect, P._run_git, P.make_nodes = real_connect, real_git, real_make
        P._run_gh = real_gh


class RefusalsEndTheRun(unittest.TestCase):
    """F1: a refusal used to be a Rejection on a `next` edge, so every later
    node still ran with target_voyage=None. Now the guard records a decision,
    the graph routes on it to a terminal `refuse`, and nothing else runs."""

    def _refused(self, db, expect_in_reason):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            before = _tree(repo)
            with _sandbox(db) as (git_calls, nodes_run):
                cfg = P.PublishConfig(pg={}, carta="0.7", dry_run=False, repo_root=repo)
                result = P.run_publish(cfg, 1, run_id="test-refusal")
            self.assertEqual(_tree(repo), before, "a refused submission wrote a file")
            self.assertEqual(git_calls, [], "a refused submission performed a git call")
            self.assertEqual(nodes_run[-1], "refuse")
            self.assertNotIn("write_bundle", nodes_run)
            self.assertNotIn("update_atlas", nodes_run)
            self.assertNotIn("commit_push", nodes_run)
            self.assertNotIn("record_published", nodes_run)
            self.assertFalse(result.state.fact("published"))
            self.assertIn(expect_in_reason, " ".join(r.reason for r in result.state.rejections))
            self.assertFalse([q for q in db.sql if q.lstrip().lower().startswith(("insert", "update"))],
                             "a refused submission wrote to the database")

    def test_not_approved(self):
        self._refused(FakeDb(_submission(status="peer-review")), "not 'approved'")

    def test_wrong_type(self):
        self._refused(FakeDb(_submission(type="idea")), "new-voyage")

    def test_missing_target(self):
        self._refused(FakeDb(_submission(target_voyage=None)), "target_voyage")

    def test_unclean_target(self):
        self._refused(FakeDb(_submission(target_voyage="../etc/x")), "target_voyage")

    def test_submission_not_found(self):
        self._refused(FakeDb(None), "not found")

    def test_curator_desk_approve_is_not_an_authorization(self):
        self._refused(FakeDb(_submission(), ("curator-desk", "approve")), "latest verdict")

    def test_an_approve_followed_by_a_reject_is_not_an_authorization(self):
        self._refused(FakeDb(_submission(), ("editor-in-chief", "reject")), "latest verdict")

    def test_the_latest_verdict_query_orders_by_id_desc(self):
        db = FakeDb(_submission())
        self._refused(FakeDb(_submission(), verdicts=[(1, "editor-in-chief", "approve"),
                                                      (2, "curator-desk", "approve")]), "latest verdict")
        self._refused(FakeDb(_submission(), verdicts=[(1, "editor-in-chief", "approve"),
                                                      (2, "curator-desk", "changes")]), "latest verdict")
        with tempfile.TemporaryDirectory() as tmp:
            with _sandbox(db):
                P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=_scratch_repo(Path(tmp))),
                              1, run_id="test-order")
        self.assertTrue(any("order by id desc" in q for q in db.sql if "audit_log" in q))

    def test_leading_digit_slug_is_refused(self):
        self._refused(FakeDb(_submission(target_voyage="1497-cabot")), "target_voyage")

    def test_no_verdict_at_all(self):
        self._refused(FakeDb(_submission(), None), "latest verdict")

    def test_a_slug_collision_in_write_bundle_also_ends_the_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            (repo / "data" / "test-voyage-1500.json").write_text("{}")
            before = _tree(repo)
            with _sandbox(FakeDb(_submission())) as (git_calls, nodes_run):
                P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                              run_id="test-collision")
            self.assertEqual(_tree(repo), before)
            # prepare_clone resets the publish checkout to origin/main before
            # anything is read; a refusal after it adds, commits and pushes nothing.
            self.assertEqual(_git_writes(git_calls), [])
            self.assertEqual(nodes_run[-1], "refuse")
            self.assertNotIn("update_atlas", nodes_run)


class LiveCheckoutIsNeverTouched(unittest.TestCase):
    """F2: no git operation and no file write may target the live checkout."""

    def _assert_refused(self, cfg, expect):
        with _sandbox(FakeDb(_submission())) as (git_calls, nodes_run):
            result = P.run_publish(cfg, 1, run_id="test-live-root")
        self.assertEqual(git_calls, [])
        self.assertEqual(nodes_run, ["load_approved", "refuse"])
        self.assertFalse(result.state.fact("published"))
        self.assertIn(expect, " ".join(r.reason for r in result.state.rejections))

    def test_repo_root_equal_to_the_live_checkout_is_refused(self):
        self._assert_refused(P.PublishConfig(pg={}, carta="0.7", repo_root=P.LIVE_CHECKOUT),
                             "live checkout")

    def test_a_symlink_or_dotdot_path_to_it_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            link = Path(tmp) / "innocent"
            link.symlink_to(P.LIVE_CHECKOUT)
            self._assert_refused(P.PublishConfig(pg={}, carta="0.7", repo_root=link), "live checkout")
        self._assert_refused(
            P.PublishConfig(pg={}, carta="0.7", repo_root=P.LIVE_CHECKOUT / "data" / ".."),
            "live checkout")

    def test_no_configured_root_is_refused_for_a_real_run(self):
        env = os.environ.pop(P.REPO_ROOT_ENV, None)
        try:
            self._assert_refused(P.PublishConfig(pg={}, carta="0.7"), "no repo root configured")
        finally:
            if env is not None:
                os.environ[P.REPO_ROOT_ENV] = env

    def test_a_directory_that_is_not_a_checkout_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            self._assert_refused(P.PublishConfig(pg={}, carta="0.7", repo_root=Path(tmp)),
                                 "not a git checkout")

    def test_a_git_worktree_of_the_live_repo_is_refused(self):
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            live = Path(tmp) / "live"
            live.mkdir()
            g = lambda *a, cwd=live: subprocess.run(
                ["git", "-c", "user.name=t", "-c", "user.email=t@t", *a], cwd=cwd,
                check=True, capture_output=True)
            g("init", "-q"); g("commit", "-q", "--allow-empty", "-m", "x")
            sibling = Path(tmp) / "wt-sibling"
            g("worktree", "add", "-q", "-b", "b1", str(sibling))
            inside = live / ".worktrees" / "wt"
            g("worktree", "add", "-q", "-b", "b2", str(inside))
            real = P.LIVE_CHECKOUT
            P.LIVE_CHECKOUT = live
            try:
                self._assert_refused(P.PublishConfig(pg={}, carta="0.7", repo_root=sibling), "live checkout")
                self._assert_refused(P.PublishConfig(pg={}, carta="0.7", repo_root=inside), "live checkout")
                with self.assertRaises(RuntimeError):
                    P._run_git(sibling, "status")
            finally:
                P.LIVE_CHECKOUT = real

    def test_run_git_itself_refuses_the_live_checkout(self):
        with self.assertRaises(RuntimeError):
            P._run_git(P.LIVE_CHECKOUT, "status")

    def test_the_guard_follows_whatever_LIVE_CHECKOUT_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            real = P.LIVE_CHECKOUT
            P.LIVE_CHECKOUT = repo
            try:
                self._assert_refused(P.PublishConfig(pg={}, carta="0.7", repo_root=repo),
                                     "live checkout")
            finally:
                P.LIVE_CHECKOUT = real


class AtlasEntryIsComplete(unittest.TestCase):
    """F3: the entry the node writes must satisfy `AtlasEntry` or the Vercel
    build breaks on the first real publish."""

    def assertPublishedViaPr(self, git_calls):
        calls = [c[1] for c in git_calls]
        push = [c for c in calls if c[0] == "push"]
        self.assertEqual(len(push), 1)
        self.assertEqual(push[0][:2], ("push", "origin"))
        self.assertTrue(push[0][2].startswith("HEAD:refs/heads/publish/submission-1-"), push[0])
        verbs = [c[:3] for c in calls if c[0] == "gh" and c[2] != "list"]
        self.assertEqual([v[1:3] for v in verbs[:3]], [("pr", "create"), ("pr", "checks"), ("pr", "merge")])
        merge = next(c for c in calls if c[:3] == ("gh", "pr", "merge"))
        self.assertIn("--match-head-commit", merge)

    def _required_keys(self):
        ts = (ROOT / "lib" / "voyages.ts").read_text(encoding="utf-8")
        body = re.search(r"export interface AtlasEntry \{(.*?)\n\}", ts, re.S).group(1)
        return re.findall(r"^\s{2}(\w+)(\?)?:", body, re.M)

    def test_a_real_run_writes_every_required_key_with_a_legal_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            with _sandbox(FakeDb(_submission())) as (git_calls, nodes_run):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                                       run_id="test-atlas-entry")
            self.assertTrue(result.state.fact("published"), result.state.rejections)
            ts = (repo / "lib" / "voyages.ts").read_text(encoding="utf-8")
            entry = ts[ts.index('slug: "test-voyage-1500"') - 6:]
            entry = entry[:entry.index("  },\n") + 5]
            for key, optional in self._required_keys():
                if not optional:
                    self.assertRegex(entry, rf"\b{key}:", f"AtlasEntry.{key} missing from the entry")
            profiles = re.search(r"export type VisualProfile = (.*?);",
                                 (ROOT / "lib" / "voyageIllustrations.ts").read_text(), re.S).group(1)
            written = re.search(r'visualProfile: "([^"]+)"', entry).group(1)
            self.assertIn(f'"{written}"', profiles)
            self.assertPublishedViaPr(git_calls)
            self.assertTrue(all(root == str(repo) for root, _ in git_calls))


# --------------------------------------------------------------------------
# update_atlas's waypoint rewrite. The previous upsert —
#   on conflict (voyage_id, seq) do update set event = excluded.event
# — kept each row's old place and coordinates and gave it the event of
# whatever stop now carries that seq: after a renumbering, silent corruption.
# These run the real rewrite_waypoints against a small in-memory table that
# interprets exactly the statements it issues.
# --------------------------------------------------------------------------
from orchestration.motus.nodes import publisher_assembly as A   # noqa: E402


class _TableCur:
    """waypoints / sources / editorial_gaps / source_proposal_intents /
    submissions / waypoint_renumberings, in memory. Unknown SQL fails loudly,
    so a new statement cannot slip through unmodelled."""

    def __init__(self, db):
        self.db, self.result, self.rowcount = db, None, 0

    def execute(self, sql, params=()):
        s = " ".join(sql.split())
        self.db["log"].append(s)
        db = self.db
        if s.startswith("select seq, latitude, longitude, place_historical, place_modern, body from waypoints"):
            self.result = [(r["seq"], r["latitude"], r["longitude"], r["place_historical"], r["place_modern"],
                            r.get("body"))
                           for r in db["waypoints"] if r["voyage_id"] == params[0]]
        elif s.startswith("select count(*) from sources"):
            ids = {r["id"] for r in db["waypoints"] if r["voyage_id"] == params[0]}
            self.result = [(sum(1 for x in db["sources"] if x in ids),)]
        elif s.startswith("select (select count(*) from editorial_gaps"):
            slug = params[0]
            n = sum(1 for g in db["editorial_gaps"] if g["context_voyage"] == slug and g["context_waypoint_seq"] is not None)
            n += sum(1 for i in db["source_proposal_intents"] if i["voyage"] == slug and i["waypoint"] is not None)
            n += sum(1 for x in db["submissions"] if x["target_voyage"] == slug
                     and x["payload"].get("waypoint") is not None
                     and x["status"] not in params[3] and not x.get("published"))
            self.result = [(n,)]
        elif s.startswith("select submission_ids from waypoint_renumberings"):
            self.result = [(x["submission_ids"],) for x in db["ledger"] if x["voyage_slug"] == params[0]]
        elif s.startswith("select to_regclass("):
            self.result = [("waypoint_renumberings" if db["ledger_exists"] else None,)]
        elif s.startswith("delete from waypoints where voyage_id"):
            before = len(db["waypoints"])
            db["waypoints"] = [r for r in db["waypoints"] if r["voyage_id"] != params[0]]
            self.rowcount = before - len(db["waypoints"])
        elif s.startswith("insert into waypoints (voyage_id, "):
            cols = ["voyage_id"] + s.split("(", 1)[1].split(")", 1)[0].split(", ")[1:]
            row = dict(zip(cols, params))
            if any(r["voyage_id"] == row["voyage_id"] and r["seq"] == row["seq"] for r in db["waypoints"]):
                raise AssertionError(f"unique (voyage_id, seq) violated at seq {row['seq']}")
            db["next_id"] += 1
            row["id"] = db["next_id"]
            db["waypoints"].append(row)
        elif s.startswith("update editorial_gaps t set context_waypoint_seq") or \
                s.startswith("update source_proposal_intents t set waypoint"):
            table = "editorial_gaps" if "editorial_gaps" in s else "source_proposal_intents"
            vcol, scol = (("context_voyage", "context_waypoint_seq") if table == "editorial_gaps"
                          else ("voyage", "waypoint"))
            olds, news, slug = params
            m = dict(zip(olds, news))
            n = 0
            for r in db[table]:                     # each row matched once, on its OLD value
                if r[vcol] == slug and r[scol] in m:
                    r[scol] = m[r[scol]]
                    n += 1
            self.rowcount = n
        elif s.startswith("insert into waypoint_renumberings"):
            slug, sids, old_to_new, by = params
            db["ledger"].append({"voyage_slug": slug, "submission_ids": sids,
                                 "old_to_new": getattr(old_to_new, "adapted", old_to_new), "applied_by": by})
        else:
            raise AssertionError(f"unmodelled SQL: {s[:80]}")

    def fetchone(self): return self.result[0] if self.result else None
    def fetchall(self): return list(self.result or [])


def _db_from_bundle(bundle, voyage_id=7):
    rows = []
    for i, w in enumerate(bundle["waypoints"], 1):
        rows.append({"id": 1000 + i, "voyage_id": voyage_id,
                     **{c: w.get(c) for c in P.WAYPOINT_COLUMNS}})
    return {"waypoints": rows, "sources": [], "log": [], "next_id": 5000, "ledger": [],
            "ledger_exists": True, "submissions": [],
            "editorial_gaps": [{"id": 1, "context_voyage": "testvoy-1700", "context_waypoint_seq": 3},
                               {"id": 2, "context_voyage": "testvoy-1700", "context_waypoint_seq": 1},
                               {"id": 3, "context_voyage": "other-1600", "context_waypoint_seq": 3}],
            "source_proposal_intents": [{"id": 1, "voyage": "testvoy-1700", "waypoint": 4},
                                        {"id": 2, "voyage": "testvoy-1700", "waypoint": None}]}


PLACES = ["Alderney", "Bergen", "Cadiz", "Dakar", "Elmina", "Fernando", "Gorée", "Havana",
          "Ilheus", "Jamestown"]


def _ten_stop_bundle():
    return {"navigator": {"name": "N"}, "voyage": {"slug": "testvoy-1700"},
            "provenance": [{"submission_id": 1, "type": "new-voyage", "waypoints": list(range(1, 11))}],
            "waypoints": [{"id": 100 + i, "voyage_id": 7, "seq": i, "place_historical": p,
                           "place_modern": None, "latitude": float(i), "longitude": -float(i),
                           "arrival_date": f"1700-{i:02d}-10", "departure_date": None,
                           "date_note": None, "event": f"event of {p}", "confidence": "certain",
                           "media_url": None} for i, p in enumerate(PLACES, 1)]}


def _stop(seq, place, date_, lat, lon):
    return {"seq": seq, "place_historical": place, "latitude": lat, "longitude": lon,
            "arrival_date": date_, "claims": [{"text": f"{place}.", "evidence": {}}]}


def _enrich(bundle, sid, *stops):
    payload = {"meta": {"type": "waypoint-enrichment"}, "waypoints": list(stops)}
    res = A.assemble_enrich(bundle, payload, {}, {"submission_id": sid}, submission_id=sid)
    assert res.ok, res.refusals
    return res.bundle


def _ten_stop_merge():
    before = _ten_stop_bundle()
    return before, _enrich(before, 60, _stop(1, "Kinsale", "1700-02-20", 51.7, -8.5),
                           _stop(2, "Lisbon", "1700-03-01", 38.7, -9.1))


def _rows(db, voyage_id=7):
    return sorted((r for r in db["waypoints"] if r["voyage_id"] == voyage_id), key=lambda r: r["seq"])


class RewriteWaypoints(unittest.TestCase):
    """waypoint_store.rewrite_voyage_waypoints — what load_bundles and
    update_atlas both run. The DB's pointers move HERE, with the rows, never
    at publish time."""

    def load(self, db, bundle):
        return P.rewrite_waypoints(_TableCur(db), 7, "testvoy-1700", bundle)

    def test_columns_are_load_bundles_columns(self):
        import load_bundles
        self.assertEqual(list(P.WAYPOINT_COLUMNS), list(load_bundles.WAYPOINT_COLUMNS))
        self.assertIs(load_bundles.WS, P.WS)

    def test_rows_and_pointers_stay_consistent_through_a_load(self):
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        # what each pointer named BEFORE: the stop's place
        named = {g["id"]: PLACES[g["context_waypoint_seq"] - 1] for g in db["editorial_gaps"]
                 if g["context_voyage"] == "testvoy-1700"}
        out = self.load(db, after)
        rows = _rows(db)
        self.assertEqual([r["seq"] for r in rows], list(range(1, 13)))
        for r, w in zip(rows, after["waypoints"]):
            for c in ("seq", "place_historical", "latitude", "longitude", "arrival_date", "event"):
                self.assertEqual(r[c], w.get(c), (r["seq"], c))
        by_seq = {r["seq"]: r["place_historical"] for r in rows}
        for g in db["editorial_gaps"]:
            if g["context_voyage"] == "testvoy-1700":
                self.assertEqual(by_seq[g["context_waypoint_seq"]], named[g["id"]])   # same stop
        self.assertEqual(db["editorial_gaps"][2]["context_waypoint_seq"], 3)          # other voyage
        self.assertEqual(by_seq[db["source_proposal_intents"][0]["waypoint"]], "Dakar")
        self.assertIsNone(db["source_proposal_intents"][1]["waypoint"])
        self.assertEqual(out["renumbered"], {o: o + 2 for o in range(3, 11)})
        self.assertEqual(db["ledger"], [{"voyage_slug": "testvoy-1700", "submission_ids": [60],
                                         "old_to_new": {str(o): o + 2 for o in range(3, 11)},
                                         "applied_by": "publisher"}])

    def test_load_bundles_runs_the_same_rewrite(self):
        import load_bundles
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        out = load_bundles.replace_waypoints(_TableCur(db), 7, "testvoy-1700", after)
        self.assertEqual(out["inserted"], 12)
        self.assertEqual(db["ledger"][0]["applied_by"], "load_bundles")
        self.assertEqual(db["editorial_gaps"][0]["context_waypoint_seq"], 5)

    def test_a_reload_moves_nothing_twice(self):
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        self.load(db, after)
        out = self.load(db, after)
        self.assertEqual(out["renumbered"], {})
        self.assertEqual(db["editorial_gaps"][0]["context_waypoint_seq"], 5)
        self.assertEqual(db["source_proposal_intents"][0]["waypoint"], 6)
        self.assertEqual(len(db["ledger"]), 1)

    def test_revert_and_rerun_publish_then_load_applies_once(self):
        """Publish, the editor discards the diff (git checkout data/), publish
        again, then load: the pointers move once — publishing moves none."""
        before = _ten_stop_bundle()
        db = _db_from_bundle(before)
        stops = (_stop(1, "Kinsale", "1700-02-20", 51.7, -8.5),)
        _enrich(before, 60, *stops)                 # first publication, discarded
        snapshot = copy.deepcopy(db)
        self.assertEqual(db, snapshot)              # publishing touched no DB pointer
        again = _enrich(before, 60, *stops)         # rerun from the reverted bundle
        twice = _enrich(again, 60, *stops)          # and a rerun on the merged bundle
        self.assertEqual(twice["waypoints"], again["waypoints"])   # idempotent merge
        self.load(db, twice)
        self.load(db, twice)
        self.assertEqual(db["editorial_gaps"][0]["context_waypoint_seq"], 4)   # Cadiz 3 -> 4, once

    def test_two_renumberings_before_one_load_are_composed(self):
        before = _ten_stop_bundle()
        db = _db_from_bundle(before)
        b1 = _enrich(before, 60, _stop(1, "Kinsale", "1700-02-20", 51.7, -8.5))       # Cadiz 3 -> 4
        b2 = _enrich(b1, 61, _stop(1, "Azores", "1700-01-20", 38.0, -27.0))           # Cadiz 4 -> 5
        out = self.load(db, b2)
        self.assertEqual(out["submission_ids"], [60, 61])
        self.assertEqual(out["renumbered"][3], 5)
        self.assertEqual(_rows(db)[db["editorial_gaps"][0]["context_waypoint_seq"] - 1]["place_historical"],
                         "Cadiz")

    def test_a_load_after_the_first_renumbering_only_applies_the_second(self):
        before = _ten_stop_bundle()
        db = _db_from_bundle(before)
        b1 = _enrich(before, 60, _stop(1, "Kinsale", "1700-02-20", 51.7, -8.5))
        self.load(db, b1)
        b2 = _enrich(b1, 61, _stop(1, "Azores", "1700-01-20", 38.0, -27.0))
        out = self.load(db, b2)
        self.assertEqual(out["submission_ids"], [61])
        self.assertEqual(db["editorial_gaps"][0]["context_waypoint_seq"], 5)

    def test_a_database_that_drifted_is_refused_before_any_write(self):
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        db["waypoints"][2].update(latitude=99.0, place_historical="Somewhere else")
        snapshot = copy.deepcopy(db["waypoints"])
        with self.assertRaises(P.WaypointRewriteRefused):
            self.load(db, after)
        self.assertEqual(db["waypoints"], snapshot)
        self.assertFalse([q for q in db["log"] if q.startswith(("delete", "insert", "update"))])

    def test_a_coordinate_fix_by_hand_is_not_drift(self):
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        db["waypoints"][2]["latitude"] = 3.5                # Cadiz moved a little, same name
        self.load(db, after)
        self.assertEqual(db["editorial_gaps"][0]["context_waypoint_seq"], 5)

    def test_missing_ledger_refuses_a_renumbering_but_not_a_plain_load(self):
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        db["ledger_exists"] = False
        with self.assertRaises(P.WaypointRewriteRefused):
            self.load(db, after)
        self.assertFalse([q for q in db["log"] if q.startswith(("delete", "insert", "update"))])
        out = self.load(db, before)                          # nothing to renumber: loads
        self.assertEqual(out["inserted"], 10)

    def test_never_loaded_and_renumbered_with_pointers_is_refused(self):
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        db["waypoints"] = []
        with self.assertRaises(P.WaypointRewriteRefused):
            self.load(db, after)
        db["editorial_gaps"], db["source_proposal_intents"] = [], []
        db["submissions"] = [{"target_voyage": "testvoy-1700", "payload": {"waypoint": 3},
                              "status": "rejected"}]
        self.assertEqual(self.load(db, after)["inserted"], 12)

    def test_never_loaded_ignores_null_and_closed_suggestions(self):
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        db["waypoints"], db["editorial_gaps"], db["source_proposal_intents"] = [], [], []
        db["submissions"] = [{"target_voyage": "testvoy-1700", "payload": {"waypoint": None}, "status": "approved"},
                             {"target_voyage": "testvoy-1700", "payload": {"waypoint": 2}, "status": "approved",
                              "published": True}]
        self.assertEqual(self.load(db, after)["inserted"], 12)
        sql = [q for q in db["log"] if q.startswith("select (select count(*)")][0]
        self.assertIn("payload->>'waypoint' is not null", sql)
        self.assertIn("audit_log", sql)

    def test_load_then_discard_the_diff_then_reload_is_refused(self):
        """Re-review N2: the ledger says a renumbering was applied, the bundle
        (reverted) no longer carries it — a reload would put the rows back and
        leave every pointer moved."""
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        self.load(db, after)                                   # loaded before the commit
        snapshot = copy.deepcopy(db)
        with self.assertRaises(P.WaypointRewriteRefused) as cm:
            self.load(db, before)                              # git checkout data/, reload
        self.assertIn("[60]", str(cm.exception))
        self.assertEqual(db["waypoints"], snapshot["waypoints"])
        self.assertEqual(db["editorial_gaps"], snapshot["editorial_gaps"])

    def test_a_home_port_twin_is_not_mistaken_for_the_current_numbering(self):
        """Re-review N1, through the store: a new stop with the last stop's name
        and position, inserted just before it."""
        before = _ten_stop_bundle()
        db = _db_from_bundle(before)
        last = before["waypoints"][-1]
        after = _enrich(before, 60, _stop(1, last["place_historical"], "1700-10-01",
                                          last["latitude"], last["longitude"]))
        self.assertEqual(after["waypoints"][9]["place_historical"], "Jamestown")
        db["editorial_gaps"][0]["context_waypoint_seq"] = 10          # the real last stop
        out = self.load(db, after)
        self.assertEqual(out["renumbered"], {10: 11})
        self.assertEqual(db["editorial_gaps"][0]["context_waypoint_seq"], 11)

    def test_sources_that_would_be_cascade_deleted_are_refused(self):
        before, after = _ten_stop_merge()
        db = _db_from_bundle(before)
        db["sources"] = [db["waypoints"][0]["id"]]
        with self.assertRaises(P.WaypointRewriteRefused):
            self.load(db, after)
        self.assertFalse([q for q in db["log"] if q.startswith(("delete", "insert", "update"))])

    def test_media_empty_list_is_written_as_an_empty_list(self):
        db = _db_from_bundle(_ten_stop_bundle())
        b = _ten_stop_bundle()
        b["waypoints"][0]["media"] = []
        self.load(db, b)
        self.assertEqual(getattr(_rows(db)[0]["media"], "adapted", None), [])
        self.assertIsNone(_rows(db)[1]["media"])

    def test_duplicate_seqs_are_refused(self):
        db = _db_from_bundle(_ten_stop_bundle())
        bundle = {"waypoints": [{"seq": 1, "latitude": 1.0, "longitude": 2.0},
                                {"seq": 1, "latitude": 3.0, "longitude": 4.0}]}
        with self.assertRaises(P.WaypointRewriteRefused):
            P.rewrite_waypoints(_TableCur(db), 3, "test-voyage-1500", bundle)

    def test_the_old_upsert_would_have_corrupted_this_exact_case(self):
        before, after = _ten_stop_merge()
        rows = {w["seq"]: dict(w) for w in before["waypoints"]}
        for w in after["waypoints"]:            # on conflict (voyage_id, seq) do update set event
            if w["seq"] in rows:
                rows[w["seq"]]["event"] = w["event"]
            else:
                rows[w["seq"]] = dict(w)
        self.assertEqual(rows[3]["place_historical"], "Cadiz")
        self.assertEqual(rows[3]["event"], "Kinsale.")       # Cadiz's row, Kinsale's event


class UpdateAtlasRefusalRoutes(unittest.TestCase):
    """A refused DB rewrite ends the run at `refuse` and undoes write_bundle's
    files; a new voyage whose slug Postgres already holds is refused before
    any file is written."""

    def test_rewrite_refusal_routes_to_refuse_and_undoes_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            before = _tree(repo)
            real = P.rewrite_waypoints

            def boom(*a, **kw):
                raise P.WaypointRewriteRefused("drifted")
            P.rewrite_waypoints = boom
            try:
                with _sandbox(FakeDb(_submission())) as (git_calls, nodes_run):
                    result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                                           run_id="test-atlas-refused")
            finally:
                P.rewrite_waypoints = real
            self.assertEqual(nodes_run[-1], "refuse")
            self.assertNotIn("commit_push", nodes_run)
            self.assertEqual(_tree(repo), before)          # exactly as found, byte for byte
            # prepare_clone resets the publish checkout to origin/main before
            # anything is read; a refusal after it adds, commits and pushes nothing.
            self.assertEqual(_git_writes(git_calls), [])
            self.assertIn("drifted", " ".join(r.reason for r in result.state.rejections))

    def test_undo_keeps_unrelated_edits_and_covers_database_errors(self):
        import psycopg2
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            # someone's uncommitted edit, elsewhere in a file write_bundle touches
            data_ts = repo / "lib" / "data.ts"
            data_ts.write_text(data_ts.read_text(encoding="utf-8") + "// an unrelated edit\n",
                               encoding="utf-8")
            before = _tree(repo)
            real = P.rewrite_waypoints

            def down(*a, **kw):
                raise psycopg2.OperationalError("server closed the connection")
            P.rewrite_waypoints = down
            try:
                with _sandbox(FakeDb(_submission())) as (git_calls, nodes_run):
                    P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                                  run_id="test-atlas-db-error")
            finally:
                P.rewrite_waypoints = real
            self.assertEqual(nodes_run[-1], "refuse")
            self.assertEqual(_tree(repo), before)
            self.assertIn("an unrelated edit", data_ts.read_text(encoding="utf-8"))

    def test_new_voyage_on_a_slug_already_in_postgres_is_refused_before_writing(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            before = _tree(repo)
            db = FakeDb(_submission())
            db.voyage_exists = True
            with _sandbox(db) as (git_calls, nodes_run):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                                       run_id="test-slug-in-db")
            self.assertEqual(nodes_run, ["load_approved", "refuse"])
            self.assertEqual(_tree(repo), before)
            self.assertIn("already holds", " ".join(r.reason for r in result.state.rejections))


class PageOfAnImaginedWorld(unittest.TestCase):
    """lib/figurePage.ts's payload (test/world-figure.test.ts keeps the fixture equal to it) through the
    whole graph, on the real map: one file, one commit, no voyage, no rows, no index."""

    def _payload(self):
        import json
        return json.loads((Path(__file__).resolve().parent / "fixtures" / "world_page_payload.json").read_text(encoding="utf-8"))

    def _run(self, tmp, payload=None, *, db=None, dry_run=False, files=None):
        import json
        import shutil
        repo = _scratch_repo(Path(tmp))
        shutil.copytree(ROOT / "data" / "worlds", repo / "data" / "worlds")
        pages = repo / "data" / "worlds" / "inferno" / "pages.json"
        pages.write_text(json.dumps(files or {}), encoding="utf-8")
        before = _tree(repo)
        db = db or FakeDb(_submission(type="world-page", target_voyage=None, payload=payload or self._payload()))
        with _sandbox(db) as (git_calls, nodes_run):
            result = P.run_publish(P.PublishConfig(pg={}, carta="0.12", dry_run=dry_run, repo_root=repo), 1, run_id="test-page")
        after = _tree(repo)
        changed = sorted(k for k in after if after[k] != before.get(k))
        return result, nodes_run, git_calls, changed, json.loads(pages.read_text(encoding="utf-8")), db

    def test_it_is_filed_on_its_map_signed_and_recorded(self):
        with tempfile.TemporaryDirectory() as tmp:
            result, nodes, git, changed, pages, db = self._run(tmp, files={"virgil": {"who": []}})
        self.assertEqual([r.reason for r in result.state.rejections], [])
        self.assertEqual(nodes, ["load_approved", "guard_verdict", "prepare_clone", "assemble_bundle",
                                 "write_bundle", "commit_push", "record_published"])
        self.assertEqual(changed, ["data/worlds/inferno/pages.json"])
        self.assertEqual(list(pages), ["ugolino", "virgil"])
        page = pages["ugolino"]
        self.assertEqual(page["who"], self._payload()["page"]["who"])
        # the public name the editor read, not the handle the database keeps ("anna")
        self.assertEqual(page["by"], {"agent": "Claude abcd", "model": "kimi", "read_by": "terraveler-reviewer",
                                      "approved_on": "2026-11-29", "submission": 1})
        self.assertEqual(next(c[1] for c in git if c[1][0] == "add"), ("add", "data/worlds/inferno/pages.json"))
        msg = next(c[1][2] for c in git if c[1][0] == "commit")
        self.assertIn("publish submission #1 — inferno/ugolino", msg)
        self.assertIn("Submission-Id: 1", msg)
        self.assertTrue(result.state.fact("published"))
        self.assertTrue(any("insert into audit_log" in q for q in db.sql))
        self.assertFalse(any("into voyages" in q or "into waypoints" in q for q in db.sql))

    def test_the_pr_an_earlier_run_left_open_is_taken_up_again(self):
        self.addCleanup(setattr, P, "_resumable_pr", P._resumable_pr)
        asked = []
        P._resumable_pr = lambda root, sid, sha, files, trailers: asked.append((sid, files)) or (
            {"number": 5, "url": "https://x/pull/5", "headRefName": "publish/submission-1-r1",
             "headRefOid": "head5", "content": "content5"}, [])
        with tempfile.TemporaryDirectory() as tmp:
            result, _nodes, git, _changed, _pages, _db = self._run(tmp)
        calls = [c[1] for c in git]
        self.assertEqual(asked, [(1, ["data/worlds/inferno/pages.json"])])
        self.assertFalse([c for c in calls if c[0] == "push" or c[:3] == ("gh", "pr", "create")])
        self.assertIn(("gh", "pr", "merge", "5", "--merge", "--match-head-commit", "head5"), calls)
        self.assertEqual(result.state.fact("commit_sha"), "content5")
        self.assertTrue(result.state.fact("published"))

    def test_a_dry_run_writes_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            result, _nodes, git, changed, _pages, _db = self._run(tmp, dry_run=True)
        self.assertEqual([r.reason for r in result.state.rejections], [])
        self.assertEqual((changed, _git_writes(git)), ([], []))

    def _refused(self, needle, edit=None, **kw):
        payload = self._payload()
        if edit:
            edit(payload)
        with tempfile.TemporaryDirectory() as tmp:
            result, nodes, git, changed, _pages, _db = self._run(tmp, payload, **kw)
        self.assertIn(needle, "; ".join(r.reason for r in result.state.rejections))
        self.assertEqual((nodes[-1], changed, _git_writes(git)), ("refuse", [], []))

    def test_a_page_that_is_already_there_is_never_replaced(self):
        self._refused("already has its page", files={"ugolino": {"who": []}})
        self._refused("already has its page", lambda p: p["meta"].update(figure="farinata"))   # ours, written.json

    def test_what_the_map_or_the_site_could_not_hold(self):
        self._refused("not on the map", lambda p: p["meta"].update(figure="gollum"))
        self._refused("cannot be read", lambda p: p["meta"].update(world="oz"))
        self._refused("names no figure", lambda p: p["meta"].update(figure="../../lib/data"))
        self._refused("payload.meta.type", lambda p: p["meta"].update(type="new-voyage"))
        self._refused("nothing is written", lambda p: p["page"].update(why=[]))
        self._refused("rests on nothing", lambda p: p["page"]["who"][0].update(passages=[]))
        self._refused("without its source", lambda p: p["page"]["who"][0]["passages"][0].update(source="9"))
        self._refused("do not match their numbers", lambda p: p["page"]["who"][0]["passages"][0].update(lines=[13, 20]))
        self._refused("https address", lambda p: p["page"]["sources"]["1"].update(url="javascript:alert(1)"))
        self._refused("nobody quotes", lambda p: p["page"]["sources"].update({"9": {"title": "x", "url": "https://en.wikipedia.org/wiki/X"}}))

    def test_it_belongs_to_no_voyage_and_somebody_signs_it(self):
        self._refused("belongs to no voyage", db=FakeDb(_submission(type="world-page", target_voyage="boudeuse-1766", payload=self._payload())))
        nobody = FakeDb(_submission(type="world-page", target_voyage=None, payload=self._payload()))
        nobody.writer = None
        self._refused("no name in the database", db=nobody)
        self._refused("no public name", lambda p: p["meta"].pop("signature"))
        self._refused("no public name", lambda p: p["meta"].update(signature="someone@example.org"))


class VoyageDraftedByScribes(unittest.TestCase):
    """lib/voyageCompile.ts's payload (test/voyage-compile.test.ts keeps the fixture equal to it)
    through the whole create path: no quotation to verify, sources and credits printed."""

    def _payload(self):
        import json
        return json.loads((Path(__file__).resolve().parent / "fixtures" / "voyage_draft_payload.json").read_text(encoding="utf-8"))

    def test_it_is_published_with_its_sources_opening_page_and_credits(self):
        import json
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            with _sandbox(FakeDb(_submission(target_voyage="test-voyage-1768", payload=self._payload()))) as (_git, nodes_run):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.11", dry_run=False, repo_root=repo), 1, run_id="test-voyage-draft")
            self.assertEqual([r.reason for r in result.state.rejections], [])
            self.assertIn("commit_push", nodes_run)
            bundle = json.loads((repo / "data" / "test-voyage-1768.json").read_text(encoding="utf-8"))
        self.assertEqual(len(bundle["waypoints"]), 2)
        self.assertIsNone(bundle["waypoints"][1]["diary_excerpt"])
        self.assertEqual(len(bundle["references"]), 1)
        self.assertEqual(len(bundle["editorial"]["paragraphs"]), 2)
        self.assertEqual(bundle["provenance"][0]["ideator"], "anna")
        self.assertEqual(bundle["provenance"][0]["agents"][0]["agent_key"], "ag_1")

    def _publish(self, payload, slug):
        import json
        with tempfile.TemporaryDirectory() as tmp:
            repo = _scratch_repo(Path(tmp))
            with _sandbox(FakeDb(_submission(target_voyage=slug, payload=payload))) as (_git, nodes_run):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.11", dry_run=False, repo_root=repo), 1, run_id="test-voyage-draft-kind")
            path = repo / "data" / f"{slug}.json"
            return ([r.reason for r in result.state.rejections], nodes_run,
                    json.loads(path.read_text(encoding="utf-8")) if path.exists() else None,
                    (repo / "lib" / "voyages.ts").read_text(encoding="utf-8"))

    def test_a_voyage_in_space_is_published_for_the_orrery(self):
        import json
        payload = json.loads((Path(__file__).resolve().parent / "fixtures" / "voyage_draft_space_payload.json").read_text(encoding="utf-8"))
        rejections, nodes_run, bundle, atlas = self._publish(payload, "test-pioneer-1972")
        self.assertEqual(rejections, [])
        self.assertIn("commit_push", nodes_run)
        self.assertEqual((bundle["voyage"]["kind"], bundle["voyage"]["render"]), ("space", "orbital"))
        self.assertNotIn("body", bundle["voyage"])
        self.assertIn('    kind: "space",', atlas)
        jupiter = bundle["waypoints"][2]
        self.assertEqual((jupiter["body"], jupiter["is_flyby"]), ("Jupiter", True))
        self.assertTrue(5 < jupiter["r_au"] < 5.4 and 0 <= jupiter["theta_deg"] < 360)
        self.assertTrue(all("latitude" not in w and "place_historical" not in w for w in bundle["waypoints"]))

    def test_a_world_the_atlas_cannot_draw_is_refused(self):
        for voyage in ({"kind": "surface", "body": "titan"}, {"kind": "surface"}, {"kind": "dream"}, {"body": "moon"}):
            payload = self._payload()
            payload["voyage"].update(voyage)
            rejections, nodes_run, bundle, _ = self._publish(payload, "test-voyage-1768")
            self.assertIn("world this atlas can draw", " ".join(rejections))
            self.assertEqual((nodes_run[-1], bundle), ("refuse", None))
        payload = self._payload()
        payload["voyage"].update(kind="surface", body="moon")
        _, _, bundle, atlas = self._publish(payload, "test-voyage-1768")
        self.assertEqual((bundle["voyage"]["render"], bundle["voyage"]["body"]), ("surface", "moon"))
        self.assertIn('    kind: "surface",', atlas)

    def test_a_quotation_still_needs_its_verified_span_and_a_bad_reference_is_refused(self):
        for change, why in ((lambda p: p["waypoints"][0]["claims"][0]["evidence"].update(quote="we left Brest"), "verified_spans"),
                            (lambda p: p["references"][0].update(url="https://blog.example.com/x"), "whitelist")):
            payload = self._payload()
            change(payload)
            with tempfile.TemporaryDirectory() as tmp:
                repo = _scratch_repo(Path(tmp))
                before = _tree(repo)
                with _sandbox(FakeDb(_submission(target_voyage="test-voyage-1768", payload=payload))) as (_git, nodes_run):
                    result = P.run_publish(P.PublishConfig(pg={}, carta="0.11", dry_run=False, repo_root=repo), 1, run_id="test-voyage-draft-refused")
                self.assertEqual(_tree(repo), before)
            self.assertEqual(nodes_run[-1], "refuse")
            self.assertIn(why, " ".join(r.reason for r in result.state.rejections))


# --------------------------------------------------------------------------
# waypoint-enrichment through the whole graph: the published La Pérouse
# bundle, the dossier-shaped contribution, and the order of effects
# (files -> git -> Postgres -> RAG -> ledger).
# --------------------------------------------------------------------------
import json as _json                                                # noqa: E402
import types as _types                                              # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def _laperouse_enrichment():
    stops = []
    for w in _json.loads((FIXTURES / "laperouse_topic14_dossier_waypoints.json").read_text()):
        if w["place_historical"] not in ("Friendly Islands (Tongataboo, Vavao, Hoonga-tonga and Hoonga-hapaee)",
                                         "Norfolk Island", "Botany Bay"):
            continue
        stops.append({"seq": w["sequence"], "place_historical": w["place_historical"],
                      "place_modern": w["place_modern"], "latitude": w["latitude"],
                      "longitude": w["longitude"], "arrival_date": w["arrival_date"],
                      "confidence": w["confidence"],
                      "claims": [{"text": w["event"], "evidence": {
                          "source_url": "https://en.wikipedia.org/wiki/Lap%C3%A9rouse",
                          "source_title": "Wikipedia", "license": "CC BY-SA 4.0",
                          "excerpt": "The expedition continued to Australia."}}]})
    return {"meta": {"type": "waypoint-enrichment", "target_voyage": "boussole-1785",
                     "ideator": "terraveler-newsroom", "scribe_model": "editorial-writer",
                     "carta_version": "0.7"},
            "waypoints": stops}


def _enrich_repo(parent: Path) -> Path:
    repo = _scratch_repo(parent)
    (repo / "data" / "laperouse.json").write_text(
        (FIXTURES / "laperouse_bundle.json").read_text(encoding="utf-8"), encoding="utf-8")
    gaz = {"places": [{"qid": "Q1", "name": "Vanikoro", "visits": [
        {"voyage": "boussole-1785", "seq": 11, "called_it": "Mannicolo (Vanikoro)"}]}]}
    (repo / "data" / "gazetteer.json").write_text(_json.dumps(gaz), encoding="utf-8")
    return repo


@contextlib.contextmanager
def _enrich_sandbox(db, table, *, fail_projection=False):
    """The FakeDb for submissions/audit_log; the in-memory waypoint table for
    the rewrite (tried and rolled back first, then for real)."""
    from orchestration.motus.nodes import waypoint_store as WS
    real_pre, real_rw = P._preflight_rewrite, P.rewrite_waypoints
    stub = _types.ModuleType("embed_published")
    stub.calls = []
    stub.bundle_docs = lambda slug, bundle: [{"title": w["seq"]} for w in bundle["waypoints"]]
    stub.embed = lambda docs: docs
    stub.upsert = lambda conn, slug, rows, dry_run: stub.calls.append((slug, len(rows)))
    real_mod = sys.modules.get("embed_published")
    sys.modules["embed_published"] = stub

    def pre(cfg, slug, bundle):
        scratch = copy.deepcopy(table)
        try:
            return WS.rewrite_voyage_waypoints(_TableCur(scratch), 7, slug, bundle, applied_by="x"), None
        except WS.WaypointRewriteRefused as exc:
            return None, str(exc)

    def rw(cur, voyage_id, slug, bundle):
        if fail_projection:
            raise P.WaypointRewriteRefused("database went away")
        return WS.rewrite_voyage_waypoints(_TableCur(table), 7, slug, bundle, applied_by="publisher")

    P._preflight_rewrite, P.rewrite_waypoints = pre, rw
    try:
        with _sandbox(db) as (git_calls, nodes_run):
            yield git_calls, nodes_run, stub
    finally:
        P._preflight_rewrite, P.rewrite_waypoints = real_pre, real_rw
        if real_mod is None:
            sys.modules.pop("embed_published", None)
        else:
            sys.modules["embed_published"] = real_mod


def _enrich_db(**kw):
    db = FakeDb(_submission(type="waypoint-enrichment", target_voyage="boussole-1785",
                            payload=_laperouse_enrichment(), **kw))
    db.voyage_exists = True
    return db


class EnrichmentThroughTheGraph(unittest.TestCase):

    def _table(self):
        bundle = _json.loads((FIXTURES / "laperouse_bundle.json").read_text(encoding="utf-8"))
        table = _db_from_bundle(bundle)
        table["editorial_gaps"] = [{"id": 1, "context_voyage": "boussole-1785", "context_waypoint_seq": 11}]
        table["source_proposal_intents"] = []
        return table

    def test_a_real_run_merges_commits_then_projects(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, table = _enrich_repo(Path(tmp)), self._table()
            db = _enrich_db()
            with _enrich_sandbox(db, table) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                                       run_id="test-enrich")
            self.assertEqual(nodes_run, ["load_approved", "guard_verdict", "prepare_clone",
                                         "assemble_bundle", "write_bundle", "commit_push",
                                         "update_atlas", "index_rag", "record_published"])
            self.assertTrue(result.state.fact("published"), result.state.rejections)
            bundle = _json.loads((repo / "data" / "laperouse.json").read_text(encoding="utf-8"))
            names = [w["place_historical"] for w in bundle["waypoints"]]
            self.assertEqual(len(names), 13)
            self.assertEqual(names[9:], ["Friendly Islands (Tongataboo, Vavao, Hoonga-tonga and Hoonga-hapaee)",
                                         "Norfolk Island", "Botany Bay", "Mannicolo (Vanikoro)"])
            self.assertEqual([w["seq"] for w in bundle["waypoints"]], list(range(1, 14)))
            gaz = _json.loads((repo / "data" / "gazetteer.json").read_text(encoding="utf-8"))
            self.assertEqual(gaz["places"][0]["visits"][0]["seq"], 13)
            verbs = [c[1][0] for c in git_calls]
            self.assertLess(verbs.index("reset"), verbs.index("add"))
            add = next(c[1] for c in git_calls if c[1][0] == "add")
            self.assertEqual(set(add[1:]), {"data/laperouse.json", "data/gazetteer.json"})
            msg = next(c[1][2] for c in git_calls if c[1][0] == "commit")
            for trailer in ("Submission-Id: 1", "Publisher-Verdict: 1", "Payload-Sha256: pin-1",
                            "Motus-Run-Id: test-enrich"):
                self.assertIn(trailer, msg)
            AtlasEntryIsComplete.assertPublishedViaPr(self, git_calls)
            rows = _rows(table)
            self.assertEqual([r["place_historical"] for r in rows], names)
            self.assertEqual(table["editorial_gaps"][0]["context_waypoint_seq"], 13)
            self.assertEqual(len(table["ledger"]), 1)
            self.assertEqual(rag.calls, [("boussole-1785", 13)])
            self.assertTrue(any("insert into audit_log" in q for q in db.sql))

    def test_a_database_that_would_refuse_stops_the_run_before_any_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, table = _enrich_repo(Path(tmp)), self._table()
            table["ledger_exists"] = False   # a renumbering with nowhere to ledger it
            before = _tree(repo)
            with _enrich_sandbox(_enrich_db(), table) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                                       run_id="test-enrich-drift")
            self.assertEqual(nodes_run[-1], "refuse")
            self.assertNotIn("write_bundle", nodes_run)
            self.assertEqual(_tree(repo), before)
            self.assertEqual(_git_writes(git_calls), [])
            self.assertIn("database would refuse", " ".join(r.reason for r in result.state.rejections))

    def test_a_projection_failing_after_the_push_is_recorded_not_dropped(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, table = _enrich_repo(Path(tmp)), self._table()
            db = _enrich_db()
            with _enrich_sandbox(db, table, fail_projection=True) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                                       run_id="test-enrich-pending")
            self.assertEqual(nodes_run[-2:], ["update_atlas", "record_published"])
            self.assertEqual(result.state.decision("outcome"), "published-db-pending")
            self.assertTrue(result.state.fact("published"))

    def test_a_payload_changed_after_approval_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, table = _enrich_repo(Path(tmp)), self._table()
            db = _enrich_db()
            db.verdicts = [(1, "editor-in-chief", "approve", "pin-1")]
            db.pin = "pin-2"                    # payload or spans edited since
            before = _tree(repo)
            with _enrich_sandbox(db, table) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1,
                                       run_id="test-enrich-pin")
            self.assertEqual(nodes_run, ["load_approved", "guard_verdict", "refuse"])
            self.assertEqual(_tree(repo), before)
            self.assertIn("changed after its approval", " ".join(r.reason for r in result.state.rejections))

    def test_an_unpinned_legacy_approve_is_refused(self):
        db = _enrich_db()
        db.verdicts = [(1, "editor-in-chief", "approve", None)]
        with tempfile.TemporaryDirectory() as tmp:
            with _enrich_sandbox(db, self._table()) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7",
                                                       repo_root=_enrich_repo(Path(tmp))), 1, run_id="t")
        self.assertIn("re-approve", " ".join(r.reason for r in result.state.rejections))

    def test_a_second_publication_of_the_same_submission_is_refused(self):
        db = _enrich_db()
        db.published = (99,)
        with tempfile.TemporaryDirectory() as tmp:
            with _enrich_sandbox(db, self._table()) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7",
                                                       repo_root=_enrich_repo(Path(tmp))), 1, run_id="t")
        self.assertEqual(nodes_run, ["load_approved", "refuse"])
        self.assertIn("already has a 'publish' row", " ".join(r.reason for r in result.state.rejections))

    def test_an_enrichment_of_a_voyage_postgres_does_not_hold_is_refused(self):
        db = _enrich_db()
        db.voyage_exists = False
        with tempfile.TemporaryDirectory() as tmp:
            with _enrich_sandbox(db, self._table()) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7",
                                                       repo_root=_enrich_repo(Path(tmp))), 1, run_id="t")
        self.assertIn("holds no such voyage", " ".join(r.reason for r in result.state.rejections))

    def test_preview_of_an_unapproved_submission_writes_nothing_and_reports_the_merge(self):
        db = _enrich_db(status="human-review")
        db.verdicts = []
        with tempfile.TemporaryDirectory() as tmp:
            repo, table = _enrich_repo(Path(tmp)), self._table()
            before, rows_before = _tree(repo), copy.deepcopy(table["waypoints"])
            with _enrich_sandbox(db, table) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo,
                                                       dry_run=True, preview=True), 1, run_id="t")
            self.assertEqual(_tree(repo), before)
            self.assertEqual(table["waypoints"], rows_before)
        self.assertEqual(git_calls, [])
        self.assertEqual(rag.calls, [])
        self.assertFalse(result.state.fact("published"))
        merge = result.state.fact("merge")
        self.assertEqual((merge["existing"], merge["total"], merge["inserted"]), (11, 13, [10, 11]))
        self.assertEqual(merge["renumbered"], {"10": 12, "11": 13})

    def test_preview_is_refused_unless_it_is_a_dry_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            with _enrich_sandbox(_enrich_db(status="human-review"), self._table()) as (g, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", preview=True,
                                                       repo_root=_enrich_repo(Path(tmp))), 1, run_id="t")
        self.assertEqual(nodes_run, ["load_approved", "refuse"])

    def test_a_pushed_but_unrecorded_run_is_not_published_again(self):
        db = _enrich_db()
        db.git_log = "abc123def4567890"
        with tempfile.TemporaryDirectory() as tmp:
            repo = _enrich_repo(Path(tmp))
            before = _tree(repo)
            with _enrich_sandbox(db, self._table()) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1, run_id="t")
            self.assertEqual(_tree(repo), before)
        self.assertEqual(nodes_run[-1], "refuse")
        self.assertEqual(_git_writes(git_calls), [])
        self.assertIn("already carries submission #1", " ".join(r.reason for r in result.state.rejections))

    def test_a_voyage_already_out_of_date_order_is_merged_not_crashed(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, table = _enrich_repo(Path(tmp)), self._table()
            path = repo / "data" / "laperouse.json"
            b = _json.loads(path.read_text(encoding="utf-8"))
            b["waypoints"][1]["arrival_date"], b["waypoints"][2]["arrival_date"] = \
                b["waypoints"][2]["arrival_date"], b["waypoints"][1]["arrival_date"]
            path.write_text(_json.dumps(b), encoding="utf-8")
            with _enrich_sandbox(_enrich_db(), table) as (git_calls, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo,
                                                       dry_run=True), 1, run_id="t")
        self.assertEqual(nodes_run[-1], "record_published", result.state.rejections)

    def test_every_note_the_assembly_can_emit_is_declared(self):
        import re as _re
        src = (ROOT / "orchestration" / "motus" / "nodes" / "publisher_assembly.py").read_text()
        emitted = set(_re.findall(r'Note\(\s*"([a-z_]+)"', src))
        self.assertTrue(emitted)
        self.assertLessEqual(emitted, set(A.MERGE_NOTE_NAMES))

    def test_failed_required_checks_merge_nothing_and_leave_the_database_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, table = _enrich_repo(Path(tmp)), self._table()
            rows_before = copy.deepcopy(table["waypoints"])
            db = _enrich_db()
            with _enrich_sandbox(db, table) as (git_calls, nodes_run, rag):
                stub = P._run_gh

                def gh(root, *a, **kw):
                    if a[:2] == ("pr", "checks"):
                        git_calls.append((str(root), ("gh",) + a))
                        raise RuntimeError("gh pr checks failed: jenkins red")
                    return stub(root, *a, **kw)
                P._run_gh = gh
                with self.assertRaises(NodeFailed):
                    P.run_publish(P.PublishConfig(pg={}, carta="0.7", repo_root=repo), 1, run_id="t")
            self.assertFalse(any(c[1][:3] == ("gh", "pr", "merge") for c in git_calls))
            self.assertEqual(table["waypoints"], rows_before)
            self.assertEqual(table["ledger"], [])
            self.assertFalse(any("insert into audit_log" in q for q in db.sql))

    def test_meta_type_must_match_the_submission_type(self):
        payload = _laperouse_enrichment()
        payload["meta"]["type"] = "new-voyage"
        db = _enrich_db()
        db.submission["payload"] = payload
        with tempfile.TemporaryDirectory() as tmp:
            with _enrich_sandbox(db, self._table()) as (g, nodes_run, rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7",
                                                       repo_root=_enrich_repo(Path(tmp))), 1, run_id="t")
        self.assertIn("disagrees", " ".join(r.what for r in result.state.rejections))


class WaitForRequiredChecks(unittest.TestCase):
    """`gh pr checks --required` right after `gh pr create` reports no checks:
    that is "not registered yet", and must be waited out, not taken as a
    failure (the first PR-path publish of #113 stopped exactly there)."""

    def _run(self, answers, limit=600):
        calls, t = [], [0.0]
        real, real_limit = P._run_gh, P.CHECKS_APPEAR_SECONDS

        def gh(root, *a, **kw):
            calls.append(a)
            ans = answers.pop(0) if answers else "ok"
            if ans != "ok":
                raise RuntimeError(f"gh pr checks failed: {ans}")
            return ""
        P._run_gh, P.CHECKS_APPEAR_SECONDS = gh, limit
        try:
            P._wait_for_required_checks(Path("/tmp/x"), "7", sleep=lambda s: t.__setitem__(0, t[0] + s),
                                        clock=lambda: t[0])
        finally:
            P._run_gh, P.CHECKS_APPEAR_SECONDS = real, real_limit
        return calls

    def test_waits_until_the_check_registers(self):
        calls = self._run(["no required checks reported on the 'b' branch"] * 3 + ["ok"])
        self.assertEqual(len(calls), 4)

    def test_a_commit_without_any_check_yet_is_waited_for_too(self):
        # The first seconds after update-branch: not even Vercel has answered.
        calls = self._run(["no checks reported on the 'b' branch", "no required checks reported on the 'b' branch", "ok"])
        self.assertEqual(len(calls), 3)

    def test_every_question_waits_for_the_outcome(self):
        # PR 317: a question that did not watch let the run go on, and the one that did was asked only once.
        for call in self._run(["no required checks reported on the 'b' branch", "ok"]):
            self.assertIn("--watch", call)
            self.assertIn("--required", call)

    def test_a_failed_check_is_a_failure_at_once(self):
        with self.assertRaisesRegex(RuntimeError, "jenkins"):
            self._run(["continuous-integration/jenkins/pr-head\tfail\t0\turl"])

    def test_a_check_that_never_registers_fails(self):
        with self.assertRaises(RuntimeError):
            self._run(["no required checks reported on the 'b' branch"] * 100, limit=60)


class MergeWhenCurrent(unittest.TestCase):
    """main requires up-to-date branches: a PR merged while the Publisher
    waited makes its merge refuse as behind. It must catch up and retry,
    never give up with the publication half done."""

    def _run(self, merge_errors):
        calls = []
        errors = list(merge_errors)
        real, real_wait = P._run_gh, P._wait_for_required_checks

        def gh(root, *a, **kw):
            calls.append(a)
            if a[:2] == ("pr", "merge") and errors:
                err = errors.pop(0)
                if err:
                    raise RuntimeError(f"gh pr merge failed: {err}")
            if a[:2] == ("pr", "update-branch") and getattr(self, "fail_update", False):
                raise RuntimeError("gh pr update-branch failed: merge conflict")
            if a[:2] == ("pr", "view"):
                return f"newhead{len(calls)}"         # each update makes another head
            return ""
        P._run_gh, P._wait_for_required_checks = gh, lambda *a, **kw: None
        try:
            P._merge_when_current(Path("/tmp/x"), "7", "https://x/pull/7", "content")
        finally:
            P._run_gh, P._wait_for_required_checks = real, real_wait
        return calls

    def test_merges_directly_when_current(self):
        calls = self._run([None])
        self.assertEqual([c[:2] for c in calls], [("pr", "merge")])
        self.assertIn("content", calls[0])

    def test_catches_up_and_merges_the_new_head(self):
        calls = self._run(["Pull request is not mergeable: the head branch is not up to date "
                           "with the base branch", None])
        self.assertEqual([c[:2] for c in calls],
                         [("pr", "merge"), ("pr", "update-branch"), ("pr", "view"), ("pr", "merge")])
        self.assertIn("newhead3", calls[-1])

    def test_the_old_head_is_not_taken_for_the_new_one(self):
        t, heads = [0.0], ["old", "old", "new"]
        self.addCleanup(setattr, P, "_run_gh", P._run_gh)
        P._run_gh = lambda *a, **kw: heads.pop(0) if len(heads) > 1 else heads[0]
        later = dict(sleep=lambda s: t.__setitem__(0, t[0] + s), clock=lambda: t[0])
        self.assertEqual(P._head_after_update(Path("/tmp/x"), "7", "old", **later), "new")
        heads[:] = ["old"]                            # it was level with main already
        self.assertEqual(P._head_after_update(Path("/tmp/x"), "7", "old", **later), "old")

    def test_other_merge_errors_are_not_retried(self):
        with self.assertRaises(RuntimeError) as ctx:
            self._run(["merge conflict between base and head"])
        self.assertIn("nothing merged", str(ctx.exception))

    def test_a_conflict_while_catching_up_merges_nothing(self):
        self.fail_update = True
        with self.assertRaises(RuntimeError) as ctx:
            self._run(["head branch is not up to date"])
        self.assertIn("nothing merged into main", str(ctx.exception))
        self.assertIn("could not bring", str(ctx.exception))

    def test_gives_up_after_the_attempt_limit(self):
        with self.assertRaises(RuntimeError):
            self._run(["head branch is not up to date"] * P.MERGE_ATTEMPTS)


class ResumeTheOpenPullRequest(unittest.TestCase):
    """With real git: a run that gave up waiting left its PR open, and the
    next run takes it up again instead of opening another."""

    TRAILERS = ["Submission-Id: 1", "Publisher-Verdict: 9", "Payload-Sha256: abc"]
    REL = "data/x.json"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.repo = base / "clone"
        self._sh(base, "init", "-q", "--bare", "-b", "main", "origin.git")
        self._sh(base, "clone", "-q", str(base / "origin.git"), "clone")
        for k, v in (("user.name", "t"), ("user.email", "t@example.invalid")):
            self._sh(self.repo, "config", k, v)
        self._sh(self.repo, "checkout", "-q", "-B", "main")
        (self.repo / "data").mkdir()
        self._write(self._bundle())
        self._commit("base")
        self._sh(self.repo, "push", "-q", "origin", "main")
        self._sh(self.repo, "checkout", "-q", "--detach", "origin/main")
        self.prs, self.checks, self.calls = [], {}, []
        real = P._run_gh
        self.addCleanup(setattr, P, "_run_gh", real)
        P._run_gh = self._gh

    def _sh(self, cwd, *args):
        import subprocess
        return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True,
                              text=True).stdout.strip()

    def _bundle(self, image=None, run=None, parent=None, title="X"):
        provenance = [{"submission_id": 1, "publish_run_id": run, "commit_parent": parent}] if image else []
        return {"voyage": {"title": title}, "waypoints": [{"seq": 1, "media": image}],
                "provenance": provenance}

    def _write(self, bundle):
        (self.repo / self.REL).write_text(_json.dumps(bundle, indent=1), encoding="utf-8")

    def _commit(self, message):
        self._sh(self.repo, "add", "-A")
        self._sh(self.repo, "commit", "-q", "-m", message)
        return self._sh(self.repo, "rev-parse", "HEAD")

    def _publication(self, run, image="plate.jpg", trailers=None, title="X"):
        self._sh(self.repo, "checkout", "-q", "--detach", "origin/main")
        self._write(self._bundle(image, run, self._sh(self.repo, "rev-parse", "HEAD"), title))
        return self._commit("content: publish\n\n" + "\n".join(trailers or self.TRAILERS))

    def _open_pr(self, number, run, branch=None, fork=False, **kw):
        sha = self._publication(run, **kw)
        branch = branch or f"publish/submission-1-{run}"
        self._sh(self.repo, "push", "-q", "origin", f"{sha}:refs/heads/{branch}")
        self.prs.append({"number": number, "url": f"https://x/pull/{number}", "headRefName": branch,
                         "headRefOid": sha, "isCrossRepository": fork})
        return sha

    def _move_main(self, rel, text):
        self._sh(self.repo, "checkout", "-q", "--detach", "origin/main")
        (self.repo / rel).write_text(text, encoding="utf-8")
        self._commit("something else")
        self._sh(self.repo, "push", "-q", "origin", "HEAD:refs/heads/main")
        self._sh(self.repo, "fetch", "-q", "origin", "main")

    def _gh(self, root, *a, **kw):
        self.calls.append(a)
        if a[:2] == ("pr", "list"):
            return _json.dumps(self.prs)
        if a[:2] == ("pr", "checks") and self.checks.get(a[2]):
            raise RuntimeError(f"gh pr checks failed: jenkins/pr-head\t{self.checks[a[2]]}\t0\turl")
        return ""

    def _find(self, sha):
        found = P._resumable_pr(self.repo, 1, sha, [self.REL], self.TRAILERS)
        self.assertEqual(self._sh(self.repo, "rev-parse", "HEAD"), sha)
        self.assertEqual(self._sh(self.repo, "status", "--porcelain"), "")
        return found

    def test_a_waiting_pr_is_resumed_even_when_main_has_moved(self):
        content = self._open_pr(5, "r1")
        self.checks["5"] = "pending"
        self._move_main("README", "new")
        chosen, leftovers = self._find(self._publication("r2"))
        self.assertEqual((chosen["number"], chosen["content"]), (5, content))
        self.assertEqual(leftovers, [])

    def test_a_pr_already_brought_up_to_date_is_resumed_with_its_content_commit(self):
        content = self._open_pr(5, "r1")
        self._move_main("README", "new")
        self._sh(self.repo, "checkout", "-q", "--detach", content)
        self._sh(self.repo, "merge", "-q", "--no-edit", "origin/main")
        head = self._sh(self.repo, "rev-parse", "HEAD")
        self._sh(self.repo, "push", "-q", "origin", f"{head}:refs/heads/publish/submission-1-r1")
        self.prs[0]["headRefOid"] = head
        chosen, _ = self._find(self._publication("r2"))
        self.assertEqual((chosen["content"], chosen["headRefOid"]), (content, head))

    def test_the_oldest_of_several_is_resumed_and_the_rest_are_leftovers(self):
        for n in (7, 5, 6):
            self._open_pr(n, f"r{n}")
        chosen, leftovers = self._find(self._publication("now"))
        self.assertEqual(chosen["number"], 5)
        self.assertEqual([p["number"] for p in leftovers], [6, 7])

    def test_a_failed_check_is_not_resumed(self):
        self._open_pr(5, "r1")
        for word in ("fail", "cancel"):
            self.checks["5"] = word
            chosen, leftovers = self._find(self._publication("r2"))
            self.assertIsNone(chosen)
            self.assertEqual([p["number"] for p in leftovers], [5])

    def test_another_verdict_or_payload_is_not_resumed(self):
        self._open_pr(5, "r1", trailers=["Submission-Id: 1", "Publisher-Verdict: 8", "Payload-Sha256: abc"])
        self._open_pr(6, "r2", trailers=["Submission-Id: 1", "Publisher-Verdict: 9", "Payload-Sha256: old"])
        self.assertIsNone(self._find(self._publication("r3"))[0])

    def test_different_content_or_an_extra_commit_is_not_resumed(self):
        self._open_pr(5, "r1", image="other.jpg")
        sha = self._open_pr(6, "r2")
        self._sh(self.repo, "checkout", "-q", "--detach", sha)
        (self.repo / "extra").write_text("x", encoding="utf-8")
        extra = self._commit("by hand")
        self._sh(self.repo, "push", "-q", "origin", f"{extra}:refs/heads/publish/submission-1-r2")
        self.prs[1]["headRefOid"] = extra
        self.assertIsNone(self._find(self._publication("r3"))[0])

    def test_a_conflict_with_main_is_not_resumed(self):
        self._open_pr(5, "r1")
        self._move_main(self.REL, _json.dumps(self._bundle(title="Y")))
        self.assertIsNone(self._find(self._publication("r2", title="Y"))[0])

    def test_forks_and_other_submissions_are_never_touched(self):
        self._open_pr(5, "r1", fork=True)
        self._open_pr(6, "r2", branch="publish/submission-11-r2")
        self._open_pr(7, "r3", branch="claude/something")
        self.assertEqual(self._find(self._publication("now")), (None, []))


class ResumeThroughTheGraph(unittest.TestCase):
    """commit_push acts on what _resumable_pr answers."""

    _table = EnrichmentThroughTheGraph._table

    def _publish(self, answer):
        real = P._resumable_pr
        self.addCleanup(setattr, P, "_resumable_pr", real)
        P._resumable_pr = lambda *a, **kw: answer
        with tempfile.TemporaryDirectory() as tmp:
            with _enrich_sandbox(_enrich_db(), self._table()) as (git_calls, _, _rag):
                result = P.run_publish(P.PublishConfig(pg={}, carta="0.7",
                                                       repo_root=_enrich_repo(Path(tmp))), 1, run_id="t")
        self.assertTrue(result.state.fact("published"), result.state.rejections)
        return result, [c[1] for c in git_calls]

    def test_resuming_pushes_nothing_opens_nothing_and_merges_the_open_pr(self):
        pr = {"number": 5, "url": "https://x/pull/5", "headRefName": "publish/submission-1-r1",
              "headRefOid": "head5", "content": "content5"}
        result, calls = self._publish((pr, [{"number": 6}]))
        self.assertFalse([c for c in calls if c[0] == "push" or c[:3] == ("gh", "pr", "create")])
        self.assertIn(("gh", "pr", "merge", "5", "--merge", "--match-head-commit", "head5"), calls)
        self.assertEqual([c for c in calls if c[:3] == ("gh", "pr", "close")], [("gh", "pr", "close", "6")])
        self.assertEqual(result.state.fact("commit_sha"), "content5")

    def test_a_replaced_pr_is_closed_after_the_new_one_is_open(self):
        _, calls = self._publish((None, [{"number": 5}]))
        verbs = [c[1:3] for c in calls if c[0] == "gh"]
        self.assertLess(verbs.index(("pr", "create")), verbs.index(("pr", "close")))
        self.assertLess(verbs.index(("pr", "close")), verbs.index(("pr", "merge")))


if __name__ == "__main__":
    unittest.main()
