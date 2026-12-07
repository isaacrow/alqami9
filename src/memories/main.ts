/**
 * Memories & 3D Gaussian Splat World Models: step into a photograph, or synthesize ANY museum photograph / Al-Kafeel
 * treasure into a live 3D Gaussian Splat (.spz) world model on the local RTX 3070 GPU using Apple's SHARP ViT-Large
 * neural predictor (`POST /splat` on the local GPU voice/world server), drawn at 60 FPS with Spark.
 */
import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '../vendor/spark/index.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VisualGyro } from '../character/visualGyro';
import { loadSettings } from '../character/liveVoice';
import './memories.css';

interface Meta {
  gaussians: number;
  box: { min: number[]; max: number[] };
  medianDepth: number;
  camera: { width: number; height: number; vfov: number } | null;
}
interface Memory {
  id: string;
  ar: string;
  en: string;
  noteAr: string;
  noteEn: string;
  /** A 3D model (.glb, three.js axes, the camera at the origin looking down −z) instead of a SHARP splat scene. */
  kind?: 'mesh';
  /** Custom runtime URLs for live GPU-synthesized .spz splat scenes. */
  customPhotoUrl?: string;
  customSpzUrl?: string;
  customRoomSpzUrl?: string;
  customMeta?: Meta;
}

const MEMORIES: Memory[] = [
  { id: 'shrine-gate', ar: 'عند الباب', en: 'At the gate', noteAr: 'زائرون أمام باب الحرم والحمام يحلّق', noteEn: 'Pilgrims before the shrine gate, pigeons overhead' },
  { id: 'shrine-zarih', ar: 'داخل الحرم', en: 'Inside the shrine', noteAr: 'الشبّاك الشريف تحت الثريّا', noteEn: 'The shrine screen beneath the chandelier', kind: 'mesh' },
  { id: 'shrine-dome', ar: 'على السطح', en: 'On the roof', noteAr: 'القبّة والمئذنتان عند الغروب', noteEn: 'The dome and minarets at dusk' },
  { id: 'kfl-2126', ar: 'سيف السلطان سليم الأول (#2126)', en: 'Sword of Sultan Selim I (#2126)', noteAr: 'سحابة غاوسية ثلاثية الأبعاد (300 ألف نقطة) مولّدة بنموذج العالم', noteEn: '300K-Gaussian 3D World Splat synthesized on RTX 3070' },
  { id: 'kfl-2165', ar: 'كشكول النحاس المنقوش (#2165)', en: 'Engraved Brass Kashkul (#2165)', noteAr: 'سحابة غاوسية ثلاثية الأبعاد (300 ألف نقطة) لتحفة متحف الكفيل', noteEn: '300K-Gaussian 3D World Splat of Al-Kafeel Museum vessel' },
];

const BASE = (import.meta.env.BASE_URL as string) || './';
const asset = (p: string) => `${BASE}memories/${p}`;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const icon = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  room: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 7.5V6a2 2 0 0 0-2-2h-1.5"/><path d="M3 7.5V6a2 2 0 0 1 2-2h1.5"/><path d="M21 16.5V18a2 2 0 0 1-2 2h-1.5"/><path d="M3 16.5V18a2 2 0 0 0 2 2h1.5"/><path d="M12 8 8 10v4l4 2 4-2v-4z"/></svg>',
  screen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg>',
  step: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  spark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18"/><path d="M3 12h18"/><path d="m5.6 5.6 12.8 12.8"/><path d="m18.4 5.6-12.8 12.8"/></svg>',
  portal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v2"/><path d="M12 19v2"/><path d="M3 12h2"/><path d="M19 12h2"/></svg>',
};

