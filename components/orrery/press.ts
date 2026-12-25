/* The press: one material that draws tone as burin strokes, and one pass over
 * the finished sheet that inks the outlines and rules the ground.
 *
 * Light is never painted here. A lit surface is bare paper and a dark one is
 * more ink, which is how the site's flat-paper law survives a third dimension:
 * no shadow and no blur. The colourist's washes come last, thin and flat, but
 * for one: the amber round the lamp thins out as it leaves it. */
import * as THREE from "three";

/** Lanterns carried by figures, besides the one great lamp. */
export const LANTERNS = 1;
/** Lamps a vessel can hang, one to a room; whatever stands in the open is cut for AIR. */
export const ROOMS = 10;
export const AIR = 10;

/** What every surface on the sheet shares, by reference. */
export const shared = {
  uTime: { value: 0 },
  /** Device pixels per world unit at the plane the camera is framing. */
  uPx: { value: 40 },
  uDpr: { value: 1 },
  uLamp: { value: new THREE.Vector4(0, 3.15, 0, 1.12) },
  uLantern: { value: Array.from({ length: LANTERNS }, () => new THREE.Vector4(0, 0, 0, 0)) },
  uPaper: { value: new THREE.Color() },
  uInk: { value: new THREE.Color() },
  /** How many times nearer than the whole room the reader stands: depth is judged by what is on the sheet. */
  uNear: { value: 1 },
  /** 1 when a vessel is seen whole and small: fewer lines and more lamp, or her rooms close up into black. */
  uFar: { value: 0 },
};

