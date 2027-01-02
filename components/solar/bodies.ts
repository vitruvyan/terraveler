/**
 * The things the 3D orrery is made of: Sun, planets, Saturn's ring, orbits,
 * the asteroid belt and the probe. The stars are in components/solar/sky.ts. Each builder returns plain three.js objects; the
 * scene, the clock and the camera belong to components/SolarSystem3D.tsx.
 *
 * The Sun is drawn, not bloomed. It used to be a flat colour pushed past white
 * and handed to a full-screen bloom pass, which erased its own disc, washed out
 * whatever stood near it and painted over the starfield. Here the disc keeps
 * its edge and its surface, and the corona is a separate, measured fall-off.
 */
import * as THREE from "three";
import { planetPole } from "@/lib/planet-ephemeris";
import type { BodyName } from "@/lib/solar-ephemeris";

/** Ecliptic axes to the scene's: the ecliptic lies flat and its north is up. */
export function eclipticToWorld([x, y, z]: readonly number[], out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(x, z, -y);
}

/** Rim colours, only for the worlds whose air is what you see from outside. */
const AIR: Partial<Record<BodyName, number>> = {
  venus: 0xf0d9a4,
  earth: 0x7fb8ff,
  uranus: 0xb4ecf2,
  neptune: 0xa9d0f5,
};

// --- Sun ----------------------------------------------------------------------

export interface Sun {
  group: THREE.Group;
  setMap(tex: THREE.Texture): void;
  update(seconds: number, camera: THREE.Camera): void;
}

const CORONA_REACH = 3.6; // in Sun radii

export function buildSun(radius: number): Sun {
  const group = new THREE.Group();

  // One warm pixel until the real map arrives.
  const blank = new THREE.DataTexture(new Uint8Array([255, 176, 74, 255]), 1, 1);
  blank.colorSpace = THREE.SRGBColorSpace;
  blank.needsUpdate = true;

  const surface = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: blank }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vToEye;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vToEye = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vToEye;
      void main() {
        // Two copies of the surface sliding past each other: it simmers
        // without ever visibly repeating.
        vec2 stir = 0.006 * vec2(sin(vUv.y * 38.0 + uTime * 0.5), cos(vUv.x * 44.0 - uTime * 0.4));
        vec3 a = texture2D(uMap, vUv + stir).rgb;
        vec3 b = texture2D(uMap, vUv - stir * 1.7 + vec2(0.0, 0.004 * sin(uTime * 0.2))).rgb;
        vec3 grain = mix(a, b, 0.5);
        // Limb darkening: the real reason the Sun reads as a sphere.
        float mu = clamp(dot(normalize(vNormalView), normalize(vToEye)), 0.0, 1.0);
        vec3 tint = mix(vec3(0.86, 0.36, 0.10), vec3(1.10, 1.02, 0.92), pow(mu, 0.6));
        gl_FragColor = vec4(pow(grain, vec3(1.15)) * tint + vec3(0.06, 0.035, 0.01) * mu, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const globe = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), surface);
  group.add(globe);

  const side = radius * CORONA_REACH * 2;
  const coronaMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uReach: { value: CORONA_REACH } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uReach;
      varying vec2 vP;
      void main() {
        float d = length(vP) * uReach; // 1.0 is the edge of the disc
        float a = atan(vP.y, vP.x);
        float streamers = 0.86
          + 0.09 * sin(a * 5.0 + uTime * 0.05)
          + 0.05 * sin(a * 11.0 - uTime * 0.08);
        float out1 = max(0.0, d - 1.0);
        float glow = 0.62 * exp(-out1 * 5.5) + 0.20 * exp(-out1 * 1.7) * streamers;
        glow *= 1.0 - smoothstep(uReach * 0.55, uReach, d); // never a visible square
        vec3 warm = mix(vec3(1.0, 0.50, 0.17), vec3(1.0, 0.80, 0.48), exp(-out1 * 3.0));
        gl_FragColor = vec4(warm * glow, 1.0);
      }`,
  });
  const corona = new THREE.Mesh(new THREE.PlaneGeometry(side, side), coronaMat);
  group.add(corona);

  return {
    group,
    setMap(tex) {
      tex.wrapS = THREE.RepeatWrapping;
      surface.uniforms.uMap.value = tex;
      blank.dispose();
    },
    update(seconds, camera) {
      surface.uniforms.uTime.value = seconds;
      coronaMat.uniforms.uTime.value = seconds;
      globe.rotation.y = seconds * 0.02;
      corona.lookAt(camera.position);
    },
  };
}

// --- planets ------------------------------------------------------------------

export interface PlanetModel {
  /** Placed on the orbit and scaled; never rotated. */
  pivot: THREE.Group;
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshLambertMaterial>;
  /** Saturn only. */
  ring: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial> | null;
  /** Earth only. */
  earth: EarthExtras | null;
}

export interface EarthExtras {
  /** Hidden until its map arrives. */
  clouds: THREE.Mesh<THREE.SphereGeometry, THREE.MeshLambertMaterial>;
  setNight(tex: THREE.Texture): void;
  night: { value: THREE.Texture };
}

export function buildPlanet(key: BodyName, radius: number, color: string): PlanetModel {
  const pivot = new THREE.Group();
  const axis = new THREE.Group();
  // The true direction, not only the true angle: a planet's moons and rings
  // share its equator, and they are placed where they really are.
  axis.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), eclipticToWorld(planetPole(key)));
  pivot.add(axis);

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 96, 64),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(color) })
  );
  axis.add(mesh);

  const air = AIR[key];
  if (air !== undefined) pivot.add(buildAir(radius * 1.045, air));

  let ring: PlanetModel["ring"] = null;
  if (key === "saturn") {
    ring = buildSaturnRing(radius);
    axis.add(ring);
  }
  let earth: EarthExtras | null = null;
  if (key === "earth") {
    earth = buildEarthExtras(radius, mesh.material);
    axis.add(earth.clouds);
  }
  return { pivot, mesh, ring, earth };
}

/** Clouds on their own shell, and city lights that show only where it is night. */
function buildEarthExtras(radius: number, ground: THREE.MeshLambertMaterial): EarthExtras {
  const dark = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  dark.needsUpdate = true;
  const night = { value: dark as THREE.Texture };
  ground.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vGlobeUv;\nvarying float vSunlit;")
      .replace(
        "#include <fog_vertex>",
        `#include <fog_vertex>
        vGlobeUv = uv;
        // The Sun is at the world's origin.
        vSunlit = dot(normalize(mat3(modelMatrix) * normal), normalize(-(modelMatrix * vec4(position, 1.0)).xyz));`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D uNight;\nvarying vec2 vGlobeUv;\nvarying float vSunlit;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += texture2D(uNight, vGlobeUv).rgb * 1.6 * (1.0 - smoothstep(-0.18, 0.06, vSunlit));`
      );
  };
  const clouds = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 1.012, 96, 64),
    new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, depthWrite: false })
  );
  clouds.visible = false;
  return {
    clouds,
    night,
    setNight(tex) {
      night.value.dispose();
      night.value = tex;
    },
  };
}