// ── Gallery ───────────────────────────────────────────────────────────────────────────────────────────────────────
const app = document.getElementById('app')!;
app.innerHTML = `
<main class="mem-gallery">
  <div class="mem-top">
    <a class="mem-round" href="./" aria-label="رجوع · Back">${icon.back}</a>
    <div style="flex:1">
      <h1 class="mem-title">ذكريات وعوالم غاوسية · 3D Gaussian World Models</h1>
      <p class="mem-sub">ادخل إلى الصورة أو حوّل أي قطعة متحفية إلى سحابة غاوسية · Step into a photo or synthesize a 3D Splat</p>
    </div>
    <label class="mem-step" style="cursor:pointer;margin:0;padding:8px 14px;border-radius:999px;background:#ffd60a;color:#000;font-weight:700;font-size:12.5px;display:inline-flex;align-items:center;gap:6px">
      ${icon.spark}
      <span>توليد مشهد غاوسي (GPU) · Synthesize Photo</span>
      <input id="mem-upload" type="file" accept="image/*" hidden />
    </label>
  </div>
  <div id="mem-synth-status" hidden style="margin:12px 0;padding:12px 16px;border-radius:14px;background:rgba(255,214,10,0.14);border:1px solid rgba(255,214,10,0.45);color:#fff;font-size:13px"></div>
  <div class="mem-list" id="mem-list">
    ${MEMORIES.map(
      (m) => `<button class="mem-card" data-id="${m.id}">
        <img src="${asset(m.id + '.jpg')}" alt="${m.ar} · ${m.en}" />
        <h2>${m.ar} · ${m.en}</h2>
        <p>${m.noteAr} · ${m.noteEn}</p>
        <span class="mem-step">${icon.step} ادخل · Step in</span>
      </button>`
    ).join('')}
  </div>
  <p class="mem-note">
    كل مشهد ثلاثي الأبعاد صنعه نموذج Apple SHARP (نموذج عالم غاوسي، 1.18 مليون نقطة تُضغط إلى 300 ألف نقطة بصيغة .spz) على بطاقة RTX 3070، ويُرسم بسرعة 60 إطاراً/ثانية عبر محرك <a href="https://sparkjs.dev" target="_blank" rel="noreferrer">Spark</a>.
  </p>
</main>
<section class="mem-viewer" hidden>
  <video playsinline muted></video>
  <canvas></canvas>
  <img class="mem-flat" alt="" />
  <div class="mem-portal-layer" hidden>
    <div class="mem-portal-ring"></div>
    <button class="mem-portal-seed" data-act="portal-burst" type="button">
      <img alt="" />
      <span>اقرص للتوسيع · Pinch / Tap to Expand</span>
    </button>
  </div>
  <div class="mem-loading" hidden><span><i></i>يتحوّل إلى مشهد · Turning into 3D…</span></div>
  <div class="mem-bar">
    <button class="mem-round" data-act="close" aria-label="إغلاق · Close">${icon.close}</button>
    <div class="mem-name"><h2></h2><p>مشهد غاوسي ثلاثي الأبعاد مولَّد بالذكاء الاصطناعي (60 FPS) · 3D Gaussian Splat World Model</p></div>
  </div>
  <button class="mem-recenter" data-act="recenter" hidden>أحضرها أمامي · Bring it here</button>
  <div class="mem-foot">
    <div class="mem-portal-controls" hidden>
      <button class="mem-portal-pill" data-act="portal-collapse" type="button">طيّ · Collapse</button>
      <input type="range" min="0" max="100" value="18" data-act="portal-range" aria-label="Portal expansion" />
      <span class="mem-portal-pct">18%</span>
      <button class="mem-portal-pill" data-act="portal-expand" type="button">توسيع · Expand</button>
    </div>
    <div class="mem-actions">
      <button class="mem-main" data-act="mode"></button>
      <button class="mem-portal-btn" data-act="portal-mode" type="button">${icon.portal} بوابة Vision Pro · Pinch Portal</button>
    </div>
    <p class="mem-hint"></p>
  </div>
</section>`;

const $ = <T extends Element>(s: string) => app.querySelector(s) as T;
const viewer = $<HTMLElement>('.mem-viewer');
const video = $<HTMLVideoElement>('.mem-viewer video');
const canvas = $<HTMLCanvasElement>('.mem-viewer canvas');
const flat = $<HTMLImageElement>('.mem-flat');
const loading = $<HTMLElement>('.mem-loading');
const nameEl = $<HTMLElement>('.mem-name h2');
const modeBtn = $<HTMLButtonElement>('[data-act="mode"]');
const portalModeBtn = $<HTMLButtonElement>('[data-act="portal-mode"]');
const portalLayer = $<HTMLElement>('.mem-portal-layer');
const portalRing = $<HTMLElement>('.mem-portal-ring');
const portalSeed = $<HTMLButtonElement>('.mem-portal-seed');
const portalSeedImg = $<HTMLImageElement>('.mem-portal-seed img');
const portalControls = $<HTMLElement>('.mem-portal-controls');
const portalRange = $<HTMLInputElement>('[data-act="portal-range"]');
const portalPct = $<HTMLElement>('.mem-portal-pct');
const hint = $<HTMLElement>('.mem-hint');
const recenterBtn = $<HTMLButtonElement>('[data-act="recenter"]');
const synthStatus = document.getElementById('mem-synth-status')!;
const uploadInput = document.getElementById('mem-upload') as HTMLInputElement;

