import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Camera, CameraOff, Lock, Unlock, Palette, Crosshair } from 'lucide-react';
import { ALQAMI_ARTIFACTS } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../utils/modelMemory';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from './arCamera';
import {
  HostModelSyncPacket,
  PhoneSpatialPacket,
  RelayPalette,
  RelayStyle,
  SpatialRelayClient,
} from './spatialRelay';

// ── VOLUMETRIC RAYMARCHED 3D MRI HEAD SHADER (Phone AR Slicing Window!) ──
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
  uniform float uCutFlash;
  uniform vec3 uCamLocal;
  uniform mat4 uInvModel;
  varying vec3 vWorldPos;

  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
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
      return v < 0.55
        ? mix(vec3(0.04, 0.10, 0.28), vec3(0.08, 0.78, 0.98), v / 0.55)
        : mix(vec3(0.08, 0.78, 0.98), vec3(0.96, 0.99, 1.00), (v - 0.55) / 0.45);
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

    if (hitSliceFace) {
      vec3 pCut = ro + rd * tStart;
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

    float t = tStart;
    for (int i = 0; i < 56; i++) {
      if (t > tEnd) break;
      vec3 p = ro + rd * t;
      float d = headSDF(p);
      if (d < 0.005) {
        vec3 n = calcNormal(p);
        float ndv = clamp(dot(n, -rd), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.9);
        float light = clamp(dot(n, normalize(vec3(0.38, 0.82, 0.65))) * 0.5 + 0.5, 0.0, 1.0);
        float tissue = mriTissue(p, d);
        vec3 col = mapColor(clamp(0.24 + tissue * 0.42 + light * 0.24 + fresnel * 0.25, 0.05, 0.98), uPalette);
        float planeDist = dot(p, nPlane) + cPlane;
        float cutRim = smoothstep(0.055, 0.0, planeDist);
        col += vec3(0.65, 0.96, 1.0) * cutRim * (0.75 + uCutFlash * 0.5);
        gl_FragColor = vec4(col, 0.94);
        return;
      }
      t += max(0.014, d * 0.85);
    }
    discard;
  }
`;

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
  uniform float uCutFlash;
  uniform int uPalette;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying vec3 vViewDir;
  vec3 mapColor(float v, int pal) {
    if (pal == 2) {
      return v < 0.5 ? mix(vec3(0.04, 0.14, 0.34), vec3(0.12, 0.78, 0.98), v * 2.0) : mix(vec3(0.12, 0.78, 0.98), vec3(0.95, 0.99, 1.0), (v - 0.5) * 2.0);
    }
    vec3 c0 = vec3(0.22, 0.08, 0.68);
    vec3 c1 = vec3(0.05, 0.68, 0.78);
    vec3 c2 = vec3(0.96, 0.96, 0.26);
    return v < 0.5 ? mix(c0, c1, v * 2.0) : mix(c1, c2, (v - 0.5) * 2.0);
  }
  void main() {
    float d = dot(vWorldPos, uPlaneNormal) + uPlaneConstant;
    if (d < 0.0) discard;
    float fresnel = pow(1.0 - abs(dot(normalize(vNormalDir), normalize(vViewDir))), 1.5);
    float light = clamp(dot(normalize(vNormalDir), normalize(vec3(0.4, 0.8, 0.5))) * 0.5 + 0.5, 0.0, 1.0);
    float cutRim = smoothstep(0.055, 0.0, d);
    vec3 col = mapColor(clamp(0.22 + light * 0.45 + fresnel * 0.36, 0.0, 1.0), uPalette);
    col += vec3(0.65, 0.96, 1.0) * cutRim * (0.78 + uCutFlash * 0.65);
    gl_FragColor = vec4(col, 0.96);
  }
`;

