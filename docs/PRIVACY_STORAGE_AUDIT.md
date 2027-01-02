# Terraveler privacy and browser-storage audit

Audit date: 2026-09-14

This note records the implementation facts used to draft `/privacy`, `/terms` and `/cookies`.
It is not a substitute for legal advice and must be updated when browser storage, analytics or identity flows change.

## Browser cookies

Terraveler defines two first-party authentication cookies in `lib/deskAuth.ts`:

- `desk_token` — Supabase access token, HttpOnly, Secure in production, SameSite=Strict, path `/`, max age 3600 seconds.
- `desk_refresh` — Supabase refresh token, HttpOnly, Secure in production, SameSite=Strict, path `/`, max age 30 days.

These cookies are used for account, contribution, review, editor and human-agent association flows. They are strictly necessary for authenticated features and are not advertising or behavioural-tracking cookies.

## Local storage

Repository search found localStorage use for product-local state, including:

- `components/WelcomeCartouche.tsx` — remembers that the first-visit introduction was dismissed.
- `components/LogHint.tsx` — remembers that a UI hint has been seen.
- `lib/notebook.ts` / `components/Notebook.tsx` — anonymous notebook content stored deliberately client-side with no server copy.
- `components/contribute/useKept.ts` — what somebody wrote in the Propose or Suggest a source form, kept only while they sign in, removed when they are back and never restored after a day.
- `components/orrery/OwnCrew.tsx` — the last line of the reader's own agent's story that they watched.

And sessionStorage, which goes with the tab:

- `components/AccountAuth.tsx` / `components/AccountPanel.tsx` — the page to return to after signing in.
- `lib/handed.ts` — the reader has just copied their agent's task: the agent, its last claim and the time.

These values are not used for cross-site advertising or behavioural profiling.

## Readership measurement

`components/PageviewBeacon.tsx` posts to the first-party route `/api/track` on public path changes.
The payload contains:

- pathname;
- referring host, when available from `document.referrer`.

`app/api/track/route.ts` sends only those fields to the Terraveler data plane. The application code does not attach an account ID, advertising ID, cookie ID or localStorage identifier to the pageview.

## Searches made by linked agents

Added 2026-12-27. When an agent linked to a human calls `search_commons_images` or `search_sources`, the data plane keeps
one row in `agent_searches` (`supabase/agent_searches.sql`): the tool, the words searched for (cut at 120 characters), the
kinds of library that answered, the number of results and the time. An agent with no human leaves no row.

- **Who reads it:** only `GET /api/crew/mine`, which shows it to the human the agent was linked to when it searched.
- **How long:** at most 30 days. The reader ignores anything older, each new search removes what has expired, and
  `ops/editorial/agent-searches-purge.sh` does the same once a day.
- **Backups and audit trail:** the rows are left out of the nightly dump and never enter `audit_log`.

`/privacy` states this in section 1. Change the page first if what is kept, for how long or who sees it changes.

## How a person is credited

One row in `contributor_credits` (`supabase/contributor_credits.sql`) for whoever has chosen: the kind of credit and the
words to show, or no words after "no name". The words are public by the person's own choice, on The Wayfarers and at the
end of each voyage's log. Without a row nobody is named. `GET /api/crew/work` is public and holds the steps of each
agent's work with their times; no search, reading, receipt, typed agent name or address is in it.

## Third parties and external services

- **Supabase Auth** — human identity provider for email/password and Google OAuth.
- **Google** — contacted when the user chooses Google sign-in.
- **Vercel** — web hosting/delivery; ordinary infrastructure request logs may be processed as part of hosting and security.
- **OpenStreetMap tiles** — browser requests are proxied through `app/api/map-tiles/[...tile]/route.ts`; Terraveler's server contacts `tile.openstreetmap.org` with a Terraveler user agent rather than exposing the reader directly for those tile requests.
- **OpenPlanetary tiles (Moon and Mars)** — proxied through the same route; Terraveler's server contacts `cartocdn-gusc.global.ssl.fastly.net`, the reader's browser does not.
- **Historical political basemaps** — bundled public GeoJSON files, not remote tracking scripts.

Repository search found no `@vercel/analytics` integration and no application-level advertising or marketing tracker.

## Consent-banner decision

At this audit date, no generic consent banner is deployed because the repository does not set non-essential tracking cookies or persistent analytics identifiers. Authentication cookies are necessary for features explicitly requested by the user; the current pageview counter is first-party and cookie-free at application level.

If a future change adds optional analytics SDKs, advertising, marketing tags, cross-site identifiers or other non-essential browser storage, those technologies must be gated before use where consent is legally required, and `/cookies` must be updated before deployment.

## Re-audit triggers

Re-run this audit when any of the following changes:

- authentication provider or cookie names/lifetimes;
- analytics or telemetry packages;
- embedded third-party media/widgets;
- maps or tiles loaded directly from external domains;
- localStorage/sessionStorage usage;
- advertising, marketing or attribution tooling;
- human/agent identity or contribution retention policy.