// ── Three + Spark ─────────────────────────────────────────────────────────────────────────────────────────────────
let renderer: THREE.WebGLRenderer | null = null;
let spark: SparkRenderer | null = null;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 4000);
const holder = new THREE.Group();
scene.add(holder);
let splat: SplatMesh | null = null;
let meta: Meta | null = null;
let current: Memory | null = null;
let mode: 'screen' | 'room' | 'portal' = 'screen';
let portalOpen = 0; // 0 = collapsed floating photo card in room, 1 = full 360° immersive splat portal
let portalTarget = 0;
let t0 = 0;

function ensureRenderer() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.localClippingEnabled = true;
  spark = new SparkRenderer({ renderer });
  scene.add(spark);
  window.addEventListener('resize', resize);
  resize();
  renderer.setAnimationLoop(frame);
}

function resize() {
  if (!renderer) return;
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = mode === 'room' ? 62 : photoFov();
  camera.updateProjectionMatrix();
}

function photoFov() {
  const c = meta?.camera;
  if (!c) return current?.kind === 'mesh' ? 55 : 45;
  const photoAspect = c.width / c.height, screenAspect = innerWidth / innerHeight;
  if (screenAspect <= photoAspect) return c.vfov;
  const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(c.vfov) / 2) * photoAspect);
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hfov / 2) / screenAspect));
}

// ── Looking around (screen) ───────────────────────────────────────────────────────────────────────────────────────
const look = { yaw: 0, pitch: 0, dist: 1, depth: 10, minDist: 0.4, intro: 0, center: null as THREE.Vector3 | null };
let tilt = { yaw: 0, pitch: 0, base: null as null | { a: number; b: number } };

function placeScreenCamera(dt: number) {
  const d = look.depth;
  if (look.intro < 1) look.intro = Math.min(1, look.intro + dt / (reduced ? 0.01 : 2.6));
  const e = 1 - Math.pow(1 - look.intro, 3);
  const sway = reduced ? 0 : Math.sin(t0 * 0.35) * 0.02;
  const yaw = THREE.MathUtils.clamp(look.yaw + tilt.yaw + sway, -0.45, 0.45);
  const pitch = THREE.MathUtils.clamp(look.pitch + tilt.pitch, -0.25, 0.25);
  const dist = d * look.dist * (1 - 0.1 * e);
  const target = look.center ?? new THREE.Vector3(0, 0, -d);
  camera.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * dist, target.y + Math.sin(pitch) * dist, target.z + Math.cos(yaw) * Math.cos(pitch) * dist);
  camera.lookAt(target);
  const base = THREE.MathUtils.degToRad(photoFov());
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(base / 2) * d / dist));
  camera.updateProjectionMatrix();
}

// ── The room ──────────────────────────────────────────────────────────────────────────────────────────────────────
const visual = new VisualGyro();
const gyro = { has: false, q: new THREE.Quaternion() };
const euler = new THREE.Euler();
const qBack = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const qScreen = new THREE.Quaternion();
const zAxis = new THREE.Vector3(0, 0, 1);
let placed = false, roomStart = 0, roomScale = 1, roomYaw = 0;
const onOrient = (e: DeviceOrientationEvent) => {
  if (e.alpha == null || e.beta == null || e.gamma == null) return;
  const d = THREE.MathUtils.degToRad;
  if (mode === 'room') {
    const angle = d((screen.orientation?.angle as number | undefined) ?? 0);
    euler.set(d(e.beta), d(e.alpha), -d(e.gamma), 'YXZ');
    gyro.q.setFromEuler(euler).multiply(qBack).multiply(qScreen.setFromAxisAngle(zAxis, -angle));
    gyro.has = true;
  } else {
    if (!tilt.base) tilt.base = { a: e.gamma, b: e.beta };
    tilt.yaw = THREE.MathUtils.clamp(-d(e.gamma - tilt.base.a) * 0.6, -0.3, 0.3);
    tilt.pitch = THREE.MathUtils.clamp(d(e.beta - tilt.base.b) * 0.4, -0.18, 0.18);
  }
};
function askMotion() {
  const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  const on = () => window.addEventListener('deviceorientation', onOrient);
  if (DOE?.requestPermission) DOE.requestPermission().then((r) => r === 'granted' && on(), () => {});
  else on();
}