const SOLID_CAP_FRAG = /* glsl */ `
  precision highp float;
  uniform int uStyleMode;
  uniform float uCutFlash;
  varying vec3 vWorldPos;
  void main() {
    float r = length(vWorldPos.xyz);
    float rings = sin(r * 22.0) * 0.5 + 0.5;
    float grain = sin(vWorldPos.x * 24.0 + cos(vWorldPos.y * 21.0)) * cos(vWorldPos.z * 23.0) * 0.5 + 0.5;
    float v = clamp(0.32 + rings * 0.32 + grain * 0.36, 0.0, 1.0);
    vec3 col;
    if (uStyleMode == 1) {
      col = v < 0.5 ? mix(vec3(0.06, 0.36, 0.92), vec3(0.08, 0.88, 0.66), v * 2.0) : mix(vec3(0.08, 0.88, 0.66), vec3(0.98, 0.96, 0.28), (v - 0.5) * 2.0);
    } else if (uStyleMode == 2) {
      col = mix(vec3(0.06, 0.52, 0.86), vec3(0.96, 1.0, 1.0), v);
    } else {
      col = mix(vec3(0.76, 0.70, 0.60), vec3(0.94, 0.90, 0.82), v);
    }
    col += vec3(0.55, 0.92, 1.0) * uCutFlash * 0.55;
    gl_FragColor = vec4(col, 0.99);
  }
`;

export interface PhoneSpatialWandProps {
  roomId: string;
  lang?: 'ar' | 'en';
}

/**
 * Handheld AR 3D Through-Model Slicing Window!
 * Opened on your Phone when scanning Desktop's QR code (`?wand=<roomId>&b=<idx>&model=<id>&style=<style>`).
 *
 * - Layer 0: Phone's live rear camera looking at the real Desktop monitor.
 * - Layer 1: Live transparent Three.js WebGL rendering of the EXACT SAME 3D model coming out of the real monitor,
 *   seen from your phone's real 3D physical perspective (gyroscope + proximity), slicing straight THROUGH the solid
 *   3D model right inside your phone screen while simultaneously slicing the Out-of-Screen 3D hologram on Desktop!
 * - NEVER mirrors the phone camera onto the Desktop screen!
 */
