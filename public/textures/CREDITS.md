# Texture & rendering credits

## Textures (this directory)

Planet and Sun maps and the Saturn ring alpha map, from Solar System Scope
(`https://www.solarsystemscope.com/textures/`).

Used as downloaded:

- `2k_sun.jpg`
- `2k_mercury.jpg`
- `2k_earth_daymap.jpg`
- `2k_mars.jpg`
- `2k_jupiter.jpg`
- `2k_saturn.jpg`
- `2k_uranus.jpg`

Resized and re-encoded as WebP from the largest map offered:

- `2k_venus_atmosphere.webp` (cloud tops, which is what can be seen of Venus;
  the radar map of its surface used before cannot be seen from space)
- `4k_mercury.webp`, `4k_earth_daymap.webp`, `4k_mars.webp`,
  `4k_jupiter.webp`, `4k_saturn.webp`: fetched only when that planet stands
  large in the frame
- `4k_earth_nightmap.webp`, `4k_earth_clouds.webp`: the same. The city lights
  are modern, not those of 1977.
- `4k_saturn_ring_alpha.png`: one band of the original, which is the same
  along its whole height

Changed in colour:

- `2k_neptune_recoloured.webp`: the source map follows the contrast-enhanced
  Voyager 2 images, whose deep blue was long taken for the real colour. Irwin
  et al. (2024), "Modelling the seasonal cycle of Uranus's colour and
  magnitude, and comparison with Neptune", MNRAS 527, 11521, found the two
  planets close in colour, Neptune slightly the bluer. The map's mean colour
  was moved accordingly by eye; it is not a calibrated value.

License: **CC BY 4.0** — Solar System Scope (`www.solarsystemscope.com`),
attribution required: "Textures by Solar System Scope
(www.solarsystemscope.com), CC BY 4.0."

## Rendering approach

The three.js scene in `components/SolarSystem3D.tsx` was first adapted from
**N3rson/Solar-System-3D** (MIT license), re-typed into this React/TypeScript
codebase. The Sun, corona, atmospheres, Saturn's ring, orbits and probe
(`components/solar/bodies.ts`), the graduated circle
(`components/solar/degree-circle.ts`) and the camera (`lib/orrery-camera.ts`) have
since been redrawn for this app; its bloom and outline passes are no longer
used. The scene is built around this app's own time/motion data (`t`, the probe's
AU-plane position from `lib/voyage-motion.ts`, and the planet ephemeris in
`lib/planet-ephemeris.ts`) rather than the original project's static demo
scene.

## Imagery elsewhere in this app

The flyby photographs shown in the Mission Log / Imagery lens
(`data/voyager2.json`) are NASA/JPL public domain (U.S. government work), not
part of this texture set — see each waypoint's `media[].credit` /
`source_url` for its individual citation.
