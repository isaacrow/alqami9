import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import QRCode from 'qrcode';
import {
  Camera,
  CameraOff,
  ChevronDown,
  Lock,
  Unlock,
  Ruler,
  Scissors,
  RotateCcw,
  Maximize2,
  Layers,
  Scan,
  Check,
  Trash2,
  Search,
  X,
  Eye,
  QrCode,
  Wifi,
  Smartphone,
  Hand,
  Orbit,
  Wind,
  Sparkles,
  Palette,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from './arCamera';
import {
  PhoneSpatialPacket,
  publishDesktopModelState,
  sharedPhoneState,
  startDesktopSpatialHost,
  subscribeSpatialPhone,
} from './spatialRelay';

type SliceAxis = 'y' | 'x' | 'z' | 'diag' | 'cam';
type VisualStyle = 'pbr' | 'mri' | 'xray';

interface HoloBandSpec {
  id: string;
  ar: string;
  en: string;
  color: string;
  yBand: [number, number];
}

const HOLO_BANDS: HoloBandSpec[] = [
  { id: 'epigraphy', ar: 'النقوش', en: 'Epigraphy', color: '#ff6b2b', yBand: [0.05, 0.45] },
  { id: 'metal', ar: 'المعدن', en: 'Metal', color: '#f59e0b', yBand: [-0.25, 0.25] },
  { id: 'pigment', ar: 'الأصباغ', en: 'Pigment', color: '#fb7185', yBand: [0.15, 0.65] },
  { id: 'core', ar: 'البنية', en: 'Core', color: '#38bdf8', yBand: [-0.55, -0.05] },
  { id: 'all', ar: 'الكل', en: 'All', color: '#34d399', yBand: [-0.7, 0.7] },
];

const ARCHIVE_SLICES = [
  { id: 'AX-01', pos: 0.62 },
  { id: 'AX-02', pos: 0.44 },
  { id: 'AX-03', pos: 0.26 },
  { id: 'AX-04', pos: 0.08 },
  { id: 'AX-05', pos: -0.1 },
  { id: 'AX-06', pos: -0.28 },
  { id: 'AX-07', pos: -0.46 },
  { id: 'AX-08', pos: -0.64 },
];

// MediaPipe 21-joint hand bone connections for live optical skeleton rendering (TouchDesigner video)
const HAND_BONES: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

interface MeasurePair {
  id: string;
  p1Local: THREE.Vector3;
  p2Local: THREE.Vector3;
  distMm: number;
}

interface ProjectedMeasure {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mx: number;
  my: number;
  distMm: number;
}

interface CatalogEntry {
  id: string;
  title: { ar: string; en: string };
  image?: string;
  kind: 'glb' | 'volumetric-mri' | 'volumetric-dental';
  glb?: string;
  maxMm: number;
}

// ── 1. VOLUMETRIC RAYMARCHED 3D MRI HEAD + DENTAL CT JAW SHADER (SLICE-AR Video 2!) ─────────────────────────────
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
  uniform int uVolumeKind; // 0 = MRI Head, 1 = Real Dental CT Jaw & Teeth
  uniform float uSliceActive;
  uniform float uCutFlash;
  uniform vec3 uCamLocal;
  uniform mat4 uInvModel;
  varying vec3 vWorldPos;

  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
    vec3 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h) - r;
  }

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

  // Real Dental CT Jaw & 28-Tooth Arch Volumetric SDF (SLICE-AR Video 2!)
  // Returns vec2(signedDistance, materialId: 0.0 = bone, 1.0 = bright tooth enamel)
  vec2 dentalSDF(vec3 p) {
    vec3 q = vec3(abs(p.x), p.y, p.z);
    // Horseshoe arch distance in XZ (anterior at +z, posterior rami toward -z)
    float archR = length(vec2(q.x * 1.05, max(0.0, q.z - 0.04) * 1.08));
    float archBack = abs(q.x - 0.44);
    float archDist = q.z >= 0.04 ? abs(archR - 0.44) : archBack;

    // Lower Mandible horseshoe body
    float mandBody = length(vec2(archDist, (q.y + 0.27) * 0.72)) - 0.088;
    mandBody = max(mandBody, -q.z - 0.36);
    // Chin prominence (mental protuberance)
    float chin = length((p - vec3(0.0, -0.34, 0.45)) / vec3(0.18, 0.11, 0.09)) * 0.09 - 0.085;
    // Ascending mandibular rami & condyles (left & right vertical wings at rear)
    float ramus = sdCapsule(q, vec3(0.45, -0.22, -0.26), vec3(0.50, 0.32, -0.44), 0.072);
    float coronoid = sdCapsule(q, vec3(0.44, -0.10, -0.18), vec3(0.47, 0.24, -0.20), 0.048);
    float mandible = smin(smin(mandBody, chin, 0.05), smin(ramus, coronoid, 0.04), 0.06);

    // Upper Maxilla alveolar arch + zygomatic/nasal bridge
    float maxBody = length(vec2(archDist, (q.y - 0.26) * 0.75)) - 0.086;
    maxBody = max(maxBody, -q.z - 0.24);
    float palate = max(abs(q.y - 0.30) - 0.032, length(vec2(q.x * 1.1, q.z - 0.02)) - 0.42);
    float zygoma = sdCapsule(q, vec3(0.36, 0.34, 0.14), vec3(0.56, 0.38, -0.16), 0.055);
    float maxilla = smin(smin(maxBody, palate, 0.05), zygoma, 0.05);
    // Carve nasal piriform aperture in upper center
    float nasalHole = length((p - vec3(0.0, 0.38, 0.42)) / vec3(0.11, 0.13, 0.16)) * 0.11 - 0.10;
    maxilla = max(maxilla, -nasalHole);

    float bone = min(mandible, maxilla);

    // 28 Sculpted Teeth (14 upper + 14 lower arranged smoothly along the horseshoe arch!)
    float ang = atan(p.x, p.z + 0.02);
    float toothCount = 14.0;
    float sector = 2.18 / toothCount;
    float idx = clamp(floor((ang + 1.09) / sector + 0.5), 0.0, toothCount);
    float tAng = -1.09 + idx * sector;
    vec2 tXZ = vec2(sin(tAng) * 0.415, cos(tAng) * 0.405 + 0.02);
    vec3 tp = vec3(p.x - tXZ.x, p.y, p.z - tXZ.y);
    float isMolar = smoothstep(0.55, 1.05, abs(tAng));
    vec3 crownScale = vec3(0.034 + isMolar * 0.011, 0.072, 0.032 + isMolar * 0.012);
    float lowerTooth = (length((tp - vec3(0.0, -0.075, 0.0)) / crownScale) - 1.0) * 0.035;
    float upperTooth = (length((tp - vec3(0.0,  0.078, 0.0)) / crownScale) - 1.0) * 0.035;
    // Dental roots reaching into bone sockets!
    float lowerRoot = sdCapsule(tp, vec3(0.0, -0.11, 0.0), vec3(0.0, -0.25, 0.0), 0.017);
    float upperRoot = sdCapsule(tp, vec3(0.0,  0.11, 0.0), vec3(0.0,  0.25, 0.0), 0.017);
    float teeth = min(min(lowerTooth, upperTooth), min(lowerRoot, upperRoot));

    // Mental foramen (tiny nerve hole on lower jawbone, seen in Video 2 00:15!)
    float foramen = length(q - vec3(0.24, -0.27, 0.37)) - 0.024;
    bone = max(bone, -foramen);

    if (teeth < bone) return vec2(teeth, 1.0);
    return vec2(bone, 0.0);
  }

  float sceneSDF(vec3 p) {
    return uVolumeKind == 1 ? dentalSDF(p).x : headSDF(p);
  }

  float mriTissue(vec3 p, float sdf) {
    float skull = exp(-pow((sdf + 0.055) * 32.0, 2.0)) * 0.56;
    vec3 bPos = (p - vec3(0.0, 0.19, -0.02)) / vec3(0.45, 0.48, 0.53);
    float bLen = length(bPos);
    float inBrain = smoothstep(0.96, 0.78, bLen);
    float fissure = smoothstep(0.0, 0.048, abs(p.x));
    vec3 f = p * 13.5;
    float w1 = sin(f.x + cos(f.y * 1.25 + f.z * 1.15)) * cos(f.z + sin(f.x * 1.15 - f.y * 1.2));
    float gyri = 1.0 - abs(w1);
    float fine = 0.5 + 0.5 * sin(p.x * 26.0 + cos(p.z * 22.0)) * cos(p.y * 24.0 - p.x * 19.0);
    vec3 vPos = vec3(abs(p.x) - 0.085, (p.y - 0.17) * 1.55, (p.z + 0.02) * 0.85);
    float ventricles = smoothstep(0.115, 0.045, length(vPos));
    float whiteMatter = smoothstep(0.62, 0.24, bLen) * 0.34;
    float stem = exp(-length(p.xz - vec2(0.0, -0.10)) * 13.0) * smoothstep(0.15, -0.15, p.y) * 0.52;
    float sinus = smoothstep(0.18, 0.05, length(p - vec3(0.0, -0.12, 0.34)));
    float tissue = 0.16 + skull + inBrain * fissure * (0.14 + gyri * 0.34 + fine * 0.14 + whiteMatter) + stem;
    tissue -= ventricles * 0.48 + sinus * 0.35;
    return clamp(tissue, 0.05, 0.94);
  }

  vec3 mapColor(float v, int pal) {
    if (pal == 2) {
      vec3 c0 = vec3(0.04, 0.10, 0.28);
      vec3 c1 = vec3(0.08, 0.78, 0.98);
      vec3 c2 = vec3(0.96, 0.99, 1.00);
      return v < 0.55 ? mix(c0, c1, v / 0.55) : mix(c1, c2, (v - 0.55) / 0.45);
    }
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
      sceneSDF(p + e.xyy) - sceneSDF(p - e.xyy),
      sceneSDF(p + e.yxy) - sceneSDF(p - e.yxy),
      sceneSDF(p + e.yyx) - sceneSDF(p - e.yyx)
    ));
  }

  vec3 dentalShade(vec3 p, float sdf, float matId, float light, float fresnel, bool isCut) {
    // Realistic Hounsfield CT Bone & Enamel palette (exact SLICE-AR Video 2 look!)
    float trabecular = 0.5 + 0.5 * sin(p.x * 38.0 + cos(p.z * 34.0)) * cos(p.y * 42.0 + p.x * 24.0);
    float corticalRim = smoothstep(-0.045, -0.002, sdf);
    vec3 enamelCol = vec3(0.96, 0.96, 0.93);
    vec3 boneOuter = vec3(0.84, 0.76, 0.58);
    vec3 boneShadow = vec3(0.32, 0.27, 0.19);
    vec3 marrowCore = vec3(0.18, 0.14, 0.10);
    if (isCut) {
      // Cross-section reveals dark pulp canal / porous trabecular interior framed by crisp cortical bone rim!
      vec3 inner = matId > 0.5
        ? mix(vec3(0.24, 0.21, 0.17), enamelCol, corticalRim)
        : mix(marrowCore + trabecular * 0.18, boneOuter, corticalRim);
      return inner;
    }
    vec3 base = matId > 0.5 ? enamelCol : mix(boneShadow, boneOuter, 0.35 + light * 0.65);
    base *= (0.72 + light * 0.42);
    base += vec3(0.16, 0.14, 0.10) * fresnel;
    return base;
  }

  vec2 intersectBox(vec3 ro, vec3 rd) {
    vec3 invR = 1.0 / rd;
    vec3 tbot = invR * (vec3(-0.92) - ro);
    vec3 ttop = invR * (vec3(0.92) - ro);
    vec3 tmin = min(ttop, tbot);
    vec3 tmax = max(ttop, tbot);
    return vec2(max(max(max(tmin.x, tmin.y), tmin.z), 0.0), min(min(tmax.x, tmax.y), tmax.z));
  }

  void main() {
    vec3 pLocal = (uInvModel * vec4(vWorldPos, 1.0)).xyz;
    vec3 ro = uCamLocal;
    vec3 rd = normalize(pLocal - ro);
    vec2 hit = intersectBox(ro, rd);
    if (hit.x > hit.y) discard;

    vec3 nPlane = normalize(uPlaneNormal);
    float cPlane = uPlaneConstant;
    float tStart = hit.x;
    float tEnd = hit.y;
    bool hitSliceFace = false;

    if (uSliceActive > 0.5) {
      float denom = dot(rd, nPlane);
      float d0 = dot(ro + rd * tStart, nPlane) + cPlane;
      float d1 = dot(ro + rd * tEnd, nPlane) + cPlane;
      if (d0 < 0.0 && d1 < 0.0) discard;
      if (abs(denom) > 1e-5) {
        float tPlane = -(dot(ro, nPlane) + cPlane) / denom;
        if (d0 < 0.0 && tPlane > tStart && tPlane < tEnd) {
          tStart = tPlane;
          hitSliceFace = true;
        } else if (d1 < 0.0 && tPlane > tStart && tPlane < tEnd) {
          tEnd = tPlane;
        }
      }
    }

    if (hitSliceFace) {
      vec3 pCut = ro + rd * tStart;
      if (uVolumeKind == 1) {
        vec2 dm = dentalSDF(pCut);
        if (dm.x <= 0.0) {
          vec3 col = uPalette == 0
            ? dentalShade(pCut, dm.x, dm.y, 0.85, 0.0, true)
            : mapColor(clamp(0.35 + dm.y * 0.5 + smoothstep(-0.04, 0.0, dm.x) * 0.25, 0.0, 1.0), uPalette);
          col += vec3(0.42, 0.86, 1.0) * uCutFlash * 0.28;
          gl_FragColor = vec4(col, 0.99);
          return;
        }
      } else {
        float sdfCut = headSDF(pCut);
        if (sdfCut <= 0.0) {
          float tissue = mriTissue(pCut, sdfCut);
          float rimGlow = exp(sdfCut * 18.0) * (0.42 + uCutFlash * 0.45);
          vec3 col = mapColor(clamp(tissue + rimGlow * 0.32, 0.0, 1.0), uPalette);
          col += vec3(0.55, 0.92, 1.0) * (rimGlow + uCutFlash * 0.48);
          gl_FragColor = vec4(col, 0.99);
          return;
        }
      }
    }

    float t = tStart;
    for (int i = 0; i < 72; i++) {
      if (t > tEnd) break;
      vec3 p = ro + rd * t;
      vec2 dm = uVolumeKind == 1 ? dentalSDF(p) : vec2(headSDF(p), 0.0);
      float d = dm.x;
      if (d < 0.004) {
        vec3 n = calcNormal(p);
        float ndv = clamp(dot(n, -rd), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.9);
        float light = clamp(dot(n, normalize(vec3(0.38, 0.82, 0.65))) * 0.5 + 0.5, 0.0, 1.0);
        vec3 col;
        if (uVolumeKind == 1 && uPalette == 0) {
          col = dentalShade(p, d, dm.y, light, fresnel, false);
        } else {
          float tissue = uVolumeKind == 1 ? (0.35 + dm.y * 0.52) : mriTissue(p, d);
          float val = clamp(0.24 + tissue * 0.42 + light * 0.24 + fresnel * 0.25, 0.05, 0.98);
          col = mapColor(val, uPalette);
          col += vec3(0.34, 0.16, 0.82) * fresnel * 0.30;
        }
        if (uSliceActive > 0.5) {
          float planeDist = dot(p, nPlane) + cPlane;
          float cutRim = smoothstep(0.048, 0.0, planeDist);
          col += vec3(0.65, 0.96, 1.0) * cutRim * (0.45 + uCutFlash * 0.5);
        }
        gl_FragColor = vec4(col, 0.97);
        return;
      }
      t += max(0.010, d * 0.82);
    }
    discard;
  }