export const PhoneSpatialWand: React.FC<PhoneSpatialWandProps> = ({ roomId, lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const initialParams = new URLSearchParams(window.location.search);
  const [modelId, setModelId] = useState<string>(() => initialParams.get('model') || 'mri-head');
  const [style, setStyle] = useState<RelayStyle>(() => {
    const s = initialParams.get('style');
    return s === 'mri' || s === 'xray' ? s : 'pbr';
  });

  const [status, setStatus] = useState<'ready' | 'connecting' | 'live'>('ready');
  const [camActive, setCamActive] = useState(false);
  const [autoProximity, setAutoProximity] = useState(true);
  const [depth, setDepth] = useState(0.24);
  const [locked, setLocked] = useState(false);
  const [palette, setPalette] = useState<RelayPalette>('mri');
  const [hz, setHz] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const relayRef = useRef<SpatialRelayClient | null>(null);

  const liveRef = useRef({
    nx: 0,
    ny: -0.94,
    nz: -0.34,
    depth: 0.24,
    manualOffset: 0.24,
    baseCoverage: null as number | null,
    viewX: 0,
    viewY: 0,
    viewZ: 1.0,
    yawRad: 0,
    pitchRad: 0.14,
    rollRad: 0,
    accelVelZ: 0,
    explode: 0.18,
    locked: false,
    palette: 'mri' as RelayPalette,
    style: style as RelayStyle,
    autoProximity: true,
    sentCount: 0,
  });
  liveRef.current.locked = locked;
  liveRef.current.palette = palette;
  liveRef.current.style = style;
  liveRef.current.autoProximity = autoProximity;

  const baseOrientRef = useRef<{ a: number; b: number; g: number } | null>(null);

  const publishNow = useCallback(() => {
    const relay = relayRef.current;
    if (!relay?.connected) return;
    const s = liveRef.current;
    const pkt: PhoneSpatialPacket = {
      t: 'pose',
      nx: Number(s.nx.toFixed(3)),
      ny: Number(s.ny.toFixed(3)),
      nz: Number(s.nz.toFixed(3)),
      depth: Number(s.depth.toFixed(3)),
      viewX: Number(s.viewX.toFixed(3)),
      viewY: Number(s.viewY.toFixed(3)),
      viewZ: Number(s.viewZ.toFixed(3)),
      explode: Number(s.explode.toFixed(2)),
      locked: s.locked,
      palette: s.palette,
    };
    relay.publish(pkt);
    s.sentCount++;
  }, []);

  const recenterZero = useCallback(() => {
    baseOrientRef.current = null;
    liveRef.current.baseCoverage = null;
    liveRef.current.manualOffset = 0.24;
    liveRef.current.depth = 0.24;
    liveRef.current.viewX = 0;
    liveRef.current.viewY = 0;
    liveRef.current.viewZ = 1.0;
    liveRef.current.yawRad = 0;
    liveRef.current.pitchRad = 0.16;
    liveRef.current.rollRad = 0;
    setDepth(0.24);
    publishNow();
  }, [publishNow]);

  // 1. Connect immediately over zero-NAT WSS & subscribe to Desktop model/style updates!
  useEffect(() => {
    const bParam = Number(new URLSearchParams(window.location.search).get('b') ?? '0');
    const startBrokerIdx = Number.isFinite(bParam) && bParam >= 0 ? Math.floor(bParam) : 0;
    const relay = new SpatialRelayClient(
      roomId,
      'phone',
      {
        onReady: () => {
          setStatus('live');
          relay.publish({
            t: 'hello',
            nx: 0,
            ny: -0.94,
            nz: -0.34,
            depth: 0.24,
            viewX: 0,
            viewY: 0,
            viewZ: 1.0,
            locked: false,
            palette: 'mri',
          });
        },
        onHostSync: (sync: HostModelSyncPacket) => {
          if (sync?.t !== 'model') return;
          if (sync.modelId) setModelId(sync.modelId);
          if (sync.style) setStyle(sync.style);
        },
        onDisconnect: () => setStatus('connecting'),
      },
      startBrokerIdx
    );
    relayRef.current = relay;
    setStatus('connecting');
    relay.start();

    const hzTimer = window.setInterval(() => {
      setHz(liveRef.current.sentCount);
      liveRef.current.sentCount = 0;
    }, 1000);

    return () => {
      window.clearInterval(hzTimer);
      try {
        relay.publish({ t: 'bye', nx: 0, ny: -1, nz: 0, depth: 0, viewX: 0, viewY: 0, viewZ: 1 });
      } catch {
        /* ignore */
      }
      relay.stop();
      stopLiveCamera(streamRef.current, videoRef.current);
    };
  }, [roomId]);

  // 2. One tap activates Rear Camera AR + iOS Gyro Permission
  const activateSensors = async () => {
    await requestGyroPermission();
    if (videoRef.current && !camActive) {
      try {
        const { stream } = await startLiveCamera(videoRef.current, 'environment');
        streamRef.current = stream;
        setCamActive(true);
      } catch {
        setCamActive(false);
      }
    }
    recenterZero();
  };

  // 3. ULTRA-FAST 60Hz Gyro + Linear Accelerometer Push-Z + 20Hz Optical Monitor-Proximity (ZERO React re-render storm!)
  useEffect(() => {
    const euler = new THREE.Euler();
    const vec = new THREE.Vector3();
    let lastPoseSent = 0;

    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!baseOrientRef.current) {
        baseOrientRef.current = { a: e.alpha, b: e.beta, g: e.gamma };
      }
      const b = baseOrientRef.current;
      let da = e.alpha - b.a;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      const db = e.beta - b.b;
      const dg = e.gamma - b.g;

      // Exact physical phone blade plane normal (model stays FROZEN; phone blade tilts through it!)
      euler.set(
        THREE.MathUtils.degToRad(db * 1.15),
        THREE.MathUtils.degToRad(da * 0.45),
        THREE.MathUtils.degToRad(-dg * 1.15),
        'YXZ'
      );
      vec.set(0, -1, 0).applyEuler(euler).normalize();
      liveRef.current.nx = vec.x;
      liveRef.current.ny = vec.y;
      liveRef.current.nz = vec.z;

      // Phone camera perspective looks around the STOPPED stationary 3D model
      liveRef.current.yawRad = THREE.MathUtils.degToRad(-da) * 0.88;
      liveRef.current.pitchRad = THREE.MathUtils.clamp(0.14 + THREE.MathUtils.degToRad(db) * 0.72, -1.15, 1.15);
      liveRef.current.rollRad = THREE.MathUtils.clamp(THREE.MathUtils.degToRad(-dg) * 0.45, -0.75, 0.75);

      liveRef.current.viewX = THREE.MathUtils.clamp(-da / 34 + dg / 60, -1, 1);
      liveRef.current.viewY = THREE.MathUtils.clamp(db / 36, -1, 1);
      liveRef.current.explode = THREE.MathUtils.clamp(Math.abs(dg) / 55, 0, 1);

      const now = performance.now();
      if (now - lastPoseSent >= 16) {
        lastPoseSent = now;
        publishNow();
      }
    };

    // Real physical forward/backward phone thrust (DeviceMotion acceleration.z) -> INSTANT push-through-model response!
    let lastMotionT = performance.now();
    const onMotion = (e: DeviceMotionEvent) => {
      if (!liveRef.current.autoProximity || liveRef.current.locked) return;
      const az = e.acceleration?.z;
      if (az == null || !Number.isFinite(az)) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastMotionT) * 0.001);
      lastMotionT = now;
      // Deadzone filter tiny hand tremor, integrate real forward/back phone motion straight into slice depth!
      const cleanAz = Math.abs(az) > 0.35 ? az : 0;
      liveRef.current.accelVelZ = liveRef.current.accelVelZ * 0.84 + cleanAz * dt * 0.65;
      if (Math.abs(liveRef.current.accelVelZ) > 0.004) {
        const nextD = THREE.MathUtils.clamp(liveRef.current.depth - liveRef.current.accelVelZ * 0.42, -0.78, 0.78);
        liveRef.current.depth = nextD;
        liveRef.current.manualOffset = nextD;
        if (now - lastPoseSent >= 16) {
          lastPoseSent = now;
          publishNow();
        }
      }
    };

    window.addEventListener('deviceorientation', onOrient);
    window.addEventListener('devicemotion', onMotion);

    // Lightweight 32x24 @ 20Hz optical monitor-proximity sensor (zero GPU stall on mobile!)
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 32;
    probeCanvas.height = 24;
    const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
    let lastProbe = 0;
    let rafId = 0;

    const camTick = () => {
      rafId = requestAnimationFrame(camTick);
      const now = performance.now();
      if (now - lastProbe < 50) return; // 20Hz probe -> zero ReadPixels stutter!
      lastProbe = now;
      const v = videoRef.current;
      if (!pCtx || !v || v.readyState < 2 || v.videoWidth === 0) return;
      if (!liveRef.current.autoProximity || liveRef.current.locked) return;

      pCtx.drawImage(v, 0, 0, 32, 24);
      const px = pCtx.getImageData(0, 0, 32, 24).data;
      let bright = 0;
      let sumX = 0;
      let sumY = 0;
      for (let y = 0; y < 24; y++) {
        for (let x = 0; x < 32; x++) {
          const idx = (y * 32 + x) * 4;
          const luma = px[idx] * 0.299 + px[idx + 1] * 0.587 + px[idx + 2] * 0.114;
          if (luma > 88) {
            bright++;
            sumX += x / 32;
            sumY += y / 24;
          }
        }
      }
      const coverage = bright / (32 * 24);
      if (coverage > 0.04) {
        if (liveRef.current.baseCoverage === null) liveRef.current.baseCoverage = coverage;
        const ratio = (coverage - liveRef.current.baseCoverage) / Math.max(0.14, liveRef.current.baseCoverage);
        const proxDepth = THREE.MathUtils.clamp(liveRef.current.manualOffset - ratio * 0.72, -0.78, 0.78);
        // Fast crisp blend (0.48 instead of sluggish 0.18!)
        liveRef.current.depth += (proxDepth - liveRef.current.depth) * 0.48;
        liveRef.current.viewZ = THREE.MathUtils.clamp(1.0 - ratio * 0.42, 0.58, 1.45);

        const cx = sumX / bright;
        const cy = sumY / bright;
        liveRef.current.viewX = THREE.MathUtils.clamp(liveRef.current.viewX * 0.55 + (0.5 - cx) * 0.9, -1, 1);
        liveRef.current.viewY = THREE.MathUtils.clamp(liveRef.current.viewY * 0.55 + (cy - 0.5) * 0.9, -1, 1);
        publishNow();
      }
    };
    rafId = requestAnimationFrame(camTick);

    // Throttled 8Hz UI slider readout sync (ZERO React re-render lag during 60Hz motion!)
    const uiTimer = window.setInterval(() => {
      setDepth((prev) => {
        const cur = Number(liveRef.current.depth.toFixed(2));
        return Math.abs(prev - cur) >= 0.01 ? cur : prev;
      });
    }, 125);

    // Keep smooth 25Hz heartbeat sync
    const hb = window.setInterval(() => publishNow(), 40);
    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(hb);
      window.clearInterval(uiTimer);
      window.removeEventListener('deviceorientation', onOrient);
      window.removeEventListener('devicemotion', onMotion);
    };
  }, [publishNow]);

  // 4. REAL LIVE 3D WEBGL AR THROUGH-MODEL ENGINE RIGHT ON THE PHONE SCREEN!
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = container.clientWidth || 390;
    const h = container.clientHeight || 844;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, w / h, 0.05, 50);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      stencil: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(1.35, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.localClippingEnabled = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.replaceChildren(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfff9f0, 0x263248, 1.85));
    const key = new THREE.DirectionalLight(0xfff7e8, 2.4);
    key.position.set(3, 5, 4);
    scene.add(key);
    const rimL = new THREE.DirectionalLight(0x7dd3fc, 1.25);
    rimL.position.set(-3, 2, -3);
    scene.add(rimL);

    const pivot = new THREE.Group();
    scene.add(pivot);

    const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.24);
    const volUniforms = {
      uPlaneNormal: { value: new THREE.Vector3(0, -1, 0) },
      uPlaneConstant: { value: 0.24 },
      uPalette: { value: 0 },
      uCutFlash: { value: 0 },
      uStyleMode: { value: 0 },
      uCamLocal: { value: new THREE.Vector3(0, 0, 2.2) },
      uInvModel: { value: new THREE.Matrix4() },
    };

    const glbFalseMat = new THREE.ShaderMaterial({
      vertexShader: GLB_FALSE_VERT,
      fragmentShader: GLB_FALSE_FRAG,
      uniforms: volUniforms,
      side: THREE.FrontSide,
      transparent: true,
    });

    const stencilBackMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      side: THREE.BackSide,
      clippingPlanes: [clipPlane],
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
      clippingPlanes: [clipPlane],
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
    const solidCapGeo = new THREE.PlaneGeometry(3.0, 3.0);
    const solidCapMesh = new THREE.Mesh(solidCapGeo, solidCapMat);
    solidCapMesh.renderOrder = 6;
    scene.add(solidCapMesh);

    let disposed = false;
    let volMesh: THREE.Mesh | null = null;
    let modelGroup: THREE.Group | null = null;
    let stencilGroup: THREE.Group | null = null;
    const origMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    const extras: Array<{ dispose: () => void }> = [];

    const artifact = ALQAMI_ARTIFACTS.find((a) => a.id.toLowerCase() === modelId.toLowerCase() && a.model?.glb && !a.model.flat);

    if (modelId === 'mri-head' || !artifact) {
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
      volMesh.scale.setScalar(0.84);
      pivot.add(volMesh);
      extras.push(volGeo, volMat);
    } else {
      const glbUrl = artifact.model.glb.includes('/models/alkafeel/')
        ? artifact.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
        : artifact.model.glb;

      const loader = new GLTFLoader();
      loader.setDRACOLoader(getDracoLoader());
      loader.setMeshoptDecoder(MeshoptDecoder);
      loader.load(assetUrl(glbUrl), (gltf) => {
        if (disposed) return;
        downscaleTextures(gltf.scene, 1024);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const sz = box.getSize(new THREE.Vector3());
        const ctr = box.getCenter(new THREE.Vector3());
        const s = 1.32 / (Math.max(sz.x, sz.y, sz.z) || 1);
        gltf.scene.scale.setScalar(s);
        gltf.scene.position.copy(ctr).multiplyScalar(-s);

        gltf.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          origMats.set(m, m.material);
          m.renderOrder = 3;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mt) => {
            mt.clippingPlanes = [clipPlane];
            mt.side = THREE.FrontSide;
            mt.needsUpdate = true;
          });
        });

        const sBack = gltf.scene.clone(true);
        sBack.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).material = stencilBackMat; o.renderOrder = 1; } });
        const sFront = gltf.scene.clone(true);
        sFront.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).material = stencilFrontMat; o.renderOrder = 2; } });
        stencilGroup = new THREE.Group();
        stencilGroup.add(sBack);
        stencilGroup.add(sFront);

        modelGroup = gltf.scene;
        pivot.add(stencilGroup);
        pivot.add(modelGroup);
      });
    }

    const onResize = () => {
      const rw = container.clientWidth || 390;
      const rh = container.clientHeight || 844;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    const invM = new THREE.Matrix4();
    const zVec = new THREE.Vector3(0, 0, 1);
    const curN = new THREE.Vector3(0, -0.94, -0.34);
    const tgtN = new THREE.Vector3(0, -0.94, -0.34);
    const clock = new THREE.Clock();
    let curDepth = 0.24;
    let prevDepth = 0.24;
    let cutFlash = 0;
    let lastStyle: RelayStyle = 'pbr';
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const s = liveRef.current;

      // MODEL STAYS 100% STOPPED AT (0,0,0)! Your phone physically moves forward INTO & THROUGH it!
      // Deeper slice (lower depth) brings camera physically closer so you walk straight through the solid sculpture!
      const depthFactor = THREE.MathUtils.clamp(0.75 + (s.depth + 0.78) * 0.72, 0.78, 2.35);
      const dist = THREE.MathUtils.clamp(depthFactor * s.viewZ, 0.95, 2.85);
      camera.position.set(
        Math.sin(s.yawRad) * Math.cos(s.pitchRad) * dist,
        Math.sin(s.pitchRad) * dist,
        Math.cos(s.yawRad) * Math.cos(s.pitchRad) * dist
      );
      camera.lookAt(0, 0, 0);
      camera.rotateZ(s.rollRad);

      if (!s.locked) {
        tgtN.set(s.nx, s.ny, s.nz).normalize();
        // Crisp 0.72 direct tracking — zero sluggish rubber-band lag!
        curN.lerp(tgtN, 0.72).normalize();
        curDepth += (s.depth - curDepth) * 0.72;
      }

      const speed = Math.abs(curDepth - prevDepth) / Math.max(0.016, dt);
      prevDepth = curDepth;
      cutFlash = Math.min(1.0, Math.max(cutFlash * 0.86, speed * 0.42));

      // Apply synced shader style on GLB model
      if (modelGroup && lastStyle !== s.style) {
        lastStyle = s.style;
        modelGroup.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          if (s.style === 'pbr') {
            const orig = origMats.get(m);
            if (orig) m.material = orig;
          } else {
            m.material = glbFalseMat;
          }
        });
      }

      clipPlane.set(curN, curDepth * 0.72);

      const palIdx = s.palette === 'thermal' ? 1 : s.palette === 'xray' || s.style === 'xray' ? 2 : 0;
      volUniforms.uPalette.value = palIdx;
      volUniforms.uStyleMode.value = s.style === 'mri' ? 1 : s.style === 'xray' ? 2 : 0;
      volUniforms.uCutFlash.value = cutFlash;

      if (volMesh) {
        volMesh.updateMatrixWorld(true);
        invM.copy(volMesh.matrixWorld).invert();
        volUniforms.uInvModel.value.copy(invM);
        volUniforms.uCamLocal.value.copy(camera.position).applyMatrix4(invM);
        volUniforms.uPlaneNormal.value.copy(curN.clone().transformDirection(invM).normalize());
        volUniforms.uPlaneConstant.value = curDepth;
        solidCapMesh.visible = false;
      } else {
        volUniforms.uPlaneNormal.value.copy(curN);
        volUniforms.uPlaneConstant.value = clipPlane.constant;
        solidCapMesh.visible = Boolean(modelGroup);
        if (stencilGroup) stencilGroup.visible = Boolean(modelGroup);
        solidCapMesh.position.copy(curN).multiplyScalar(-clipPlane.constant);
        solidCapMesh.quaternion.setFromUnitVectors(zVec, curN);
      }

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      if (modelGroup) disposeObject(modelGroup);
      extras.forEach((d) => d.dispose());
      glbFalseMat.dispose();
      stencilBackMat.dispose();
      stencilFrontMat.dispose();
      solidCapMat.dispose();
      solidCapGeo.dispose();
      renderer.dispose();
    };
  }, [modelId]);

  // Direct vertical swipe anywhere on screen pushes/pulls through the 3D model!
  const swipeRef = useRef<{ active: boolean; y0: number; d0: number }>({ active: false, y0: 0, d0: 0 });

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full bg-[#050810] text-white overflow-hidden select-none touch-none">
      {/* Layer 0: Live Phone Rear Camera pointing at the real Desktop monitor */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
          camActive ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Layer 1: Live 3D AR Through-Model Cross-Section rendered right on your phone from your physical perspective! */}
      <div ref={mountRef} className="absolute inset-0 z-10 pointer-events-none" />

      {/* Layer 2: Minimal Pure Glass Frame & Controls */}
      <div className="relative z-20 w-full h-full p-4 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <div className="h-10 px-3.5 alq-glass flex items-center gap-2 text-[12px] font-bold">
            <span className={`w-2.5 h-2.5 rounded-full ${status === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-white/60'}`} />
            <span>{status === 'live' ? `${t('متصل', 'LIVE')} · ${hz}Hz` : t('يتصل…', '…')}</span>
          </div>

          <button onClick={() => void activateSensors()} className="h-10 px-3 alq-glass-pill flex items-center gap-1.5 text-[11.5px] font-bold">
            {camActive ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
            <span>{camActive ? 'AR ON' : t('تفعيل الكاميرا', 'Start AR')}</span>
          </button>
        </div>

        {/* Transparent Interactive Slicing Reticle Window (push phone closer/further OR swipe up/down!) */}
        <div
          onPointerDown={(e) => {
            swipeRef.current = { active: true, y0: e.clientY, d0: liveRef.current.manualOffset };
          }}
          onPointerMove={(e) => {
            if (!swipeRef.current.active) return;
            const dy = (swipeRef.current.y0 - e.clientY) / Math.max(220, window.innerHeight * 0.55);
            const next = THREE.MathUtils.clamp(swipeRef.current.d0 + dy, -0.78, 0.78);
            liveRef.current.manualOffset = next;
            liveRef.current.depth = next;
            setDepth(Number(next.toFixed(2)));
            publishNow();
          }}
          onPointerUp={() => { swipeRef.current.active = false; }}
          onPointerCancel={() => { swipeRef.current.active = false; }}
          className="flex-1 my-3 rounded-[20px] border border-white/55 shadow-[inset_0_0_22px_rgba(255,255,255,0.12)] flex flex-col items-center justify-end pb-5"
        >
          {!camActive && (
            <button onClick={() => void activateSensors()} className="h-13 px-7 py-3 alq-glass-active text-[14px] font-extrabold">
              {t('تفعيل الكاميرا والقطع 3D', 'Enable AR Camera & 3D Slice')}
            </button>
          )}
        </div>

        {/* Bottom Pure Glass Controls */}
        <div className="alq-glass p-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold">{t('العمق', 'Depth')}</span>
            <input
              type="range"
              min={-78}
              max={78}
              value={Math.round(depth * 100)}
              onChange={(e) => {
                const v = Number(e.target.value) / 100;
                liveRef.current.manualOffset = v;
                liveRef.current.depth = v;
                setDepth(v);
                publishNow();
              }}
              className="flex-1 accent-white"
            />
            <span className="font-mono text-[11px] w-8 text-center">{Math.round(depth * 100)}</span>
          </div>

          <div className="flex gap-1.5">
            <button onClick={recenterZero} className="flex-1 h-10 alq-glass-pill font-bold text-[11.5px] flex items-center justify-center gap-1">
              <Crosshair className="w-3.5 h-3.5" />
              <span>{t('تصفير', 'Zero')}</span>
            </button>
            <button
              onClick={() => setAutoProximity((v) => !v)}
              className={`flex-1 h-10 font-bold text-[11.5px] flex items-center justify-center ${autoProximity ? 'alq-glass-active' : 'alq-glass-pill'}`}
            >
              <span>{t('قرب تلقائي', 'Auto Z')}</span>
            </button>
            <button
              onClick={() => {
                const next = !locked;
                setLocked(next);
                liveRef.current.locked = next;
                publishNow();
              }}
              className={`h-10 w-10 flex items-center justify-center ${locked ? 'alq-glass-active' : 'alq-glass-pill'}`}
              aria-label="Lock"
            >
              {locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            </button>
            <button
              onClick={() => {
                const order: RelayPalette[] = ['mri', 'thermal', 'xray'];
                const next = order[(order.indexOf(palette) + 1) % order.length];
                setPalette(next);
                liveRef.current.palette = next;
                publishNow();
              }}
              className="h-10 px-3 alq-glass-pill font-bold text-[11px] uppercase flex items-center gap-1"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>{palette}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PhoneSpatialWand;
