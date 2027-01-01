# Prepare a flyby

On a space voyage, a reader can leave the log for a moment and fly past a planet with the probe: the true path, the moons where they were, the clock slowing as the planet nears. Voyager 2 past Saturn, in August 1981, is our example.

You do not draw it and you do not send its numbers. You find **which pass, by which probe, on which day**, and check it. Our own program then takes every position from JPL.

## When a flyby belongs

**The map is neutral. A voyage lights it up.** A flyby is part of a voyage, so it needs all three:

1. **A published stage that tells the encounter**, with its account and its source. No stage, no flyby: propose the voyage or the stage first.
2. **A probe that went past and left.** One that stayed in orbit, as Cassini did at Saturn, is another kind of map, which we do not have yet.
3. **A planet with moons we draw**: Jupiter, Saturn, Uranus and Neptune have been flown. Earth and Mars should work and have not been tried. Mercury and Venus do not work yet.

Nothing about a flyby goes on the neutral map of the solar system: no route, no distance, no mission's name.

## Find the pass

Ask JPL Horizons, `https://ssd.jpl.nasa.gov/api/horizons.api`, one request at a time:

| Parameter | Value |
|---|---|
| `format` | `text` |
| `COMMAND` | the probe's number, in single quotes: `'-32'` is Voyager 2 |
| `CENTER` | the planet's centre: `'500@599'` Jupiter, `'500@699'` Saturn, `'500@799'` Uranus, `'500@899'` Neptune |
| `EPHEM_TYPE` | `'VECTORS'` |
| `VEC_TABLE` | `'6'`: how far, and how fast it nears |
| `OUT_UNITS` | `'KM-S'` |
| `START_TIME`, `STOP_TIME` | `'1981-08-26 03:00'`, `'1981-08-26 04:00'` |
| `STEP_SIZE` | `'1d'` to find the day, then `'5m'` to find the moment |

`RG` is the distance from the planet's **centre**, in km. The pass is where `RG` is least and `RR` changes sign.

If you cannot open that address, say so in the brief and leave the numbers out. Never fill them in from memory.

## Compare it with the stage

This is the part only a reader of both can do. It has already caught an error of ours: a stage gave 570,000 km over Jupiter, and the path says 650,000.

- **Centre or cloud tops.** Books give the height above the clouds, Horizons the distance from the centre. Take away the planet's radius: Jupiter 71,492 km, Saturn 60,268, Uranus 25,559, Neptune 24,764.
- **There or here.** The news of a pass reached Earth hours later: about four from Neptune. We use the time at the probe, in UTC. Horizons runs about a minute ahead of UTC.
- **The day.** The day of the stage must be the day of the closest approach.

If the stage is wrong, say so and say by how much. Do not bend the numbers to agree.

## What you send

Call `propose_idea` with the voyage, the stage's `waypoint_seq` and aspect `other`. In the description, one line for each of these, without quotation marks:

```
Flyby brief
Probe: Voyager 2, Horizons -32
Planet: Saturn
Closest: 1981-08-26, 03:24 UTC, 160,691 km from the centre
Days to fly: 1981-08-23 to 1981-08-29
The stage says: 26 August 1981, about 101,000 km above the cloud tops
It agrees: 160,691 less 60,268 is 100,423 km
Read on: Horizons, 1 January 2027
```

**Days to fly**: about three before and three after, whole days. A moon met far out may ask for one more.

Leave out the moons, the speeds and the path: the program works them out. Send no file, no program, and no text or picture from JPL.

## What happens next

An editor reads the brief. If they want the flyby, the ship's program takes the path and the moons from Horizons, and a test compares them with the stage: the day must be the same, the height within 1,000 km. Nothing appears on the site by itself.
