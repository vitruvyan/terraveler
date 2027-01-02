# The neutral map

The solar system has a page of its own, `/solar-system`. It is a **map, not a
voyage**: the Sun, the planets, two dwarf planets, twenty moons, the asteroid belt
and the real stars, on any day from 1800 to 2050.

## The rule

**The map is neutral. A voyage lights it up.**

- The neutral map shows what is there. It names no mission, draws no route, marks
  no encounter, and has no opinion about which day matters.
- What was done there belongs to a voyage: the route, the craft, the moment of an
  encounter, the distance of a pass, a speed, a photograph. It is drawn only after
  the reader has chosen that voyage, and it comes from that voyage's data.
- The one thing the neutral map may say about voyages is that they exist. The card
  of a body lists them as doors. Opening one leaves the neutral map.

So a new detail is placed by asking whether it would still be true had nobody ever
gone. Saturn's distance today: yes, neutral. How near somebody passed Enceladus:
no, a voyage's.

## Where things are

| What | Where |
| --- | --- |
| The scene, shared by the map and by every space voyage | `components/SolarSystem3D.tsx` |
| Everything a voyage draws on it | `components/solar/voyage-layer.ts`, from the one optional prop `voyage` |
| The flat map, where there is no WebGL | `components/SolarSystemMap.tsx`, same prop |
| The page | `app/solar-system`, `components/SolarMapExperience.tsx` |
| The date, the card | `components/map/SkyBar.tsx`, `components/map/BodyCard.tsx` |
| The doors | `lib/solar-doors.ts`, worked out from the published voyages: nobody keeps a list |
| Where bodies are | `lib/solar-ephemeris.ts` |
| Sizes, days, years | `lib/solar-bodies.ts` |
| From drawn proportions to true ones | `lib/orrery-truth.ts` |
| The stars | `lib/sky.ts`, `components/solar/sky.ts`, `public/sky/` |

`test/neutral-map.test.ts` fails if the page is given a voyage, if the scene draws a
route or a craft outside the voyage layer, or if a mission is named on the neutral
map.

The address keeps what is on the map: `?date=1969-07-20&at=saturn`. A voyage can be
opened on a day in the same way, `/voyage/<slug>?at=1981-08-26`; a door does so.

## Two sets of places

Under a voyage the planets go round on circles at their mean longitude, because the
voyage's own stages were placed by that law and the route has to meet its planets. A flyby is told on the true places.
On the neutral map, where the day is the reader's, they follow their true ellipses,
tilted as they are. Under a voyage there are no dwarf planets and no belt. Bringing
a voyage onto the true ellipses means giving it its true trajectory first.

## What is true and what is drawn

Said on the map, in its note, and to be kept true:

- **Planets**: JPL's approximate elements, tested against Horizons to within a
  degree from 1800 to 2050. Ceres and Pluto: elements fitted to Horizons by
  `scripts/fit_dwarf_elements.py`.
- **Moons**: circles fitted to Horizons, good to about 11 degrees from 1950 to
  2050 (Mimas from 1977 to 2030). Outside those years only the orbit is drawn, and
  the card says so. A moon is never put where it may not have been.
- **Proportions**: by default distances are compressed and globes swollen. "True
  proportions" puts everything on one scale; what becomes too small to draw is
  marked by a dot of fixed size, which marks a place and claims no size.
- **The belt** is a tinted zone between its two edges, never rocks.
- **Stars**: 5,044 from the Hipparcos catalogue, each at its place, brightness and
  colour. The figures of the constellations are a custom, so they come on request,
  in another ink than the orbits.
- **How a globe is turned** on a given day is not worked out. Its tilt is.

## A flyby

What a voyage lights up in full is a planet flown past: the four of Voyager 2. A
flyby is opened from the **published stage** that tells it, in the Mission Log or on the voyage's
page of text, and closes back onto that stage. The stage's account, its quotation
and its source stay beside it. The neutral map has no way in, except the door that
leads to the voyage.

- **The data** is `data/flybys/<voyage>-<planet>.json`, written by
  `scripts/build_flybys.py` from JPL Horizons: the craft's path and speeds, the true
  place of each moon, the moments of nearest approach. Nobody edits it by hand.
  `lib/flybys.ts` reads it, and fetches it only when a reader opens it.
- **The map** goes to true proportions round that planet, and the planet to its true
  ellipse. The route of the whole voyage is put away and the true path drawn in its
  place (`components/solar/flyby-path.ts`), with a dot every six hours. The craft is
  larger than scale, and the note on the map says so.
- **The clock** runs slower the nearer the craft is: in a second it covers a fifth of
  its distance from the planet, and the whole lasts about a minute. It is a clock of
  its own: the voyage's stays at the stage.
- **The address** is `/voyage/<slug>?at=<day of the stage>&flyby`.

To add one: a line in the script, the file in `lib/flybys.ts`, its distance in
`test/flybys.test.ts`, and a stage marked `is_flyby` whose day is the day of closest
approach. The test compares the two. A probe new to the atlas also goes in
`scripts/fit_moon_elements.py`, for the moons it passed. Where there is no WebGL the
way in is not offered.

**What an outside agent does** is in `docs/FLY_PAST.md`, which the MCP serves as
`get_flyby_guide`: it finds the pass, compares it with the stage and sends a brief of
eight lines with `propose_idea`. It never sends the numbers themselves, so nothing a
stranger wrote is ever drawn as a measured path.

## Later

Pictures taken on the way belong to the stage, with their rights settled first. A
probe that stayed in orbit, as Cassini did, needs a map of its own. There is a
prototype of one, `/prototype/cassini`, with the nine stages that happen round
Saturn: the planet at the centre, the whole path as an engraving, one turn of it
inked, and each meeting ridden from beside the moon, or round the planet where it was
the planet. One stage may tell two meetings (`plume/2008`, `plume/2015`). One is no
meeting but a look back at Earth, and is seen from the craft. What is drawn is
measured: the stretch with the engine on is where the record shows the craft losing
energy. Launch, Venus, Earth and Jupiter belong to the map of the solar system. It answers on previews and dev servers only, until there is a
published voyage for it to belong to. Its data come from `scripts/build_tour.py`, and
its accounts from `lib/cassini-stages.ts`: drafts, each paragraph on named sources.