function placeInFront() {
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
  fwd.normalize().multiplyScalar(1.6);
  holder.position.set(fwd.x, -0.15, fwd.z);
  roomYaw = 0;
  placed = true;
  roomStart = t0;
}

function roomFrame() {
  if (gyro.has) camera.quaternion.copy(gyro.q);
  else if (video.readyState >= 2 && visual.update(video, innerWidth, innerHeight, THREE.MathUtils.degToRad(62))) camera.quaternion.setFromEuler(euler.set(visual.pitch, visual.yaw, 0, 'YXZ'));
  if (!placed && (gyro.has || video.readyState >= 2 || t0 - roomStart > 2)) placeInFront();
  const p = holder.position;
  holder.rotation.set(0, Math.atan2(-p.x, -p.z) + roomYaw, 0);
  const g = Math.min(1, (t0 - roomStart) / (reduced ? 0.01 : 1.1));
  const back = 1 + 2.2 * Math.pow(g - 1, 3) + 1.2 * Math.pow(g - 1, 2);
  holder.scale.setScalar(Math.max(0.001, back) * roomScale);
  holder.visible = placed;
  recenterBtn.hidden = !placed || onScreen();
}

function onScreen() {
  const v = holder.position.clone().project(camera);
  return v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
}

// ── Opening a memory ──────────────────────────────────────────────────────────────────────────────────────────────
function open(m: Memory, from?: HTMLImageElement, initialMode?: 'screen' | 'room' | 'portal') {
  return openAsync(m, from, initialMode);
}
async function openAsync(m: Memory, from?: HTMLImageElement, initialMode: 'screen' | 'room' | 'portal' = 'screen') {
  current = m;
  mode = initialMode;
  askMotion();
  nameEl.textContent = `${m.ar} · ${m.en}`;
  const photoSrc = m.customPhotoUrl || asset(m.id + '.jpg');
  flat.src = photoSrc;
  portalSeedImg.src = photoSrc;
  flat.style.opacity = initialMode === 'portal' ? '0' : '1';
  const show = () => {
    viewer.hidden = false;
    document.body.style.overflow = 'hidden';
  };
  const d = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  if (from && d.startViewTransition && !reduced) {
    from.style.viewTransitionName = 'mem-photo';
    const vt = d.startViewTransition(() => {
      from.style.viewTransitionName = '';
      flat.style.viewTransitionName = 'mem-photo';
      show();
    });
    void vt.finished.finally(() => (flat.style.viewTransitionName = ''));
  } else show();
  await setMode(initialMode);
  loading.hidden = false;
  ensureRenderer();
  if (m.kind === 'mesh') return openMesh(m);
  look.center = null;
  meta = m.customMeta || ((await fetch(asset(m.id + '.json')).then((r) => r.json())) as Meta);
  if (current !== m) return;
  look.depth = Math.max(0.45, meta.medianDepth * 0.35);
  look.yaw = look.pitch = 0;
  look.dist = 1;
  look.intro = 0;
  tilt = { yaw: 0, pitch: 0, base: null };
  resize();
  showScene('screen');
  const fullUrl = m.customSpzUrl || asset(m.id + '.spz');
  const roomUrl = m.customRoomSpzUrl || asset(m.id + '-room.spz');
  await Promise.all([loadSplatUrl(fullUrl).initialized, loadSplatUrl(roomUrl).initialized]);
  if (current !== m) return;
  showScene(mode);
  loading.hidden = true;
  requestAnimationFrame(() => requestAnimationFrame(() => (flat.style.opacity = '0')));
}

