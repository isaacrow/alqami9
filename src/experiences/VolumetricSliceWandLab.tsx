import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import QRCode from 'qrcode';
import type { DataConnection, Peer as PeerT } from 'peerjs';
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
  CameraOff,
  Eye,
  Wifi,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from './arCamera';

type ColorPaletteId = 'mri' | 'thermal' | 'xray';

interface WandPacket {
  t: 'wand';
  nx: number;
  ny: number;
  nz: number;
  depth: number;
  viewX: number; // -1..1 off-axis perspective shift from phone camera/motion
  viewY: number; // -1..1
  viewZ: number; // 0.6..1.6
  locked?: boolean;
  palette?: ColorPaletteId;
}

interface PresetModel {
  id: string;
  ar: string;
  en: string;
  kind: 'volumetric-mri' | 'glb';
  glb?: string;
}

// ── 1. TRUE 3D VOLUMETRIC RAYMARCHED MRI HEAD & BRAIN SHADER ──────────────────────────────────────────────────────
// Renders a 100% SOLID volumetric 3D head/brain with anatomical skull, hemispheres, gyri folds & ventricles.
// Slicing at ANY arbitrary 3D plane instantly reveals a razor-sharp, solid, filled MRI cross-section!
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

  // Smooth min for organic head/neck/jaw blending
  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  // Anatomical 3D Human Head SDF (cranium + face/jaw + nose + neck + ears)
  float headSDF(vec3 p) {
    // Cranium ellipsoid
    vec3 qCran = (p - vec3(0.0, 0.14, -0.02)) / vec3(0.54, 0.62, 0.64);
    float cranium = (length(qCran) - 1.0) * 0.56;

    // Jaw / face taper
    vec3 qJaw = (p - vec3(0.0, -0.22, 0.14)) / vec3(0.39, 0.42, 0.42);
    float jaw = (length(qJaw) - 1.0) * 0.39;

    // Nose bridge
    vec3 qNose = (p - vec3(0.0, -0.05, 0.58)) / vec3(0.11, 0.17, 0.14);
    float nose = (length(qNose) - 1.0) * 0.11;

    // Neck cylinder
    vec2 neckXZ = p.xz - vec2(0.0, -0.10);
    float neck = max(length(neckXZ) - 0.27, abs(p.y + 0.62) - 0.24);

    // Subtle ear bumps on +/- X
    vec3 qEar = vec3(abs(p.x) - 0.53, p.y - 0.02, p.z + 0.04) / vec3(0.07, 0.16, 0.11);
    float ears = (length(qEar) - 1.0) * 0.08;

    float head = smin(cranium, jaw, 0.16);
    head = smin(head, nose, 0.07);
    head = smin(head, neck, 0.14);
    head = smin(head, ears, 0.05);
    return head;
  }

  // Procedural 3D Brain & Skull MRI Tissue Density (0..1)
  float mriTissue(vec3 p, float sdf) {
    // Outer bright skull cortex band just inside skin
    float skull = exp(-pow((sdf + 0.065) * 28.0, 2.0)) * 0.65;

    // Inner cerebral cavity (two symmetric hemispheres split by longitudinal fissure along x=0)
    vec3 bPos = (p - vec3(0.0, 0.19, -0.02)) / vec3(0.45, 0.48, 0.53);
    float inBrain = smoothstep(0.98, 0.72, length(bPos));
    float fissure = smoothstep(0.0, 0.055, abs(p.x));

    // Organic cortical sulci / gyri folds (3D trig turbulence)
    vec3 f = p * 11.5;
    float gyri = sin(f.x + cos(f.y * 1.2 + f.z)) * cos(f.z + sin(f.x * 1.1 - f.y)) * 0.5 + 0.5;
    float fine = sin(p.x * 23.0 + p.z * 19.0) * cos(p.y * 21.0 - p.x * 17.0) * 0.5 + 0.5;

    // Dark butterfly-shaped lateral ventricles near brain center
    vec3 vPos = vec3(abs(p.x) - 0.09, (p.y - 0.17) * 1.4, (p.z + 0.02) * 0.9);
    float ventricles = smoothstep(0.11, 0.04, length(vPos));

    // Bright white-matter core + corpus callosum
    float whiteMatter = smoothstep(0.68, 0.25, length(bPos)) * 0.55;

    // Spinal cord & brainstem running down neck
    float stem = exp(-length(p.xz - vec2(0.0, -0.10)) * 12.0) * smoothstep(0.15, -0.15, p.y) * 0.72;

    // Nasal/oral dark sinus cavities
    float sinus = smoothstep(0.18, 0.05, length(p - vec3(0.0, -0.12, 0.34)));

    float tissue = 0.20 + skull;
    tissue += inBrain * fissure * (0.36 + gyri * 0.38 + fine * 0.14 + whiteMatter);
    tissue += stem;
    tissue -= ventricles * 0.42 + sinus * 0.35;
    return clamp(tissue, 0.06, 1.0);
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
    // Signature Viridis/Turbo MRI colormap matching the reference video (violet -> blue -> cyan -> green -> yellow -> white)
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

  // Ray-box intersection against [-1, 1]^3 bounding volume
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

    // Transform world slice plane into model local space (model is centered at origin with uniform scale)
    vec3 nPlane = normalize(uPlaneNormal);
    float cPlane = uPlaneConstant;

    // Intersect ray with the slicing plane: dot(ro + t*rd, nPlane) + cPlane = 0
    float denom = dot(rd, nPlane);
    float tStart = hit.x;
    float tEnd = hit.y;
    float d0 = dot(ro + rd * tStart, nPlane) + cPlane;
    float d1 = dot(ro + rd * tEnd, nPlane) + cPlane;

    // If entire ray segment is on the clipped side (< 0), discard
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

    // 1. Check if the ray enters directly ON the solid sliced MRI cross-section face!
    if (hitSliceFace) {
      vec3 pCut = ro + rd * tStart;
      float sdfCut = headSDF(pCut);
      if (sdfCut <= 0.0) {
        float tissue = mriTissue(pCut, sdfCut);
        // Subtle luminous flash pulse on the active slice plane like the video
        float rimGlow = exp(sdfCut * 18.0) * 0.35;
        vec3 col = mapColor(clamp(tissue + rimGlow * 0.35, 0.0, 1.0), uPalette);
        col += vec3(0.35, 0.88, 1.0) * rimGlow;
        gl_FragColor = vec4(col, 0.99);
        return;
      }
    }

    // 2. Raymarch the intact 3D volumetric head surface behind the slice plane!
    float t = tStart;
    for (int i = 0; i < 64; i++) {
      if (t > tEnd) break;
      vec3 p = ro + rd * t;
      float d = headSDF(p);
      if (d < 0.004) {
        vec3 n = calcNormal(p);
        float ndv = clamp(dot(n, -rd), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 2.0);
        float light = clamp(dot(n, normalize(vec3(0.4, 0.8, 0.6))) * 0.5 + 0.5, 0.0, 1.0);
        float tissue = mriTissue(p, d);
        // Translucent volumetric glowing outer shell (matches blue/green/cyan head glow in video!)
        float val = clamp(0.24 + tissue * 0.42 + light * 0.25 + fresnel * 0.22, 0.05, 0.98);
        vec3 col = mapColor(val, uPalette);
        // Bright cyan rim near slice boundary
        float planeDist = dot(p, nPlane) + cPlane;
        float cutRim = smoothstep(0.05, 0.0, planeDist);
        col += vec3(0.5, 0.95, 1.0) * cutRim * 0.65;
        gl_FragColor = vec4(col, 0.94);
        return;
      }
      t += max(0.012, d * 0.85);
    }

    discard;
  }
