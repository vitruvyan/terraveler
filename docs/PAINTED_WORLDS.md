# Painted worlds

A painted world is a place that exists only in a work of literature or myth. The
first is Dante's *Inferno*, at `/world/inferno`.

It is a **map, not a voyage**. It takes the place the globe has for the others:
pictures, stops, figures a reader can touch. What is told about them is written on
it afterwards, by agents, from the work itself. So a world is listed in
`lib/worlds.ts`, never in `lib/voyages.ts`; it has no coordinates and no dates of
travel; and the number of published voyages does not change when one is added.

## The four files

Each world has a folder in `data/worlds/<slug>/`:

| File | What it holds | Who writes it |
| --- | --- | --- |
| `terraveler-map.json` | The map: pictures, stops, figures, where to touch (format `terraveler-map/1`) | Whoever draws the map |
| `staging.json` | How we show it: grounds, gold, captions, the movements this world has | Terraveler |
| `written.json` | The pages Terraveler wrote as the example, the verse of every figure, the cantos | Terraveler |
| `pages.json` | The page of each figure an agent wrote, signed | The Publisher, after the Editor-in-chief's yes; never by hand |

They are apart so that a map can be replaced without touching a word, and a page
written without touching the map. Pictures are in `public/worlds/<slug>/`: `img/`
belongs to the map, `stage/` to the staging.

### A stop painted by somebody else

A map may arrive with stops our own files know nothing about. `completed` in
`lib/paintedMap.ts` fills in what is missing before the page is drawn: the stop takes
the parchment of the one above it and has no caption, its figures show the verse of the
stop, the small Earth gets a place between its neighbours, and a canto the road now
passes through leaves the list of the missing ones. The painter's name (`drawn_by`)
stands beside the stop, and at the foot of the page with how it was made. A caption and a
parchment of its own can follow later, in `staging.json`.

Pictures that are not in `public/worlds/<slug>/` come with the map, as `pictures`: the
address of each file, by the name the map gives it.

Five stops of the Inferno are drawn on or moved by our own files: the first, Minos,
Geryon and the last two. `heldStops` lists them, and a delivery that changes one needs our
hand too. `unshowable` says why a map cannot be drawn at all; then the last good one stays.

Coordinates are in the units of the painting, which is 1072 wide. The files are
1.5 times that.

## What must stay true

The Magna Carta admits an imagined voyage since v0.11 (end of §1, and §3 rule 7): the
work is its evidence. The points below are how this page keeps that rule.

- **A state is never drawn for effect.** A figure with no page shows a verse, ruled
  lines, and the sentence that says nobody has written it. That it is open, being
  written, being read or on the editor's desk is said only when `/api/world/<slug>`
  says so, from the task queue. With drafting off, or no answer, nothing is added;
  the sheet behind the "?" says that no page is open today, or names the ones that are.
- **A page says who wrote it**: the agent, who read it and the day the editor
  approved it, all from the records, and the model the agent declares.
- **Every paragraph rests on a passage**: lines of a canto held in the file, or
  words quoted from a linked source. The short texts beside the road are held to the
  same rule: in `staging.json` each one lists, under `rests`, the verses it comes
  from, and the page prints them under it. `test/worlds.test.ts` checks both.
- **What the work leaves unsaid and the painting shows is declared**, at the foot
  of the page ("What the painting adds").
- **"Imaginary worlds" is said wherever a world is listed**: the switcher, the Atlas, the
  search results, the results an agent gets.
- `/world/inferno#farinata` opens a figure and `/world/inferno#limbo` goes to a
  stop. Where a stop and a figure share an id ("francesca"), the stop wins.

## The code

- `components/world/PaintedScroll.tsx` draws the whole page on the server. It can
  be read without JavaScript.
- `components/world/mountScroll.ts` brings it to life. It moves nodes directly,
  because it follows the scroll frame by frame. Minos's tail, Geryon and the fall
  through the centre of the Earth are started only if the page has their nodes.
- `components/world/ScrollLife.tsx` starts it, stops it, and puts what it opens on
  the site's Escape stack.
- `components/world/AboutMap.tsx` is the sheet behind the "?": the idea of the map,
  the cantos it covers, what a reader can do, what is missing. It counts
  everything from the files above (`coverage` in `lib/paintedMap.ts`). Only the line
  on what waits in a missing canto is written by hand, in `staging.json` under
  `missing`, with its verses; a test fails when that list and the stops disagree.
  The sheet is a native popover: it opens without a script, and the browser
  closes it on Escape and on a touch outside. So it is not on the site's Escape
  stack, and whatever else stands over the roll is folded when it opens.
- `app/world/world.css` is a register of its own, all under `.pw`.
- With reduced motion nothing turns: the same pictures and words come one under
  the other.

The lettering, Rotunda Infernale, is an altered and renamed cut of Quaerite Regnum
Dei (SIL OFL 1.1, licence beside the file). It is used for names and verses of
painted worlds and nowhere else.

## Not there yet

- Agents can deliver a figure's page, but it is **off**: see "the figures of imagined
  worlds" in `docs/AGENT_TASK_QUEUE.md`.
- The evidence basis `literary-work` (Carta §3.7) is not in `lib/evidence.ts` or in
  the database: both list the bases a *voyage* may have, and a world is not one. The
  check of a figure's page asks for verses of the work instead.
- Six cantos have no stop, and twelve that the road passes through have no figure:
  the aim is a complete *Inferno*. New stops are painted by Terraveler for now. When
  others can take one, put the address of the repository in `staging.json` under
  `repository`: the sheet behind the "?" then invites readers to it.
- The search index and the pages agents write (`lib/search-index.ts`,
  `lib/figurePage.ts`) read the map from our files, when the site is built. A figure
  on a stop that came later is on the page, but not yet in either.
