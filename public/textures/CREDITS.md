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
- `moons/2k_moon.webp`: Earth's Moon, resized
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

## Dwarf planets

Global mosaics distributed by the USGS Astrogeology Science Center. Terms were
read on each map's own page in January 2027: access constraints, none; use
constraints, "Please cite authors".

| File | Source mosaic | Credit | Page |
|---|---|---|---|
| `2k_pluto.webp` | `Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit` | New Horizons Team; NASA/Johns Hopkins University Applied Physics Laboratory/Southwest Research Institute/Lunar and Planetary Institute | `https://astrogeology.usgs.gov/search/map/pluto_new_horizons_lorri_mvic_global_mosaic_300m` |
| `2k_ceres.webp` | `Ceres_Dawn_FC_DLR_global_20ppd_Oct2015` | NASA/JPL-Caltech/UCLA/MPS/DLR/IDA | `https://astrogeology.usgs.gov/search/map/ceres_dawn_fc_global_mosaic_400m` |

Both are black-and-white mosaics that we resized and tinted by eye; the tint is
not a calibrated colour. What was never photographed, most of Pluto's south, is
one flat tone.

## Moon maps (`moons/`)

Every moon but Earth's: global mosaics distributed by the USGS Astrogeology
Science Center (`https://planetarymaps.usgs.gov/mosaic/`), built from NASA
images. Terms were read on each map's own page under
`https://astrogeology.usgs.gov/search/map/` in December 2026.

| File | Source mosaic | Terms on its page | Credit |
|---|---|---|---|
| `2k_io.webp` | `Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km` | public domain | NASA/JPL/USGS |
| `2k_europa.webp` | `Europa_Voyager_GalileoSSI_global_mosaic_500m` | access and use constraints: none | NASA/JPL/USGS, T. Becker |
| `2k_ganymede.webp` | `Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m` | public domain | NASA/JPL/USGS |
| `2k_callisto.webp` | `Callisto_Voyager_GalileoSSI_global_mosaic_1km` | public domain | NASA/JPL/USGS |
| `1k_mimas.webp` | `Mimas/Cassini_DLR_Mimas` (`MI_170630_DLR_basemap_degrees`) | no page of its own, see below | NASA/JPL-Caltech/Space Science Institute, DLR |
| `1k_enceladus.webp` | `Enceladus_Cassini_mosaic_global_110m` | public domain, cite authors | NASA/JPL/Space Science Institute, M. Bland (USGS) |
| `1k_tethys.webp` | `Tethys_Cassini_mosaic_global_293m` | public domain, cite authors | NASA/JPL/Space Science Institute; Roatsch, Kersten, Hoffmeister, Wählisch |
| `1k_dione.webp` | `Dione_Cassini_Voyager_mosaic_global_154m` | public domain, cite authors | NASA/JPL/Space Science Institute; Roatsch et al. 2016 |
| `1k_rhea.webp` | `Rhea_Cassini_Voyager_mosaic_global_417m` | public domain, cite authors | NASA/JPL/Space Science Institute; Roatsch, Kersten, Hoffmeister, Wählisch |
| `1k_iapetus.webp` | `Iapetus_Cassini_Voyager_mosaic_global_783m` | public domain, cite authors | NASA/JPL/Space Science Institute; Roatsch 2016 |
| `2k_triton.webp` | `Triton_Voyager2_ClrMosaic_GlobalFill_600m` | public domain, cite authors | NASA/JPL, P. Schenk (Lunar and Planetary Institute) |
| `1k_phobos.webp` | `Phobos_Viking_Mosaic_40ppd_DLRcontrol` | public domain, cite authors | NASA/PDS, P. Stooke; Simonelli et al. 1993 |

Mimas's archive carries no terms. Its date and maker match the June 2017 global
map NASA publishes as PIA17214, credited to NASA/JPL-Caltech/Space Science
Institute, and it is used here as that map.

What was done to them, none of it measured:

- All were resized and turned so that the face toward the planet (longitude 0)
  is in the middle.
- Ground nobody has photographed is one flat tone, never filled in with
  invented terrain: a third of Triton, and under 1% of Europa, Ganymede and
  Callisto.
- Brightness was set by eye. Those of Mimas, Enceladus, Tethys, Dione and Rhea
  show relief on an even grey, so how bright each moon is overall comes from us.
- Europa, Callisto and Phobos are grey in the source and carry a slight warm
  tint. Triton's colours, taken through filters the eye does not have, were
  toned down.

No map is used for Titan, whose ground its haze hides; for Miranda, Ariel,
Umbriel, Titania and Oberon, photographed only in the south; or for Deimos,
which the archive above does not have. They are plain globes.

Where the moons stand is computed from `data/moons.json`, fitted to JPL
Horizons (`https://ssd.jpl.nasa.gov/horizons/`) by
`scripts/fit_moon_elements.py`.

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