/** A thin bright rim on the day side. The Sun is at the world's origin, unless
 *  the scene moves the `uSun` of the material. */
export function buildAir(radius: number, color: number): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(color) }, uSun: { value: new THREE.Vector3() } },
    vertexShader: /* glsl */ `
      uniform vec3 uSun;
      varying vec3 vN;
      varying vec3 vSun;
      varying vec3 vToEye;
      void main() {
        // Never through world space: at true proportions the globe is smaller
        // than the last digit of its own distance from the Sun.
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vToEye = -mv.xyz;
        vSun = (viewMatrix * vec4(uSun, 1.0)).xyz - mv.xyz;
        vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec3 vN;
      varying vec3 vSun;
      varying vec3 vToEye;
      void main() {
        vec3 n = normalize(vN);
        float mu = clamp(dot(n, normalize(vToEye)), 0.0, 1.0);
        // Strongest at the planet's own edge, gone by the edge of the shell.
        float rim = pow(1.0 - mu, 2.2) * smoothstep(0.0, 0.32, mu);
        float day = smoothstep(-0.25, 0.6, dot(n, normalize(vSun)));
        gl_FragColor = vec4(uColor * rim * day * 0.75, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), mat);
}

function buildSaturnRing(radius: number): THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial> {
  const inner = radius * 1.24;
  const outer = radius * 2.3;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: null },
      uReady: { value: 0 },
      uInner: { value: inner },
      uOuter: { value: outer },
      uPlanet: { value: new THREE.Vector3() },
      uPlanetRadius: { value: radius },
    },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      varying vec3 vFromPlanet;
      void main() {
        vP = position.xy;
        vFromPlanet = mat3(modelMatrix) * position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uReady, uInner, uOuter, uPlanetRadius;
      uniform vec3 uPlanet;
      varying vec2 vP;
      varying vec3 vFromPlanet;
      void main() {
        float u = clamp((length(vP) - uInner) / (uOuter - uInner), 0.0, 1.0);
        vec4 ice = mix(vec4(0.62, 0.52, 0.38, 0.55), texture2D(uMap, vec2(u, 0.5)), uReady);
        // Saturn's own shadow, cast across the far side of its rings.
        vec3 ray = normalize(-(uPlanet + vFromPlanet));
        vec3 toPlanet = -vFromPlanet;
        float along = dot(toPlanet, ray);
        float miss = length(toPlanet - ray * along);
        float shade = along > 0.0 ? smoothstep(uPlanetRadius * 0.96, uPlanetRadius * 1.04, miss) : 1.0;
        gl_FragColor = vec4(ice.rgb * vec3(1.35, 1.22, 1.02) * mix(0.10, 1.0, shade), ice.a);
        #include <colorspace_fragment>
      }`,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 160, 1), mat);
  ring.rotation.x = -Math.PI / 2;
  return ring;
}

