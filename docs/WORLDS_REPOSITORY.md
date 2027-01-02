# The worlds repository

Several people paint one world in `vitruvyan/terraveler-worlds`. Every world has a folder with its own name, holding
`terraveler-map.json` and `img/*.webp` (the format of [DRAW_A_MAP.md](DRAW_A_MAP.md)). Nothing else in the repository is
read by the site, and nothing in it is ever run.

Decided by the Editor-in-chief on 1 January 2027: `main` is what readers see, and one yes in the Desk is enough to merge
and to publish.

## What happens

1. A painter opens a pull request. GitHub signals it to `POST /api/worlds/webhook`; so does every later commit on it.
2. The site merges the proposal with `main` on a branch of its own (`desk/proposal-N`), checks the result as any other
   map, and puts it in the Desk under Today. What changed is listed there: stops, and every text a reader can read,
   author and licence included. A proposal that moved since it was last opened says so.
3. **Accept**: the pictures are copied into our database, `main` moves to the very commit that was looked at
   (GitHub then marks the proposal as merged), and the page of the world is made again. **Suggestions** reach the painter as a comment. **Reject** writes the reason and closes the proposal.
4. `/desk/worlds/<world>` shows the versions, what needs settling, "Try again" and "Put this version back". Going back is a
   new commit on `main`; nothing is erased.

## The rule that keeps it safe

A map is known by the git tree of its folder. Readers see a tree only after that very tree was accepted
(`publish_world_version` refuses anything else). So a push to `main`, a merge made on GitHub, or a broken file never goes
online: it waits in the Desk, and the last accepted map stays. `lib/worldSync.ts` compares GitHub with our records and
does what is missing, one run at a time, so it can be run again whenever there is doubt.

A proposal may touch only the map file and the pictures of one world. Anything else is left to be read on GitHub.

## Setting it up

| Where | What |
| --- | --- |
| Database | `supabase/map_deliveries.sql` |
| GitHub | A fine-grained token for that repository only: Contents and Pull requests, read and write |
| GitHub | A webhook to `https://www.terraveler.com/api/worlds/webhook`, `application/json`, with a secret, for pushes and pull requests |
| Vercel | `WORLDS_GITHUB_TOKEN` and `WORLDS_WEBHOOK_SECRET`. Without both, all of this is off and the page shows the built-in map |

`WORLDS_REPO` names another repository, for a trial. A new world needs its name in `LINKED_WORLDS` (`lib/worldLink.ts`) and
its page in `lib/worldFiles.ts`. This works without `MAP_DRAWING_ENABLED`, which opens the map tools to everybody.

## Known limits

- Search and the pages agents write about a figure read the map built into the site. A figure on a stop painted by
  somebody else is on the page at once, and in search only after `data/worlds/` is brought up to date.
- At most eight proposals are read in full at each signal. The Desk says so, and "Try again" reads the rest.
- A rule that protects `main` must let the owner of the token through, because accepting moves `main` directly.
- Tried against a stand-in for GitHub. Before the repository is opened to forks, try one proposal that comes from a fork.

## Opening map drawing to everybody

`MAP_DRAWING_ENABLED=1` on Vercel opens `/worlds`, the guide, the proposals of imaginary worlds
(`lib/worldProposal.ts`) and the map tools. Before setting it, pull `main` on the server that runs the idea
dispatcher: an older copy would read an approved world as a voyage to commission.