const loaded = new Map<string, SplatMesh>();
function clearSplat() {
  for (const mesh of loaded.values()) {
    holder.remove(mesh);
    mesh.dispose();
  }
  loaded.clear();
  splat = null;
}

let model: THREE.Group | null = null;
let modelBox: THREE.Box3 | null = null;
const clipLocal = new THREE.Plane();
const clipWorld = new THREE.Plane();
let clipping = false;
function updateClip() {
  if (!model || !clipping) return;
  model.updateMatrixWorld();
  clipWorld.copy(clipLocal).applyMatrix4(model.matrixWorld);
}
async function openMesh(m: Memory) {
  meta = null;
  const gltf = await new GLTFLoader().loadAsync(asset(m.id + '.glb'));
  if (current !== m) return;
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as THREE.MeshStandardMaterial;
    mesh.material = new THREE.MeshBasicMaterial({ map: old.map ?? null, color: old.map ? 0xffffff : old.color, side: THREE.DoubleSide, clippingPlanes: [clipWorld] });
    old.dispose();
  });
  model = new THREE.Group();
  model.add(gltf.scene);
  holder.add(model);
  modelBox = new THREE.Box3().setFromObject(gltf.scene);
  const c = modelBox.getCenter(new THREE.Vector3());
  look.center = c;
  look.depth = Math.max(0.5, c.length());
  look.yaw = look.pitch = 0;
  look.dist = 1;
  look.intro = 0;
  tilt = { yaw: 0, pitch: 0, base: null };
  resize();
  showModel(mode === 'room' ? 'room' : 'screen');
  loading.hidden = true;
  requestAnimationFrame(() => requestAnimationFrame(() => (flat.style.opacity = '0')));
}

function showModel(which: 'screen' | 'room') {
  if (!model || !modelBox) return;
  if (which === 'screen') {
    model.scale.setScalar(1);
    model.position.set(0, 0, 0);
    clipping = false;
    clipWorld.set(new THREE.Vector3(0, 0, -1), 1e9);
    return;
  }
  const z0 = modelBox.min.z, z1 = modelBox.max.z;
  clipLocal.set(new THREE.Vector3(0, 0, -1), z0 + 0.55 * (z1 - z0));
  clipping = true;
  const size = modelBox.getSize(new THREE.Vector3());
  const s = 1.2 / Math.max(size.x, size.y, size.z);
  model.scale.setScalar(s);
  model.position.copy(modelBox.getCenter(new THREE.Vector3())).multiplyScalar(-s);
}

function clearModel() {
  if (!model) return;
  holder.remove(model);
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mat = mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.dispose();
  });
  model = null;
  modelBox = null;
}

function close() {
  current = null;
  stopCamera();
  clearSplat();
  clearModel();
  viewer.hidden = true;
  document.body.style.overflow = '';
}