/** What everything inside one vessel shares: where she is, her lamps, and what the saw has taken away. */
export class Interior {
  readonly uniforms = {
    uHome: { value: new THREE.Matrix4() },
    uUnit: { value: 1 },
    uRooms: { value: Array.from({ length: ROOMS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uGuest: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** Only what lies within this ball, in the vessel's own units, is drawn. */
    uBall: { value: new THREE.Vector4(0, 0, 0, 1e6) },
    /** The burin's way round a wheel, 0 to 1. */
    uSweep: { value: 1 },
  };

  engraving(surface: Surface = {}): THREE.ShaderMaterial {
    const material = engraving(surface);
    material.uniforms.uInside = { value: 1 };
    Object.assign(material.uniforms, this.uniforms);
    return material;
  }

  /** The lamps hang where the vessel is now. */
  follow(group: THREE.Object3D) {
    group.updateWorldMatrix(true, false);
    this.uniforms.uHome.value.copy(group.matrixWorld).invert();
    this.uniforms.uUnit.value = group.matrixWorld.getMaxScaleOnAxis();
  }
}

const NOISE = /* glsl */ `
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}`;

const CUT_VERTEX = /* glsl */ `
in vec2 aHatch; in vec4 aTint; in vec3 aMeta; // meta: edge id, tone bias, room
uniform float uRoom;
out vec3 vWorld; out vec3 vNormal3; out vec2 vHatch; out vec4 vTint; out vec3 vMeta; out vec2 vUv; out float vDepth;
void main(){
  vec4 w = modelMatrix * vec4(position,1.);
  vWorld = w.xyz; vNormal3 = normalize(mat3(modelMatrix)*normal);
  vHatch = aHatch; vTint = aTint; vMeta = aMeta; if(uRoom>-.5) vMeta.z = uRoom; vUv = uv;
  vec4 mv = viewMatrix * w; vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const CUT_FRAGMENT = /* glsl */ `
layout(location=0) out vec4 oColour;
layout(location=1) out vec4 oShape; // normal x, normal y, edge id, depth: what the outline pass reads
in vec3 vWorld; in vec3 vNormal3; in vec2 vHatch; in vec4 vTint; in vec3 vMeta; in vec2 vUv; in float vDepth;
uniform float uPx, uDpr, uGlow, uMapInk, uEven, uHasMap, uHasLining, uInside, uUnit, uSweep, uNear, uSaw, uFar;
uniform vec3 uPaper, uInk;
uniform mat4 uHome; uniform vec4 uRooms[${ROOMS}]; uniform vec4 uGuest, uBall; uniform sampler2D uLining; // inside a vessel
uniform vec4 uLamp; uniform vec4 uLantern[${LANTERNS}];
uniform sampler2D uMap;
${NOISE}
// One family of parallel cuts. d: how dark, 0 to 1. Lines swell with darkness, as a
// burin's do, and keep an even spacing on the sheet at any zoom: every other line
// thins away as the reader steps back.
float cuts(float u, float along, float d, float gap){
  float slope = length(vec2(dFdx(u),dFdy(u)));      // foreshortened faces take fewer lines, not thinner ones
  u += (noise(vec2(along*1.7,u*.9))-.5)*.05*(uEven>1.5 ? min(1.,slope*uPx*uUnit) : 1.);
  float want = min(uPx*uUnit*uEven, 1./max(slope,1e-5))/(gap*uDpr); // uEven > 1: a globe keeps its spacing up to the pole
  float l = log2(want); float l0 = floor(l); float k = l-l0;
  float x = u*exp2(l0+1.); float n = floor(x+.5); float dist = abs(x-n);
  float w = d*.5*mix(1., smoothstep(.0,1.,k), mod(n,2.))*mix(1.25,1.,k);
  w *= .86+.28*noise(vec2(along*2.3, n*7.1));
  float aa = fwidth(x)*.75+1e-4;
  float ink = (1.-smoothstep(w-aa, w+aa, dist))*smoothstep(.0,.06,d);
  return mix(ink, d, smoothstep(.30,.7,aa));
}
void main(){
  vec3 N = normalize(gl_FrontFacing ? vNormal3 : -vNormal3);
  float light, warm;
  if(uInside>.5){
    vec3 P = (uHome*vec4(vWorld,1.)).xyz;
    if(length(P-uBall.xyz)>uBall.w || P.x<uSaw) discard; // outside the globe, or already sawn away
    if(uSweep<1. && fract(atan(P.x,P.y)/6.28318+1.)>uSweep) discard;
    int r = int(vMeta.z+.5);
    warm = 0.;
    if(r>=${AIR}) light = .30+.74*max(dot(N,normalize(vec3(-.42,.74,.55))),0.);
    else {
      vec3 M = normalize(mat3(uHome)*N), d = uRooms[r].xyz-P; float q = dot(d,d);
      light = .05+uRooms[r].w*(.30+.75*max(dot(M,normalize(d)),0.))/(1.+q*.050);
      light += uRooms[r].w*.34*uFar;
      warm = uRooms[r].w*(.62+.5*uFar)/(1.+q*.13*(1.-.6*uFar));
      d = uGuest.xyz-P; q = dot(d,d);
      float carried = uGuest.w*(.30+.85*max(dot(M,normalize(d)),0.))/(1.+q*.30);
      light += carried; warm += carried*.8;
    }
  } else {
    vec3 d = uLamp.xyz-vWorld; float q = dot(d,d);
    light = uLamp.w*(.13+smoothstep(-.12,.95,dot(N,normalize(d))))/(1.+q*.0042);
    warm = uLamp.w*.75/(1.+q*.05);
    float carried = 0.;
    for(int i=0;i<${LANTERNS};i++){
      d = uLantern[i].xyz-vWorld;
      carried += uLantern[i].w*(.24+.90*max(dot(N,normalize(d)),0.))/(1.+dot(d,d)*.42);
    }
    light += .02 + carried;
    light += .27*max(dot(N,vec3(-.20,.42,.885)),0.); // a little day on the reader's side, or every near world would be a new moon
    warm += carried*1.1;
  }
  bool lined = uHasLining>.5 && !gl_FrontFacing;
  if(lined){ light = min(light,.62)*.42; warm = 0.; }
  light = mix(light+vMeta.y, 1.2, uGlow);
  warm = clamp(warm,0.,1.);

  float dark = clamp(1.-light, 0., 1.);
  float ink = cuts(vHatch.x, vHatch.y, smoothstep(.10,.98,dark)*.90, 5.2);
  float second = smoothstep(.46,1.,dark)*.52; if(second>.01) ink = max(ink, cuts(vHatch.y, vHatch.x, second, 5.2));
  float third = smoothstep(.80,1.,dark)*.40;
  if(third>.01) ink = max(ink, cuts((vHatch.x+vHatch.y)*.7071, (vHatch.x-vHatch.y)*.7071, third, 5.2));

  vec3 wash = mix(uPaper, vTint.rgb, vTint.a*(.55+.45*clamp(light,0.,1.)));
  if(lined){ vec4 m = texture(uLining, vec2(1.-vUv.x,vUv.y)); wash = mix(wash, m.rgb, m.a); ink *= 1.-m.a; }
  else if(uHasMap>.5){ vec4 m = texture(uMap, vUv); wash = mix(wash, m.rgb, m.a); ink *= mix(1.,uMapInk,m.a); }
  wash *= mix(vec3(1.), vec3(1.02,.86,.58), warm);
  oColour = vec4(mix(wash, uInk, ink), 1.);
  oShape = vec4(N.xy*.5+.5, fract(vMeta.x)*.9+.1, vDepth*uNear);
}`;

export interface Surface {
  map?: THREE.Texture;
  /** How much of the hatching stays over a printed map, 0 to 1. */
  mapInk?: number;
  /** A source of light: bare paper whatever the lamp does. */
  glow?: boolean;
  /** Above 1 a sphere keeps its line spacing up to the pole. */
  even?: number;
  /** What is printed on the inside of a globe. */
  lining?: THREE.Texture;
  /** The lamp that lights all of it, whatever its parts were cut for. */
  room?: number;
}

export function engraving(surface: Surface = {}): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: CUT_VERTEX,
    fragmentShader: CUT_FRAGMENT,
    side: THREE.DoubleSide,
    uniforms: {
      uGlow: { value: surface.glow ? 1 : 0 },
      uMap: { value: surface.map ?? null },
      uHasMap: { value: surface.map ? 1 : 0 },
      uMapInk: { value: surface.mapInk ?? 0.35 },
      uEven: { value: surface.even ?? 1 },
      uLining: { value: surface.lining ?? null },
      uHasLining: { value: surface.lining ? 1 : 0 },
      uRoom: { value: surface.room ?? -1 },
      uInside: { value: 0 },
      uSaw: { value: -1e6 },
      uHome: { value: new THREE.Matrix4() },
      uUnit: { value: 1 },
      uSweep: { value: 1 },
      uRooms: { value: Array.from({ length: ROOMS }, () => new THREE.Vector4()) },
      uGuest: { value: new THREE.Vector4() },
      uBall: { value: new THREE.Vector4(0, 0, 0, 1e6) },
    },
  });
  Object.assign(material.uniforms, shared);
  return material;
}

const SHEET_VERTEX = /* glsl */ `out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;

const SHEET_FRAGMENT = /* glsl */ `
layout(location=0) out vec4 oColour; in vec2 vUv;
uniform sampler2D tColour, tShape; uniform vec2 uRes; uniform float uDpr, uTime;
uniform vec3 uPaper, uInk; uniform float uNight, uNear, uFar; uniform vec4 uGlory, uView; // glory: lamp x, y, reach in px; view: centre x, y, units per px
${NOISE}
float cloud(vec2 p){ return .5*noise(p)+.27*noise(p*2.1+3.)+.15*noise(p*4.3+9.)+.08*noise(p*8.7); }
float gap(vec4 a, vec4 b, float lean){ // lean: depth a floor may gain between two samples before it counts as an edge
  float id = step(.0016, abs(a.z-b.z));
  float turn = smoothstep(.16,.5, length(a.xy-b.xy));
  float drop = smoothstep(.10,.35, abs(a.w-b.w)-lean);
  return max(id*.95, max(turn*.7, drop));
}
void main(){
  vec2 px = 1./uRes, fc = vUv*uRes;
  vec2 uv = vUv + (vec2(noise(fc*.035/uDpr),noise(fc*.035/uDpr+40.))-.5)*1.5*uDpr*px; // the hand is not a plotter
  vec4 shape = texture(tShape, uv);
  float r = uDpr*.62*(.8+.5*noise(fc*.02/uDpr+7.));
  vec4 right = texture(tShape, uv+vec2(r,0.)*px), left = texture(tShape, uv-vec2(r,0.)*px);
  vec4 above = texture(tShape, uv+vec2(0.,r)*px), below = texture(tShape, uv-vec2(0.,r)*px);
  float flat_ = max(min(above.y,below.y)*2.-1.,0.); float lean = flat_*flat_*28.*r*uView.z*uNear;
  float edge = max(gap(right,left,lean), gap(above,below,lean));
  vec3 colour;
  if(shape.z < .05){
    // The ground: rays cut outward from the lamp, closing up as its light gives out.
    vec2 w = uView.xy + (fc-uRes*.5)*uView.z, p = fc-uGlory.xy;
    float air = cloud(vec2(w.x*.075+uTime*.006, w.y*.17));
    float d = length(p), l = log2(max(d,8.)*6.28318/(5.4*uDpr)), l0 = floor(l), k = l-l0, f = exp2(l0+1.);
    float x = (atan(p.y,p.x)/6.28318+.5)*f + (noise(p*.012/uDpr)-.5)*.5, off = abs(x-2.*floor(x*.5+.5));
    float dark = .10+.68*smoothstep(.05,1.,d/uGlory.z)+.10*(air-.5);
    dark = mix(dark, .90+.05*(air-.5), uNight);
    float even = dark*.5*(2.-k), odd = dark*.5*k, aa = .8*f/(6.28318*max(d,8.)); // even rays thin as odd ones come in
    float ink = max(1.-smoothstep(even-aa,even+aa,off), (1.-smoothstep(odd-aa,odd+aa,1.-off))*smoothstep(0.,.08,odd));
    vec2 cell = fc/(38.*uDpr), at = floor(cell); float pick = hash(at+3.7);
    vec2 star = vec2(hash(at+11.), hash(at+29.))*.7+.15; float big = (.9+2.6*pow(hash(at+5.),5.))/38.;
    ink *= 1.-uNight*step(.3,pick)*(1.-smoothstep(big*.7,big*1.3,length(cell-at-star)));
    colour = mix(uPaper, uInk, ink*.84) * mix(vec3(1.),vec3(1.01,.90,.68),(1.-uNight)*.9*exp(-d*d/(uGlory.z*uGlory.z*.10)));
  } else colour = texture(tColour, uv).rgb;
  colour = mix(colour, uInk, edge*mix(.92,.62,uFar));
  float grain = cloud(fc/uDpr*.55)-.5, fibre = noise(vec2(fc.x*.02,fc.y*.6)/uDpr)-.5;
  oColour = vec4(colour*(1.+grain*.060+fibre*.022), 1.);
}`;

/** A rectangle of the world to show, and the angle to show it from. */
export interface Shot {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  pitch: number;
  yaw: number;
}

export class Press {
  readonly scene = new THREE.Scene();
  width = 1;
  height = 1;
  dpr = 1;
  /** 0: the lamplit room. 1: the sky. */
  readonly night = { value: 0 };
  private readonly renderer: THREE.WebGLRenderer;
  private readonly plate: THREE.WebGLRenderTarget;
  private readonly camera = new THREE.PerspectiveCamera(24, 1, 5, 400);
  private readonly sheet: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly sheetScene = new THREE.Scene();
  private readonly sheetCamera = new THREE.Camera();

  /** Throws where the browser cannot draw the scene; the caller keeps the still. */
  constructor(canvas: HTMLCanvasElement, colours: { paper: string; ink: string }) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    const ext = this.renderer.extensions;
    if (!ext.has("EXT_color_buffer_float") && !ext.has("EXT_color_buffer_half_float")) {
      this.renderer.dispose();
      throw new Error("no float render target: the outlines cannot be cut");
    }
    // Colours are authored as they print, so nothing converts them on the way in or out.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    shared.uPaper.value.setStyle(colours.paper, THREE.LinearSRGBColorSpace);
    shared.uInk.value.setStyle(colours.ink, THREE.LinearSRGBColorSpace);
    this.renderer.setClearColor(0x000000, 1);
    this.plate = new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType, samples: 4 });
    this.plate.textures[1].minFilter = this.plate.textures[1].magFilter = THREE.NearestFilter;
    this.sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: SHEET_VERTEX,
        fragmentShader: SHEET_FRAGMENT,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          tColour: { value: this.plate.textures[0] },
          tShape: { value: this.plate.textures[1] },
          uRes: { value: new THREE.Vector2() },
          uGlory: { value: new THREE.Vector4() },
          uView: { value: new THREE.Vector4() },
          uNight: this.night,
          uNear: shared.uNear,
          uFar: shared.uFar,
          uDpr: shared.uDpr,
          uTime: shared.uTime,
          uPaper: shared.uPaper,
          uInk: shared.uInk,
        },
      }),
    );
    this.sheet.frustumCulled = false;
    this.sheetScene.add(this.sheet);
  }

  size(width: number, height: number, dpr: number) {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    this.plate.setSize(w, h);
    this.sheet.material.uniforms.uRes.value.set(w, h);
    shared.uDpr.value = dpr;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Hold at least shot.w by shot.h of the world, centred, whatever the sheet's shape. `close`: how far to judge depth
   *  by what is on the sheet (1) and not by the whole room (0). */
  frame({ x, y, z, w, h, pitch, yaw }: Shot, close = 0) {
    const unitsPerPx = Math.max(w / this.width, h / this.height);
    const distance = (unitsPerPx * this.height) / 2 / Math.tan((this.camera.fov * Math.PI) / 360);
    const flat = Math.cos(pitch) * distance;
    this.camera.position.set(x + Math.sin(yaw) * flat, y + Math.sin(pitch) * distance, z + Math.cos(yaw) * flat);
    this.camera.lookAt(x, y, z);
    this.camera.near = Math.max(0.02, distance * 0.3);
    this.camera.far = distance + 120;
    this.camera.updateProjectionMatrix();
    shared.uNear.value = 1 + close * Math.max(0, 15 / (unitsPerPx * Math.min(this.width, this.height * 1.6)) - 1);
    this.camera.updateMatrixWorld();
    shared.uPx.value = this.dpr / unitsPerPx;
    this.sheet.material.uniforms.uView.value.set(x, y, unitsPerPx / this.dpr, 0);
    const lamp = shared.uLamp.value, p = this.project(new THREE.Vector3(lamp.x, lamp.y, lamp.z));
    const reach = Math.hypot(this.width, this.height) * 0.62 * this.dpr;
    this.sheet.material.uniforms.uGlory.value.set(p.x * this.dpr, (this.height - p.y) * this.dpr, reach, 0);
  }

  draw() {
    this.renderer.setRenderTarget(this.plate);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.sheetScene, this.sheetCamera);
  }

  /** Where a point of the world falls on the sheet, in CSS pixels. */
  project(point: THREE.Vector3): { x: number; y: number } {
    const p = point.clone().project(this.camera);
    return { x: (p.x * 0.5 + 0.5) * this.width, y: (-p.y * 0.5 + 0.5) * this.height };
  }

  dispose() {
    const drop = (o: THREE.Object3D) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      const material = o.material as THREE.ShaderMaterial;
      for (const print of ["uMap", "uLining"]) (material.uniforms[print]?.value as THREE.Texture | null | undefined)?.dispose();
      material.dispose();
    };
    this.scene.traverse(drop);
    this.sheetScene.traverse(drop);
    this.plate.dispose();
    this.renderer.dispose();
  }
}
