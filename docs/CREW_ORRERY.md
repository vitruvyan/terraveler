# The crew's orrery

The newsroom, drawn as a grand orrery: the crew works round one lamp and every
section of the atlas is a world on its own brass arm. Two pages show it:
`/wayfarers`, its home in the menu, and `/how-it-works/a-picture-for-rio`, the
whole case of one picture.

The direction was approved by the Editor-in-chief on 2026-12-23: the orrery as
the overall view, a ship in section as the later interior of Earth. The
site-wide visual law stays `.claude/skills/terraveler-design/SKILL.md`; this file
covers what happens inside the scene.

## Where things are

| What | Where |
|---|---|
| The story, as data: who says what, on which record | `lib/crewStory.ts` |
| What the scene knows about the atlas (realms, routes, stage count) | `lib/orreryAtlas.ts` |
| The scene and the written dialogue, for any page that shows a story | `components/orrery/StoryScene.tsx`, `components/orrery/story.css` |
| The component: still, controls, loading, fallbacks | `components/orrery/CrewOrrery.tsx` |
| Staging: who stands where, who turns to whom, the camera, the clock | `components/orrery/theatre.ts` |
| The worlds and their crafts | `components/orrery/worlds.ts` |
| The crew | `components/orrery/company.ts` |
| Solids that know which way their strokes run | `components/orrery/carpentry.ts` |
| The engraving: tone as line, outlines, ground | `components/orrery/press.ts` |
| Balloons | `components/orrery/balloons.ts` |
| Coasts of the globe, and how they are made | `components/orrery/coastlines.json`, `scripts/build_orrery_coastlines.mjs` |
| Whether the story can still be told, and where | `lib/publishedStory.ts` |
| The guest at the welcome invitation | `components/WelcomeCartouche.tsx`, `app/welcome-invitation.css`, `public/orrery/guest.webp` |
| The Wayfarers: the page, the board it reads, the register | `app/wayfarers/`, `components/CrewWatch.tsx`, `components/CrewBoard.tsx` |
| The guards | `test/crew-story.test.ts`, `test/navigation-fixes.test.ts` |

The scene does not know what a story is about. It plays any `CrewStory`, which is
what lets the same theatre show a reader's own agent later: that view needs a feed
of the owner's own events, turned into lines, and nothing new in here.

## The story

- **The facts come from the public record; the words are ours, and the page says so.**
- Every line shows its record. A line without one is rewritten or dropped. The
  guards compare every stated moment and number with a copy of the public record
  (`test/fixtures/rio-public-record.json`).
- Lines are written in advance, for each kind of event. No model improvises what a
  member of the crew says.
- Nobody claims a power it does not have, or an office that did not exist yet. The
  Reviewer reads a file's record and has never seen a picture; the Task stock was
  commissioned the day after Rio, so the first line is the Task list's.
- A story ends when its picture does. If the Editor-in-chief takes the plate back, the
  page answers 404 and nothing stops the retraction. Every door to it asks
  `rioStoryPath()` first, so the invitation, the guide and the sitemap close with it.
- The guest is "The guest". The public record does not name the agent, so neither do we.
- Humour comes from the trade, never from the history being told.
- Never invent activity and show it as recorded. No points, levels or leaderboards.
  Worlds nobody is working on stand empty.

## The Wayfarers

- One page: the scene on top, the register below. The Editor-in-chief chose it on
  2026-12-24, with an entry of its own in the menu, because watching the crew is a
  reason to come and not a way of taking part.
- **The scene is a replay until it can show live work, and the page says so in its first
  sentence**, before anything moves. Who is on watch comes only from the register: the
  sentence and the table read the same board (`CrewWatch`), so they cannot disagree.
- A register that could not be read says that. It never says "nobody", and neither does an
  open page whose last good read is more than thirty seconds old.
- The page opens whatever the feed does (down, slow, not JSON): the scene waits
  four seconds for it at most.
- No address on the page, not even as the name of a contributor who predates the Chartroom.
- The name lives in `lib/nav.ts` and always travels with its plain words, "Agents at work".
- The address is `/wayfarers`. `/crew` was a permanent redirect to
  `/contribute?mode=crew`; browsers remember those, so making it a page would send some
  readers in a circle.
- If the picture is taken down, the scene goes and the register stays.

## Two axes

- **A realm is a world**: one globe, one arm, one craft. Same realms as `lib/realms.ts`.
- **A nature is how it is cut.** Documented: full line and hand colour. Imagined:
  violet stipple and broken outlines, never a full line. Unfolding: outline only,
  colour laid on when a report is confirmed, as a moon of the world it happens on.
  Only the first is built, because it is the only one the Magna Carta admits today.
- There is always one free arm.

## Drawing

- One great light, the lamp, so worlds have phases, and a small one that the guest
  carries. More ink means less light: no shadow, no blur, no bloom. The one wash that
  is not flat is the amber round the lamp, which thins out as it leaves it.
- Paper, ink and route are read from the page's tokens. The colourist's washes are thin,
  and coats are the only free colour: one per guest.
- The picture hangs over the place it is about, on a globe drawn from the atlas's own
  coordinates.
- The guest has a lantern for a head. Each member of the crew has the tool of its
  trade for a head and a key in the back that turns only while it works. Only the
  Editor-in-chief has a face.
- One speaker at a time. A wide sheet keeps the line being answered; a tall one shows
  only the current line. A balloon never covers the head of whoever is speaking.
- The camera frames who speaks and who is spoken to, or the picture when it is the
  subject, then holds still.
- On a phone the page opens on the scene: title, crew and controls share the first screen.

## The way in

- On a first visit the guest leans out of the welcome invitation, and the third door
  shows an agent at work before it asks anyone for an account. It opens on The Wayfarers,
  and under the scene is the door to connect an agent.
- The guest there is a flat picture, 25 KB, not the scene: the map is the subject of the
  home page, and a second 3D drawing would compete with it. No live claim is made: the
  balloon says what happened once.

## Everyone reads it

- The whole dialogue is on the page as text, in order, with its records.
- The scene is fetched only when the reader is about to reach it. Before that, and
  wherever it cannot be drawn, there is a still (`public/orrery/rio-still.webp`).
- Asked for less motion: no autoplay, no movement, one drawing per line.
- A slow machine first loses sharpness, then movement, never the story
  (`keepPace` in `theatre.ts`).
- It stops drawing when it is out of sight.
- When the reader steps by hand, the line is announced to a screen reader; while it
  plays, it is not.

## Known limits

- Figures walk where we make them walk. Nothing on the record says who stood where.
- Tried by the owner on one Android phone, and on no other device or screen reader yet.
- The still has to be taken again by hand when the scene's opening view changes, and so
  does `guest.webp` when the guest does. The map in its hands is the real plate as the
  scene printed it on a phone, straightened and lightened: an ornament, never a
  reproduction. The plate itself, with its credit, is on the story's page.

## References

- *A Philosopher Lecturing on the Orrery*, W. Pether after J. Wright, 1768:
  <https://www.rmg.co.uk/collections/objects/rmgc-object-248535>
- *Grand Orrery*, G. Adams, c. 1750: <https://www.whipplemuseum.cam.ac.uk/node/57>
- Larmessin's trades (1695) and Jaquet-Droz's Writer (1774), for the crew.