function stopCamera() {
  (video.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}

function updatePortalAperture(dt: number) {
  if (mode !== 'portal') {
    canvas.style.clipPath = '';
    return;
  }
  const speed = reduced ? 1 : Math.min(1, dt * 6.5);
  portalOpen += (portalTarget - portalOpen) * speed;
  if (Math.abs(portalTarget - portalOpen) < 0.002) portalOpen = portalTarget;

  const diag = Math.hypot(innerWidth, innerHeight) * 0.62;
  const eased = portalOpen * portalOpen * (3 - 2 * portalOpen);
  const radiusPx = eased * diag;

  if (portalOpen <= 0.005) {
    canvas.style.clipPath = 'circle(0px at 50% 48%)';
  } else if (portalOpen >= 0.995) {
    canvas.style.clipPath = 'none';
  } else {
    canvas.style.clipPath = `circle(${radiusPx.toFixed(1)}px at 50% 48%)`;
  }

  // Glowing Apple Vision Pro Portal Rim
  const showRing = portalOpen > 0.01 && portalOpen < 0.985;
  portalRing.style.opacity = showRing ? String(Math.min(1, Math.sin(portalOpen * Math.PI) * 1.45)) : '0';
  const ringD = radiusPx * 2;
  portalRing.style.width = `${ringD.toFixed(1)}px`;
  portalRing.style.height = `${ringD.toFixed(1)}px`;

  // Floating Handheld Photo Seed collapses cleanly out of sight once portal expands past 22%
  const seedAlpha = Math.max(0, 1 - portalOpen * 4.5);
  portalSeed.style.opacity = seedAlpha.toFixed(3);
  portalSeed.style.pointerEvents = seedAlpha > 0.15 ? 'auto' : 'none';
  portalSeed.style.transform = `translate(-50%, -50%) scale(${(1 + portalOpen * 0.6).toFixed(3)})`;

  const pct = Math.round(portalOpen * 100);
  if (document.activeElement !== portalRange) portalRange.value = String(pct);
  portalPct.textContent = `${pct}%`;
}

async function startPassthroughCamera() {
  if (video.srcObject) return;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  const attempts: MediaStreamConstraints[] = [
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
    { video: true, audio: false },
  ];
  for (const c of attempts) {
    try {
      video.srcObject = await navigator.mediaDevices.getUserMedia(c);
      await video.play();
      return;
    } catch {
      /* try next fallback */
    }
  }
  hint.textContent = '';
}

async function setMode(next: 'screen' | 'room' | 'portal') {
  mode = next;
  portalModeBtn.classList.toggle('active', next === 'portal');
  portalLayer.hidden = next !== 'portal';
  portalControls.hidden = next !== 'portal';
  if (next === 'room') {
    canvas.style.clipPath = '';
    modeBtn.innerHTML = `${icon.screen} على الشاشة · On screen`;
    hint.textContent = 'تظهر الذكرى أمامك في الغرفة. أدر الهاتف حولها، اسحب لتديرها، واقرص لتكبّرها. · The memory floats in your room: turn the phone around it, drag to turn it, pinch to resize.';
    flat.style.opacity = '0';
    placed = false;
    camera.position.set(0, 0, 0);
    camera.quaternion.identity();
    roomStart = t0;
    roomScale = 1;
    gyro.has = false;
    visual.reset();
    showScene('room');
    await startPassthroughCamera();
  } else if (next === 'portal') {
    modeBtn.innerHTML = `${icon.room} مصغّر في الغرفة · Room Mini`;
    hint.textContent = 'اقرص للخارج لتوسيع البوابة الغاوسية حول غرفتك أو اسحب للنظر حولك، واقرص للداخل لطيّها · Pinch out (or scroll/slide) to expand the 3D Splat Portal around your room; pinch in to collapse.';
    flat.style.opacity = '0';
    holder.position.set(0, 0, 0);
    holder.rotation.set(0, 0, 0);
    holder.scale.setScalar(1);
    holder.visible = true;
    recenterBtn.hidden = true;
    portalOpen = 0.04;
    portalTarget = 0.16;
    showScene('screen');
    await startPassthroughCamera();
    updatePortalAperture(0.016);
  } else {
    canvas.style.clipPath = '';
    stopCamera();
    modeBtn.innerHTML = `${icon.room} ضعها في غرفتك · Put it in your room`;
    hint.textContent = 'اسحب أو أمِل الهاتف لتنظر حولك، واقرص لتمشي إلى الداخل. · Drag or tilt to look around, pinch to walk in.';
    holder.position.set(0, 0, 0);
    holder.rotation.set(0, 0, 0);
    holder.scale.setScalar(1);
    holder.visible = true;
    recenterBtn.hidden = true;
    showScene('screen');
  }
  resize();
}

function loadSplatUrl(url: string) {
  let mesh = loaded.get(url);
  if (!mesh) {
    mesh = new SplatMesh({ url });
    mesh.quaternion.set(1, 0, 0, 0);
    hide(mesh);
    loaded.set(url, mesh);
    holder.add(mesh);
  }
  return mesh;
}

const HIDDEN = 1e-6;
const hide = (mesh: SplatMesh) => {
  mesh.scale.setScalar(HIDDEN);
  mesh.position.set(0, -1e5, 0);
};
function showScene(which: 'screen' | 'room' | 'portal') {
  if (!current) return;
  const resolved: 'screen' | 'room' = which === 'room' ? 'room' : 'screen';
  if (current.kind === 'mesh') return showModel(resolved);
  const full = loadSplatUrl(current.customSpzUrl || asset(current.id + '.spz'));
  const room = loadSplatUrl(current.customRoomSpzUrl || asset(current.id + '-room.spz'));
  if (resolved === 'screen' || !meta) {
    full.scale.setScalar(1);
    full.position.set(0, 0, 0);
    hide(room);
    splat = full;
    return;
  }
  const [x0, y0, z0] = meta.box.min, [x1, y1, z1] = meta.box.max;
  const s = 1.2 / Math.max(x1 - x0, y1 - y0, z1 - z0);
  const c = new THREE.Vector3((x0 + x1) / 2, -(y0 + y1) / 2, -(z0 + z1) / 2);
  room.scale.setScalar(s);
  room.position.copy(c).multiplyScalar(-s);
  hide(full);
  splat = room;
}

// ── Frame ─────────────────────────────────────────────────────────────────────────────────────────────────────────
let last = performance.now();
function frame(now: number) {
  const real = Math.min(1, (now - last) / 1000);
  const dt = Math.min(0.05, real);
  last = now;
  t0 += real;
  look.intro = Math.min(1, look.intro + Math.max(0, real - dt) / (reduced ? 0.01 : 2.6));
  if (viewer.hidden || !renderer) return;
  if (mode === 'room') {
    roomFrame();
    updateClip();
  } else {
    placeScreenCamera(dt);
    updatePortalAperture(dt);
  }
  renderer.render(scene, camera);
}

// ── Touch & Wheel (Pinch-to-Expand Spatial Portal) ────────────────────────────────────────────────────────────────
const pointers = new Map<number, { x: number; y: number }>();
let pinch0: { d: number; dist: number; scale: number; portal: number } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: look.dist, scale: roomScale, portal: portalTarget };
  }
});
canvas.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) {
    const dx = (e.clientX - prev.x) / innerWidth, dy = (e.clientY - prev.y) / innerHeight;
    if (mode === 'room') roomYaw = THREE.MathUtils.clamp(roomYaw + dx * 3, -0.7, 0.7);
    else {
      look.yaw = THREE.MathUtils.clamp(look.yaw - dx * 1.6, -0.45, 0.45);
      look.pitch = THREE.MathUtils.clamp(look.pitch + dy * 1.0, -0.25, 0.25);
    }
  } else if (pointers.size === 2 && pinch0) {
    const [a, b] = [...pointers.values()];
    const k = Math.hypot(a.x - b.x, a.y - b.y) / Math.max(10, pinch0.d);
    if (mode === 'room') roomScale = THREE.MathUtils.clamp(pinch0.scale * k, 0.3, 3);
    else if (mode === 'portal') {
      // Pinch outward expands portal into 360° splat world; pinch inward collapses back to handheld card!
      portalTarget = THREE.MathUtils.clamp(pinch0.portal + (k - 1) * 0.95, 0, 1);
    } else look.dist = THREE.MathUtils.clamp(pinch0.dist / k, look.minDist, 1.15);
  }
});
canvas.addEventListener(
  'wheel',
  (e) => {
    if (mode !== 'portal') return;
    e.preventDefault();
    portalTarget = THREE.MathUtils.clamp(portalTarget - e.deltaY * 0.0012, 0, 1);
  },
  { passive: false }
);
const lift = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch0 = null;
};
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', lift);