`;

// ── 2. VIOLET/INDIGO HOLOGRAPHIC PROJECTION CONE SHADER (MRI Video 00:00-00:14) ───────────────────────────────────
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
    float lengthFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
    float scan = 0.84 + 0.16 * sin(vUv.y * 32.0 - uTime * 2.4);
    vec3 deepViolet = vec3(0.46, 0.20, 0.98);
    vec3 softIndigo = vec3(0.26, 0.48, 1.00);
    vec3 col = mix(softIndigo, deepViolet, vUv.y);
    gl_FragColor = vec4(col, edgeFade * lengthFade * scan * 0.60);
  }
`;

// ── 3. FALSE-COLOR VOLUMETRIC SHADER + SOLID STENCIL CROSS-SECTION CAP FOR ANY GLB ARTIFACT ───────────────────────
const GLB_FALSE_VERT = /* glsl */ `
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

const GLB_FALSE_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uPlaneNormal;
  uniform float uPlaneConstant;
  uniform float uSliceActive;
  uniform float uCutFlash;
  uniform int uPalette;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying vec3 vViewDir;

  vec3 mapColor(float v, int pal) {
    if (pal == 2) {
      return v < 0.5
        ? mix(vec3(0.04, 0.14, 0.34), vec3(0.12, 0.78, 0.98), v * 2.0)
        : mix(vec3(0.12, 0.78, 0.98), vec3(0.95, 0.99, 1.0), (v - 0.5) * 2.0);
    }
    vec3 c0 = vec3(0.22, 0.08, 0.68);
    vec3 c1 = vec3(0.05, 0.68, 0.78);
    vec3 c2 = vec3(0.96, 0.96, 0.26);
    return v < 0.5 ? mix(c0, c1, v * 2.0) : mix(c1, c2, (v - 0.5) * 2.0);
  }

  void main() {
    float d = dot(vWorldPos, uPlaneNormal) + uPlaneConstant;
    if (uSliceActive > 0.5 && d < 0.0) discard;
    float fresnel = pow(1.0 - abs(dot(normalize(vNormalDir), normalize(vViewDir))), 1.5);
    float light = clamp(dot(normalize(vNormalDir), normalize(vec3(0.4, 0.8, 0.5))) * 0.5 + 0.5, 0.0, 1.0);
    float cutRim = uSliceActive > 0.5 ? smoothstep(0.055, 0.0, d) : 0.0;
    vec3 col = mapColor(clamp(0.22 + light * 0.45 + fresnel * 0.36, 0.0, 1.0), uPalette);
    col += vec3(0.65, 0.96, 1.0) * cutRim * (0.78 + uCutFlash * 0.65);
    gl_FragColor = vec4(col, 0.96);
  }
`;

// Solid Stencil Cross-Section Cap Shader: high-contrast CT/MRI & museum tomography interior (never blown-out white!)
const SOLID_CAP_FRAG = /* glsl */ `
  precision highp float;
  uniform int uStyleMode; // 0 = PBR museum CT mineral/bronze tomography, 1 = MRI, 2 = X-Ray
  uniform float uCutFlash;
  varying vec3 vWorldPos;

  void main() {
    float r = length(vWorldPos.xyz);
    float rings = sin(r * 28.0) * 0.5 + 0.5;
    float fineStrata = sin(vWorldPos.y * 42.0 + sin(vWorldPos.x * 16.0) * 1.4) * 0.5 + 0.5;
    float grain = sin(vWorldPos.x * 30.0 + cos(vWorldPos.y * 26.0)) * cos(vWorldPos.z * 28.0) * 0.5 + 0.5;
    float cortex = smoothstep(0.28, 0.62, r);
    float v = clamp(0.18 + rings * 0.28 + fineStrata * 0.24 + grain * 0.18 + cortex * 0.22, 0.0, 1.0);
    // Subtle dark millimeter CT micro-grid for instant depth perception
    float gx = abs(fract(vWorldPos.x * 12.0) - 0.5);
    float gy = abs(fract(vWorldPos.y * 12.0) - 0.5);
    float gridLine = smoothstep(0.46, 0.495, max(gx, gy));

    vec3 col;
    if (uStyleMode == 1) {
      vec3 c0 = vec3(0.05, 0.16, 0.54);
      vec3 c1 = vec3(0.04, 0.62, 0.58);
      vec3 c2 = vec3(0.92, 0.84, 0.22);
      col = v < 0.5 ? mix(c0, c1, v * 2.0) : mix(c1, c2, (v - 0.5) * 2.0);
    } else if (uStyleMode == 2) {
      col = mix(vec3(0.04, 0.18, 0.38), vec3(0.45, 0.86, 0.96), v);
    } else {
      // High-contrast museum artifact CT cross-section (charcoal core -> warm antique bronze/stone strata -> bright cortical rim)
      vec3 core = vec3(0.10, 0.12, 0.16);
      vec3 mid  = vec3(0.38, 0.31, 0.23);
      vec3 rim  = vec3(0.68, 0.58, 0.43);
      col = v < 0.55 ? mix(core, mid, v / 0.55) : mix(mid, rim, (v - 0.55) / 0.45);
    }
    col = mix(col, col * 1.28 + vec3(0.04, 0.12, 0.16), gridLine * 0.32);
    col += vec3(0.24, 0.68, 0.82) * uCutFlash * 0.24;
    gl_FragColor = vec4(col, 0.99);
  }
`;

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

function parseArtifactMaxMm(artifact: AlqamiArtifact): number {
  const raw = artifact.details?.dimensions || '';
  const nums =
    raw
      .match(/\d+(?:\.\d+)?/g)
      ?.map(Number)
      .filter((n) => Number.isFinite(n) && n > 0 && n < 500) || [];
  if (!nums.length) return 280;
  const maxVal = Math.max(...nums);
  if (/mm|مم/i.test(raw)) return Math.max(20, Math.min(2500, maxVal));
  if (/m\b|متر/i.test(raw) && !/cm|سم/i.test(raw)) return Math.max(100, Math.min(3500, maxVal * 1000));
  return Math.max(30, Math.min(2500, maxVal * 10));
}

export interface SliceARLabProps {
  initialArtifactId?: string;
  lang?: 'ar' | 'en';
}