`;

// ── 2. FALSE-COLOR SHADER FOR ALQAMI 3D GLB ARTIFACTS (WITH SOLID STENCIL CROSS-SECTION CAP!) ──────────────────────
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

/** True Off-Axis Holographic Frustum Projection (Fish-Tank VR Window like the video!) */
function applyOffAxisPerspective(
  camera: THREE.PerspectiveCamera,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  screenHalfW: number,
  screenHalfH: number
) {
  const near = 0.1;
  const far = 40.0;
  const z = Math.max(0.6, eyeZ);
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

  const wandHostId = useMemo(() => new URLSearchParams(window.location.search).get('wand'), []);
  if (wandHostId) {
    return <PhoneCameraSliceWand hostId={wandHostId} lang={lang} />;
  }

  const presets = useMemo<PresetModel[]>(() => {
    const base: PresetModel[] = [
      { id: 'mri-head', ar: 'مسح MRI ثلاثي الأبعاد (صلب)', en: '3D Volumetric MRI Head', kind: 'volumetric-mri' },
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

  const [palette, setPalette] = useState<ColorPaletteId>('mri');
  const [depth, setDepth] = useState<number>(0.05);
  const [tiltX, setTiltX] = useState<number>(18);
  const [tiltZ, setTiltZ] = useState<number>(-15);
  const [locked, setLocked] = useState<boolean>(false);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);

  // Camera Perspective Mode (Desktop Webcam Head-Tracking OR Phone Live Rear Camera AR!)
  const [camPerspectiveOn, setCamPerspectiveOn] = useState<boolean>(false);
  const [camShowVideo, setCamShowVideo] = useState<boolean>(false);

  // QR Desktop <-> Phone PeerJS Wand pairing
  const [qrOpen, setQrOpen] = useState<boolean>(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pairStatus, setPairStatus] = useState<'idle' | 'waiting' | 'connected' | 'error'>('idle');
  const peerRef = useRef<PeerT | null>(null);
  const connRef = useRef<DataConnection | null>(null);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);

  const eyeRef = useRef({ tx: 0, ty: 0.08, tz: 2.85, x: 0, y: 0.08, z: 2.85 });
  const gyroTiltRef = useRef<{ active: boolean; x: number; z: number }>({ active: false, x: 18, z: -15 });
  const remoteWandRef = useRef<{ active: boolean; normal: THREE.Vector3; depth: number }>({
    active: false,
    normal: new THREE.Vector3(0, -1, 0),
    depth: 0.05,
  });

  const stateRef = useRef({ palette, depth, tiltX, tiltZ, locked });
  stateRef.current = { palette, depth, tiltX, tiltZ, locked };

  // Toggle Camera Perspective (Head-Tracking Off-Axis 3D Window on Desktop, or Live Camera AR + Gyro on Phone!)
  const toggleCameraPerspective = useCallback(async () => {
    spatialSound.playPinchTap();
    if (camPerspectiveOn) {
      stopLiveCamera(camStreamRef.current, camVideoRef.current);
      camStreamRef.current = null;
      setCamPerspectiveOn(false);
      setCamShowVideo(false);
      eyeRef.current.tx = 0;
      eyeRef.current.ty = 0.08;
      eyeRef.current.tz = 2.85;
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
      setCamShowVideo(isTouchPhone); // On phone show live rear camera passthrough; on desktop track viewer head!
    } catch {
      setCamPerspectiveOn(false);
    }
  }, [camPerspectiveOn]);

  // Real Desktop Webcam Head-Tracking via MediaPipe FaceDetector -> True Off-Axis 3D Window Perspective!
  useEffect(() => {
    if (!camPerspectiveOn || camShowVideo) return;
    let cancelled = false;
    let rafId = 0;
    let detector: { detectForVideo: (v: HTMLVideoElement, t: number) => { detections?: Array<{ boundingBox?: { originX: number; originY: number; width: number; height: number } }> }; close?: () => void } | null = null;

    const init = async () => {
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm');
        if (cancelled) return;
        detector = await vision.FaceDetector.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
        });
        if (cancelled) { detector.close?.(); return; }

        let lastTs = -1;
        const step = () => {
          if (cancelled) return;
          rafId = requestAnimationFrame(step);
          const v = camVideoRef.current;
          if (!v || v.readyState < 2 || !detector) return;
          const now = performance.now();
          if (now - lastTs < 34) return;
          lastTs = now;
          if (v.videoWidth === 0 || v.videoHeight === 0) return;
          try {
            const det = detector.detectForVideo(v, now)?.detections?.[0]?.boundingBox;
            if (det) {
              const cx = (det.originX + det.width * 0.5) / v.videoWidth;
              const cy = (det.originY + det.height * 0.5) / v.videoHeight;
              const sizeRatio = det.width / v.videoWidth;
              eyeRef.current.tx = THREE.MathUtils.clamp((0.5 - cx) * 2.6, -1.35, 1.35);
              eyeRef.current.ty = THREE.MathUtils.clamp((0.5 - cy) * 1.9, -0.95, 0.95);
              eyeRef.current.tz = THREE.MathUtils.clamp(1.75 + (0.28 - sizeRatio) * 4.5, 1.8, 3.8);
            }
          } catch {
            /* skip transient frame */
          }
        };
        rafId = requestAnimationFrame(step);
      } catch {
        /* fallback smoothly to mouse/gyro perspective */
      }
    };
    void init();
    return () => { cancelled = true; cancelAnimationFrame(rafId); detector?.close?.(); };
  }, [camPerspectiveOn, camShowVideo]);

  // Phone gyro drives BOTH off-axis perspective AND slice tilt via refs (ZERO React re-render storm!)
  useEffect(() => {
    let base: { a: number; b: number; g: number } | null = null;
    const onOrient = (e: DeviceOrientationEvent) => {
      if (remoteWandRef.current.active) return;
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!base) base = { a: e.alpha, b: e.beta, g: e.gamma };
      const dGamma = e.gamma - base.g;
      const dBeta = e.beta - base.b;
      eyeRef.current.tx = THREE.MathUtils.clamp((dGamma / 42) * 1.35, -1.35, 1.35);
      eyeRef.current.ty = THREE.MathUtils.clamp((-dBeta / 42) * 0.95, -0.95, 0.95);
      if (!stateRef.current.locked) {
        gyroTiltRef.current.active = true;
        gyroTiltRef.current.x = THREE.MathUtils.clamp(dBeta * 1.2, -85, 85);
        gyroTiltRef.current.z = THREE.MathUtils.clamp(-dGamma * 1.2, -85, 85);
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, []);

  // Instant QR Pairing Modal (Desktop <-> Phone Camera Slice Wand)
  const openQrPairing = useCallback(async () => {
    spatialSound.playPinchTap();
    setQrOpen(true);
    if (peerRef.current && !peerRef.current.destroyed) return;
    setPairStatus('waiting');
    try {
      const id = `alqami-wand-${Math.random().toString(36).slice(2, 8)}`;
      const url = new URL(window.location.href);
      url.searchParams.set('mode', 'mri-wand');
      url.searchParams.set('wand', id);
      const png = await QRCode.toDataURL(url.toString(), { width: 220, margin: 1 });
      setQrDataUrl(png);

      const { Peer } = await import('peerjs');
      const peer = new Peer(id);
      peerRef.current = peer;
      peer.on('open', () => setPairStatus('waiting'));
      peer.on('connection', (conn) => {
        connRef.current?.close();
        connRef.current = conn;
        setPairStatus('connected');
        setQrOpen(false);
        spatialSound.playAlqamiChime();
        conn.on('data', (raw) => {
          const msg = raw as WandPacket;
          if (!msg || msg.t !== 'wand') return;
          remoteWandRef.current.active = true;
          remoteWandRef.current.normal.set(msg.nx, msg.ny, msg.nz).normalize();
          remoteWandRef.current.depth = msg.depth;
          // Drive Desktop Off-Axis 3D Window Perspective LIVE from the Phone's camera/motion!
          eyeRef.current.tx = THREE.MathUtils.clamp(msg.viewX * 1.35, -1.4, 1.4);
          eyeRef.current.ty = THREE.MathUtils.clamp(msg.viewY * 1.0, -1.0, 1.0);
          eyeRef.current.tz = THREE.MathUtils.clamp(2.85 * msg.viewZ, 1.8, 3.8);
          if (typeof msg.locked === 'boolean') setLocked(msg.locked);
          if (msg.palette) setPalette(msg.palette);
        });
        conn.on('close', () => {
          remoteWandRef.current.active = false;
          setPairStatus('waiting');
        });
      });
      peer.on('error', () => setPairStatus('error'));
    } catch {
      setPairStatus('error');
    }
  }, []);

  useEffect(() => {
    return () => {
      stopLiveCamera(camStreamRef.current, camVideoRef.current);
      connRef.current?.close();
      peerRef.current?.destroy();
    };
  }, []);

  // Three.js 5-Wall Off-Axis Perspective Grid + Solid Volumetric Raymarched MRI / Stencil-Capped GLB
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = container.clientWidth || 900;
    const h = container.clientHeight || 650;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 40);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    container.replaceChildren(renderer.domElement);

    // 5-Wall Off-Axis Perspective Wireframe Box (exact fish-tank VR grid box from the video!)
    const boxW = 2.6;
    const boxH = 1.75;
    const boxD = 2.4;
    const gridPts: number[] = [];
    const addGridRect = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, nx: number, ny: number) => {
      const p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
      for (let i = 0; i <= nx; i++) {
        const u = i / nx;
        p1.lerpVectors(a, b, u); p2.lerpVectors(d, c, u);
        gridPts.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      }
      for (let j = 0; j <= ny; j++) {
        const v = j / ny;
        p1.lerpVectors(a, d, v); p2.lerpVectors(b, c, v);
        gridPts.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      }
    };
    const hw = boxW / 2, hh = boxH / 2, zBack = -boxD + 0.4, zFront = 0.4;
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

    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
    const gridMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28 });
    const boxGrid = new THREE.LineSegments(gridGeo, gridMat);
    scene.add(boxGrid);

    // Physical Slice-Frame Indicator
    const framePts = new Float32Array([
      -0.96, 0, -0.68, 0.96, 0, -0.68,
      0.96, 0, -0.68, 0.96, 0, 0.68,
      0.96, 0, 0.68, -0.96, 0, 0.68,
      -0.96, 0, 0.68, -0.96, 0, -0.68,
    ]);
    const frameGeo = new THREE.BufferGeometry();
    frameGeo.setAttribute('position', new THREE.BufferAttribute(framePts, 3));
    const wandFrame = new THREE.LineSegments(
      frameGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92 })
    );
    scene.add(wandFrame);

    // Shared slice plane uniforms
    const sliceUniforms = {
      uPlaneNormal: { value: new THREE.Vector3(0, -1, 0) },
      uPlaneConstant: { value: 0.05 },
      uPalette: { value: 0 },
      uTime: { value: 0 },
      uCamLocal: { value: new THREE.Vector3(0, 0, 2.85) },
      uInvModel: { value: new THREE.Matrix4() },
    };

    const pivot = new THREE.Group();
    pivot.position.set(0, -0.02, -0.45);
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
        side: THREE.BackSide, // Render back-faces so raymarching works even when camera is very close!
        depthWrite: true,
      });
      volMesh = new THREE.Mesh(volGeo, volMat);
      volMesh.scale.setScalar(0.88);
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
          const s = 1.25 / (Math.max(sz.x, sz.y, sz.z) || 1);
          gltf.scene.scale.setScalar(s);
          gltf.scene.position.copy(ctr).multiplyScalar(-s);

          const backPass = gltf.scene.clone(true);
          backPass.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).material = glbBackMat; o.renderOrder = 1; } });
          gltf.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).material = glbFrontMat; o.renderOrder = 2; } });

          glbGroup = new THREE.Group();
          glbGroup.add(backPass);
          glbGroup.add(gltf.scene);
          pivot.add(glbGroup);
          setLoading(false);
        },
        undefined,
        () => { if (!disposed) setLoading(false); }
      );
    }

    // Pointer hover/drag also gives silky off-axis perspective when camera isn't active
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let modelYaw = 0.28;
    const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX; lastY = e.clientY; };
    const onMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (dragging) {
        modelYaw += (e.clientX - lastX) * 0.008;
        lastX = e.clientX;
        lastY = e.clientY;
      } else if (!remoteWandRef.current.active && !camPerspectiveOn) {
        const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
        eyeRef.current.tx = nx * 0.85;
        eyeRef.current.ty = ny * 0.6;
      }
    };
    const onUp = () => { dragging = false; };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    const onResize = () => {
      const rw = container.clientWidth || 900, rh = container.clientHeight || 650;
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    const upVec = new THREE.Vector3(0, 1, 0);
    const targetNormal = new THREE.Vector3(0, -1, 0);
    const currentNormal = new THREE.Vector3(0, -1, 0);
    let currentDepth = 0.05;
    const euler = new THREE.Euler();
    const invM = new THREE.Matrix4();
    const clock = new THREE.Clock();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const st = stateRef.current;

      // Smooth Off-Axis Eye Position (from Webcam Head Tracking, Phone QR Wand, Gyro, or Pointer)
      const eye = eyeRef.current;
      eye.x += (eye.tx - eye.x) * 0.14;
      eye.y += (eye.ty - eye.y) * 0.14;
      eye.z += (eye.tz - eye.z) * 0.14;

      const aspect = (container.clientWidth || 900) / Math.max(1, container.clientHeight || 650);
      const halfH = 0.92;
      const halfW = halfH * aspect;
      applyOffAxisPerspective(camera, eye.x, eye.y, eye.z, halfW, halfH);

      pivot.rotation.y = modelYaw;
      pivot.updateMatrixWorld(true);

      if (!st.locked) {
        if (remoteWandRef.current.active) {
          targetNormal.copy(remoteWandRef.current.normal);
          currentDepth += (remoteWandRef.current.depth - currentDepth) * 0.25;
        } else {
          const tx = gyroTiltRef.current.active ? gyroTiltRef.current.x : st.tiltX;
          const tz = gyroTiltRef.current.active ? gyroTiltRef.current.z : st.tiltZ;
          euler.set(THREE.MathUtils.degToRad(tx), 0, THREE.MathUtils.degToRad(tz), 'XYZ');
          targetNormal.set(0, -1, 0).applyEuler(euler).normalize();
          currentDepth += (st.depth - currentDepth) * 0.22;
        }
        currentNormal.lerp(targetNormal, 0.22).normalize();
      }

      const palIdx = st.palette === 'thermal' ? 1 : st.palette === 'xray' ? 2 : 0;
      sliceUniforms.uPalette.value = palIdx;
      sliceUniforms.uTime.value = clock.elapsedTime;

      if (volMesh) {
        volMesh.updateMatrixWorld(true);
        invM.copy(volMesh.matrixWorld).invert();
        sliceUniforms.uInvModel.value.copy(invM);
        sliceUniforms.uCamLocal.value.copy(camera.position).applyMatrix4(invM);
        // Transform world slice normal into volume local space
        const localNormal = currentNormal.clone().transformDirection(invM).normalize();
        sliceUniforms.uPlaneNormal.value.copy(localNormal);
        sliceUniforms.uPlaneConstant.value = currentDepth;
      } else {
        // World-space slice plane centered on pivot
        sliceUniforms.uPlaneNormal.value.copy(currentNormal);
        sliceUniforms.uPlaneConstant.value = currentDepth - currentNormal.dot(pivot.position);
      }

      // Position glowing 3D slice frame & stencil cap plane right on the cut
      const framePos = pivot.position.clone().addScaledVector(currentNormal, -currentDepth);
      wandFrame.position.copy(framePos);
      wandFrame.quaternion.setFromUnitVectors(upVec, currentNormal);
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
      frameGeo.dispose();
      renderer.dispose();
    };
  }, [selected, camPerspectiveOn]);

  const cyclePalette = () => {
    const order: ColorPaletteId[] = ['mri', 'thermal', 'xray'];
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
              camPerspectiveOn ? 'alq-glass-cyan' : 'alq-glass-pill'
            }`}
          >
            {camPerspectiveOn ? <Eye className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
            <span>{t('كاميرا 3D', 'Cam 3D')}</span>
          </button>

          <button
            onClick={openQrPairing}
            className={`h-10 px-3 text-[12px] font-bold flex items-center gap-1.5 ${
              pairStatus === 'connected' ? 'alq-glass-cyan' : 'alq-glass-pill'
            }`}
          >
            {pairStatus === 'connected' ? <Wifi className="w-4 h-4" /> : <QrCode className="w-4 h-4" />}
            <span>{pairStatus === 'connected' ? t('متصل', 'Live') : 'QR'}</span>
          </button>
        </div>
      </div>

      {/* Minimal Bottom Glass Control Bar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(94vw,520px)] alq-glass p-2.5 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-bold w-10 text-center">{t('العمق', 'Depth')}</span>
          <input
            type="range"
            min={-65}
            max={65}
            value={Math.round(depth * 100)}
            disabled={locked}
            onChange={(e) => { remoteWandRef.current.active = false; setDepth(Number(e.target.value) / 100); }}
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
              onChange={(e) => { remoteWandRef.current.active = false; gyroTiltRef.current.active = false; setTiltX(Number(e.target.value)); }}
              aria-label="Tilt X"
              className="flex-1 accent-white cursor-pointer"
            />
            <input
              type="range"
              min={-85}
              max={85}
              value={tiltZ}
              disabled={locked}
              onChange={(e) => { remoteWandRef.current.active = false; gyroTiltRef.current.active = false; setTiltZ(Number(e.target.value)); }}
              aria-label="Tilt Z"
              className="flex-1 accent-white cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button onClick={cyclePalette} className="h-9 px-3 rounded-[12px] bg-white/25 hover:bg-white/40 text-[11.5px] font-bold flex items-center gap-1 uppercase">
              <Palette className="w-3.5 h-3.5" />
              <span>{palette}</span>
            </button>
            <button
              onClick={() => { setLocked((v) => !v); spatialSound.playPinchTap(); }}
              className={`h-9 w-9 rounded-[12px] flex items-center justify-center ${locked ? 'alq-glass-cyan' : 'bg-white/25 hover:bg-white/40'}`}
              aria-label="Lock"
            >
              {locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            </button>
            <button
              onClick={() => {
                remoteWandRef.current.active = false;
                setLocked(false);
                setDepth(0.05);
                setTiltX(18);
                setTiltZ(-15);
                eyeRef.current.tx = 0;
                eyeRef.current.ty = 0.08;
                eyeRef.current.tz = 2.85;
              }}
              className="h-9 w-9 rounded-[12px] bg-white/25 hover:bg-white/40 flex items-center justify-center"
              aria-label="Reset"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* QR Pairing Modal (portaled to document.body so never clipped by header blur!) */}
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
              {qrDataUrl && <img src={qrDataUrl} alt="QR" className="w-52 h-52 rounded-2xl bg-white p-2 shadow-xl" />}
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
                onClick={() => { setSelected(p); setPickerOpen(false); spatialSound.playSnap(); }}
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

/**
 * Phone-Side LIVE CAMERA + Optical-Flow + Gyro Perspective Slice Wand!
 * Opened automatically on phone when scanning Desktop's QR code (`?mode=mri-wand&wand=<id>`).
 * Runs the phone's LIVE rear camera so moving/tilting the phone in front of the monitor tracks perspective + slices live!
 */
const PhoneCameraSliceWand: React.FC<{ hostId: string; lang: 'ar' | 'en' }> = ({ hostId, lang }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);

  const [status, setStatus] = useState<'ready' | 'connecting' | 'live' | 'error'>('ready');
  const [camActive, setCamActive] = useState<boolean>(false);
  const [depth, setDepth] = useState<number>(0.05);
  const [locked, setLocked] = useState<boolean>(false);
  const [palette, setPalette] = useState<ColorPaletteId>('mri');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const peerRef = useRef<PeerT | null>(null);

  const liveRef = useRef({
    depth: 0.05,
    locked: false,
    palette: 'mri' as ColorPaletteId,
    nx: 0,
    ny: -1,
    nz: 0,
    viewX: 0,
    viewY: 0,
    viewZ: 1.0,
  });
  liveRef.current.depth = depth;
  liveRef.current.locked = locked;
  liveRef.current.palette = palette;

  const sendPacket = useCallback(() => {
    if (!connRef.current?.open) return;
    const s = liveRef.current;
    connRef.current.send({
      t: 'wand',
      nx: s.nx,
      ny: s.ny,
      nz: s.nz,
      depth: s.depth,
      viewX: s.viewX,
      viewY: s.viewY,
      viewZ: s.viewZ,
      locked: s.locked,
      palette: s.palette,
    } satisfies WandPacket);
  }, []);

  // Tap Start -> immediately starts LIVE Phone Rear Camera + Gyro + WebRTC connection in one user gesture!
  const startWand = async () => {
    setStatus('connecting');
    await requestGyroPermission();
    if (videoRef.current) {
      try {
        const { stream } = await startLiveCamera(videoRef.current, 'environment');
        streamRef.current = stream;
        setCamActive(true);
      } catch {
        setCamActive(false);
      }
    }
    try {
      const { Peer } = await import('peerjs');
      const peer = new Peer();
      peerRef.current = peer;
      peer.on('open', () => {
        const conn = peer.connect(hostId, { reliable: false });
        connRef.current = conn;
        conn.on('open', () => {
          setStatus('live');
          sendPacket();
        });
        conn.on('close', () => setStatus('ready'));
        conn.on('error', () => setStatus('error'));
      });
      peer.on('error', () => setStatus('error'));
    } catch {
      setStatus('error');
    }
  };

  // Live Gyro + Optical-Flow Camera Translation tracking -> streams 3D slice angle & viewer perspective to Desktop!
  useEffect(() => {
    if (status !== 'live') return;

    const euler = new THREE.Euler();
    const vec = new THREE.Vector3();
    let baseOrient: { a: number; b: number; g: number } | null = null;
    let lastSend = 0;

    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!baseOrient) baseOrient = { a: e.alpha, b: e.beta, g: e.gamma };
      let da = e.alpha - baseOrient.a;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      const db = e.beta - baseOrient.b;
      const dg = e.gamma - baseOrient.g;

      // 3D slice normal follows physical phone orientation
      euler.set(THREE.MathUtils.degToRad(db * 1.15), THREE.MathUtils.degToRad(da * 0.4), THREE.MathUtils.degToRad(-dg * 1.15), 'YXZ');
      vec.set(0, -1, 0).applyEuler(euler).normalize();
      liveRef.current.nx = vec.x;
      liveRef.current.ny = vec.y;
      liveRef.current.nz = vec.z;

      // Off-axis perspective shifts smoothly with phone yaw/pitch relative to desktop monitor
      liveRef.current.viewX = THREE.MathUtils.clamp(-da / 35 + dg / 65, -1, 1);
      liveRef.current.viewY = THREE.MathUtils.clamp(db / 35, -1, 1);

      const now = performance.now();
      if (now - lastSend >= 20) {
        lastSend = now;
        sendPacket();
      }
    };

    // Lightweight 32x24 optical flow on live rear camera to also capture lateral translation / proximity!
    const flowCanvas = document.createElement('canvas');
    flowCanvas.width = 32;
    flowCanvas.height = 24;
    const fCtx = flowCanvas.getContext('2d', { willReadFrequently: true });
    let prevLuma: Float32Array | null = null;
    let rafId = 0;

    const sampleFlow = () => {
      rafId = requestAnimationFrame(sampleFlow);
      const v = videoRef.current;
      if (!fCtx || !v || v.readyState < 2) return;
      fCtx.drawImage(v, 0, 0, 32, 24);
      const data = fCtx.getImageData(0, 0, 32, 24).data;
      const luma = new Float32Array(32 * 24);
      for (let i = 0; i < luma.length; i++) {
        luma[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
      }
      if (prevLuma) {
        // Compute coarse horizontal/vertical optical flow shift
        let sumDx = 0, sumDy = 0, weight = 0;
        for (let y = 2; y < 22; y += 2) {
          for (let x = 2; x < 30; x += 2) {
            const idx = y * 32 + x;
            const gx = luma[idx + 1] - luma[idx - 1];
            const gy = luma[idx + 32] - luma[idx - 32];
            const dt = luma[idx] - prevLuma[idx];
            const mag = gx * gx + gy * gy;
            if (mag > 45) {
              sumDx += (-dt * gx) / (mag + 20);
              sumDy += (-dt * gy) / (mag + 20);
              weight++;
            }
          }
        }
        if (weight > 10) {
          const dx = THREE.MathUtils.clamp(sumDx / weight, -0.4, 0.4);
          const dy = THREE.MathUtils.clamp(sumDy / weight, -0.4, 0.4);
          liveRef.current.viewX = THREE.MathUtils.clamp(liveRef.current.viewX + dx * 0.08, -1, 1);
          liveRef.current.viewY = THREE.MathUtils.clamp(liveRef.current.viewY - dy * 0.08, -1, 1);
        }
      }
      prevLuma = luma;
    };
    rafId = requestAnimationFrame(sampleFlow);

    window.addEventListener('deviceorientation', onOrient);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('deviceorientation', onOrient);
    };
  }, [status, sendPacket]);

  useEffect(() => {
    return () => {
      stopLiveCamera(streamRef.current, videoRef.current);
      connRef.current?.close();
      peerRef.current?.destroy();
    };
  }, []);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full bg-[#060910] text-white overflow-hidden select-none">
      {/* LIVE Phone Rear Camera Viewfinder (lets you aim through the phone at the desktop 3D monitor!) */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
          camActive ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Glowing Physical Slice-Frame Reticle Overlay */}
      <div className="relative z-10 w-full h-full p-4 flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <div className="h-10 px-3.5 alq-glass flex items-center gap-2 text-[12px] font-bold">
            <span className={`w-2.5 h-2.5 rounded-full ${status === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-white'}`} />
            <span>{status === 'live' ? t('الكاميرا متصلة', 'Camera Live') : 'MRI QR'}</span>
          </div>
          <div className="h-10 px-3 alq-glass flex items-center gap-1.5 text-[11.5px] font-bold">
            {camActive ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
            <span>{camActive ? 'ON' : 'OFF'}</span>
          </div>
        </div>

        {/* Center Transparent Slicing Window Frame */}
        <div className="flex-1 my-4 rounded-[20px] border-2 border-white/70 shadow-[0_0_30px_rgba(56,189,248,0.35),inset_0_0_24px_rgba(56,189,248,0.18)] flex items-center justify-center">
          {status !== 'live' && (
            <button onClick={() => void startWand()} className="h-14 px-8 alq-glass-cyan text-[15px] font-extrabold">
              {status === 'connecting' ? '…' : t('تشغيل كاميرا القطع', 'Start Camera Wand')}
            </button>
          )}
        </div>

        {/* Bottom Minimal Controls */}
        {status === 'live' && (
          <div className="alq-glass p-3 space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold">{t('العمق', 'Depth')}</span>
              <input
                type="range"
                min={-65}
                max={65}
                value={Math.round(depth * 100)}
                onChange={(e) => {
                  const v = Number(e.target.value) / 100;
                  setDepth(v);
                  liveRef.current.depth = v;
                  sendPacket();
                }}
                className="flex-1 accent-white"
              />
              <span className="font-mono text-[11px] w-8 text-center">{Math.round(depth * 100)}</span>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => {
                  const next = !locked;
                  setLocked(next);
                  liveRef.current.locked = next;
                  sendPacket();
                }}
                className={`flex-1 h-10 font-bold text-[12px] flex items-center justify-center gap-1.5 ${locked ? 'alq-glass-cyan' : 'alq-glass-pill'}`}
              >
                {locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                <span>{locked ? t('مقفول', 'Locked') : t('قفل', 'Lock')}</span>
              </button>
              <button
                onClick={() => {
                  const order: ColorPaletteId[] = ['mri', 'thermal', 'xray'];
                  const next = order[(order.indexOf(palette) + 1) % order.length];
                  setPalette(next);
                  liveRef.current.palette = next;
                  sendPacket();
                }}
                className="flex-1 h-10 alq-glass-pill font-bold text-[12px] uppercase flex items-center justify-center gap-1.5"
              >
                <Palette className="w-4 h-4" />
                <span>{palette}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default VolumetricSliceWandLab;