// ── Buttons & Live GPU Photo-to-3D-Splat Synthesis ────────────────────────────────────────────────────────────────
function bindCards() {
  app.querySelectorAll<HTMLButtonElement>('.mem-card').forEach((b) => {
    b.onclick = () => {
      const m = MEMORIES.find((x) => x.id === b.dataset.id)!;
      void open(m, b.querySelector('img')!);
    };
  });
}
bindCards();

uploadInput?.addEventListener('change', async () => {
  const file = uploadInput.files?.[0];
  uploadInput.value = '';
  if (!file) return;
  const server = (loadSettings().voiceServer || (import.meta.env.VITE_VOICE_SERVER as string) || 'http://localhost:8020').replace(/\/+$/, '');
  synthStatus.hidden = false;
  synthStatus.textContent = 'جاري توليد سحابة غاوسية ثلاثية الأبعاد (300,000 نقطة) على بطاقة RTX 3070 (حوالي 9 ثوانٍ)… · Synthesizing 300K-Gaussian 3D World Splat on RTX 3070 (~9s)…';
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
    const b64 = dataUrl.split(',')[1];
    const res = await fetch(`${server}/splat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: b64, name: file.name.replace(/\.[^.]+$/, '') }),
    });
    if (!res.ok) throw new Error(`GPU server returned ${res.status}`);
    const out = (await res.json()) as { id: string; spzBase64: string; roomSpzBase64: string; meta: Meta; seconds: number };
    const toBlobUrl = (b: string) => {
      const bin = atob(b);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([arr], { type: 'application/octet-stream' }));
    };
    const mem: Memory = {
      id: out.id,
      ar: `مشهد غاوسي (${file.name.slice(0, 22)})`,
      en: `3D Splat (${file.name.slice(0, 22)})`,
      noteAr: `مولّد بالذكاء الاصطناعي في ${out.seconds.toFixed(1)} ثانية (${out.meta.gaussians.toLocaleString()} غاوس)`,
      noteEn: `Synthesized on RTX 3070 in ${out.seconds.toFixed(1)}s (${out.meta.gaussians.toLocaleString()} Gaussians)`,
      customPhotoUrl: dataUrl,
      customSpzUrl: toBlobUrl(out.spzBase64),
      customRoomSpzUrl: toBlobUrl(out.roomSpzBase64),
      customMeta: out.meta,
    };
    MEMORIES.unshift(mem);
    const listEl = document.getElementById('mem-list')!;
    const btn = document.createElement('button');
    btn.className = 'mem-card';
    btn.dataset.id = mem.id;
    btn.innerHTML = `<img src="${dataUrl}" alt="${mem.ar}" /><h2>${mem.ar} · ${mem.en}</h2><p>${mem.noteAr} · ${mem.noteEn}</p><span class="mem-step">${icon.step} ادخل · Step in</span>`;
    listEl.prepend(btn);
    bindCards();
    synthStatus.hidden = true;
    void open(mem, btn.querySelector('img')!);
  } catch (err) {
    synthStatus.textContent = `تعذّر الاتصال بمحرك التوليد الغاوسي (${(err as Error).message}) · Could not reach GPU Splat Server`;
  }
});

$<HTMLButtonElement>('[data-act="close"]').addEventListener('click', close);
modeBtn.addEventListener('click', () => {
  askMotion();
  void setMode(mode === 'room' ? 'screen' : 'room');
});
portalModeBtn.addEventListener('click', () => {
  askMotion();
  void setMode(mode === 'portal' ? 'screen' : 'portal');
});
portalSeed.addEventListener('click', () => {
  portalTarget = 1;
});
$<HTMLButtonElement>('[data-act="portal-expand"]').addEventListener('click', () => {
  portalTarget = 1;
});
$<HTMLButtonElement>('[data-act="portal-collapse"]').addEventListener('click', () => {
  portalTarget = 0;
});
portalRange.addEventListener('input', () => {
  portalTarget = THREE.MathUtils.clamp(Number(portalRange.value) / 100, 0, 1);
});
recenterBtn.addEventListener('click', () => {
  placeInFront();
  roomStart = t0 - 1.1;
});

// Direct deep-link ?splat=kfl-2126&mode=portal opens that 3D Gaussian Splat scene immediately!
const urlParams = new URLSearchParams(location.search);
const initialSplatId = urlParams.get('splat');
const initialModeParam = urlParams.get('mode');
const initialMode: 'screen' | 'room' | 'portal' =
  initialModeParam === 'portal' || initialModeParam === 'room' ? initialModeParam : 'screen';
if (initialSplatId) {
  const found = MEMORIES.find((x) => x.id.toLowerCase() === initialSplatId.toLowerCase());
  if (found) window.setTimeout(() => void open(found, undefined, initialMode), 80);
} else if (initialModeParam === 'portal') {
  window.setTimeout(() => void open(MEMORIES[0], undefined, 'portal'), 80);
}

if (new URLSearchParams(location.search).has('debug')) Object.assign(window as object, { __mem: { look, holder, camera, get splat() { return splat; }, get mode() { return mode; } } });
