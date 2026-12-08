import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import QRCode from 'qrcode';
import {
  QrCode,
  Smartphone,
  Lock,
  Unlock,
  RotateCcw,
  Palette,
  ChevronDown,
  X,
  Camera,
  Eye,
  Wifi,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from './arCamera';
import {
  PhoneSpatialPacket,
  publishDesktopModelState,
  RelayPalette,
  sharedPhoneState,
  startDesktopSpatialHost,
} from './spatialRelay';

interface PresetModel {
  id: string;
  ar: string;
  en: string;
  kind: 'volumetric-mri' | 'glb';
  glb?: string;
}

// ── 1. TRUE 3D VOLUMETRIC RAYMARCHED MRI HEAD & BRAIN SHADER ──────────────────────────────────────────────────────
// Renders a 100% SOLID volumetric 3D head/brain with anatomical skull, hemispheres, gyri folds & ventricles.
// Slicing at ANY arbitrary 3D plane reveals a razor-sharp, solid, filled MRI cross-section!
const VOL_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const VOL_FRAG = /* glsl */ `
  precision highp float;

  uniform vec3 uPlaneNormal;
  uniform float uPlaneConstant;
  uniform int uPalette;
  uniform float uTime;
  uniform vec3 uCamLocal;
  uniform mat4 uInvModel;

  varying vec3 vWorldPos;

  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  // Anatomical 3D Human Head SDF (cranium + face/jaw + nose + neck + ears)
  float headSDF(vec3 p) {
    vec3 qCran = (p - vec3(0.0, 0.14, -0.02)) / vec3(0.54, 0.62, 0.64);
    float cranium = (length(qCran) - 1.0) * 0.56;

    vec3 qJaw = (p - vec3(0.0, -0.22, 0.14)) / vec3(0.39, 0.42, 0.42);
    float jaw = (length(qJaw) - 1.0) * 0.39;

    vec3 qNose = (p - vec3(0.0, -0.05, 0.58)) / vec3(0.11, 0.17, 0.14);
    float nose = (length(qNose) - 1.0) * 0.11;

    vec2 neckXZ = p.xz - vec2(0.0, -0.10);
    float neck = max(length(neckXZ) - 0.27, abs(p.y + 0.62) - 0.24);

    vec3 qEar = vec3(abs(p.x) - 0.53, p.y - 0.02, p.z + 0.04) / vec3(0.07, 0.16, 0.11);
    float ears = (length(qEar) - 1.0) * 0.08;

    float head = smin(cranium, jaw, 0.16);
    head = smin(head, nose, 0.07);
    head = smin(head, neck, 0.14);
    head = smin(head, ears, 0.05);
    return head;
  }

  // Procedural 3D Brain & Skull MRI Tissue Density (0..1) with crisp cortical gyri folds & ventricles
  float mriTissue(vec3 p, float sdf) {
    // Crisp bright skull cortex ring just inside the skin
    float skull = exp(-pow((sdf + 0.055) * 32.0, 2.0)) * 0.56;

    // Two cerebral hemispheres separated by dark longitudinal fissure
    vec3 bPos = (p - vec3(0.0, 0.19, -0.02)) / vec3(0.45, 0.48, 0.53);
    float bLen = length(bPos);
    float inBrain = smoothstep(0.96, 0.78, bLen);
    float fissure = smoothstep(0.0, 0.048, abs(p.x));

    // Detailed organic cortical gyri / sulci folds (multi-octave ridged waves)
    vec3 f = p * 13.5;
    float w1 = sin(f.x + cos(f.y * 1.25 + f.z * 1.15)) * cos(f.z + sin(f.x * 1.15 - f.y * 1.2));
    float gyri = 1.0 - abs(w1);
    float fine = 0.5 + 0.5 * sin(p.x * 26.0 + cos(p.z * 22.0)) * cos(p.y * 24.0 - p.x * 19.0);

    // Dark butterfly-shaped lateral ventricles near brain center
    vec3 vPos = vec3(abs(p.x) - 0.085, (p.y - 0.17) * 1.55, (p.z + 0.02) * 0.85);
    float ventricles = smoothstep(0.115, 0.045, length(vPos));

    // Inner arbor-like white-matter core
    float whiteMatter = smoothstep(0.62, 0.24, bLen) * 0.34;
    float stem = exp(-length(p.xz - vec2(0.0, -0.10)) * 13.0) * smoothstep(0.15, -0.15, p.y) * 0.52;
    float sinus = smoothstep(0.18, 0.05, length(p - vec3(0.0, -0.12, 0.34)));

    float tissue = 0.16 + skull;
    tissue += inBrain * fissure * (0.14 + gyri * 0.34 + fine * 0.14 + whiteMatter);
    tissue += stem;
    tissue -= ventricles * 0.48 + sinus * 0.35;
    return clamp(tissue, 0.05, 0.94);
  }

  vec3 mapColor(float v, int pal) {
    if (pal == 1) {
      vec3 c0 = vec3(0.08, 0.03, 0.30);
      vec3 c1 = vec3(0.76, 0.12, 0.34);
      vec3 c2 = vec3(0.98, 0.58, 0.08);
      vec3 c3 = vec3(1.00, 0.98, 0.78);
      if (v < 0.33) return mix(c0, c1, v / 0.33);
      if (v < 0.68) return mix(c1, c2, (v - 0.33) / 0.35);
      return mix(c2, c3, (v - 0.68) / 0.32);
    }
    if (pal == 2) {
      vec3 c0 = vec3(0.04, 0.10, 0.28);
      vec3 c1 = vec3(0.06, 0.78, 0.98);
      vec3 c2 = vec3(0.95, 0.99, 1.00);
      return v < 0.55 ? mix(c0, c1, v / 0.55) : mix(c1, c2, (v - 0.55) / 0.45);
    }
    // Signature Viridis/Turbo MRI colormap (violet -> blue -> cyan -> green -> yellow -> white)
    vec3 c0 = vec3(0.24, 0.08, 0.68);
    vec3 c1 = vec3(0.05, 0.40, 0.96);
    vec3 c2 = vec3(0.06, 0.88, 0.64);
    vec3 c3 = vec3(0.96, 0.96, 0.22);
    vec3 c4 = vec3(1.00, 1.00, 0.96);
    if (v < 0.25) return mix(c0, c1, v / 0.25);
    if (v < 0.52) return mix(c1, c2, (v - 0.25) / 0.27);
    if (v < 0.80) return mix(c2, c3, (v - 0.52) / 0.28);
    return mix(c3, c4, (v - 0.80) / 0.20);
  }

  vec3 calcNormal(vec3 p) {
    vec2 e = vec2(0.004, 0.0);
    return normalize(vec3(
      headSDF(p + e.xyy) - headSDF(p - e.xyy),
      headSDF(p + e.yxy) - headSDF(p - e.yxy),
      headSDF(p + e.yyx) - headSDF(p - e.yyx)
    ));
  }

  vec2 intersectBox(vec3 ro, vec3 rd) {
    vec3 invR = 1.0 / rd;
    vec3 tbot = invR * (vec3(-0.92) - ro);
    vec3 ttop = invR * (vec3(0.92) - ro);
    vec3 tmin = min(ttop, tbot);
    vec3 tmax = max(ttop, tbot);
    float t0 = max(max(tmin.x, tmin.y), tmin.z);
    float t1 = min(min(tmax.x, tmax.y), tmax.z);
    return vec2(max(t0, 0.0), t1);
  }

  void main() {
    vec3 pLocal = (uInvModel * vec4(vWorldPos, 1.0)).xyz;
    vec3 ro = uCamLocal;
    vec3 rd = normalize(pLocal - ro);

    vec2 hit = intersectBox(ro, rd);
    if (hit.x > hit.y) discard;

    vec3 nPlane = normalize(uPlaneNormal);
    float cPlane = uPlaneConstant;

    float denom = dot(rd, nPlane);
    float tStart = hit.x;
    float tEnd = hit.y;
    float d0 = dot(ro + rd * tStart, nPlane) + cPlane;
    float d1 = dot(ro + rd * tEnd, nPlane) + cPlane;

    if (d0 < 0.0 && d1 < 0.0) discard;

    bool hitSliceFace = false;
    if (abs(denom) > 1e-5) {
      float tPlane = -(dot(ro, nPlane) + cPlane) / denom;
      if (d0 < 0.0 && tPlane > tStart && tPlane < tEnd) {
        tStart = tPlane;
        hitSliceFace = true;
      } else if (d1 < 0.0 && tPlane > tStart && tPlane < tEnd) {
        tEnd = tPlane;
      }
    }

    // 1. Solid sliced MRI cross-section face right on the active cut plane
    if (hitSliceFace) {
      vec3 pCut = ro + rd * tStart;
      float sdfCut = headSDF(pCut);
      if (sdfCut <= 0.0) {
        float tissue = mriTissue(pCut, sdfCut);
        float rimGlow = exp(sdfCut * 18.0) * 0.42;
        vec3 col = mapColor(clamp(tissue + rimGlow * 0.35, 0.0, 1.0), uPalette);
        col += vec3(0.45, 0.92, 1.0) * rimGlow;
        gl_FragColor = vec4(col, 0.99);
        return;
      }
    }

    // 2. Raymarch the intact 3D volumetric head surface
    float t = tStart;
    for (int i = 0; i < 64; i++) {
      if (t > tEnd) break;
      vec3 p = ro + rd * t;
      float d = headSDF(p);
      if (d < 0.004) {
        vec3 n = calcNormal(p);
        float ndv = clamp(dot(n, -rd), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.9);
        float light = clamp(dot(n, normalize(vec3(0.38, 0.82, 0.65))) * 0.5 + 0.5, 0.0, 1.0);
        float tissue = mriTissue(p, d);
        float val = clamp(0.24 + tissue * 0.42 + light * 0.24 + fresnel * 0.25, 0.05, 0.98);
        vec3 col = mapColor(val, uPalette);
        // Subtle holographic violet-indigo rim aura from the rear projection cone
        col += vec3(0.32, 0.16, 0.78) * fresnel * 0.28;
        float planeDist = dot(p, nPlane) + cPlane;
        float cutRim = smoothstep(0.055, 0.0, planeDist);
        col += vec3(0.65, 0.96, 1.0) * cutRim * 0.75;
        gl_FragColor = vec4(col, 0.95);
        return;
      }
      t += max(0.012, d * 0.85);
    }

    discard;
  }
`;

// ── 2. VOLUMETRIC VIOLET/INDIGO HOLOGRAPHIC PROJECTION CONE (projects model OUT of screen!) ───────────────────────
const CONE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewV;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vViewV = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CONE_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewV;
  void main() {
    float edgeFade = pow(abs(dot(normalize(vNormalV), normalize(vViewV))), 1.15);
    // vUv.y = 1 near back monitor emitter apex, 0 near protruding 3D head
    float lengthFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
    float scan = 0.84 + 0.16 * sin(vUv.y * 32.0 - uTime * 2.4);
    vec3 deepViolet = vec3(0.46, 0.20, 0.98);
    vec3 softIndigo = vec3(0.26, 0.48, 1.00);
    vec3 col = mix(softIndigo, deepViolet, vUv.y);
    float alpha = edgeFade * lengthFade * scan * 0.62;
    gl_FragColor = vec4(col, alpha);
  }
`;

// ── 3. FALSE-COLOR SHADER FOR ALQAMI 3D GLB ARTIFACTS (WITH SOLID STENCIL CROSS-SECTION CAP!) ──────────────────────
const GLB_MRI_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uPlaneNormal;
  uniform float uPlaneConstant;
  uniform int uPalette;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying vec3 vViewDir;

  vec3 mapColor(float v, int pal) {
    if (pal == 1) return mix(vec3(0.25, 0.06, 0.38), vec3(1.0, 0.78, 0.16), v);
    if (pal == 2) return mix(vec3(0.04, 0.14, 0.34), vec3(0.88, 0.99, 1.0), v);
    vec3 c0 = vec3(0.20, 0.12, 0.68);
    vec3 c1 = vec3(0.06, 0.76, 0.72);
    vec3 c2 = vec3(0.96, 0.96, 0.28);
    return v < 0.5 ? mix(c0, c1, v * 2.0) : mix(c1, c2, (v - 0.5) * 2.0);
  }

  void main() {
    float d = dot(vWorldPos, uPlaneNormal) + uPlaneConstant;
    if (d < 0.0) discard;
    float fresnel = pow(1.0 - abs(dot(normalize(vNormalDir), normalize(vViewDir))), 1.6);
    float light = clamp(dot(normalize(vNormalDir), normalize(vec3(0.4, 0.8, 0.5))) * 0.5 + 0.5, 0.0, 1.0);
    float cutRim = smoothstep(0.05, 0.0, d);
    vec3 col = mapColor(clamp(0.25 + light * 0.45 + fresnel * 0.35, 0.0, 1.0), uPalette);
    col += vec3(0.55, 0.95, 1.0) * cutRim * 0.7;
    gl_FragColor = vec4(col, 0.96);
  }
`;

const GLB_MRI_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying vec3 vViewDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalDir = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CAP_FRAG = /* glsl */ `
  precision highp float;
  uniform int uPalette;
  varying vec3 vWorldPos;
  vec3 mapColor(float v, int pal) {
    if (pal == 1) return mix(vec3(0.55, 0.1, 0.32), vec3(1.0, 0.95, 0.65), v);
    if (pal == 2) return mix(vec3(0.05, 0.55, 0.85), vec3(0.95, 1.0, 1.0), v);
    vec3 c0 = vec3(0.06, 0.38, 0.92);
    vec3 c1 = vec3(0.10, 0.90, 0.64);
    vec3 c2 = vec3(0.98, 0.98, 0.30);
    return v < 0.5 ? mix(c0, c1, v * 2.0) : mix(c1, c2, (v - 0.5) * 2.0);
  }
  void main() {
    float r = length(vWorldPos.xyz);
    float rings = sin(r * 18.0) * 0.5 + 0.5;
    float veins = sin(vWorldPos.x * 15.0 + cos(vWorldPos.y * 14.0)) * cos(vWorldPos.z * 15.0) * 0.5 + 0.5;
    float v = clamp(0.32 + rings * 0.34 + veins * 0.34, 0.0, 1.0);
    gl_FragColor = vec4(mapColor(v, uPalette), 0.98);
  }
`;

/**
 * True Off-Axis Holographic Frustum Projection anchored strictly at Screen Glass Plane z = 0!
 * - Geometry at z < 0 recedes INTO the monitor (the 5-wall wireframe box).
 * - Geometry at z > 0 pops FORWARD OUT OF THE SCREEN toward the viewer (the 3D MRI head!).
 */
function applyOffAxisPerspective(
  camera: THREE.PerspectiveCamera,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  screenHalfW: number,
  screenHalfH: number
) {
  const near = 0.12;
  const far = 40.0;
  const z = Math.max(0.85, eyeZ);
  const scale = near / z;
  const left = (-screenHalfW - eyeX) * scale;
  const right = (screenHalfW - eyeX) * scale;
  const bottom = (-screenHalfH - eyeY) * scale;
  const top = (screenHalfH - eyeY) * scale;

  camera.position.set(eyeX, eyeY, z);
  camera.rotation.set(0, 0, 0);
  camera.projectionMatrix.makePerspective(left, right, top, bottom, near, far);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

export interface VolumetricSliceWandLabProps {
  initialArtifactId?: string;
  lang?: 'ar' | 'en';
}

export const VolumetricSliceWandLab: React.FC<VolumetricSliceWandLabProps> = ({ initialArtifactId, lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const presets = useMemo<PresetModel[]>(() => {
    const base: PresetModel[] = [
      { id: 'mri-head', ar: 'مسح MRI ثلاثي الأبعاد', en: '3D Volumetric MRI Head', kind: 'volumetric-mri' },
    ];
    const fromArtifacts: PresetModel[] = ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model.flat)
      .slice(0, 18)
      .map((a: AlqamiArtifact) => ({
        id: a.id,
        ar: a.title.ar,
        en: a.title.en,
        kind: 'glb',
        glb: a.model.glb.includes('/models/alkafeel/')
          ? a.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
          : a.model.glb,
      }));
    return [...base, ...fromArtifacts];
  }, []);

  const [selected, setSelected] = useState<PresetModel>(() => {
    if (initialArtifactId) {
      const m = presets.find((p) => p.id.toLowerCase() === initialArtifactId.toLowerCase());
      if (m) return m;
    }
    return presets[0];
  });

  const [palette, setPalette] = useState<RelayPalette>('mri');
  const [depth, setDepth] = useState<number>(0.28);
  const [tiltX, setTiltX] = useState<number>(22);
  const [tiltZ, setTiltZ] = useState<number>(-15);
  const [locked, setLocked] = useState<boolean>(false);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);

  // Camera Perspective Mode (Desktop Webcam Head-Tracking OR Phone Live Rear Camera AR)
  const [camPerspectiveOn, setCamPerspectiveOn] = useState<boolean>(false);
  const [camShowVideo, setCamShowVideo] = useState<boolean>(false);

  // Unified WSS Spatial Relay QR Pairing
  const [qrOpen, setQrOpen] = useState<boolean>(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pairUrl, setPairUrl] = useState<string>('');
  const [pairStatus, setPairStatus] = useState<'idle' | 'waiting' | 'connected'>(
    sharedPhoneState.connected ? 'connected' : 'idle'
  );

  const mountRef = useRef<HTMLDivElement | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);

  // Eye sits in front of the z=0 screen plane so z>0 model protrudes OUT OF THE SCREEN!
  const eyeRef = useRef({ tx: 0.16, ty: 0.10, tz: 2.55, x: 0.16, y: 0.10, z: 2.55 });
  const gyroTiltRef = useRef<{ active: boolean; x: number; z: number }>({ active: false, x: 24, z: -16 });
  const remoteWandRef = useRef<{ active: boolean; normal: THREE.Vector3; depth: number }>({
    active: sharedPhoneState.connected,
    normal: new THREE.Vector3(0, -0.92, -0.38).normalize(),
    depth: sharedPhoneState.lastPacket?.depth ?? 0.16,
  });

  const stateRef = useRef({ palette, depth, tiltX, tiltZ, locked });
  stateRef.current = { palette, depth, tiltX, tiltZ, locked };

  // Sync active model & MRI/X-Ray style to Phone AR Slicing Window!
  useEffect(() => {
    publishDesktopModelState(selected.id, palette === 'xray' ? 'xray' : 'mri');
  }, [selected.id, palette]);

  // Subscribe to Unified Zero-NAT WSS Spatial Phone Relay (ZERO React re-render storm -> instant 60fps slicing!)
  useEffect(() => {
    let lastUiSync = 0;
    const applyPacket = (pkt: PhoneSpatialPacket) => {
      remoteWandRef.current.active = true;
      remoteWandRef.current.normal.set(pkt.nx, pkt.ny, pkt.nz).normalize();
      remoteWandRef.current.depth = pkt.depth;
      eyeRef.current.tx = THREE.MathUtils.clamp(pkt.viewX * 1.45, -1.5, 1.5);
      eyeRef.current.ty = THREE.MathUtils.clamp(pkt.viewY * 1.05, -1.05, 1.05);
      eyeRef.current.tz = THREE.MathUtils.clamp(2.55 * pkt.viewZ, 1.65, 3.6);
      if (typeof pkt.locked === 'boolean' && pkt.locked !== stateRef.current.locked) setLocked(pkt.locked);
      if (pkt.palette && pkt.palette !== stateRef.current.palette) setPalette(pkt.palette);
      const now = performance.now();
      if (now - lastUiSync >= 120) {
        lastUiSync = now;
        setDepth(Number(pkt.depth.toFixed(2)));
      }
    };

    if (sharedPhoneState.connected && sharedPhoneState.lastPacket) {
      setPairStatus('connected');
      applyPacket(sharedPhoneState.lastPacket);
    }

    const onSpatialPhone = (e: Event) => {
      const detail = (e as CustomEvent<{ connected: boolean; pkt: PhoneSpatialPacket | null }>).detail;
      if (!detail?.connected) {
        remoteWandRef.current.active = false;
        setPairStatus('waiting');
        return;
      }
      setPairStatus('connected');
      setQrOpen(false);
      if (detail.pkt) applyPacket(detail.pkt);
    };

    window.addEventListener('alqami:spatial-phone', onSpatialPhone);
    return () => window.removeEventListener('alqami:spatial-phone', onSpatialPhone);
  }, []);

  // Toggle Desktop Webcam Head-Tracking (or Phone Live Rear Camera)
  const toggleCameraPerspective = useCallback(async () => {
    spatialSound.playPinchTap();
    if (camPerspectiveOn) {
      stopLiveCamera(camStreamRef.current, camVideoRef.current);
      camStreamRef.current = null;
      setCamPerspectiveOn(false);
      setCamShowVideo(false);
      eyeRef.current.tx = 0.16;
      eyeRef.current.ty = 0.10;
      eyeRef.current.tz = 2.55;
      return;
    }
    if (!camVideoRef.current) return;
    const isTouchPhone = window.matchMedia('(pointer: coarse)').matches;
    try {
      const [{ stream }] = await Promise.all([
        startLiveCamera(camVideoRef.current, isTouchPhone ? 'environment' : 'user'),
        requestGyroPermission(),
      ]);
      camStreamRef.current = stream;
      setCamPerspectiveOn(true);
      setCamShowVideo(isTouchPhone);
    } catch {
      setCamPerspectiveOn(false);
    }
  }, [camPerspectiveOn]);

  // Real Desktop Webcam Head-Tracking via MediaPipe FaceDetector -> Off-Axis Out-of-Screen Window Perspective!
  useEffect(() => {
    if (!camPerspectiveOn || camShowVideo) return;
    let cancelled = false;
    let rafId = 0;
    let detector: {
      detectForVideo: (
        v: HTMLVideoElement,
        t: number
      ) => { detections?: Array<{ boundingBox?: { originX: number; originY: number; width: number; height: number } }> };
      close?: () => void;
    } | null = null;

    const init = async () => {
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
        );
        if (cancelled) return;
        detector = await vision.FaceDetector.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
        });
        if (cancelled) {
          detector.close?.();
          return;
        }

        let lastTs = -1;
        const step = () => {
          if (cancelled) return;
          rafId = requestAnimationFrame(step);
          const v = camVideoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0 || !detector) return;
          const now = performance.now();
          if (now - lastTs < 34) return;
          lastTs = now;
          try {
            const det = detector.detectForVideo(v, now)?.detections?.[0]?.boundingBox;
            if (det) {
              const cx = (det.originX + det.width * 0.5) / v.videoWidth;
              const cy = (det.originY + det.height * 0.5) / v.videoHeight;
              const sizeRatio = det.width / v.videoWidth;
              eyeRef.current.tx = THREE.MathUtils.clamp((0.5 - cx) * 2.8, -1.45, 1.45);
              eyeRef.current.ty = THREE.MathUtils.clamp((0.5 - cy) * 2.0, -1.0, 1.0);
              eyeRef.current.tz = THREE.MathUtils.clamp(1.65 + (0.28 - sizeRatio) * 4.2, 1.65, 3.6);
            }
          } catch {
            /* skip transient frame */
          }
        };
        rafId = requestAnimationFrame(step);
      } catch {
        /* fallback smoothly to pointer/phone */
      }
    };
    void init();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      detector?.close?.();
    };
  }, [camPerspectiveOn, camShowVideo]);

  // Standalone phone gyro drives off-axis perspective + slice tilt (zero React state storm)
  useEffect(() => {
    let base: { a: number; b: number; g: number } | null = null;
    const onOrient = (e: DeviceOrientationEvent) => {
      if (remoteWandRef.current.active) return;
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!base) base = { a: e.alpha, b: e.beta, g: e.gamma };
      const dGamma = e.gamma - base.g;
      const dBeta = e.beta - base.b;
      eyeRef.current.tx = THREE.MathUtils.clamp((dGamma / 38) * 1.45, -1.45, 1.45);
      eyeRef.current.ty = THREE.MathUtils.clamp((-dBeta / 38) * 1.0, -1.0, 1.0);
      if (!stateRef.current.locked) {
        gyroTiltRef.current.active = true;
        gyroTiltRef.current.x = THREE.MathUtils.clamp(dBeta * 1.2, -85, 85);
        gyroTiltRef.current.z = THREE.MathUtils.clamp(-dGamma * 1.2, -85, 85);
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, []);

  // Open Unified WSS QR Pairing Modal
  const openQrPairing = useCallback(() => {
    spatialSound.playPinchTap();
    setQrOpen(true);
    startDesktopSpatialHost((s) => {
      setPairUrl(s.url);
      void QRCode.toDataURL(s.url, { width: 220, margin: 1 }).then(setQrDataUrl);
      setPairStatus(s.state === 'connected' ? 'connected' : 'waiting');
      if (s.state === 'connected') {
        setQrOpen(false);
        spatialSound.playAlqamiChime();
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      stopLiveCamera(camStreamRef.current, camVideoRef.current);
    };
  }, []);

  // Three.js 5-Wall Off-Axis Box (z=0..-2.4) + Violet Projection Cone + OUT-OF-SCREEN (z=+0.34) MRI Head + Slice Frame
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = container.clientWidth || 900;
    const h = container.clientHeight || 650;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.12, 40);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      stencil: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    container.replaceChildren(renderer.domElement);

    // 1. 5-Wall Off-Axis Perspective Wireframe Box receding strictly INTO the screen (zFront = 0.0 -> zBack = -2.4)
    const halfHScreen = 0.92;
    const buildBoxGrid = (aspect: number) => {
      const hw = halfHScreen * aspect;
      const hh = halfHScreen;
      const zFront = 0.0;
      const zBack = -2.45;
      const pts: number[] = [];
      const addGridRect = (
        a: THREE.Vector3,
        b: THREE.Vector3,
        c: THREE.Vector3,
        d: THREE.Vector3,
        nx: number,
        ny: number
      ) => {
        const p1 = new THREE.Vector3();
        const p2 = new THREE.Vector3();
        for (let i = 0; i <= nx; i++) {
          const u = i / nx;
          p1.lerpVectors(a, b, u);
          p2.lerpVectors(d, c, u);
          pts.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        }
        for (let j = 0; j <= ny; j++) {
          const v = j / ny;
          p1.lerpVectors(a, d, v);
          p2.lerpVectors(b, c, v);
          pts.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        }
      };
      // Back wall
      addGridRect(new THREE.Vector3(-hw, hh, zBack), new THREE.Vector3(hw, hh, zBack), new THREE.Vector3(hw, -hh, zBack), new THREE.Vector3(-hw, -hh, zBack), 14, 10);
      // Floor
      addGridRect(new THREE.Vector3(-hw, -hh, zBack), new THREE.Vector3(hw, -hh, zBack), new THREE.Vector3(hw, -hh, zFront), new THREE.Vector3(-hw, -hh, zFront), 14, 10);
      // Ceiling
      addGridRect(new THREE.Vector3(-hw, hh, zBack), new THREE.Vector3(hw, hh, zBack), new THREE.Vector3(hw, hh, zFront), new THREE.Vector3(-hw, hh, zFront), 14, 10);
      // Left wall
      addGridRect(new THREE.Vector3(-hw, hh, zFront), new THREE.Vector3(-hw, hh, zBack), new THREE.Vector3(-hw, -hh, zBack), new THREE.Vector3(-hw, -hh, zFront), 10, 10);
      // Right wall
      addGridRect(new THREE.Vector3(hw, hh, zBack), new THREE.Vector3(hw, hh, zFront), new THREE.Vector3(hw, -hh, zFront), new THREE.Vector3(hw, -hh, zBack), 10, 10);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      return geo;
    };

    const gridMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.30 });
    let gridGeo = buildBoxGrid(w / Math.max(1, h));
    const boxGrid = new THREE.LineSegments(gridGeo, gridMat);
    scene.add(boxGrid);

    // 2. Volumetric Violet/Indigo Holographic Projection Cone projecting OUT OF SCREEN from back wall (z=-2.35) to head (z=+0.36)
    const coneUniforms = { uTime: { value: 0 } };
    const coneGeo = new THREE.ConeGeometry(0.95, 2.75, 48, 1, true);
    coneGeo.rotateX(Math.PI / 2); // Apex at -Z, open base radiating forward toward +Z!
    const coneMat = new THREE.ShaderMaterial({
      vertexShader: CONE_VERT,
      fragmentShader: CONE_FRAG,
      uniforms: coneUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const projectionCone = new THREE.Mesh(coneGeo, coneMat);
    projectionCone.position.set(0, 0.05, -0.96);
    scene.add(projectionCone);

    // 3. Glowing Translucent Physical Slicing Window Frame (matches holding phone/frame cutting through the out-of-screen model!)
    const wandGroup = new THREE.Group();
    const frameW = 1.45;
    const frameD = 0.94;
    const framePts = new Float32Array([
      -frameW * 0.5, 0, -frameD * 0.5, frameW * 0.5, 0, -frameD * 0.5,
      frameW * 0.5, 0, -frameD * 0.5, frameW * 0.5, 0, frameD * 0.5,
      frameW * 0.5, 0, frameD * 0.5, -frameW * 0.5, 0, frameD * 0.5,
      -frameW * 0.5, 0, frameD * 0.5, -frameW * 0.5, 0, -frameD * 0.5,
    ]);
    const frameGeo = new THREE.BufferGeometry();
    frameGeo.setAttribute('position', new THREE.BufferAttribute(framePts, 3));
    const frameMat = new THREE.LineBasicMaterial({ color: 0xe0f7ff, transparent: true, opacity: 0.92 });
    const frameBorder = new THREE.LineSegments(frameGeo, frameMat);
    wandGroup.add(frameBorder);

    const glassPaneGeo = new THREE.PlaneGeometry(frameW, frameD);
    glassPaneGeo.rotateX(-Math.PI / 2);
    const glassPaneMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.10,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const glassPane = new THREE.Mesh(glassPaneGeo, glassPaneMat);
    wandGroup.add(glassPane);
    scene.add(wandGroup);

    // Shared slice plane uniforms
    const sliceUniforms = {
      uPlaneNormal: { value: new THREE.Vector3(0, -1, 0) },
      uPlaneConstant: { value: 0.16 },
      uPalette: { value: 0 },
      uTime: { value: 0 },
      uCamLocal: { value: new THREE.Vector3(0, 0, 2.55) },
      uInvModel: { value: new THREE.Matrix4() },
    };

    // Model Pivot protrudes FORWARD OUT OF THE SCREEN (z = +0.36 > zFront = 0.0)!
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.05, 0.36);
    scene.add(pivot);

    let disposed = false;
    let volMesh: THREE.Mesh | null = null;
    let glbGroup: THREE.Group | null = null;
    let capMesh: THREE.Mesh | null = null;
    const cleanupMats: THREE.Material[] = [];
    const cleanupGeos: THREE.BufferGeometry[] = [];

    if (selected.kind === 'volumetric-mri') {
      setLoading(false);
      const volGeo = new THREE.BoxGeometry(1.84, 1.84, 1.84);
      const volMat = new THREE.ShaderMaterial({
        vertexShader: VOL_VERT,
        fragmentShader: VOL_FRAG,
        uniforms: sliceUniforms,
        transparent: true,
        side: THREE.BackSide,
        depthWrite: true,
      });
      volMesh = new THREE.Mesh(volGeo, volMat);
      volMesh.scale.setScalar(0.76);
      pivot.add(volMesh);
      cleanupGeos.push(volGeo);
      cleanupMats.push(volMat);
    } else if (selected.glb) {
      setLoading(true);
      const loader = new GLTFLoader();
      loader.setDRACOLoader(getDracoLoader());
      loader.setMeshoptDecoder(MeshoptDecoder);

      const glbFrontMat = new THREE.ShaderMaterial({
        vertexShader: GLB_MRI_VERT,
        fragmentShader: GLB_MRI_FRAG,
        uniforms: sliceUniforms,
        side: THREE.FrontSide,
        transparent: true,
        stencilWrite: true,
        stencilFunc: THREE.AlwaysStencilFunc,
        stencilFail: THREE.KeepStencilOp,
        stencilZFail: THREE.KeepStencilOp,
        stencilZPass: THREE.DecrementWrapStencilOp,
      });
      const glbBackMat = new THREE.ShaderMaterial({
        vertexShader: GLB_MRI_VERT,
        fragmentShader: GLB_MRI_FRAG,
        uniforms: sliceUniforms,
        side: THREE.BackSide,
        colorWrite: false,
        depthWrite: false,
        stencilWrite: true,
        stencilFunc: THREE.AlwaysStencilFunc,
        stencilFail: THREE.KeepStencilOp,
        stencilZFail: THREE.KeepStencilOp,
        stencilZPass: THREE.IncrementWrapStencilOp,
      });
      const capMat = new THREE.ShaderMaterial({
        vertexShader: VOL_VERT,
        fragmentShader: CAP_FRAG,
        uniforms: sliceUniforms,
        side: THREE.DoubleSide,
        stencilWrite: true,
        stencilRef: 0,
        stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ZeroStencilOp,
        stencilZFail: THREE.ZeroStencilOp,
        stencilZPass: THREE.ZeroStencilOp,
      });
      cleanupMats.push(glbFrontMat, glbBackMat, capMat);

      const capGeo = new THREE.PlaneGeometry(3.2, 3.2);
      capMesh = new THREE.Mesh(capGeo, capMat);
      capMesh.renderOrder = 10;
      scene.add(capMesh);
      cleanupGeos.push(capGeo);

      loader.load(
        assetUrl(selected.glb),
        (gltf) => {
          if (disposed) return;
          const box = new THREE.Box3().setFromObject(gltf.scene);
          const sz = box.getSize(new THREE.Vector3());
          const ctr = box.getCenter(new THREE.Vector3());
          const s = 1.32 / (Math.max(sz.x, sz.y, sz.z) || 1);
          gltf.scene.scale.setScalar(s);
          gltf.scene.position.copy(ctr).multiplyScalar(-s);

          const backPass = gltf.scene.clone(true);
          backPass.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) {
              (o as THREE.Mesh).material = glbBackMat;
              o.renderOrder = 1;
            }
          });
          gltf.scene.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) {
              (o as THREE.Mesh).material = glbFrontMat;
              o.renderOrder = 2;
            }
          });

          glbGroup = new THREE.Group();
          glbGroup.add(backPass);
          glbGroup.add(gltf.scene);
          pivot.add(glbGroup);
          setLoading(false);
        },
        undefined,
        () => {
          if (!disposed) setLoading(false);
        }
      );
    }

    // Pointer hover/drag gives dramatic off-axis out-of-screen parallax when phone/webcam aren't driving it
    let dragging = false;
    let lastX = 0;
    let modelYaw = 0.24;
    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
    };
    const onMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (dragging) {
        modelYaw += (e.clientX - lastX) * 0.008;
        lastX = e.clientX;
      } else if (!remoteWandRef.current.active && !camPerspectiveOn) {
        const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
        eyeRef.current.tx = nx * 1.05;
        eyeRef.current.ty = ny * 0.72;
      }
    };
    const onUp = () => {
      dragging = false;
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    const onResize = () => {
      const rw = container.clientWidth || 900;
      const rh = container.clientHeight || 650;
      renderer.setSize(rw, rh);
      gridGeo.dispose();
      gridGeo = buildBoxGrid(rw / Math.max(1, rh));
      boxGrid.geometry = gridGeo;
    };
    window.addEventListener('resize', onResize);

    const upVec = new THREE.Vector3(0, 1, 0);
    const targetNormal = new THREE.Vector3(0, -1, 0);
    const currentNormal = new THREE.Vector3(0, -1, 0);
    let currentDepth = 0.28;
    const euler = new THREE.Euler();
    const invM = new THREE.Matrix4();
    const clock = new THREE.Clock();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const st = stateRef.current;

      const eye = eyeRef.current;
      eye.x += (eye.tx - eye.x) * 0.45;
      eye.y += (eye.ty - eye.y) * 0.45;
      eye.z += (eye.tz - eye.z) * 0.45;

      const aspect = (container.clientWidth || 900) / Math.max(1, container.clientHeight || 650);
      const halfW = halfHScreen * aspect;
      applyOffAxisPerspective(camera, eye.x, eye.y, eye.z, halfW, halfHScreen);

      const elapsed = clock.elapsedTime;
      coneUniforms.uTime.value = elapsed;

      // Keep the 3D head 100% STOPPED/FROZEN when Phone is slicing through it!
      pivot.position.y = remoteWandRef.current.active ? 0.05 : 0.05 + Math.sin(elapsed * 1.4) * 0.016;
      pivot.rotation.y = modelYaw;
      pivot.updateMatrixWorld(true);

      if (!st.locked) {
        if (remoteWandRef.current.active) {
          targetNormal.copy(remoteWandRef.current.normal);
          // Crisp 0.72 direct tracking — zero rubber-band lag!
          currentDepth += (remoteWandRef.current.depth - currentDepth) * 0.72;
        } else {
          const tx = gyroTiltRef.current.active ? gyroTiltRef.current.x : st.tiltX;
          const tz = gyroTiltRef.current.active ? gyroTiltRef.current.z : st.tiltZ;
          euler.set(THREE.MathUtils.degToRad(tx), 0, THREE.MathUtils.degToRad(tz), 'XYZ');
          targetNormal.set(0, -1, 0).applyEuler(euler).normalize();
          currentDepth += (st.depth - currentDepth) * 0.45;
        }
        currentNormal.lerp(targetNormal, 0.72).normalize();
      }

      const palIdx = st.palette === 'thermal' ? 1 : st.palette === 'xray' ? 2 : 0;
      sliceUniforms.uPalette.value = palIdx;
      sliceUniforms.uTime.value = elapsed;

      if (volMesh) {
        volMesh.updateMatrixWorld(true);
        invM.copy(volMesh.matrixWorld).invert();
        sliceUniforms.uInvModel.value.copy(invM);
        sliceUniforms.uCamLocal.value.copy(camera.position).applyMatrix4(invM);
        const localNormal = currentNormal.clone().transformDirection(invM).normalize();
        sliceUniforms.uPlaneNormal.value.copy(localNormal);
        sliceUniforms.uPlaneConstant.value = currentDepth;
      } else {
        sliceUniforms.uPlaneNormal.value.copy(currentNormal);
        sliceUniforms.uPlaneConstant.value = currentDepth - currentNormal.dot(pivot.position);
      }

      // Position glowing translucent physical slice frame right on the cut plane
      const framePos = pivot.position.clone().addScaledVector(currentNormal, -currentDepth);
      wandGroup.position.copy(framePos);
      wandGroup.quaternion.setFromUnitVectors(upVec, currentNormal);
      if (capMesh) {
        capMesh.position.copy(framePos);
        capMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), currentNormal);
      }

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('resize', onResize);
      if (glbGroup) disposeObject(glbGroup);
      cleanupGeos.forEach((g) => g.dispose());
      cleanupMats.forEach((m) => m.dispose());
      gridGeo.dispose();
      gridMat.dispose();
      coneGeo.dispose();
      coneMat.dispose();
      frameGeo.dispose();
      frameMat.dispose();
      glassPaneGeo.dispose();
      glassPaneMat.dispose();
      renderer.dispose();
    };
  }, [selected, camPerspectiveOn]);

  const cyclePalette = () => {
    const order: RelayPalette[] = ['mri', 'thermal', 'xray'];
    setPalette(order[(order.indexOf(palette) + 1) % order.length]);
    spatialSound.playFocusHover();
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full overflow-hidden bg-[#04060b] text-white select-none">
      {/* Live Camera Feed (Visible on Phone AR passthrough; hidden tracking input on Desktop Webcam) */}
      <video
        ref={camVideoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
          camShowVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      <div ref={mountRef} className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing" />

      {/* Minimal Top Bar */}
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
        <button
          onClick={() => setPickerOpen((v) => !v)}
          className="pointer-events-auto h-10 max-w-[46%] px-3.5 alq-glass-pill flex items-center gap-2 text-[12px] font-bold"
        >
          <span className="truncate">{isAr ? selected.ar : selected.en}</span>
          <ChevronDown className="w-4 h-4 shrink-0" />
        </button>

        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            onClick={() => void toggleCameraPerspective()}
            className={`h-10 px-3 text-[12px] font-bold flex items-center gap-1.5 ${
              camPerspectiveOn ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
          >
            {camPerspectiveOn ? <Eye className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
            <span>{t('كاميرا 3D', 'Cam 3D')}</span>
          </button>

          <button
            onClick={openQrPairing}
            className={`h-10 px-3 text-[12px] font-bold flex items-center gap-1.5 ${
              pairStatus === 'connected' ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
          >
            {pairStatus === 'connected' ? <Wifi className="w-4 h-4 text-emerald-300" /> : <QrCode className="w-4 h-4" />}
            <span>{pairStatus === 'connected' ? t('متصل', 'Live') : 'QR'}</span>
          </button>
        </div>
      </div>

      {/* Minimal Bottom Pure Glass Control Bar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(94vw,520px)] alq-glass p-2.5 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-bold w-10 text-center">{t('العمق', 'Depth')}</span>
          <input
            type="range"
            min={-75}
            max={75}
            value={Math.round(depth * 100)}
            disabled={locked}
            onChange={(e) => {
              remoteWandRef.current.active = false;
              setDepth(Number(e.target.value) / 100);
            }}
            className="flex-1 accent-white cursor-pointer"
          />
          <span className="font-mono text-[11px] w-8 text-center">{Math.round(depth * 100)}</span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-1">
            <input
              type="range"
              min={-85}
              max={85}
              value={tiltX}
              disabled={locked}
              onChange={(e) => {
                remoteWandRef.current.active = false;
                gyroTiltRef.current.active = false;
                setTiltX(Number(e.target.value));
              }}
              aria-label="Tilt X"
              className="flex-1 accent-white cursor-pointer"
            />
            <input
              type="range"
              min={-85}
              max={85}
              value={tiltZ}
              disabled={locked}
              onChange={(e) => {
                remoteWandRef.current.active = false;
                gyroTiltRef.current.active = false;
                setTiltZ(Number(e.target.value));
              }}
              aria-label="Tilt Z"
              className="flex-1 accent-white cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={cyclePalette}
              className="h-9 px-3 rounded-[12px] bg-white/25 hover:bg-white/40 text-[11.5px] font-bold flex items-center gap-1 uppercase"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>{palette}</span>
            </button>
            <button
              onClick={() => {
                setLocked((v) => !v);
                spatialSound.playPinchTap();
              }}
              className={`h-9 w-9 rounded-[12px] flex items-center justify-center ${
                locked ? 'alq-glass-active' : 'bg-white/25 hover:bg-white/40'
              }`}
              aria-label="Lock"
            >
              {locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            </button>
            <button
              onClick={() => {
                remoteWandRef.current.active = false;
                setLocked(false);
                setDepth(0.28);
                setTiltX(22);
                setTiltZ(-15);
                eyeRef.current.tx = 0.16;
                eyeRef.current.ty = 0.10;
                eyeRef.current.tz = 2.55;
              }}
              className="h-9 w-9 rounded-[12px] bg-white/25 hover:bg-white/40 flex items-center justify-center"
              aria-label="Reset"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Unified QR Pairing Modal (portaled to document.body so never clipped!) */}
      {qrOpen &&
        createPortal(
          <div onClick={() => setQrOpen(false)} className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/55 backdrop-blur-md p-4">
            <div onClick={(e) => e.stopPropagation()} className="w-full max-w-[300px] alq-glass p-5 flex flex-col items-center gap-3 text-center">
              <div className="w-full flex items-center justify-between">
                <span className="text-[13px] font-bold flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4" /> {t('امسح بالهاتف', 'Scan on Phone')}
                </span>
                <button onClick={() => setQrOpen(false)} className="w-7 h-7 rounded-xl bg-white/25 flex items-center justify-center">
                  <X className="w-4 h-4" />
                </button>
              </div>
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="QR"
                  data-pair-url={pairUrl}
                  className="w-52 h-52 rounded-2xl bg-white p-2 shadow-xl"
                />
              ) : (
                <div className="w-52 h-52 rounded-2xl bg-white/20 flex items-center justify-center text-[13px] font-bold">…</div>
              )}
              <span className="text-[11px] font-semibold">
                {t('حرّك الهاتف عبر الشاشة للقطع المباشر', 'Move phone through model to slice live')}
              </span>
            </div>
          </div>,
          document.body
        )}

      {/* Model Picker */}
      {pickerOpen && (
        <div className="absolute top-16 inset-x-3 z-30 max-w-[340px] max-h-[60vh] alq-glass flex flex-col overflow-hidden">
          <div className="p-2 border-b border-white/30 flex items-center justify-between">
            <span className="text-[12px] font-bold px-2">{t('المجسمات', 'Models')}</span>
            <button onClick={() => setPickerOpen(false)} className="w-7 h-7 rounded-xl bg-white/25 flex items-center justify-center">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {presets.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  setSelected(p);
                  setPickerOpen(false);
                  spatialSound.playSnap();
                }}
                className={`w-full px-3 py-2 rounded-[12px] text-start text-[12.5px] font-bold transition ${
                  p.id === selected.id ? 'alq-glass-active' : 'hover:bg-white/20'
                }`}
              >
                {isAr ? p.ar : p.en}
              </button>
            ))}
          </div>
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <div className="px-4 py-2 alq-glass text-[12px] font-bold">3D…</div>
        </div>
      )}
    </div>
  );
};

export default VolumetricSliceWandLab;