// --- orbits -------------------------------------------------------------------

export interface Orbit {
  line: THREE.Line<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Lay the line through these ORBIT_STEPS + 1 points, in the order the body
   *  goes through them and closed on the first. */
  shape(points: THREE.Vector3[]): void;
  /** Where the planet is now, and how wide it is drawn: the orbit is brightest
   *  just behind it, and breaks off before it would run the planet through.
   *  `fade` takes the whole line down to nothing. */
  setHead(at: THREE.Vector3, drawnRadius: number, fade?: number): void;
}

const TURN = Math.PI * 2;
export const ORBIT_STEPS = 256;

export function buildOrbit(color: string, rest: THREE.Color): Orbit {
  const pos = new THREE.BufferAttribute(new Float32Array((ORBIT_STEPS + 1) * 3), 3);
  const angle = new THREE.BufferAttribute(new Float32Array(ORBIT_STEPS + 1), 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", pos);
  geo.setAttribute("aAngle", angle);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uHead: { value: 0 },
      uGap: { value: 0 },
      uFade: { value: 1 },
      uRest: { value: rest },
      uTrail: { value: new THREE.Color(color) },
    },
    vertexShader: /* glsl */ `
      attribute float aAngle;
      varying float vAngle;
      void main() {
        vAngle = aAngle;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uHead, uGap, uFade;
      uniform vec3 uRest, uTrail;
      varying float vAngle;
      void main() {
        float behind = mod(uHead - vAngle, ${TURN.toFixed(8)}) / ${TURN.toFixed(8)};
        float trail = pow(1.0 - behind, 5.0);
        float away = min(behind, 1.0 - behind);
        float clear = smoothstep(uGap, uGap * 1.9 + 0.0001, away);
        gl_FragColor = vec4(mix(uRest, uTrail, trail), (0.20 + 0.65 * trail) * clear * uFade);
        #include <colorspace_fragment>
      }`,
  });
  const longitude = (x: number, z: number) => Math.atan2(-z, x);
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false; // its bounds would be those of the first shape
  return {
    line,
    shape(points) {
      let last = longitude(points[0].x, points[0].z);
      points.forEach((p, i) => {
        pos.setXYZ(i, p.x, p.y, p.z);
        // Counted on from the point before, never starting again at the half turn.
        const turn = longitude(p.x, p.z) - last;
        last += turn - TURN * Math.round(turn / TURN);
        angle.setX(i, last);
      });
      pos.needsUpdate = angle.needsUpdate = true;
    },
    setHead(at, drawnRadius, fade = 1) {
      mat.uniforms.uGap.value = (drawnRadius * 1.15) / (Math.max(1e-9, at.length()) * TURN);
      mat.uniforms.uHead.value = longitude(at.x, at.z);
      mat.uniforms.uFade.value = fade;
    },
  };
}

// --- the asteroid belt --------------------------------------------------------

export interface Belt {
  mesh: THREE.Mesh;
  /** Its two edges, in world units. */
  reach(inner: number, outer: number): void;
}

/**
 * The belt as a tint on the chart and not as rocks. There are over a million of
 * them, and between one and the next lie about a million kilometres: a belt of
 * boulders would be the one untrue thing in the scene.
 */
