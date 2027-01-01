/**
 * The sky behind the solar map: the real one. Every star stands where the
 * Hipparcos satellite measured it, as bright and as blue or red as it is, and
 * the constellations can be drawn between them.
 *
 * A star is so far off that the whole map moves nothing against it, so the sky
 * travels with the camera and has one distance only.
 */
import * as THREE from "three";
import { eclipticToWorld } from "@/components/solar/bodies";
import { equatorialToEcliptic } from "@/lib/planet-ephemeris";
import { readStars, type Figures } from "@/lib/sky";

const FAR = 2500;
const SKY = "/sky/";

/** B-V to a colour a screen can show: the true tints, a little deepened. */
function tintOf(colour: number): THREE.Color {
  const stops: [number, number][] = [
    [-0.3, 0xa6c4ff],
    [0.3, 0xf2f5ff],
    [0.7, 0xfff1dc],
    [1.6, 0xffc58a],
  ];
  let i = 1;
  while (i < stops.length - 1 && colour > stops[i][0]) i++;
  const [[a, from], [b, to]] = [stops[i - 1], stops[i]];
  return new THREE.Color(from).lerp(new THREE.Color(to), Math.min(1, Math.max(0, (colour - a) / (b - a))));
}

/** Both the stars and the lines between them lie on the far plane, so that
 *  everything else stands before them. */
const ON_FAR_PLANE = /* glsl */ `
  vec4 at = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = at.xyww;`;

export interface SkyName {
  text: string;
  /** From the camera, in world units. */
  from: THREE.Vector3;
  rank: number;
}

export interface Sky {
  group: THREE.Group;
  /** Fetches the figures the first time they are asked for. */
  showFigures(on: boolean): void;
  /** Empty until the figures have come. */
  names: SkyName[];
  dispose(): void;
}

export function buildSky(opts: { pixelRatio: number; line: THREE.Color; onChange: () => void }): Sky {
  const group = new THREE.Group();
  let disposed = false;

  const geo = new THREE.BufferGeometry();
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      varying vec3 vColor;
      void main() {
        vColor = aColor;
        gl_PointSize = aSize;
        ${ON_FAR_PLANE}
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vColor, 1.0 - smoothstep(0.45, 1.0, d));
        #include <colorspace_fragment>
      }`,
  });
  // A sky that does not arrive is a black one, and the map goes on without it.
  const quietly = () => {};
  fetch(`${SKY}stars.bin`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((packed) => {
      if (disposed) return;
      const stars = readStars(packed);
      const pos = new Float32Array(stars.length * 3);
      const col = new Float32Array(stars.length * 3);
      const size = new Float32Array(stars.length);
      const v = new THREE.Vector3();
      stars.forEach((star, i) => {
        eclipticToWorld(star.at, v).multiplyScalar(FAR).toArray(pos, i * 3);
        // The eye's own law, flattened: a screen has not the range of the sky.
        const light = Math.min(1, 0.1 + 0.9 * 10 ** (-0.17 * (star.magnitude - 1)));
        tintOf(star.colour).multiplyScalar(light).toArray(col, i * 3);
        size[i] = (1.3 + 3.4 * 10 ** (-0.15 * (star.magnitude + 1))) * opts.pixelRatio;
      });
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
      geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      points.renderOrder = -1;
      group.add(points);
      opts.onChange();
    })
    .catch(quietly);

  let figures: THREE.LineSegments | null = null;
  let asked = false;
  let wanted = false;
  const sky: Sky = {
    group,
    names: [],
    showFigures(on) {
      wanted = on;
      if (figures) figures.visible = on;
      if (!on || asked) return;
      asked = true;
      fetch(`${SKY}constellations.json`)
        .then((r) => (r.ok ? (r.json() as Promise<Figures>) : Promise.reject(new Error(String(r.status)))))
        .then(({ lines, names }) => {
          if (disposed) return;
          const place = (ra: number, dec: number) => eclipticToWorld(equatorialToEcliptic(ra, dec)).multiplyScalar(FAR);
          const ends = lines.flatMap((run) => run.slice(1).flatMap((p, i) => [place(...run[i]), place(...p)]));
          figures = new THREE.LineSegments(
            new THREE.BufferGeometry().setFromPoints(ends),
            new THREE.ShaderMaterial({
              transparent: true,
              depthWrite: false,
              uniforms: { uColor: { value: opts.line } },
              vertexShader: `void main() { ${ON_FAR_PLANE} }`,
              fragmentShader: /* glsl */ `
                uniform vec3 uColor;
                void main() {
                  gl_FragColor = vec4(uColor, 0.45);
                  #include <colorspace_fragment>
                }`,
            })
          );
          figures.frustumCulled = false;
          figures.renderOrder = -2;
          figures.visible = wanted;
          group.add(figures);
          sky.names = names.map(([text, ra, dec, rank]) => ({ text, from: place(ra, dec), rank }));
          opts.onChange();
        })
        .catch(() => {
          asked = false; // the next press asks again
        });
    },
    dispose() {
      disposed = true;
      geo.dispose();
      mat.dispose();
    },
  };
  return sky;
}