export const SliceARLab: React.FC<SliceARLabProps> = ({ initialArtifactId, lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const catalog = useMemo<CatalogEntry[]>(() => {
    const glbs: CatalogEntry[] = ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model.flat).map((a) => ({
      id: a.id,
      title: a.title,
      image: a.image,
      kind: 'glb',
      glb: a.model.glb.includes('/models/alkafeel/')
        ? a.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
        : a.model.glb,
      maxMm: parseArtifactMaxMm(a),
    }));
    const mriEntry: CatalogEntry = {
      id: 'mri-head',
      title: { ar: 'مسح MRI ثلاثي الأبعاد (صلب)', en: '3D Volumetric MRI Head' },
      kind: 'volumetric-mri',
      maxMm: 220,
    };
    return [glbs[0] ? glbs[0] : mriEntry, ...glbs.slice(1), mriEntry];
  }, []);

  const [item, setItem] = useState<CatalogEntry>(() => {
    if (initialArtifactId) {
      const m = catalog.find((c) => c.id.toLowerCase() === initialArtifactId.toLowerCase());
      if (m) return m;
    }
    return catalog.find((c) => c.id === 'KFL-KSH-2165') || catalog[0];
  });

  // ── SLICE-AR 2.0 Core Controls ──
  const [sliceActive, setSliceActive] = useState<boolean>(true);
  const [sliceLocked, setSliceLocked] = useState<boolean>(false);
  const [measureActive, setMeasureActive] = useState<boolean>(false);
  const [solidCap, setSolidCap] = useState<boolean>(true);
  const [scale1to1, setScale1to1] = useState<boolean>(false);
  const [arCameraOn, setArCameraOn] = useState<boolean>(false);
  const [arBusy, setArBusy] = useState<boolean>(false);
  const [sliceAxis, setSliceAxis] = useState<SliceAxis>('y');
  const [slicePos, setSlicePos] = useState<number>(0.18);
  const [sliceTilt, setSliceTilt] = useState<number>(0);
  const [visualStyle, setVisualStyle] = useState<VisualStyle>('pbr');

  // ── Feature 1 (Image 1 + MRI Video): Out-of-Screen 3D Window + QR Phone Wand ──
  const [window3dOn, setWindow3dOn] = useState<boolean>(false);
  const [qrOpen, setQrOpen] = useState<boolean>(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pairUrl, setPairUrl] = useState<string>('');
  const [phoneConnected, setPhoneConnected] = useState<boolean>(sharedPhoneState.connected);

  // ── Feature 2 (Image 3 + TouchDesigner 2-Hand Video): Optical Sensor + CAM + HANDS + Region Bands + 4x2 Slices ──
  const [sensorCamOn, setSensorCamOn] = useState<boolean>(false);
  const [handsOn, setHandsOn] = useState<boolean>(false);
  const [holoShellOn, setHoloShellOn] = useState<boolean>(false);
  const [holoBandId, setHoloBandId] = useState<string>('epigraphy');
  const [explode, setExplode] = useState<number>(0.0);
  const [showSlices, setShowSlices] = useState<boolean>(false);
  const [pointCount, setPointCount] = useState<number>(0);
  const [telemetry, setTelemetry] = useState({ hands: 0, fps: 60 });

  // ── Feature 3 (Apple Vision Pro Splat Portal Video): Spring Volumetric Orb <-> Full 3D Spatial Vault ──
  const [portalMode, setPortalMode] = useState<'off' | 'orb' | 'expanded'>('off');

  // ── Feature 4 (Bit Studio × Hokusai): Live Microphone Aerodynamic Wind / Breath Sensor ──
  const [windOn, setWindOn] = useState<boolean>(false);
  const [windSpeed, setWindSpeed] = useState<number>(0);

  // ── Feature 5 (SLICE-AR Dental CT Video 2): Interactive 4-Stage "How It Works" Volumetric Pipeline ──
  // 0 = off, 1 = 268 CT Slices Stack, 2 = 3D Voxel Reconstruction, 3 = GPU Raymarching Rays, 4 = 6-DOF AR Blade
  const [pipelineStage, setPipelineStage] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [pipelineSliceNo, setPipelineSliceNo] = useState<number>(134);

  // ── UI State ──
  const [loading, setLoading] = useState<boolean>(true);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [toast, setToast] = useState<string>('');
  const [pendingPointScreen, setPendingPointScreen] = useState<{ x: number; y: number } | null>(null);
  const [projectedMeasures, setProjectedMeasures] = useState<ProjectedMeasure[]>([]);
  const [measureCount, setMeasureCount] = useState<number>(0);

  const activeHoloBand = useMemo(() => HOLO_BANDS.find((b) => b.id === holoBandId) ?? HOLO_BANDS[0], [holoBandId]);

  // ── Refs ──
  const mountRef = useRef<HTMLDivElement | null>(null);
  const arVideoRef = useRef<HTMLVideoElement | null>(null);
  const arStreamRef = useRef<MediaStream | null>(null);
  const sensorVideoRef = useRef<HTMLVideoElement | null>(null);
  const sensorStreamRef = useRef<MediaStream | null>(null);
  const monoCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const windEnergyRef = useRef<number>(0);
  const windDirRef = useRef<{ x: number; y: number }>({ x: 1, y: 0.1 });
  const manualGustRef = useRef<number>(0);

  // Live tracked 21-joint MediaPipe hand skeletons + midpoint grab position (TouchDesigner video!)
  const handLandmarksRef = useRef<Array<Array<{ x: number; y: number; z: number }>>>([]);
  const handOffsetRef = useRef<{ tx: number; ty: number; x: number; y: number }>({ tx: 0, ty: 0, x: 0, y: 0 });

  const gyroBaseRef = useRef<{ alpha: number; beta: number; gamma: number } | null>(null);
  const gyroDeltaRef = useRef<{ yaw: number; pitch: number; roll: number }>({ yaw: 0, pitch: 0, roll: 0 });
  const eyeRef = useRef({ tx: 0.14, ty: 0.08, tz: 2.55, x: 0.14, y: 0.08, z: 2.55 });
  const remotePhoneRef = useRef<{
    active: boolean;
    normal: THREE.Vector3;
    depth: number;
    viewX: number;
    viewY: number;
    viewZ: number;
  }>({
    active: sharedPhoneState.connected,
    normal: new THREE.Vector3(0, -1, 0),
    depth: sharedPhoneState.lastPacket?.depth ?? 0.18,
    viewX: 0,
    viewY: 0,
    viewZ: 1,
  });

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2400);
  }, []);

  const stateRef = useRef({
    sliceActive,
    sliceLocked,
    measureActive,
    solidCap,
    scale1to1,
    arCameraOn,
    sliceAxis,
    slicePos,
    sliceTilt,
    visualStyle,
    window3dOn,
    holoShellOn,
    holoBand: activeHoloBand,
    explode,
    windOn,
    portalMode,
    pipelineStage,
    maxMm: item.maxMm,
  });
  stateRef.current = {
    sliceActive,
    sliceLocked,
    measureActive,
    solidCap,
    scale1to1,
    arCameraOn,
    sliceAxis,
    slicePos,
    sliceTilt,
    visualStyle,
    window3dOn,
    holoShellOn,
    holoBand: activeHoloBand,
    explode,
    windOn,
    portalMode,
    pipelineStage,
    maxMm: item.maxMm,
  };

  const sceneRefs = useRef<{
    renderer?: THREE.WebGLRenderer;
    camera?: THREE.PerspectiveCamera;
    pivot?: THREE.Group;
    modelGroup?: THREE.Group;
    solidGroup?: THREE.Group;
    clipPlane: THREE.Plane;
    lockedLocalPlane: THREE.Plane | null;
    orbit: { yaw: number; pitch: number; dist: number; scale: number };
    pendingLocal: THREE.Vector3 | null;
    pairs: MeasurePair[];
  }>({
    clipPlane: new THREE.Plane(new THREE.Vector3(0, -1, 0), 100),
    lockedLocalPlane: null,
    orbit: { yaw: 0.32, pitch: 0.2, dist: 2.35, scale: 1.0 },
    pendingLocal: null,
    pairs: [],
  });

  // ── Shared Front Optical Sensor Camera Helper (CAM, HANDS, Cam 3D Face Tracking) ──
  const ensureSensorCamera = useCallback(async (): Promise<boolean> => {
    if (sensorStreamRef.current && sensorStreamRef.current.active) return true;
    if (!sensorVideoRef.current) return false;
    try {
      const [{ stream }] = await Promise.all([
        startLiveCamera(sensorVideoRef.current, 'user'),
        requestGyroPermission(),
      ]);
      sensorStreamRef.current = stream;
      setSensorCamOn(true);
      return true;
    } catch {
      return false;
    }
  }, []);

  const stopSensorCameraIfUnused = useCallback((nextCam: boolean, nextHands: boolean, next3d: boolean) => {
    if (!nextCam && !nextHands && !next3d) {
      stopLiveCamera(sensorStreamRef.current, sensorVideoRef.current);
      sensorStreamRef.current = null;
      handLandmarksRef.current = [];
      setSensorCamOn(false);
    }
  }, []);

  const toggleSensorCam = useCallback(async () => {
    spatialSound.playPinchTap();
    if (sensorCamOn) {
      setHandsOn(false);
      setWindow3dOn(false);
      stopLiveCamera(sensorStreamRef.current, sensorVideoRef.current);
      sensorStreamRef.current = null;
      handLandmarksRef.current = [];
      setSensorCamOn(false);
      return;
    }
    const ok = await ensureSensorCamera();
    if (!ok) flashToast(t('تعذّر تشغيل الكاميرا', 'Camera unavailable'));
  }, [sensorCamOn, ensureSensorCamera, flashToast, t]);

  const toggleHands = useCallback(async () => {
    spatialSound.playPinchTap();
    if (handsOn) {
      setHandsOn(false);
      handLandmarksRef.current = [];
      handOffsetRef.current.tx = 0;
      handOffsetRef.current.ty = 0;
      stopSensorCameraIfUnused(sensorCamOn, false, window3dOn);
      return;
    }
    const ok = await ensureSensorCamera();
    if (ok) {
      setHandsOn(true);
      setHoloShellOn(true);
      setShowSlices(true);
    } else {
      setHoloShellOn((v) => !v);
      setShowSlices(true);
      flashToast(t('الوضع الهولوغرافي اليدوي', 'Manual Holo Mode'));
    }
  }, [handsOn, sensorCamOn, window3dOn, ensureSensorCamera, stopSensorCameraIfUnused, flashToast, t]);

  const toggleWindow3D = useCallback(async () => {
    spatialSound.playPinchTap();
    if (window3dOn) {
      setWindow3dOn(false);
      eyeRef.current.tx = 0.14;
      eyeRef.current.ty = 0.08;
      eyeRef.current.tz = 2.55;
      stopSensorCameraIfUnused(sensorCamOn, handsOn, false);
      return;
    }
    setWindow3dOn(true);
    void ensureSensorCamera();
  }, [window3dOn, sensorCamOn, handsOn, ensureSensorCamera, stopSensorCameraIfUnused]);

  const openQrPairing = useCallback(() => {
    spatialSound.playPinchTap();
    setQrOpen(true);
    startDesktopSpatialHost((s) => {
      setPairUrl(s.url);
      void QRCode.toDataURL(s.url, { width: 220, margin: 1 }).then(setQrDataUrl);
      setPhoneConnected(s.state === 'connected');
      if (s.state === 'connected') {
        setQrOpen(false);
        spatialSound.playAlqamiChime();
      }
    });
  }, []);

  const toggleAR = useCallback(async () => {
    spatialSound.playPinchTap();
    if (arCameraOn) {
      stopLiveCamera(arStreamRef.current, arVideoRef.current);
      arStreamRef.current = null;
      gyroBaseRef.current = null;
      gyroDeltaRef.current = { yaw: 0, pitch: 0, roll: 0 };
      setArCameraOn(false);
      return;
    }
    if (!arVideoRef.current || arBusy) return;
    setArBusy(true);
    try {
      const [{ stream }] = await Promise.all([
        startLiveCamera(arVideoRef.current, 'environment'),
        requestGyroPermission(),
      ]);
      arStreamRef.current = stream;
      gyroBaseRef.current = null;
      setArCameraOn(true);
      // In SLICE-AR 2.0 video, AR mode uses view-aligned screen-blade slicing!
      setSliceAxis('cam');
    } catch {
      flashToast(t('تعذّر تشغيل كاميرا AR', 'AR camera unavailable'));
      setArCameraOn(false);
    } finally {
      setArBusy(false);
    }
  }, [arCameraOn, arBusy, flashToast, t]);

  const togglePortal = useCallback(() => {
    spatialSound.playAlqamiChime();
    setPortalMode((cur) => (cur === 'off' ? 'orb' : cur === 'orb' ? 'expanded' : 'off'));
  }, []);

  const toggleWindSensor = useCallback(async () => {
    spatialSound.playPinchTap();
    if (windOn) {
      micStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      micStreamRef.current = null;
      try {
        await audioCtxRef.current?.close();
      } catch {
        /* ignore */
      }
      audioCtxRef.current = null;
      analyserRef.current = null;
      windEnergyRef.current = 0;
      setWindSpeed(0);
      setWindOn(false);
      return;
    }
    setWindOn(true);
    manualGustRef.current = 0.9;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.68;
      src.connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      flashToast(t('انفخ في المايك لتحريك الرياح', 'Blow into mic for live wind'));
    } catch {
      flashToast(t('مستشعر الرياح نشط (اسحب أو اضغط للنفخ)', 'Wind active (swipe or tap for gust)'));
    }
  }, [windOn, flashToast, t]);

  // Keep connected Phone synced to the EXACT active 3D model & shader style!
  useEffect(() => {
    publishDesktopModelState(item.id, visualStyle);
  }, [item.id, visualStyle]);

  // Unified Zero-NAT WSS Phone Spatial Relay listener (ZERO React setState storm -> instant 60fps slicing!)
  useEffect(() => {
    let lastUiSync = 0;
    const applyPkt = (pkt: PhoneSpatialPacket) => {
      remotePhoneRef.current.active = true;
      remotePhoneRef.current.normal.set(pkt.nx, pkt.ny, pkt.nz).normalize();
      remotePhoneRef.current.depth = pkt.depth;
      remotePhoneRef.current.viewX = pkt.viewX;
      remotePhoneRef.current.viewY = pkt.viewY;
      remotePhoneRef.current.viewZ = pkt.viewZ;
      eyeRef.current.tx = THREE.MathUtils.clamp(pkt.viewX * 1.45, -1.5, 1.5);
      eyeRef.current.ty = THREE.MathUtils.clamp(pkt.viewY * 1.05, -1.05, 1.05);
      eyeRef.current.tz = THREE.MathUtils.clamp(2.55 * pkt.viewZ, 1.65, 3.6);
      if (typeof pkt.locked === 'boolean' && pkt.locked !== stateRef.current.sliceLocked) {
        setSliceLocked(pkt.locked);
      }
      const now = performance.now();
      if (now - lastUiSync >= 120) {
        lastUiSync = now;
        setSlicePos(Number(pkt.depth.toFixed(2)));
        if (typeof pkt.explode === 'number' && stateRef.current.holoShellOn) setExplode(pkt.explode);
      }
    };

    if (sharedPhoneState.connected && sharedPhoneState.lastPacket) {
      setPhoneConnected(true);
      setWindow3dOn(true);
      applyPkt(sharedPhoneState.lastPacket);
    }

    const unsub = subscribeSpatialPhone((connected, pkt) => {
      if (!connected) {
        if (remotePhoneRef.current.active) {
          remotePhoneRef.current.active = false;
          setPhoneConnected(false);
        }
        return;
      }
      if (!remotePhoneRef.current.active) {
        setPhoneConnected(true);
        // Automatically engage Out-of-Screen 3D Hologram Window on Desktop monitor (exact MRI video setup!)
        setWindow3dOn(true);
        setQrOpen(false);
      }
      if (pkt) applyPkt(pkt);
    });

    return () => {
      unsub();
      stopLiveCamera(arStreamRef.current, arVideoRef.current);
      stopLiveCamera(sensorStreamRef.current, sensorVideoRef.current);
      micStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      try {
        void audioCtxRef.current?.close();
      } catch {
        /* ignore */
      }
    };
  }, []);

  // Standalone device gyro for AR & Cam 3D
  useEffect(() => {
    if (!arCameraOn && !window3dOn) return;
    const onOrient = (e: DeviceOrientationEvent) => {
      if (remotePhoneRef.current.active) return;
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!gyroBaseRef.current) gyroBaseRef.current = { alpha: e.alpha, beta: e.beta, gamma: e.gamma };
      const b = gyroBaseRef.current;
      let dAlpha = e.alpha - b.alpha;
      if (dAlpha > 180) dAlpha -= 360;
      if (dAlpha < -180) dAlpha += 360;
      const dBeta = e.beta - b.beta;
      const dGamma = e.gamma - b.gamma;
      gyroDeltaRef.current = {
        yaw: THREE.MathUtils.degToRad(dAlpha) * 0.85,
        pitch: THREE.MathUtils.clamp(THREE.MathUtils.degToRad(dBeta) * 0.65, -0.75, 0.75),
        roll: THREE.MathUtils.clamp(THREE.MathUtils.degToRad(dGamma), -0.8, 0.8),
      };
      if (window3dOn) {
        eyeRef.current.tx = THREE.MathUtils.clamp((dGamma / 38) * 1.4, -1.4, 1.4);
        eyeRef.current.ty = THREE.MathUtils.clamp((-dBeta / 38) * 0.95, -0.95, 0.95);
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [arCameraOn, window3dOn]);

  // MediaPipe FaceDetector for Head-Coupled Out-of-Screen Perspective (Cam 3D)
  useEffect(() => {
    if (!window3dOn || !sensorCamOn) return;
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
          const v = sensorVideoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0 || !detector) return;
          const now = performance.now();
          if (now - lastTs < 36) return;
          lastTs = now;
          try {
            const det = detector.detectForVideo(v, now)?.detections?.[0]?.boundingBox;
            if (det && !remotePhoneRef.current.active) {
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
        /* fallback smoothly to mouse/phone */
      }
    };
    void init();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      detector?.close?.();
    };
  }, [window3dOn, sensorCamOn]);

  // MediaPipe 21-Joint 2-Hand Tracking (TouchDesigner Midpoint Grab + Split + Vision Pro Pinch-to-Expand + Wind Swipe!)
  useEffect(() => {
    if (!handsOn || !sensorCamOn) return;
    let cancelled = false;
    let rafId = 0;
    let landmarker: {
      detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: Array<Array<{ x: number; y: number; z: number }>> };
      close?: () => void;
    } | null = null;
    let prevCenter: { x: number; y: number } | null = null;

    const init = async () => {
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
        );
        if (cancelled) return;
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
        });
        if (cancelled) {
          landmarker.close?.();
          return;
        }
        let lastTs = -1;
        const step = () => {
          if (cancelled) return;
          rafId = requestAnimationFrame(step);
          const v = sensorVideoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0 || !landmarker) return;
          const now = performance.now();
          if (now - lastTs < 36) return;
          lastTs = now;
          let hands: Array<Array<{ x: number; y: number; z: number }>> = [];
          try {
            hands = landmarker.detectForVideo(v, now)?.landmarks ?? [];
          } catch {
            return;
          }
          handLandmarksRef.current = hands;

          if (hands.length === 1) {
            const w = hands[0][9];
            const thumb = hands[0][4];
            const indexTip = hands[0][8];
            const pinchDist = Math.hypot(thumb.x - indexTip.x, thumb.y - indexTip.y);
            if (prevCenter) {
              const dx = w.x - prevCenter.x;
              const dy = w.y - prevCenter.y;
              sceneRefs.current.orbit.yaw -= dx * 4.4;
              sceneRefs.current.orbit.pitch = THREE.MathUtils.clamp(sceneRefs.current.orbit.pitch + dy * 3.4, -1.15, 1.15);
              // Fast hand wave creates a real directional Wind Gust!
              if (stateRef.current.windOn) {
                const spd = Math.hypot(dx, dy);
                if (spd > 0.02) {
                  manualGustRef.current = Math.min(1, manualGustRef.current + spd * 6.5);
                  windDirRef.current = { x: -Math.sign(dx || 1), y: -dy * 2 };
                }
              }
            }
            // Gently float hologram toward palm
            handOffsetRef.current.tx = THREE.MathUtils.clamp((0.5 - w.x) * 0.65, -0.45, 0.45);
            handOffsetRef.current.ty = THREE.MathUtils.clamp((0.5 - w.y) * 0.45, -0.32, 0.32);

            if (stateRef.current.portalMode === 'orb' && pinchDist > 0.14) {
              setPortalMode('expanded');
              spatialSound.playAlqamiChime();
            } else if (stateRef.current.portalMode === 'expanded' && pinchDist < 0.04) {
              setPortalMode('orb');
              spatialSound.playPinchTap();
            }
            prevCenter = { x: w.x, y: w.y };
            setTelemetry((p) => (p.hands === 1 ? p : { ...p, hands: 1 }));
          } else if (hands.length >= 2) {
            // Exact TouchDesigner 2-Hand Grab: artifact hovers right at midpoint between both palms & splits apart as you spread!
            const h1 = hands[0][9];
            const h2 = hands[1][9];
            const midX = (h1.x + h2.x) * 0.5;
            const midY = (h1.y + h2.y) * 0.5;
            handOffsetRef.current.tx = THREE.MathUtils.clamp((0.5 - midX) * 0.85, -0.55, 0.55);
            handOffsetRef.current.ty = THREE.MathUtils.clamp((0.5 - midY) * 0.55, -0.38, 0.38);

            const dist = Math.hypot(h1.x - h2.x, h1.y - h2.y);
            const targetScale = THREE.MathUtils.clamp(0.6 + dist * 1.85, 0.65, 1.75);
            sceneRefs.current.orbit.scale += (targetScale - sceneRefs.current.orbit.scale) * 0.24;
            setExplode(Number(THREE.MathUtils.clamp((dist - 0.18) * 1.7, 0, 1).toFixed(2)));
            if (stateRef.current.portalMode === 'orb' && dist > 0.36) {
              setPortalMode('expanded');
              spatialSound.playAlqamiChime();
            } else if (stateRef.current.portalMode === 'expanded' && dist < 0.14) {
              setPortalMode('orb');
              spatialSound.playPinchTap();
            }
            setTelemetry((p) => (p.hands === 2 ? p : { ...p, hands: 2 }));
            prevCenter = null;
          } else {
            prevCenter = null;
            handOffsetRef.current.tx = 0;
            handOffsetRef.current.ty = 0;
            setTelemetry((p) => (p.hands === 0 ? p : { ...p, hands: 0 }));
          }
        };
        rafId = requestAnimationFrame(step);
      } catch {
        setHandsOn(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      handLandmarksRef.current = [];
      landmarker?.close?.();
    };
  }, [handsOn, sensorCamOn]);

  // Top-Left Monochrome Optical Sensor Canvas with LIVE 21-Joint MediaPipe Hand Skeleton Overlay!
  useEffect(() => {
    const c = monoCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    let rafId = 0;
    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);
      const w = c.width;
      const h = c.height;
      const sv = sensorVideoRef.current;
      if (sensorCamOn && sv && sv.readyState >= 2 && sv.videoWidth > 0) {
        ctx.save();
        ctx.scale(-1, 1);
        ctx.filter = 'grayscale(100%) contrast(135%)';
        ctx.drawImage(sv, -w, 0, w, h);
        ctx.restore();

        // Draw live 21-joint MediaPipe hand skeleton right on top of monochrome optical feed!
        const hands = handLandmarksRef.current;
        if (hands.length > 0) {
          ctx.save();
          ctx.strokeStyle = '#ff6b2b';
          ctx.fillStyle = '#ffffff';
          ctx.lineWidth = 1.4;
          for (const lm of hands) {
            for (const [a, b] of HAND_BONES) {
              const pa = lm[a];
              const pb = lm[b];
              if (!pa || !pb) continue;
              ctx.beginPath();
              ctx.moveTo((1 - pa.x) * w, pa.y * h);
              ctx.lineTo((1 - pb.x) * w, pb.y * h);
              ctx.stroke();
            }
            for (const pt of lm) {
              ctx.beginPath();
              ctx.arc((1 - pt.x) * w, pt.y * h, 1.6, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        }
      } else {
        ctx.fillStyle = '#090d14';
        ctx.fillRect(0, 0, w, h);
        const tSec = now * 0.001;
        const gx = w * 0.5 + Math.sin(tSec * 1.4) * 14;
        const gy = h * 0.5 + Math.cos(tSec * 1.1) * 7;
        ctx.strokeStyle = '#ff6b2b';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(gx, gy, 11, 0, Math.PI * 2);
        ctx.moveTo(gx - 18, gy);
        ctx.lineTo(gx + 18, gy);
        ctx.moveTo(gx, gy - 18);
        ctx.lineTo(gx, gy + 18);
        ctx.stroke();
      }
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [sensorCamOn]);

  const toggleLock = () => {
    const next = !sliceLocked;
    setSliceLocked(next);
    spatialSound.playPinchTap();
    if (next && sceneRefs.current.pivot) {
      const inv = sceneRefs.current.pivot.matrixWorld.clone().invert();
      sceneRefs.current.lockedLocalPlane = sceneRefs.current.clipPlane.clone().applyMatrix4(inv);
    } else {
      sceneRefs.current.lockedLocalPlane = null;
    }
  };

  const clearMeasurements = useCallback(() => {
    sceneRefs.current.pendingLocal = null;
    sceneRefs.current.pairs = [];
    setPendingPointScreen(null);
    setProjectedMeasures([]);
    setMeasureCount(0);
  }, []);

  const resetAll = () => {
    setSliceActive(true);
    setSliceLocked(false);
    setSolidCap(true);
    setScale1to1(false);
    setSliceAxis('y');
    setSlicePos(0.18);
    setSliceTilt(0);
    setVisualStyle('pbr');
    setExplode(0);
    setPortalMode('off');
    gyroBaseRef.current = null;
    eyeRef.current.tx = 0.14;
    eyeRef.current.ty = 0.08;
    eyeRef.current.tz = 2.55;
    handOffsetRef.current = { tx: 0, ty: 0, x: 0, y: 0 };
    sceneRefs.current.lockedLocalPlane = null;
    sceneRefs.current.orbit = { yaw: 0.32, pitch: 0.2, dist: 2.35, scale: 1.0 };
    clearMeasurements();
    spatialSound.playAlqamiChime();
  };

  const captureSnapshot = () => {
    const canvas = sceneRefs.current.renderer?.domElement;
    if (!canvas) return;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    if (arCameraOn && arVideoRef.current && arVideoRef.current.videoWidth > 0) {
      const v = arVideoRef.current;
      const vr = v.videoWidth / v.videoHeight;
      const cr = out.width / out.height;
      let sx = 0, sy = 0, sw = v.videoWidth, sh = v.videoHeight;
      if (vr > cr) {
        sw = v.videoHeight * cr;
        sx = (v.videoWidth - sw) / 2;
      } else {
        sh = v.videoWidth / cr;
        sy = (v.videoHeight - sh) / 2;
      }
      ctx.drawImage(v, sx, sy, sw, sh, 0, 0, out.width, out.height);
    } else {
      ctx.fillStyle = '#0a0d14';
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.drawImage(canvas, 0, 0, out.width, out.height);

    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `alqami-slice-ar-${item.id}.png`;
    a.click();
    spatialSound.playSnap();
    flashToast(t('تم الحفظ', 'Saved'));
  };

  // ── UNIFIED THREE.JS ENGINE:
  //    1) SLICE-AR 2.0 + TRUE GPU STENCIL SOLID CROSS-SECTION CAP
  //    2) MRI OUT-OF-SCREEN 5-WALL BOX + LEFT-WALL TARGET + VIOLET CONE + VELOCITY CUT FLASH
  //    3) TOUCHDESIGNER 2-HAND HOLOGRAM POINT-CLOUD + REGION BANDS + SHELL SPLIT
  //    4) VISION PRO 3D STARLIGHT PORTAL VAULT ENVIRONMENT
  //    5) AERODYNAMIC POTENTIAL-FLOW WIND PARTICLE STREAM
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    setLoading(item.kind === 'glb');
    clearMeasurements();
    sceneRefs.current.lockedLocalPlane = null;

    const w = container.clientWidth || 900;
    const h = container.clientHeight || 650;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 100);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      stencil: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.localClippingEnabled = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.replaceChildren(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment()).texture;
    scene.environment = envTex;

    scene.add(new THREE.AmbientLight(0xffffff, 1.55));
    const key = new THREE.DirectionalLight(0xfff7e8, 2.5);
    key.position.set(3, 5, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rim.position.set(-4, 2, -3);
    scene.add(rim);

    // ── 1. Out-of-Screen 5-Wall Perspective Grid Box (z=0..-2.45) + Left-Wall Optical Target + Violet Cone ──
    const halfHScreen = 0.92;
    const buildBoxGrid = (aspect: number) => {
      const hw = halfHScreen * aspect;
      const hh = halfHScreen;
      const zFront = 0.0;
      const zBack = -2.45;
      const pts: number[] = [];
      const addGridRect = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, nx: number, ny: number) => {
        const p1 = new THREE.Vector3();
        const p2 = new THREE.Vector3();
        for (let i = 0; i <= nx; i++) {
          p1.lerpVectors(a, b, i / nx);
          p2.lerpVectors(d, c, i / nx);
          pts.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        }
        for (let j = 0; j <= ny; j++) {
          p1.lerpVectors(a, d, j / ny);
          p2.lerpVectors(b, c, j / ny);
          pts.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        }
      };
      addGridRect(new THREE.Vector3(-hw, hh, zBack), new THREE.Vector3(hw, hh, zBack), new THREE.Vector3(hw, -hh, zBack), new THREE.Vector3(-hw, -hh, zBack), 14, 10);
      addGridRect(new THREE.Vector3(-hw, -hh, zBack), new THREE.Vector3(hw, -hh, zBack), new THREE.Vector3(hw, -hh, zFront), new THREE.Vector3(-hw, -hh, zFront), 14, 10);
      addGridRect(new THREE.Vector3(-hw, hh, zBack), new THREE.Vector3(hw, hh, zBack), new THREE.Vector3(hw, hh, zFront), new THREE.Vector3(-hw, hh, zFront), 14, 10);
      addGridRect(new THREE.Vector3(-hw, hh, zFront), new THREE.Vector3(-hw, hh, zBack), new THREE.Vector3(-hw, -hh, zBack), new THREE.Vector3(-hw, -hh, zFront), 10, 10);
      addGridRect(new THREE.Vector3(hw, hh, zBack), new THREE.Vector3(hw, hh, zFront), new THREE.Vector3(hw, -hh, zFront), new THREE.Vector3(hw, -hh, zBack), 10, 10);

      // Iconic circular optical calibration target on the left grid wall (00:00 & 00:09 of MRI video!)
      const zC = -1.15;
      const yC = -0.18;
      for (const rad of [0.22, 0.42]) {
        const segs = 32;
        for (let s = 0; s < segs; s++) {
          const a0 = (s / segs) * Math.PI * 2;
          const a1 = ((s + 1) / segs) * Math.PI * 2;
          pts.push(-hw + 0.005, yC + Math.sin(a0) * rad, zC + Math.cos(a0) * rad);
          pts.push(-hw + 0.005, yC + Math.sin(a1) * rad, zC + Math.cos(a1) * rad);
        }
      }
      pts.push(-hw + 0.005, yC - 0.48, zC, -hw + 0.005, yC + 0.48, zC);
      pts.push(-hw + 0.005, yC, zC - 0.48, -hw + 0.005, yC, zC + 0.48);

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      return geo;
    };

    const window3dGroup = new THREE.Group();
    const gridMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.30 });
    let gridGeo = buildBoxGrid(w / Math.max(1, h));
    const boxGrid = new THREE.LineSegments(gridGeo, gridMat);
    window3dGroup.add(boxGrid);

    const coneUniforms = { uTime: { value: 0 } };
    const coneGeo = new THREE.ConeGeometry(0.94, 2.7, 48, 1, true);
    coneGeo.rotateX(Math.PI / 2);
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
    projectionCone.position.set(0, 0.04, -0.94);
    window3dGroup.add(projectionCone);
    window3dGroup.visible = stateRef.current.window3dOn;
    scene.add(window3dGroup);

    // Soft glowing circular particle sprite texture (silky round wind motes & stars, zero square pixels!)
    const dotCanvas = document.createElement('canvas');
    dotCanvas.width = 64;
    dotCanvas.height = 64;
    const dCtx = dotCanvas.getContext('2d');
    if (dCtx) {
      const grad = dCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.42, 'rgba(255,255,255,0.7)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      dCtx.fillStyle = grad;
      dCtx.fillRect(0, 0, 64, 64);
    }
    const softDotTex = new THREE.CanvasTexture(dotCanvas);

    // ── 2. Vision Pro 3D Volumetric Starlight Vault Dome (visible when Portal mode is active!) ──
    const portalWorldGroup = new THREE.Group();
    const starCount = 320;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = 2.6 + Math.random() * 4.0;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const warm = i % 2 === 0;
      starCol[i * 3] = warm ? 1.0 : 0.78;
      starCol[i * 3 + 1] = warm ? 0.88 : 0.92;
      starCol[i * 3 + 2] = warm ? 0.62 : 1.0;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.07,
      map: softDotTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    portalWorldGroup.add(new THREE.Points(starGeo, starMat));

    const floorRingGeo = new THREE.RingGeometry(0.68, 0.96, 64);
    floorRingGeo.rotateX(-Math.PI / 2);
    const floorRingMat = new THREE.MeshBasicMaterial({
      color: 0xfde68a,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const floorRing = new THREE.Mesh(floorRingGeo, floorRingMat);
    floorRing.position.y = -0.78;
    portalWorldGroup.add(floorRing);
    portalWorldGroup.visible = false;
    scene.add(portalWorldGroup);

    // ── 3. Main Artifact Pivot ──
    const pivot = new THREE.Group();
    scene.add(pivot);

    // ── 4. Glowing Translucent Physical Slicing Window Frame ──
    const wandGroup = new THREE.Group();
    const frameW = 1.48;
    const frameD = 1.02;
    const rectPts = new Float32Array([
      -frameW * 0.5, 0, -frameD * 0.5, frameW * 0.5, 0, -frameD * 0.5,
      frameW * 0.5, 0, -frameD * 0.5, frameW * 0.5, 0, frameD * 0.5,
      frameW * 0.5, 0, frameD * 0.5, -frameW * 0.5, 0, frameD * 0.5,
      -frameW * 0.5, 0, frameD * 0.5, -frameW * 0.5, 0, -frameD * 0.5,
    ]);
    const rectGeo = new THREE.BufferGeometry();
    rectGeo.setAttribute('position', new THREE.BufferAttribute(rectPts, 3));
    const rectMat = new THREE.LineBasicMaterial({ color: 0xccf4ff, transparent: true, opacity: 0.88 });
    wandGroup.add(new THREE.LineSegments(rectGeo, rectMat));
    const glassPaneGeo = new THREE.PlaneGeometry(frameW, frameD);
    glassPaneGeo.rotateX(-Math.PI / 2);
    const glassPaneMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    wandGroup.add(new THREE.Mesh(glassPaneGeo, glassPaneMat));
    scene.add(wandGroup);

    // ── 5. Aerodynamic Potential-Flow Wind / Breath Particle Field (bends around artifact wake!) ──
    const windCount = 520;
    const windPos = new Float32Array(windCount * 3);
    const windSpd = new Float32Array(windCount);
    const windCol = new Float32Array(windCount * 3);
    for (let i = 0; i < windCount; i++) {
      windPos[i * 3] = (Math.random() - 0.5) * 4.4;
      windPos[i * 3 + 1] = (Math.random() - 0.5) * 2.1;
      windPos[i * 3 + 2] = (Math.random() - 0.5) * 2.1;
      windSpd[i] = 0.55 + Math.random() * 1.1;
      const isGold = i % 3 === 0;
      windCol[i * 3] = isGold ? 1.0 : 0.7;
      windCol[i * 3 + 1] = isGold ? 0.86 : 0.95;
      windCol[i * 3 + 2] = isGold ? 0.45 : 1.0;
    }
    const windGeo = new THREE.BufferGeometry();
    windGeo.setAttribute('position', new THREE.BufferAttribute(windPos, 3));
    windGeo.setAttribute('color', new THREE.BufferAttribute(windCol, 3));
    const windMat = new THREE.PointsMaterial({
      size: 0.055,
      map: softDotTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const windPoints = new THREE.Points(windGeo, windMat);
    scene.add(windPoints);

    // ── 6. Shared Volumetric & True Stencil Solid-Cap Uniforms ──
    const volUniforms = {
      uPlaneNormal: { value: new THREE.Vector3(0, -1, 0) },
      uPlaneConstant: { value: 0.18 },
      uPalette: { value: 0 },
      uVolumeKind: { value: item.kind === 'volumetric-dental' ? 1 : 0 },
      uSliceActive: { value: 1 },
      uCutFlash: { value: 0 },
      uStyleMode: { value: 0 },
      uCamLocal: { value: new THREE.Vector3(0, 0, 2.55) },
      uInvModel: { value: new THREE.Matrix4() },
    };

    const glbFalseMat = new THREE.ShaderMaterial({
      vertexShader: GLB_FALSE_VERT,
      fragmentShader: GLB_FALSE_FRAG,
      uniforms: volUniforms,
      side: THREE.FrontSide,
      transparent: true,
    });

    // True GPU Stencil Mask Passes (renders a 100% SOLID flat cross-section cap across ANY sliced GLB!)
    const stencilBackMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      side: THREE.BackSide,
      clippingPlanes: [sceneRefs.current.clipPlane],
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.IncrementWrapStencilOp,
    });
    const stencilFrontMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      side: THREE.FrontSide,
      clippingPlanes: [sceneRefs.current.clipPlane],
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.DecrementWrapStencilOp,
    });
    const solidCapMat = new THREE.ShaderMaterial({
      vertexShader: VOL_VERT,
      fragmentShader: SOLID_CAP_FRAG,
      uniforms: volUniforms,
      side: THREE.DoubleSide,
      stencilWrite: true,
      stencilRef: 0,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ZeroStencilOp,
      stencilZFail: THREE.ZeroStencilOp,
      stencilZPass: THREE.ZeroStencilOp,
    });
    const solidCapGeo = new THREE.PlaneGeometry(3.2, 3.2);
    const solidCapMesh = new THREE.Mesh(solidCapGeo, solidCapMat);
    solidCapMesh.renderOrder = 6;
    scene.add(solidCapMesh);

    sceneRefs.current.renderer = renderer;
    sceneRefs.current.camera = camera;
    sceneRefs.current.pivot = pivot;

    let disposed = false;
    let modelGroup: THREE.Group | null = null;
    let stencilGroup: THREE.Group | null = null;
    let volMesh: THREE.Mesh | null = null;
    let holoCloudGroup: THREE.Group | null = null;
    let holoWireGroup: THREE.Group | null = null;
    let cloudGeo: THREE.BufferGeometry | null = null;
    let cloudColorAttr: THREE.BufferAttribute | null = null;
    let basePts: Float32Array | null = null;
    let normPts: Float32Array | null = null;
    const origMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    const extraDisposables: Array<{ dispose: () => void }> = [];

    const recolorHoloPoints = (band: HoloBandSpec) => {
      if (!cloudColorAttr || !basePts) return;
      const highlight = new THREE.Color(band.color);
      const baseCool = new THREE.Color('#c8e6ff');
      const tmpC = new THREE.Color();
      const [yMin, yMax] = band.yBand;
      const count = basePts.length / 3;
      for (let i = 0; i < count; i++) {
        const y = basePts[i * 3 + 1];
        if (y >= yMin && y <= yMax) {
          const mid = (yMin + yMax) * 0.5;
          const half = Math.max(0.05, (yMax - yMin) * 0.5);
          tmpC.copy(baseCool).lerp(highlight, 0.45 + (1 - Math.abs(y - mid) / half) * 0.55);
        } else {
          tmpC.copy(baseCool).multiplyScalar(0.42);
        }
        cloudColorAttr.setXYZ(i, tmpC.r, tmpC.g, tmpC.b);
      }
      cloudColorAttr.needsUpdate = true;
    };

    // ── 7. SLICE-AR Dental CT "How It Works" Live 3D Pipeline Visualizers (Slices -> Voxels -> Raymarching) ──
    const pipelineGroup = new THREE.Group();
    pivot.add(pipelineGroup);

    // Stage 1: 268 CT Image Slices Stack (translucent cyan framed axial stack + active sweeping scanner plane)
    const sliceStackGroup = new THREE.Group();
    const stackFrameMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.36 });
    const stackFrameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.18, 0.004, 1.18));
    for (let i = 0; i < 15; i++) {
      const fr = new THREE.LineSegments(stackFrameGeo, stackFrameMat);
      fr.position.y = -0.56 + (i / 14) * 1.12;
      sliceStackGroup.add(fr);
    }
    const activeSliceFrame = new THREE.LineSegments(
      stackFrameGeo,
      new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.95 })
    );
    sliceStackGroup.add(activeSliceFrame);
    sliceStackGroup.visible = false;
    pipelineGroup.add(sliceStackGroup);

    // Stage 2: Real 3D Voxel Cube Reconstruction (dynamically voxelized from the ACTIVE museum .glb 3D model!)
    let voxelCoords: Array<{ x: number; y: number; z: number; tint: number }> = [];
    const voxelBoxGeo = new THREE.BoxGeometry(0.064, 0.064, 0.064);
    const voxelBoxMat = new THREE.MeshStandardMaterial({
      roughness: 0.42,
      metalness: 0.16,
      clippingPlanes: [sceneRefs.current.clipPlane],
    });
    let voxelInst: THREE.InstancedMesh | null = null;
    const tmpDummy = new THREE.Object3D();
    const voxelBoundBox = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.28, 1.28, 1.28)),
      new THREE.LineBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.45 })
    );
    const voxelGroup = new THREE.Group();
    voxelGroup.add(voxelBoundBox);
    voxelGroup.visible = false;
    pipelineGroup.add(voxelGroup);

    const buildVoxelsFromPoints = (pts: number[]) => {
      if (voxelInst) {
        voxelGroup.remove(voxelInst);
        voxelInst.dispose();
        voxelInst = null;
      }
      const step = 0.058;
      const seen = new Set<string>();
      const cells: Array<{ x: number; y: number; z: number; tint: number }> = [];
      for (let i = 0; i < pts.length; i += 3) {
        const qx = Math.round(pts[i] / step);
        const qy = Math.round(pts[i + 1] / step);
        const qz = Math.round(pts[i + 2] / step);
        const key = `${qx},${qy},${qz}`;
        if (!seen.has(key)) {
          seen.add(key);
          const wx = qx * step;
          const wy = qy * step;
          const wz = qz * step;
          cells.push({ x: wx, y: wy, z: wz, tint: THREE.MathUtils.clamp((wy + 0.6) / 1.2, 0, 1) });
          if (cells.length >= 1400) break;
        }
      }
      voxelCoords = cells;
      if (cells.length === 0) return;
      const inst = new THREE.InstancedMesh(voxelBoxGeo, voxelBoxMat, cells.length);
      const cLo = new THREE.Color('#8a7456');
      const cHi = new THREE.Color('#efe4cd');
      const tmpC = new THREE.Color();
      cells.forEach((v, idx) => {
        tmpDummy.position.set(v.x, v.y, v.z);
        tmpDummy.scale.setScalar(1);
        tmpDummy.updateMatrix();
        inst.setMatrixAt(idx, tmpDummy.matrix);
        tmpC.copy(cLo).lerp(cHi, v.tint);
        inst.setColorAt(idx, tmpC);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      voxelInst = inst;
      voxelGroup.add(inst);
    };

    // Stage 3: GPU Raymarching Visualizer (Virtual Pixel Grid + Animated Marching Rays + 99% Opaque Hit Dots!)
    const raymarchGroup = new THREE.Group();
    const gridPlane = new THREE.GridHelper(1.2, 12, 0x6366f1, 0x3b82f6);
    gridPlane.rotation.x = Math.PI / 2;
    gridPlane.position.z = 0.88;
    (gridPlane.material as THREE.Material).transparent = true;
    (gridPlane.material as THREE.Material).opacity = 0.45;
    raymarchGroup.add(gridPlane);
    const rayBeamGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 1.35, 8);
    rayBeamGeo.rotateX(Math.PI / 2);
    const rayBeamMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.85 });
    const hitDotGeo = new THREE.SphereGeometry(0.032, 14, 12);
    const hitDotMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    const rayHitDots: Array<{ dot: THREE.Mesh; baseX: number; baseY: number; phase: number }> = [];
    const rayOffsets: Array<[number, number]> = [
      [-0.28, 0.14], [0, 0.16], [0.28, 0.14],
      [-0.32, -0.14], [0, -0.16], [0.32, -0.14],
    ];
    rayOffsets.forEach(([rx, ry], idx) => {
      const beam = new THREE.Mesh(rayBeamGeo, rayBeamMat);
      beam.position.set(rx, ry, 0.22);
      raymarchGroup.add(beam);
      const dot = new THREE.Mesh(hitDotGeo, hitDotMat);
      dot.position.set(rx, ry, 0.42);
      raymarchGroup.add(dot);
      rayHitDots.push({ dot, baseX: rx, baseY: ry, phase: idx * 0.9 });
    });
    raymarchGroup.visible = false;
    pipelineGroup.add(raymarchGroup);

    extraDisposables.push(
      stackFrameMat, stackFrameGeo, voxelBoxGeo, voxelBoxMat, rayBeamGeo, rayBeamMat, hitDotGeo, hitDotMat
    );

    if (item.kind === 'volumetric-mri' || item.kind === 'volumetric-dental') {
      const volGeo = new THREE.BoxGeometry(1.84, 1.84, 1.84);
      const volMat = new THREE.ShaderMaterial({
        vertexShader: VOL_VERT,
        fragmentShader: VOL_FRAG,
        uniforms: volUniforms,
        transparent: true,
        side: THREE.BackSide,
        depthWrite: true,
      });
      volMesh = new THREE.Mesh(volGeo, volMat);
      volMesh.scale.setScalar(item.kind === 'volumetric-dental' ? 0.82 : 0.76);
      pivot.add(volMesh);
      extraDisposables.push(volGeo, volMat);
      setPointCount(24576);
      setLoading(false);
    } else if (item.glb) {
      const loader = new GLTFLoader();
      loader.setDRACOLoader(getDracoLoader());
      loader.setMeshoptDecoder(MeshoptDecoder);

      loader.load(
        assetUrl(item.glb),
        (gltf) => {
          if (disposed) return;
          downscaleTextures(gltf.scene, 1024);

          const box = new THREE.Box3().setFromObject(gltf.scene);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const normScale = 1.25 / (Math.max(size.x, size.y, size.z) || 1);

          gltf.scene.scale.setScalar(normScale);
          gltf.scene.position.copy(center).multiplyScalar(-normScale);
          gltf.scene.updateMatrixWorld(true);

          const ptsArr: number[] = [];
          const tmpV = new THREE.Vector3();
          const wireMat = new THREE.MeshBasicMaterial({
            color: 0xa5d8ff,
            wireframe: true,
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
            clippingPlanes: [sceneRefs.current.clipPlane],
          });
          extraDisposables.push(wireMat);

          holoWireGroup = new THREE.Group();
          holoCloudGroup = new THREE.Group();

          gltf.scene.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh) return;
            origMaterials.set(mesh, mesh.material);
            mesh.renderOrder = 3;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            mats.forEach((m) => {
              m.clippingPlanes = [sceneRefs.current.clipPlane];
              m.clipShadows = true;
              m.side = THREE.FrontSide;
              m.needsUpdate = true;
            });

            const pos = mesh.geometry?.getAttribute('position');
            if (pos) {
              const stride = Math.max(1, Math.floor(pos.count / 7500));
              for (let i = 0; i < pos.count; i += stride) {
                tmpV.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
                ptsArr.push(tmpV.x, tmpV.y, tmpV.z);
              }
              const wGeo = mesh.geometry.clone();
              wGeo.applyMatrix4(mesh.matrixWorld);
              extraDisposables.push(wGeo);
              holoWireGroup!.add(new THREE.Mesh(wGeo, wireMat));
            }
          });

          const nPts = Math.floor(ptsArr.length / 3);
          setPointCount(nPts);
          buildVoxelsFromPoints(ptsArr);
          if (nPts > 0) {
            basePts = new Float32Array(ptsArr);
            normPts = new Float32Array(ptsArr.length);
            for (let i = 0; i < nPts; i++) {
              const vx = basePts[i * 3], vy = basePts[i * 3 + 1], vz = basePts[i * 3 + 2];
              const len = Math.hypot(vx, vy, vz) || 1;
              normPts[i * 3] = vx / len;
              normPts[i * 3 + 1] = vy / len;
              normPts[i * 3 + 2] = vz / len;
            }
            cloudGeo = new THREE.BufferGeometry();
            cloudGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(basePts), 3));
            cloudColorAttr = new THREE.BufferAttribute(new Float32Array(ptsArr.length), 3);
            cloudGeo.setAttribute('color', cloudColorAttr);
            recolorHoloPoints(stateRef.current.holoBand);
            const ptsMat = new THREE.PointsMaterial({
              size: 0.032,
              map: softDotTex,
              vertexColors: true,
              transparent: true,
              opacity: 0.92,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              clippingPlanes: [sceneRefs.current.clipPlane],
            });
            extraDisposables.push(cloudGeo, ptsMat);
            holoCloudGroup.add(new THREE.Points(cloudGeo, ptsMat));
          }

          // GPU Stencil Back + Front mask clones for true 100% solid cross-section cap!
          const sBack = gltf.scene.clone(true);
          sBack.traverse((o) => {
            const m = o as THREE.Mesh;
            if (m.isMesh) {
              m.material = stencilBackMat;
              m.renderOrder = 1;
            }
          });
          const sFront = gltf.scene.clone(true);
          sFront.traverse((o) => {
            const m = o as THREE.Mesh;
            if (m.isMesh) {
              m.material = stencilFrontMat;
              m.renderOrder = 2;
            }
          });

          stencilGroup = new THREE.Group();
          stencilGroup.add(sBack);
          stencilGroup.add(sFront);

          modelGroup = gltf.scene;
          pivot.add(stencilGroup);
          pivot.add(modelGroup);
          pivot.add(holoWireGroup);
          pivot.add(holoCloudGroup);
          sceneRefs.current.modelGroup = modelGroup;
          sceneRefs.current.solidGroup = stencilGroup;
          setLoading(false);
        },
        undefined,
        () => {
          if (!disposed) setLoading(false);
        }
      );
    }

    // Pointer / 2-Finger Pinch / Measurement / Off-Axis Hover + Wind Swipes
    const raycaster = new THREE.Raycaster();
    const pointers = new Map<number, { x: number; y: number }>();
    let downPos = { x: 0, y: 0, time: 0 };
    let pinchDist0 = 0;
    let orbitDist0 = 2.35;

    const onPointerDown = (e: PointerEvent) => {
      renderer.domElement.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      downPos = { x: e.clientX, y: e.clientY, time: performance.now() };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDist0 = Math.hypot(a.x - b.x, a.y - b.y);
        orbitDist0 = sceneRefs.current.orbit.dist;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const prev = pointers.get(e.pointerId);
      if (prev) {
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) {
          sceneRefs.current.orbit.yaw -= dx * 0.0085;
          sceneRefs.current.orbit.pitch = THREE.MathUtils.clamp(
            sceneRefs.current.orbit.pitch + dy * 0.0075,
            -1.25,
            1.25
          );
          if (stateRef.current.windOn) {
            manualGustRef.current = Math.min(1.0, manualGustRef.current + Math.hypot(dx, dy) * 0.01);
            windDirRef.current = { x: Math.sign(dx || 1), y: -dy * 0.03 };
          }
        } else if (pointers.size === 2 && pinchDist0 > 10) {
          const [a, b] = [...pointers.values()];
          const k = Math.hypot(a.x - b.x, a.y - b.y) / pinchDist0;
          sceneRefs.current.orbit.dist = THREE.MathUtils.clamp(orbitDist0 / k, 0.85, 4.8);
          if (stateRef.current.portalMode === 'orb' && k > 1.25) {
            setPortalMode('expanded');
            spatialSound.playAlqamiChime();
          } else if (stateRef.current.portalMode === 'expanded' && k < 0.78) {
            setPortalMode('orb');
            spatialSound.playPinchTap();
          }
        }
      } else if (stateRef.current.window3dOn && !remotePhoneRef.current.active && !sensorCamOn) {
        const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
        eyeRef.current.tx = nx * 1.05;
        eyeRef.current.ty = ny * 0.72;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      const elapsed = performance.now() - downPos.time;
      if (stateRef.current.measureActive && moved < 10 && elapsed < 400 && (modelGroup || solidCapMesh)) {
        const rect = renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1
        );
        raycaster.setFromCamera(ndc, camera);
        const targets: THREE.Object3D[] = [];
        if (modelGroup) targets.push(modelGroup);
        if (stateRef.current.sliceActive && stateRef.current.solidCap) targets.push(solidCapMesh);
        const hits = raycaster.intersectObjects(targets, true);
        const validHit = hits.find(
          (hit) => !stateRef.current.sliceActive || sceneRefs.current.clipPlane.distanceToPoint(hit.point) >= -0.025
        );
        if (validHit) {
          const localPt = pivot.worldToLocal(validHit.point.clone());
          spatialSound.playPinchTap();
          if (!sceneRefs.current.pendingLocal) {
            sceneRefs.current.pendingLocal = localPt;
          } else {
            const p1 = sceneRefs.current.pendingLocal;
            const p2 = localPt;
            const distMm = (p1.distanceTo(p2) / 1.25) * stateRef.current.maxMm;
            sceneRefs.current.pairs.push({
              id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              p1Local: p1.clone(),
              p2Local: p2.clone(),
              distMm,
            });
            sceneRefs.current.pendingLocal = null;
            setMeasureCount(sceneRefs.current.pairs.length);
            spatialSound.playAlqamiChime();
          }
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      sceneRefs.current.orbit.dist = THREE.MathUtils.clamp(sceneRefs.current.orbit.dist + e.deltaY * 0.0022, 0.85, 4.8);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => {
      const rw = container.clientWidth || 800;
      const rh = container.clientHeight || 600;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
      gridGeo.dispose();
      gridGeo = buildBoxGrid(rw / Math.max(1, rh));
      boxGrid.geometry = gridGeo;
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();
    const tmpMid = new THREE.Vector3();
    const camForward = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);
    const zVec = new THREE.Vector3(0, 0, 1);
    const invM = new THREE.Matrix4();
    const audioBuf = new Uint8Array(128);
    const clock = new THREE.Clock();
    let lastStyle: VisualStyle = 'pbr';
    let lastBandId = stateRef.current.holoBand.id;
    let prevSliceVal = stateRef.current.slicePos;
    let cutFlash = 0;
    let frames = 0;
    let fpsT = performance.now();
    let lastWindUi = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const elapsed = clock.elapsedTime;
      const st = stateRef.current;

      // 1. Live Microphone Breath/Wind Sensor (RMS + turbulence energy)
      let windE = manualGustRef.current;
      manualGustRef.current *= 0.94;
      if (st.windOn && analyserRef.current) {
        analyserRef.current.getByteTimeDomainData(audioBuf);
        let sumSq = 0;
        for (let i = 0; i < audioBuf.length; i++) {
          const n = (audioBuf[i] - 128) / 128;
          sumSq += n * n;
        }
        const rms = Math.sqrt(sumSq / audioBuf.length);
        windE = Math.max(windE, THREE.MathUtils.clamp((rms - 0.012) * 7.2, 0, 1));
      }
      windEnergyRef.current += (windE - windEnergyRef.current) * 0.18;
      const wPow = st.windOn ? Math.max(0.14, windEnergyRef.current) : 0;

      // Smooth 2-Hand Midpoint Float Position (TouchDesigner video!)
      const ho = handOffsetRef.current;
      ho.x += (ho.tx - ho.x) * 0.16;
      ho.y += (ho.ty - ho.y) * 0.16;

      // 2. Vision Pro 3D Starlight Vault Environment visibility & gentle drift
      portalWorldGroup.visible = st.portalMode !== 'off';
      if (portalWorldGroup.visible) {
        portalWorldGroup.rotation.y = elapsed * 0.05;
        floorRing.scale.setScalar(1 + Math.sin(elapsed * 2.0) * 0.04);
      }

      // 3. Camera Projection: Out-of-Screen Off-Axis Frustum (Cam 3D) vs Orbit (SLICE-AR)
      window3dGroup.visible = st.window3dOn;
      coneUniforms.uTime.value = elapsed;

      const rp = remotePhoneRef.current;
      const gd = st.arCameraOn ? gyroDeltaRef.current : { yaw: 0, pitch: 0, roll: 0 };

      if (st.window3dOn) {
        const eye = eyeRef.current;
        // Instant 0.82 off-axis eye tracking when phone is live P2P (zero sluggish lag!)
        const eyeAlpha = rp.active ? 0.82 : 0.45;
        eye.x += (eye.tx - eye.x) * eyeAlpha;
        eye.y += (eye.ty - eye.y) * eyeAlpha;
        eye.z += (eye.tz - eye.z) * eyeAlpha;
        const aspect = (container.clientWidth || 900) / Math.max(1, container.clientHeight || 650);
        applyOffAxisPerspective(camera, eye.x, eye.y, eye.z, halfHScreen * aspect, halfHScreen);
        // When Phone is slicing through the model: FREEZE THE MODEL 100% STOPPED IN MID-AIR!
        if (rp.active) {
          pivot.position.set(0, 0.04, 0.34);
          pivot.rotation.set(0, sceneRefs.current.orbit.yaw, 0);
        } else {
          pivot.position.lerp(tmpA.set(ho.x, 0.04 + ho.y + Math.sin(elapsed * 1.4) * 0.015, 0.34), 0.25);
          pivot.rotation.y = sceneRefs.current.orbit.yaw + (st.windOn ? Math.sin(elapsed * 3.5) * wPow * 0.18 : 0);
          pivot.rotation.x = sceneRefs.current.orbit.pitch * 0.5 + (st.windOn ? Math.cos(elapsed * 2.8) * wPow * 0.12 : 0);
        }
      } else {
        const phoneYaw = rp.active ? rp.viewX * 1.15 : 0;
        const phonePitch = rp.active ? rp.viewY * 0.65 : 0;
        const yaw = sceneRefs.current.orbit.yaw + gd.yaw + phoneYaw;
        const pitch = THREE.MathUtils.clamp(sceneRefs.current.orbit.pitch + gd.pitch + phonePitch, -1.25, 1.25);
        const effectiveDist = st.scale1to1 ? Math.min(sceneRefs.current.orbit.dist, 1.55) : sceneRefs.current.orbit.dist;
        camera.aspect = (container.clientWidth || 800) / Math.max(1, container.clientHeight || 600);
        camera.updateProjectionMatrix();
        camera.position.set(
          Math.sin(yaw) * Math.cos(pitch) * effectiveDist,
          Math.sin(pitch) * effectiveDist,
          Math.cos(yaw) * Math.cos(pitch) * effectiveDist
        );
        camera.lookAt(0, 0, 0);
        if (rp.active) {
          pivot.position.set(0, 0, 0);
          pivot.rotation.set(0, 0, 0);
        } else {
          pivot.position.lerp(
            tmpA.set(
              ho.x + (st.windOn ? windDirRef.current.x * wPow * 0.10 : 0),
              ho.y + (st.windOn ? Math.cos(elapsed * 3.1) * wPow * 0.04 : 0),
              0
            ),
            0.16
          );
          pivot.rotation.set(
            st.windOn ? Math.sin(elapsed * 3.8) * wPow * 0.16 : 0,
            st.windOn ? Math.cos(elapsed * 2.9) * wPow * 0.20 : 0,
            st.windOn ? -windDirRef.current.x * wPow * 0.14 : 0
          );
        }
      }

      const targetScale =
        (st.scale1to1 ? 1.32 : 1.0) * sceneRefs.current.orbit.scale * (st.portalMode === 'orb' ? 0.68 : 1.0);
      pivot.scale.lerp(tmpA.set(targetScale, targetScale, targetScale), 0.14);
      pivot.updateMatrixWorld(true);

      // 4. Visual Style (PBR / MRI / X-Ray) & Region Band recoloring
      if (modelGroup && lastStyle !== st.visualStyle) {
        lastStyle = st.visualStyle;
        modelGroup.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          if (st.visualStyle === 'pbr') {
            const orig = origMaterials.get(mesh);
            if (orig) mesh.material = orig;
          } else {
            mesh.material = glbFalseMat;
          }
        });
      }
      if (lastBandId !== st.holoBand.id) {
        lastBandId = st.holoBand.id;
        recolorHoloPoints(st.holoBand);
      }

      // 5. Velocity-Reactive Cut Plane Flash (exact MRI video 00:05 & 00:09!)
      const activeDepth = rp.active ? rp.depth : st.slicePos;
      const sliceSpeed = Math.abs(activeDepth - prevSliceVal) / Math.max(0.016, dt);
      prevSliceVal = activeDepth;
      cutFlash = Math.min(1.0, Math.max(cutFlash * 0.88, sliceSpeed * 0.38));

      // 6. Update 3D Slicing Plane (Phone QR, View-Aligned AR Blade `cam`, Manual Axis/Tilt, or Locked!)
      if (!st.sliceActive) {
        sceneRefs.current.clipPlane.set(new THREE.Vector3(0, -1, 0), 999);
        wandGroup.visible = false;
      } else if (st.sliceLocked && sceneRefs.current.lockedLocalPlane) {
        sceneRefs.current.clipPlane.copy(sceneRefs.current.lockedLocalPlane).applyMatrix4(pivot.matrixWorld);
        wandGroup.visible = true;
      } else if (rp.active) {
        const n = rp.normal.clone().normalize();
        const c = rp.depth * 0.72 * targetScale - n.dot(pivot.position);
        sceneRefs.current.clipPlane.set(n, c);
        wandGroup.visible = true;
      } else {
        const tiltRad = THREE.MathUtils.degToRad(st.sliceTilt) + (st.arCameraOn ? gd.roll * 0.4 : 0);
        const normal = new THREE.Vector3(0, -1, 0);
        if (st.sliceAxis === 'cam') {
          // SLICE-AR 2.0 Signature: Camera screen itself acts as the physical CT slicing blade!
          camera.getWorldDirection(camForward);
          normal.copy(camForward).normalize();
        } else if (st.sliceAxis === 'y') {
          normal.set(Math.sin(tiltRad), -Math.cos(tiltRad), 0);
        } else if (st.sliceAxis === 'x') {
          normal.set(-Math.cos(tiltRad), Math.sin(tiltRad), 0);
        } else if (st.sliceAxis === 'z') {
          normal.set(0, Math.sin(tiltRad), -Math.cos(tiltRad));
        } else {
          normal.set(-0.58, -0.68, -0.45).normalize();
        }
        normal.normalize();
        const c = st.slicePos * 0.72 * targetScale - normal.dot(pivot.position);
        sceneRefs.current.clipPlane.set(normal, c);
        wandGroup.visible = true;
      }

      // 6b. Animate Real 3D Model "How It Works" 4-Stage Volumetric Pipeline Visualizers!
      sliceStackGroup.visible = st.pipelineStage === 1;
      voxelGroup.visible = st.pipelineStage === 2;
      raymarchGroup.visible = st.pipelineStage === 3;
      if (volMesh) volMesh.visible = st.pipelineStage !== 2;
      if (modelGroup) modelGroup.visible = st.pipelineStage !== 2;

      if (st.pipelineStage === 1) {
        const sweep = Math.sin(elapsed * 1.15);
        activeSliceFrame.position.y = sweep * 0.56;
        // Live sweep slices right through the active 3D museum model!
        if (!rp.active && !st.sliceLocked && st.sliceActive) {
          const nSweep = new THREE.Vector3(0, -1, 0);
          sceneRefs.current.clipPlane.set(nSweep, sweep * 0.56 * targetScale - nSweep.dot(pivot.position));
        }
        const sliceIdx = Math.round(((sweep + 1) * 0.5) * 267) + 1;
        if (Math.floor(elapsed * 10) !== Math.floor((elapsed - dt) * 10)) {
          setPipelineSliceNo(sliceIdx);
        }
      } else if (st.pipelineStage === 2 && voxelInst) {
        const wave = 0.5 + 0.5 * Math.sin(elapsed * 1.4);
        voxelCoords.forEach((v, idx) => {
          const normY = (v.y + 0.62) / 1.24;
          const pulse = THREE.MathUtils.clamp((wave * 1.35 - normY * 0.45), 0.55, 1.02);
          tmpDummy.position.set(v.x, v.y, v.z);
          tmpDummy.scale.setScalar(pulse);
          tmpDummy.updateMatrix();
          voxelInst!.setMatrixAt(idx, tmpDummy.matrix);
        });
        voxelInst.instanceMatrix.needsUpdate = true;
      } else if (st.pipelineStage === 3) {
        rayHitDots.forEach((rd) => {
          const march = ((elapsed * 0.75 + rd.phase) % 1.0);
          rd.dot.position.z = THREE.MathUtils.lerp(0.86, 0.28, march);
          rd.dot.scale.setScalar(0.8 + Math.sin(elapsed * 6 + rd.phase) * 0.25);
        });
      }

      // Sync Volumetric Shader, Solid Stencil Cap & Glowing Slice Frame
      volUniforms.uSliceActive.value = st.sliceActive ? 1.0 : 0.0;
      volUniforms.uPalette.value = st.visualStyle === 'xray' ? 2 : 0;
      volUniforms.uStyleMode.value = st.visualStyle === 'mri' ? 1 : st.visualStyle === 'xray' ? 2 : 0;
      volUniforms.uCutFlash.value = cutFlash;

      if (volMesh) {
        volMesh.updateMatrixWorld(true);
        invM.copy(volMesh.matrixWorld).invert();
        volUniforms.uInvModel.value.copy(invM);
        volUniforms.uCamLocal.value.copy(camera.position).applyMatrix4(invM);
        const localN = sceneRefs.current.clipPlane.normal.clone().transformDirection(invM).normalize();
        volUniforms.uPlaneNormal.value.copy(localN);
        volUniforms.uPlaneConstant.value = activeDepth;
      } else {
        volUniforms.uPlaneNormal.value.copy(sceneRefs.current.clipPlane.normal);
        volUniforms.uPlaneConstant.value = sceneRefs.current.clipPlane.constant;
      }

      const nClip = sceneRefs.current.clipPlane.normal;
      const cutPos = nClip.clone().multiplyScalar(-sceneRefs.current.clipPlane.constant);
      if (wandGroup.visible) {
        wandGroup.position.copy(cutPos);
        wandGroup.quaternion.setFromUnitVectors(upVec, nClip);
        wandGroup.scale.setScalar(targetScale);
        glassPaneMat.opacity = 0.08 + cutFlash * 0.22;
      }

      // Show true GPU Stencil Solid Cross-Section Cap on any GLB artifact when Slice + Solid are ON!
      const useStencilCap = Boolean(modelGroup && st.sliceActive && st.solidCap && st.pipelineStage !== 2);
      if (stencilGroup) stencilGroup.visible = useStencilCap;
      solidCapMesh.visible = useStencilCap;
      if (useStencilCap) {
        solidCapMesh.position.copy(cutPos);
        solidCapMesh.quaternion.setFromUnitVectors(zVec, nClip);
      }

      // 7. TouchDesigner 2-Hand Holographic Point-Cloud + Explodable Wireframe Halo
      if (holoCloudGroup && holoWireGroup) {
        const showHolo = st.holoShellOn || st.explode > 0.02;
        holoCloudGroup.visible = showHolo;
        holoWireGroup.visible = showHolo;
        if (showHolo) {
          const ex = st.explode + wPow * 0.22;
          holoWireGroup.scale.setScalar(1 + ex * 0.36);
          holoWireGroup.position.x = ex * 0.42;
          holoCloudGroup.position.x = -ex * 0.24;
          if (cloudGeo && basePts && normPts) {
            const posAttr = cloudGeo.getAttribute('position') as THREE.BufferAttribute;
            const arr = posAttr.array as Float32Array;
            const jitter = ex * 0.14;
            for (let i = 0; i < basePts.length; i += 3) {
              const wave = Math.sin(elapsed * 2.6 + basePts[i + 1] * 6) * (0.005 + jitter * 0.22);
              const windBlow = st.windOn ? windDirRef.current.x * wPow * 0.14 * (0.5 + 0.5 * Math.sin(elapsed * 5 + i)) : 0;
              arr[i] = basePts[i] + normPts[i] * (jitter + wave) + windBlow;
              arr[i + 1] = basePts[i + 1] + normPts[i + 1] * (jitter + wave);
              arr[i + 2] = basePts[i + 2] + normPts[i + 2] * (jitter + wave);
            }
            posAttr.needsUpdate = true;
          }
        }
      }

      // 8. Potential-Flow Aerodynamic Wind Particles (curl physically around the artifact's 3D wake!)
      windPoints.visible = st.windOn;
      if (st.windOn) {
        windMat.opacity = Math.min(0.95, 0.26 + wPow * 0.78);
        const wAttr = windGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = wAttr.array as Float32Array;
        const dirX = windDirRef.current.x || 1;
        const speedMul = 0.7 + wPow * 5.2;
        const px = pivot.position.x;
        const py = pivot.position.y;
        const pz = pivot.position.z;
        for (let i = 0; i < windCount; i++) {
          let x = arr[i * 3];
          let y = arr[i * 3 + 1];
          let z = arr[i * 3 + 2];
          // Deflect streamlines smoothly around the artifact sphere (radius ~0.72)
          const rx = x - px;
          const ry = y - py;
          const rz = z - pz;
          const r2 = rx * rx + ry * ry + rz * rz + 0.08;
          const deflect = r2 < 0.72 ? (0.72 - r2) * 2.2 : 0;
          x += dirX * windSpd[i] * speedMul * dt;
          y += (ry * deflect + Math.sin(elapsed * 3.4 + x * 2.6) * 0.35 * wPow + windDirRef.current.y * 0.2) * dt * (1 + wPow);
          z += (rz * deflect + Math.cos(elapsed * 2.9 + y * 2.6) * 0.28 * wPow) * dt * (1 + wPow);
          if (Math.abs(x) > 2.3) {
            x = -dirX * 2.25;
            y = (Math.random() - 0.5) * 2.0;
            z = (Math.random() - 0.5) * 1.9;
          }
          arr[i * 3] = x;
          arr[i * 3 + 1] = y;
          arr[i * 3 + 2] = z;
        }
        wAttr.needsUpdate = true;
      }

      renderer.render(scene, camera);

      // Projected 3D mm Ruler Overlay
      const rect = renderer.domElement.getBoundingClientRect();
      if (sceneRefs.current.pendingLocal) {
        tmpA.copy(sceneRefs.current.pendingLocal).applyMatrix4(pivot.matrixWorld).project(camera);
        setPendingPointScreen({
          x: (tmpA.x * 0.5 + 0.5) * rect.width,
          y: (-tmpA.y * 0.5 + 0.5) * rect.height,
        });
      } else {
        setPendingPointScreen(null);
      }

      if (sceneRefs.current.pairs.length > 0) {
        setProjectedMeasures(
          sceneRefs.current.pairs.map((pair) => {
            tmpA.copy(pair.p1Local).applyMatrix4(pivot.matrixWorld);
            tmpB.copy(pair.p2Local).applyMatrix4(pivot.matrixWorld);
            tmpMid.addVectors(tmpA, tmpB).multiplyScalar(0.5);
            tmpA.project(camera);
            tmpB.project(camera);
            tmpMid.project(camera);
            return {
              id: pair.id,
              x1: (tmpA.x * 0.5 + 0.5) * rect.width,
              y1: (-tmpA.y * 0.5 + 0.5) * rect.height,
              x2: (tmpB.x * 0.5 + 0.5) * rect.width,
              y2: (-tmpB.y * 0.5 + 0.5) * rect.height,
              mx: (tmpMid.x * 0.5 + 0.5) * rect.width,
              my: (-tmpMid.y * 0.5 + 0.5) * rect.height,
              distMm: pair.distMm,
            };
          })
        );
      }

      frames++;
      const now = performance.now();
      if (now - fpsT >= 900) {
        const fps = Math.round((frames * 1000) / (now - fpsT));
        frames = 0;
        fpsT = now;
        setTelemetry((p) => (p.fps === fps ? p : { ...p, fps }));
      }
      if (st.windOn && now - lastWindUi >= 140) {
        lastWindUi = now;
        setWindSpeed(Number((wPow * 18.5).toFixed(1)));
      }
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      if (modelGroup) disposeObject(modelGroup);
      extraDisposables.forEach((d) => d.dispose());
      stencilBackMat.dispose();
      stencilFrontMat.dispose();
      solidCapMat.dispose();
      solidCapGeo.dispose();
      glbFalseMat.dispose();
      gridGeo.dispose();
      gridMat.dispose();
      coneGeo.dispose();
      coneMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      floorRingGeo.dispose();
      floorRingMat.dispose();
      rectGeo.dispose();
      rectMat.dispose();
      glassPaneGeo.dispose();
      glassPaneMat.dispose();
      windGeo.dispose();
      windMat.dispose();
      softDotTex.dispose();
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [item, clearMeasurements, sensorCamOn]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? catalog.filter((c) => `${c.title.ar} ${c.title.en} ${c.id}`.toLowerCase().includes(q))
      : catalog;
    return list.slice(0, 42);
  }, [search, catalog]);

  const formatDist = (mm: number) => (mm >= 100 ? `${(mm / 10).toFixed(1)} cm` : `${mm.toFixed(1)} mm`);

  const cycleStyle = () => {
    const order: VisualStyle[] = ['pbr', 'mri', 'xray'];
    setVisualStyle(order[(order.indexOf(visualStyle) + 1) % order.length]);
    spatialSound.playFocusHover();
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full overflow-hidden bg-[#080b12] text-white select-none">
      {/* Hidden Front Sensor Video (shared cleanly by CAM, HANDS & Cam 3D Head Tracking) */}
      <video ref={sensorVideoRef} playsInline muted autoPlay className="hidden" />

      {/* Live Rear AR Camera Passthrough */}
      <video
        ref={arVideoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
          arCameraOn ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Matte Studio / Deep Hologram Backdrop (Desktop NEVER mirrors remote phone camera!) */}
      {!arCameraOn && (
        <div
          className="absolute inset-0 z-0 pointer-events-none"
          style={{
            background:
              portalMode !== 'off'
                ? 'radial-gradient(circle at 50% 48%, #1a1f36 0%, #090b16 62%, #030408 100%)'
                : window3dOn
                ? '#04060b'
                : 'radial-gradient(circle at 50% 44%, #1e2536 0%, #111521 58%, #070a10 100%)',
          }}
        />
      )}

      {/* Unified Three.js Viewport (with Vision Pro Volumetric Portal Radial Aperture!) */}
      <div
        className="absolute inset-0 z-10 transition-[clip-path] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={
          portalMode === 'orb'
            ? {
                clipPath: 'circle(122px at 50% 48%)',
                WebkitClipPath: 'circle(122px at 50% 48%)',
              }
            : portalMode === 'expanded'
            ? {
                clipPath: 'circle(135% at 50% 48%)',
                WebkitClipPath: 'circle(135% at 50% 48%)',
              }
            : undefined
        }
      >
        <div
          ref={mountRef}
          className={`w-full h-full ${measureActive ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
        />
      </div>

      {/* Vision Pro Luminous Floating Memory Orb Ring (Pinch / Tap to Expand into 3D Vault!) */}
      {portalMode === 'orb' && (
        <button
          onClick={() => {
            setPortalMode('expanded');
            spatialSound.playAlqamiChime();
          }}
          className="absolute left-1/2 top-[48%] -translate-x-1/2 -translate-y-1/2 z-20 w-[246px] h-[246px] rounded-full border-2 border-white/85 shadow-[0_0_65px_rgba(255,255,255,0.4),inset_0_0_32px_rgba(255,255,255,0.3)] flex items-end justify-center pb-3.5 transition-transform hover:scale-105 active:scale-95"
        >
          <span className="px-3 py-1 alq-glass-pill text-[11px] font-bold">
            {t('اسحب أو اضغط للتوسيع', 'Pinch / Tap to Expand')}
          </span>
        </button>
      )}

      {/* 3D Point-to-Point mm Caliper Overlay (with 0.0 mm instant pin badge like SLICE-AR 2.0 video!) */}
      <svg className="absolute inset-0 w-full h-full z-20 pointer-events-none overflow-visible">
        {projectedMeasures.map((m) => (
          <g key={m.id}>
            <line x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} stroke="#ffffff" strokeWidth={2.5} strokeLinecap="round" />
            <circle cx={m.x1} cy={m.y1} r={5.5} fill="#ffffff" stroke="#ffffff" strokeWidth={2.5} />
            <circle cx={m.x2} cy={m.y2} r={5.5} fill="#ffffff" stroke="#ffffff" strokeWidth={2.5} />
          </g>
        ))}
        {pendingPointScreen && (
          <circle cx={pendingPointScreen.x} cy={pendingPointScreen.y} r={6} fill="#ffffff" stroke="#ffffff" strokeWidth={2.5} />
        )}
      </svg>

      <div className="absolute inset-0 z-20 pointer-events-none">
        {pendingPointScreen && (
          <div
            style={{ left: pendingPointScreen.x, top: pendingPointScreen.y - 26, transform: 'translate(-50%, -50%)' }}
            className="absolute px-2 py-0.5 alq-glass text-[11.5px] font-mono font-bold whitespace-nowrap"
          >
            0.0 mm
          </div>
        )}
        {projectedMeasures.map((m) => (
          <div
            key={m.id}
            style={{ left: m.mx, top: m.my - 24, transform: 'translate(-50%, -50%)' }}
            className="absolute px-2.5 py-1 alq-glass text-[12px] font-mono font-bold whitespace-nowrap"
          >
            {formatDist(m.distMm)}
          </div>
        ))}
      </div>

      {/* ── TOP-LEFT (Image 3 + TouchDesigner Video): Monochrome Optical Sensor + Skeleton + CAM + HANDS + 4x2 Slices ── */}
      <div dir="ltr" className="absolute top-3 left-3 z-30 w-[166px] sm:w-[196px] flex flex-col gap-1.5">
        <div className="alq-glass p-1.5 space-y-1.5">
          <canvas
            ref={monoCanvasRef}
            width={190}
            height={66}
            onClick={() => setShowSlices((v) => !v)}
            title={t('إظهار الشرائح', 'Toggle Axial Slices')}
            className="w-full h-[54px] rounded-xl bg-black/80 cursor-pointer"
          />
          <div className="flex gap-1">
            <button
              onClick={() => void toggleSensorCam()}
              className={`flex-1 h-7 rounded-[10px] text-[10px] font-bold flex items-center justify-center gap-1 ${
                sensorCamOn ? 'alq-glass-active' : 'bg-white/20 hover:bg-white/35'
              }`}
            >
              {sensorCamOn ? <Camera className="w-3 h-3" /> : <CameraOff className="w-3 h-3" />}
              <span>CAM</span>
            </button>
            <button
              onClick={() => void toggleHands()}
              className={`flex-1 h-7 rounded-[10px] text-[10px] font-bold flex items-center justify-center gap-1 ${
                handsOn ? 'alq-glass-active' : 'bg-white/20 hover:bg-white/35'
              }`}
            >
              <Hand className="w-3 h-3" />
              <span>HANDS</span>
            </button>
          </div>
        </div>

        {/* Collapsible 4x2 Axial Slice Archive Strip (synced with active region glow!) */}
        {showSlices && (
          <div className="alq-glass p-1.5 grid grid-cols-4 gap-1">
            {ARCHIVE_SLICES.map((sl) => (
              <button
                key={sl.id}
                onClick={() => {
                  setSliceActive(true);
                  setSlicePos(sl.pos);
                  spatialSound.playFocusHover();
                }}
                className={`relative aspect-square rounded-lg overflow-hidden bg-black/70 border transition text-[8px] font-mono flex items-end justify-center pb-0.5 ${
                  Math.abs(slicePos - sl.pos) < 0.09 ? 'border-white' : 'border-white/30 hover:border-white'
                }`}
              >
                {item.image && (
                  <img
                    src={assetUrl(item.image)}
                    alt={sl.id}
                    className="absolute inset-0 w-full h-full object-cover grayscale contrast-150 brightness-75"
                  />
                )}
                <div
                  className="absolute inset-0"
                  style={{
                    background: `radial-gradient(circle at 50% ${Math.round((0.5 - sl.pos * 0.5) * 100)}%, ${activeHoloBand.color}aa 0%, transparent 62%)`,
                    mixBlendMode: 'screen',
                  }}
                />
                <span className="relative z-10 font-bold">{sl.id.slice(-2)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── TOP-RIGHT (Image 1 + Image 2): Artifact Picker + Cam 3D + QR + Style + Axis + Snap + Holo Bands ── */}
      <div dir="ltr" className="absolute top-3 right-3 z-30 flex flex-col items-end gap-1.5 max-w-[calc(100vw-190px)]">
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <button
            onClick={() => setPickerOpen((v) => !v)}
            className="h-9 max-w-[200px] sm:max-w-[240px] px-3 alq-glass-pill flex items-center gap-1.5 text-[11.5px] font-bold"
          >
            <span className="truncate">{item.title[lang]}</span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          </button>

          {/* Image 1: Out-of-Screen 3D Window + Webcam Head-Coupled Perspective */}
          <button
            onClick={() => void toggleWindow3D()}
            className={`h-9 px-2.5 text-[11.5px] font-bold flex items-center gap-1 ${
              window3dOn ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
            title={t('عرض 3D خارج الشاشة', 'Out-of-Screen 3D Window')}
          >
            {window3dOn ? <Eye className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
            <span>{t('كاميرا 3D', 'Cam 3D')}</span>
          </button>

          {/* Image 1: Zero-NAT WSS Phone Slicing Wand QR */}
          <button
            onClick={openQrPairing}
            className={`h-9 px-2.5 text-[11.5px] font-bold flex items-center gap-1 ${
              phoneConnected ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
            title={t('ربط الهاتف QR', 'Phone Slice QR')}
          >
            {phoneConnected ? <Wifi className="w-3.5 h-3.5 text-emerald-300" /> : <QrCode className="w-3.5 h-3.5" />}
            <span>{phoneConnected ? t('متصل', 'Live') : 'QR'}</span>
          </button>

          <button
            onClick={cycleStyle}
            className={`h-9 px-2.5 text-[11px] font-bold flex items-center gap-1 uppercase ${
              visualStyle !== 'pbr' ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
            title="Shader"
          >
            <Palette className="w-3.5 h-3.5" />
            <span>{visualStyle}</span>
          </button>

          <button
            onClick={() => {
              const order: SliceAxis[] = ['y', 'x', 'z', 'diag', 'cam'];
              setSliceAxis(order[(order.indexOf(sliceAxis) + 1) % order.length]);
              spatialSound.playFocusHover();
            }}
            className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold flex items-center gap-1 uppercase"
            title={t('محور القطع', 'Slice Axis')}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{sliceAxis}</span>
          </button>

          <button
            onClick={captureSnapshot}
            className="h-9 w-9 alq-glass-pill flex items-center justify-center"
            aria-label="Snapshot"
          >
            <Camera className="w-4 h-4" />
          </button>
        </div>

        {/* Region Activation Pills (TouchDesigner video — shown when Holo / Hands is active!) */}
        {(holoShellOn || handsOn) && (
          <div className="alq-glass p-1 flex flex-wrap gap-1">
            {HOLO_BANDS.map((b) => (
              <button
                key={b.id}
                onClick={() => {
                  setHoloBandId(b.id);
                  spatialSound.playFocusHover();
                }}
                className={`px-2 py-0.5 rounded-[10px] text-[10px] font-bold transition ${
                  b.id === holoBandId ? 'alq-glass-active' : 'bg-white/15 hover:bg-white/30'
                }`}
              >
                {isAr ? b.ar : b.en}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Slim Right-Side Slice Depth & Tilt Glass Pill */}
      {sliceActive && (
        <div className="absolute right-3 top-1/2 -translate-y-1/2 z-30 flex flex-col items-center gap-2 p-2.5 alq-glass">
          <span className="text-[10px] font-mono font-bold">{Math.round(((slicePos + 1) / 2) * 100)}%</span>
          <input
            type="range"
            min={-100}
            max={100}
            value={Math.round(slicePos * 100)}
            disabled={sliceLocked}
            onChange={(e) => {
              remotePhoneRef.current.active = false;
              setSlicePos(Number(e.target.value) / 100);
            }}
            className="h-32 accent-white cursor-pointer disabled:opacity-40"
            style={{ writingMode: 'vertical-lr' as React.CSSProperties['writingMode'], direction: 'rtl' }}
          />
          <input
            type="range"
            min={-45}
            max={45}
            value={sliceTilt}
            disabled={sliceLocked}
            onChange={(e) => {
              remotePhoneRef.current.active = false;
              setSliceTilt(Number(e.target.value));
            }}
            className="w-11 accent-white cursor-pointer disabled:opacity-40"
          />
          <span className="text-[9.5px] font-mono">{sliceTilt}°</span>
        </div>
      )}

      {/* Compact Live Telemetry / Holo Split / Wind Gust Mini Strip above Dock */}
      {(holoShellOn || handsOn || windOn) && !measureActive && (
        <div dir="ltr" className="absolute bottom-[72px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 max-w-[95vw]">
          {(holoShellOn || handsOn) && (
            <div className="alq-glass px-3 py-1.5 flex items-center gap-2 text-[10.5px] font-mono font-bold">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(explode * 100)}
                onChange={(e) => setExplode(Number(e.target.value) / 100)}
                className="w-20 accent-white cursor-pointer"
              />
              <span>{Math.round(explode * 100)}%</span>
              <span className="hidden sm:inline opacity-80">
                · {pointCount.toLocaleString()} PTS · H:{telemetry.hands} · {telemetry.fps}FPS
              </span>
            </div>
          )}

          {windOn && (
            <button
              onClick={() => {
                manualGustRef.current = 1.0;
                spatialSound.playFocusHover();
              }}
              className="alq-glass px-3 py-1.5 flex items-center gap-1.5 text-[10.5px] font-mono font-bold hover:scale-[1.02] transition"
              title={t('اضغط لنفخة هواء', 'Tap for Wind Gust')}
            >
              <Wind className="w-3.5 h-3.5" />
              <span>{windSpeed.toFixed(1)} m/s</span>
            </button>
          )}
        </div>
      )}

      {/* Minimal Measure Action Bar */}
      {measureActive && (
        <div className="absolute bottom-[72px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 alq-glass">
          <Ruler className="w-4 h-4" />
          <span className="text-[12px] font-bold">{pendingPointScreen ? t('النقطة ٢', 'Point 2') : t('اضغط نقطتين', 'Tap 2 pts')}</span>
          {measureCount > 0 && (
            <button onClick={clearMeasurements} className="px-2.5 py-1 rounded-xl bg-white/30 text-[11px] font-bold flex items-center gap-1">
              <Trash2 className="w-3 h-3" />
              <span>{t('مسح', 'Clear')}</span>
            </button>
          )}
          <button onClick={() => setMeasureActive(false)} className="px-2.5 py-1 rounded-xl alq-glass-active text-[11px] font-bold flex items-center gap-1">
            <Check className="w-3 h-3" />
            <span>{t('تم', 'Done')}</span>
          </button>
        </div>
      )}

      {/* ── SLICE-AR DENTAL CT "HOW IT WORKS" 4-STAGE PIPELINE OVERLAY (Video 2!) ── */}
      {pipelineStage > 0 && (
        <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-30 max-w-[95vw] alq-glass px-3 py-2 flex flex-col items-center gap-1.5 shadow-2xl">
          <div className="flex flex-wrap items-center justify-center gap-1">
            {([
              [1, t('1. 268 شريحة CT', '1. 268 Slices')],
              [2, t('2. فوكسل 3D', '2. 3D Voxels')],
              [3, t('3. تتبع الأشعة', '3. Raymarching')],
              [4, t('4. شفرة AR', '4. AR Blade')],
            ] as Array<[1 | 2 | 3 | 4, string]>).map(([stNum, label]) => (
              <button
                key={stNum}
                onClick={() => {
                  setPipelineStage(stNum);
                  if (stNum === 4) setSliceAxis('cam');
                  spatialSound.playPinchTap();
                }}
                className={`h-7 px-2.5 text-[10.5px] font-extrabold rounded-[10px] ${
                  pipelineStage === stNum ? 'alq-glass-active' : 'hover:bg-white/15'
                }`}
              >
                {label}
              </button>
            ))}
            <button
              onClick={() => setPipelineStage(0)}
              className="h-7 w-7 rounded-[10px] hover:bg-white/20 flex items-center justify-center"
              aria-label="Close pipeline"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="text-[10.5px] font-mono opacity-90 text-center">
            {pipelineStage === 1 &&
              (isAr
                ? `الشريحة ${pipelineSliceNo} / 268 — تكديس صور CT لتكوين حجم ثلاثي الأبعاد`
                : `Slice ${pipelineSliceNo} / 268 — Stacking 2D CT scans into one 3D volume`)}
            {pipelineStage === 2 &&
              (isAr
                ? 'تحويل نقاط النموذج الأثري ثلاثي الأبعاد إلى مكعبات فوكسل قابلة للقطع المباشر'
                : 'Real 3D artifact mesh quantized into sliceable 3D volume voxels')}
            {pipelineStage === 3 &&
              (isAr
                ? 'لكل بكسل يمر شعاع عبر الحجم: شفافية 0% ← 99% معتم (توقف وإضاءة)'
                : 'Per-pixel GPU raymarching: 0% transparent → 99% opaque: stop + surface shading')}
            {pipelineStage === 4 &&
              `x ${(eyeRef.current.x * 12).toFixed(1)}cm · y ${(eyeRef.current.y * 12).toFixed(1)}cm · z ${(slicePos * 10).toFixed(1)}cm · tilt ${sliceTilt}°`}
          </div>
        </div>
      )}

      {/* ── BOTTOM UNIFIED PURE-GLASS DOCK (SLICE-AR + PIPELINE + PORTAL + HOLO + WIND + AR) ── */}
      <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-30 max-w-[96vw] overflow-x-auto [scrollbar-width:none]">
        <div className="inline-flex items-center gap-1 p-1.5 alq-glass">
          {[
            { id: 'slice', label: t('قطع', 'Slice'), active: sliceActive, Icon: Scissors, onClick: () => { setSliceActive((v) => !v); spatialSound.playPinchTap(); } },
            { id: 'lock', label: t('قفل', 'Lock'), active: sliceLocked, Icon: sliceLocked ? Lock : Unlock, onClick: toggleLock },
            { id: 'measure', label: t('قياس', 'Measure'), active: measureActive, Icon: Ruler, onClick: () => { setMeasureActive((v) => !v); spatialSound.playPinchTap(); } },
            { id: 'solid', label: t('مُصمَت', 'Solid'), active: solidCap, Icon: Layers, onClick: () => { setSolidCap((v) => !v); spatialSound.playFocusHover(); } },
            {
              id: 'dental',
              label: t('كيف يعمل', 'CT Flow'),
              active: pipelineStage > 0,
              Icon: Eye,
              onClick: () => {
                spatialSound.playAlqamiChime();
                setPipelineStage((cur) => (cur === 0 ? 1 : 0));
              },
            },
            { id: 'portal', label: t('بوابة', 'Portal'), active: portalMode !== 'off', Icon: Orbit, onClick: togglePortal },
            { id: 'holo', label: t('هولو', 'Holo'), active: holoShellOn, Icon: Sparkles, onClick: () => { setHoloShellOn((v) => !v); spatialSound.playFocusHover(); } },
            { id: 'wind', label: t('الريح', 'Wind'), active: windOn, Icon: Wind, onClick: () => void toggleWindSensor() },
            { id: 'scale', label: '1:1', active: scale1to1, Icon: Maximize2, onClick: () => { setScale1to1((v) => !v); spatialSound.playFocusHover(); } },
            { id: 'ar', label: arBusy ? '…' : 'AR', active: arCameraOn, Icon: Scan, onClick: () => void toggleAR() },
            { id: 'reset', label: t('إعادة', 'Reset'), active: false, Icon: RotateCcw, onClick: resetAll },
          ].map(({ id, label, active, Icon, onClick }) => (
            <button
              key={id}
              onClick={onClick}
              className={`h-9 px-2.5 sm:px-3 rounded-[12px] flex items-center gap-1.5 text-[11px] font-bold whitespace-nowrap transition ${
                active ? 'alq-glass-active' : 'hover:bg-white/20'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {loading && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <div className="px-4 py-2 alq-glass text-[12px] font-bold flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />
            <span>3D…</span>
          </div>
        </div>
      )}

      {toast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-40 px-4 py-1.5 alq-glass-active text-[12px] font-bold">
          {toast}
        </div>
      )}

      {/* Portaled Full-Size QR Modal (never clipped!) */}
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

      {/* Unified Artifact + 3D MRI Picker */}
      {pickerOpen && (
        <div className="absolute right-3 top-14 bottom-20 z-40 w-[min(92vw,340px)] alq-glass flex flex-col overflow-hidden">
          <div className="p-2.5 border-b border-white/30 flex items-center gap-2">
            <Search className="w-4 h-4 shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('بحث…', 'Search…')}
              className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-white/70"
            />
            <button onClick={() => setPickerOpen(false)} className="w-7 h-7 rounded-xl bg-white/25 flex items-center justify-center">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {filteredCatalog.map((entry) => (
              <button
                key={entry.id}
                onClick={() => {
                  setItem(entry);
                  setPickerOpen(false);
                  spatialSound.playSnap();
                }}
                className={`w-full p-2 rounded-[12px] flex items-center gap-2.5 text-start transition ${
                  entry.id === item.id ? 'alq-glass-active' : 'hover:bg-white/20'
                }`}
              >
                {entry.image ? (
                  <img src={assetUrl(entry.image)} alt={entry.title[lang]} className="w-9 h-9 rounded-xl object-cover shrink-0 bg-black/30" />
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                    <Scan className="w-4 h-4" />
                  </div>
                )}
                <span className="text-[12px] font-bold truncate">{entry.title[lang]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default SliceARLab;