export function buildBelt(color: THREE.Color): Belt {
  const STEPS = 180;
  const turn: number[] = [];
  const index: number[] = [];
  for (let s = 0; s <= STEPS; s++) {
    const a = (s / STEPS) * TURN;
    turn.push(Math.cos(a), Math.sin(a), 0, Math.cos(a), Math.sin(a), 1);
    if (s < STEPS) index.push(s * 2, s * 2 + 1, s * 2 + 2, s * 2 + 1, s * 2 + 3, s * 2 + 2);
  }
  const geo = new THREE.BufferGeometry();
  // Direction from the Sun, and which edge: the shader gives the distance.
  geo.setAttribute("position", new THREE.Float32BufferAttribute(turn, 3));
  geo.setIndex(index);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uInner: { value: 1 }, uOuter: { value: 2 }, uColor: { value: color } },
    vertexShader: /* glsl */ `
      uniform float uInner, uOuter;
      varying float vAcross;
      void main() {
        vAcross = position.z;
        float r = mix(uInner, uOuter, position.z);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x * r, 0.0, position.y * r, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAcross;
      void main() {
        float body = smoothstep(0.0, 0.35, vAcross) * (1.0 - smoothstep(0.65, 1.0, vAcross));
        gl_FragColor = vec4(uColor, 0.13 * body);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return {
    mesh,
    reach(inner, outer) {
      mat.uniforms.uInner.value = inner;
      mat.uniforms.uOuter.value = outer;
    },
  };
}

// --- pins ---------------------------------------------------------------------

export interface Pins {
  points: THREE.Points;
  /** From the camera; `alpha` 0 leaves it out. */
  set(i: number, from: THREE.Vector3, alpha: number): void;
}

/** A dot of fixed size on a thing too small to see. It marks the place and says
 *  nothing of the size, which is the whole point of the true scale. */
export function buildPins(pins: { color: THREE.ColorRepresentation; px: number }[], pixelRatio: number): Pins {
  const at = new THREE.BufferAttribute(new Float32Array(pins.length * 3), 3);
  const alpha = new THREE.BufferAttribute(new Float32Array(pins.length), 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", at);
  geo.setAttribute("aAlpha", alpha);
  geo.setAttribute("aColor", new THREE.Float32BufferAttribute(pins.flatMap((p) => new THREE.Color(p.color).toArray()), 3));
  geo.setAttribute("aSize", new THREE.Float32BufferAttribute(pins.map((p) => p.px * pixelRatio), 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aAlpha, aSize;
      attribute vec3 aColor;
      varying vec4 vInk;
      void main() {
        vInk = vec4(aColor, aAlpha);
        gl_PointSize = aSize;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 vInk;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vInk.rgb, vInk.a * (1.0 - smoothstep(0.7, 1.0, d)));
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return {
    points,
    set(i, from, a) {
      at.setXYZ(i, from.x, from.y, from.z);
      alpha.setX(i, a);
      at.needsUpdate = alpha.needsUpdate = true;
    },
  };
}

/** A plain circle flat on the ecliptic: the heliopause, a rendezvous mark. */
export function buildCircle(
  radius: number,
  material: THREE.LineBasicMaterial,
  SEG = radius > 50 ? 256 : 72
): THREE.Line {
  const pts: THREE.Vector3[] = [];
  for (let s = 0; s <= SEG; s++) {
    const a = (s / SEG) * TURN;
    pts.push(new THREE.Vector3(radius * Math.cos(a), 0, radius * Math.sin(a)));
  }
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), material);
  line.computeLineDistances();
  return line;
}

// --- the probe ----------------------------------------------------------------

/**
 * Voyager, reduced to what makes it recognisable: the big white dish, the
 * ten-sided bus behind it, the long magnetometer boom and the two short arms.
 * The dish looks down local +Z, so `lookAt(Earth)` aims it where the real one
 * has pointed for the whole mission.
 */
export function buildProbe(): THREE.Group {
  const craft = new THREE.Group();
  const white = new THREE.MeshLambertMaterial({
    color: 0xf4f1ea,
    emissive: 0x6d7480,
    side: THREE.DoubleSide,
  });
  const metal = new THREE.MeshLambertMaterial({ color: 0xb9a26a, emissive: 0x4a3f26 });
  const thin = new THREE.MeshLambertMaterial({ color: 0xc8d0dc, emissive: 0x59616e });

  const bowl: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const r = i / 10;
    bowl.push(new THREE.Vector2(Math.max(0.001, r), r * r * 0.34));
  }
  const dish = new THREE.Mesh(new THREE.LatheGeometry(bowl, 36), white);
  dish.rotation.x = Math.PI / 2;
  craft.add(dish);

  const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.5, 8), metal);
  feed.rotation.x = Math.PI / 2;
  feed.position.z = 0.42;
  craft.add(feed);

  const bus = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.34, 10), metal);
  bus.rotation.x = Math.PI / 2;
  bus.position.z = -0.24;
  craft.add(bus);

  const boom = (length: number, thickness: number, turn: number, tip: number) => {
    const arm = new THREE.Group();
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(thickness, thickness, length, 6), thin);
    rod.position.y = length / 2;
    arm.add(rod);
    if (tip > 0) {
      const end = new THREE.Mesh(new THREE.BoxGeometry(tip, tip * 1.5, tip), metal);
      end.position.y = length;
      arm.add(end);
    }
    arm.position.z = -0.24;
    arm.rotation.z = turn;
    craft.add(arm);
  };
  boom(3.6, 0.025, THREE.MathUtils.degToRad(68), 0); // magnetometer
  boom(1.5, 0.04, THREE.MathUtils.degToRad(-98), 0.26); // science platform
  boom(1.4, 0.05, THREE.MathUtils.degToRad(82 + 90), 0.2); // generators
  return craft;
}
