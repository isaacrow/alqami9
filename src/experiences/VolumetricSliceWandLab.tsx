import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Compass,
  Wifi,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { requestGyroPermission } from './arCamera';

type ColorPaletteId = 'mri' | 'thermal' | 'xray';

interface WandPacket {
  t: 'wand';
  nx: number;
  ny: number;
  nz: number;
  depth: number; // -0.7 .. 0.7
  locked?: boolean;
  palette?: ColorPaletteId;
}

interface PresetModel {
  id: string;
  ar: string;
  en: string;
  glb: string;
}

const MRI_VERT = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying vec3 vViewDir;

  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalDir = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

// False-color MRI / Volumetric Cross-Section Shader (deep violet -> blue -> cyan -> green -> yellow/white interior density!)
const MRI_FRAG = /* glsl */ `
  uniform vec3 uPlaneNormal;
  uniform float uPlaneConstant;
  uniform int uPalette;
  uniform float uTime;
  uniform float uIsBack;

  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying vec3 vViewDir;

  // Smooth procedural 3D density field simulating internal volumetric MRI / tomographic layers
  float densityField(vec3 p) {
    float r = length(p);
    float shells = sin(r * 13.0) * 0.5 + 0.5;
    float folds = sin(p.x * 11.0 + cos(p.y * 9.0)) * cos(p.z * 11.0 + sin(p.x * 8.0)) * 0.5 + 0.5;
    float core = exp(-r * r * 2.4);
    return clamp(core * 0.58 + shells * 0.24 + folds * 0.34, 0.0, 1.0);
  }

  vec3 mapColor(float v, int pal) {
    if (pal == 1) {
      // Thermal: indigo -> crimson -> orange -> yellow -> white
      vec3 c0 = vec3(0.10, 0.04, 0.32);
      vec3 c1 = vec3(0.75, 0.12, 0.32);
      vec3 c2 = vec3(0.98, 0.58, 0.08);
      vec3 c3 = vec3(1.00, 0.98, 0.72);
      if (v < 0.33) return mix(c0, c1, v / 0.33);
      if (v < 0.68) return mix(c1, c2, (v - 0.33) / 0.35);
      return mix(c2, c3, (v - 0.68) / 0.32);
    }
    if (pal == 2) {
      // Cyan X-Ray: deep navy -> electric cyan -> luminous white
      vec3 c0 = vec3(0.03, 0.08, 0.22);
      vec3 c1 = vec3(0.06, 0.72, 0.96);
      vec3 c2 = vec3(0.92, 0.99, 1.00);
      return v < 0.55 ? mix(c0, c1, v / 0.55) : mix(c1, c2, (v - 0.55) / 0.45);
    }
    // Signature MRI Viridis/Turbo: violet -> blue -> cyan -> emerald -> yellow -> white
    vec3 c0 = vec3(0.24, 0.10, 0.62);
    vec3 c1 = vec3(0.06, 0.42, 0.95);
    vec3 c2 = vec3(0.08, 0.86, 0.68);
    vec3 c3 = vec3(0.95, 0.96, 0.24);
    vec3 c4 = vec3(0.98, 1.00, 0.94);
    if (v < 0.26) return mix(c0, c1, v / 0.26);
    if (v < 0.54) return mix(c1, c2, (v - 0.26) / 0.28);
    if (v < 0.82) return mix(c2, c3, (v - 0.54) / 0.28);
    return mix(c3, c4, (v - 0.82) / 0.18);
  }

  void main() {
    float d = dot(vWorldPos, uPlaneNormal) + uPlaneConstant;
    if (d < 0.0) discard;

    float fresnel = pow(1.0 - abs(dot(normalize(vNormalDir), normalize(vViewDir))), 1.7);
    float dens = densityField(vWorldPos * 1.45);

    // Bright glowing cross-section rim right along the active slice plane
    float cutBand = smoothstep(0.075, 0.0, d);

    float intensity = uIsBack > 0.5
      ? clamp(dens * 1.18 + cutBand * 0.45, 0.05, 1.0)
      : clamp(0.28 + dens * 0.48 + fresnel * 0.42 + cutBand * 0.48, 0.08, 1.0);

    vec3 col = mapColor(intensity, uPalette);
    // Crisp luminous cyan-white MRI cut edge flash
    col += vec3(0.55, 0.92, 1.0) * cutBand * 0.68;

    float alpha = uIsBack > 0.5 ? 0.96 : clamp(0.76 + fresnel * 0.22 + cutBand * 0.24, 0.0, 0.98);
    gl_FragColor = vec4(col, alpha);
  }
`;

export interface VolumetricSliceWandLabProps {
  initialArtifactId?: string;
  lang?: 'ar' | 'en';
}

export const VolumetricSliceWandLab: React.FC<VolumetricSliceWandLabProps> = ({ initialArtifactId, lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  // If opened from a phone scanning the Desktop's QR code (`?mode=mri-wand&wand=<peerId>`), render Phone Wand Controller!
  const wandHostId = useMemo(() => new URLSearchParams(window.location.search).get('wand'), []);
  if (wandHostId) {
    return <PhoneWandController hostId={wandHostId} lang={lang} />;
  }

  const presets = useMemo<PresetModel[]>(() => {
    const base: PresetModel[] = [
      { id: 'jawahiri-bust', ar: 'تمثال الجواهري (3D)', en: 'Al-Jawahiri Bust', glb: './characters/jawahiri-mouth.glb' },
      { id: 'mutanabbi-bust', ar: 'تمثال المتنبي (3D)', en: 'Al-Mutanabbi Bust', glb: './characters/mutanabbi-mouth.glb' },
    ];
    const fromArtifacts: PresetModel[] = ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model.flat)
      .slice(0, 20)
      .map((a: AlqamiArtifact) => ({
        id: a.id,
        ar: a.title.ar,
        en: a.title.en,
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
  const [depth, setDepth] = useState<number>(0.02); // -0.7 .. 0.7
  const [tiltX, setTiltX] = useState<number>(18); // deg
  const [tiltZ, setTiltZ] = useState<number>(-12); // deg
  const [locked, setLocked] = useState<boolean>(false);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  // QR Desktop <-> Phone PeerJS Wand pairing state
  const [qrOpen, setQrOpen] = useState<boolean>(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pairStatus, setPairStatus] = useState<'idle' | 'waiting' | 'connected' | 'error'>('idle');
  const peerRef = useRef<PeerT | null>(null);
  const connRef = useRef<DataConnection | null>(null);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const remoteWandRef = useRef<{ active: boolean; normal: THREE.Vector3; depth: number }>({
    active: false,
    normal: new THREE.Vector3(0, -1, 0),
    depth: 0,
  });

  const stateRef = useRef({ palette, depth, tiltX, tiltZ, locked });
  stateRef.current = { palette, depth, tiltX, tiltZ, locked };

  // Start / Stop QR PeerJS Host so phone can connect as a live physical 3D Slice Wand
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
      // Render scannable QR immediately while PeerJS registers the peer ID in parallel
      const png = await QRCode.toDataURL(url.toString(), { width: 220, margin: 1 });
      setQrDataUrl(png);

      const { Peer } = await import('peerjs');
      const peer = new Peer(id);
      peerRef.current = peer;

      peer.on('open', () => {
        setPairStatus('waiting');
      });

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

  // Also allow local phone gyro slicing when opened directly on a phone (without QR pairing)
  useEffect(() => {
    const onOrient = (e: DeviceOrientationEvent) => {
      if (remoteWandRef.current.active || stateRef.current.locked) return;
      if (e.beta == null || e.gamma == null) return;
      setTiltX(Math.round(THREE.MathUtils.clamp((e.beta - 45) * 1.1, -85, 85)));
      setTiltZ(Math.round(THREE.MathUtils.clamp(e.gamma * 1.1, -85, 85)));
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, []);

  useEffect(() => {
    return () => {
      connRef.current?.close();
      peerRef.current?.destroy();
    };
  }, []);

  // Three.js Volumetric MRI Grid + Glowing False-Color Slice Renderer
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    setLoading(true);
    const w = container.clientWidth || 900;
    const h = container.clientHeight || 650;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 100);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    container.replaceChildren(renderer.domElement);

    // Signature Perspective Wireframe Calibration Grid Room (matching the MRI video!)
    const gridGroup = new THREE.Group();
    const gridMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.24 });
    const makeWallGrid = (size: number, divs: number) => {
      const pts: number[] = [];
      const half = size / 2;
      const step = size / divs;
      for (let i = 0; i <= divs; i++) {
        const p = -half + i * step;
        pts.push(-half, p, 0, half, p, 0);
        pts.push(p, -half, 0, p, half, 0);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      return new THREE.LineSegments(g, gridMat);
    };
    const backGrid = makeWallGrid(4.2, 16);
    backGrid.position.set(0, 0, -1.6);
    gridGroup.add(backGrid);
    const floorGrid = makeWallGrid(4.2, 16);
    floorGrid.rotation.x = Math.PI / 2;
    floorGrid.position.set(0, -1.05, 0);
    gridGroup.add(floorGrid);
    scene.add(gridGroup);

    // Physical Handheld Slice-Frame Visualizer in 3D Space (moves live with Phone QR Wand or sliders!)
    const framePts = new Float32Array([
      -0.95, 0, -0.68, 0.95, 0, -0.68,
      0.95, 0, -0.68, 0.95, 0, 0.68,
      0.95, 0, 0.68, -0.95, 0, 0.68,
      -0.95, 0, 0.68, -0.95, 0, -0.68,
    ]);
    const frameGeo = new THREE.BufferGeometry();
    frameGeo.setAttribute('position', new THREE.BufferAttribute(framePts, 3));
    const wandFrame = new THREE.LineSegments(
      frameGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 })
    );
    scene.add(wandFrame);

    // Volumetric MRI Uniforms shared by Front & Back cross-section shaders
    const sharedUniforms = {
      uPlaneNormal: { value: new THREE.Vector3(0, -1, 0) },
      uPlaneConstant: { value: 0.0 },
      uPalette: { value: 0 },
      uTime: { value: 0 },
    };

    const frontMat = new THREE.ShaderMaterial({
      vertexShader: MRI_VERT,
      fragmentShader: MRI_FRAG,
      uniforms: { ...sharedUniforms, uIsBack: { value: 0.0 } },
      transparent: true,
      side: THREE.FrontSide,
    });
    const backMat = new THREE.ShaderMaterial({
      vertexShader: MRI_VERT,
      fragmentShader: MRI_FRAG,
      uniforms: { ...sharedUniforms, uIsBack: { value: 1.0 } },
      transparent: true,
      side: THREE.BackSide,
    });

    const pivot = new THREE.Group();
    scene.add(pivot);

    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);

    let disposed = false;
    let modelFront: THREE.Group | null = null;
    let modelBack: THREE.Group | null = null;

    loader.load(
      assetUrl(selected.glb),
      (gltf) => {
        if (disposed) return;
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const sz = box.getSize(new THREE.Vector3());
        const ctr = box.getCenter(new THREE.Vector3());
        const s = 1.45 / (Math.max(sz.x, sz.y, sz.z) || 1);

        gltf.scene.scale.setScalar(s);
        gltf.scene.position.copy(ctr).multiplyScalar(-s);

        const backClone = gltf.scene.clone(true);
        gltf.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) m.material = frontMat;
        });
        backClone.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) m.material = backMat;
        });

        modelFront = gltf.scene;
        modelBack = backClone;
        pivot.add(modelBack);
        pivot.add(modelFront);
        setLoading(false);
      },
      undefined,
      () => {
        if (!disposed) setLoading(false);
      }
    );

    const orbit = { yaw: 0.35, pitch: 0.14, dist: 2.65 };
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      orbit.yaw -= (e.clientX - lastX) * 0.008;
      orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + (e.clientY - lastY) * 0.007, -1.1, 1.1);
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = () => {
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbit.dist = THREE.MathUtils.clamp(orbit.dist + e.deltaY * 0.002, 1.3, 4.8);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => {
      const rw = container.clientWidth || 900;
      const rh = container.clientHeight || 650;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    const upVec = new THREE.Vector3(0, 1, 0);
    const targetNormal = new THREE.Vector3(0, -1, 0);
    const currentNormal = new THREE.Vector3(0, -1, 0);
    let currentDepth = 0;
    const euler = new THREE.Euler();
    const clock = new THREE.Clock();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const st = stateRef.current;

      camera.position.set(
        Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist,
        Math.sin(orbit.pitch) * orbit.dist,
        Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist
      );
      camera.lookAt(0, 0, 0);

      if (!st.locked) {
        if (remoteWandRef.current.active) {
          targetNormal.copy(remoteWandRef.current.normal);
          currentDepth += (remoteWandRef.current.depth - currentDepth) * 0.25;
        } else {
          euler.set(THREE.MathUtils.degToRad(st.tiltX), 0, THREE.MathUtils.degToRad(st.tiltZ), 'XYZ');
          targetNormal.set(0, -1, 0).applyEuler(euler).normalize();
          currentDepth += (st.depth - currentDepth) * 0.22;
        }
        currentNormal.lerp(targetNormal, 0.22).normalize();
      }

      const palIdx = st.palette === 'thermal' ? 1 : st.palette === 'xray' ? 2 : 0;
      sharedUniforms.uPlaneNormal.value.copy(currentNormal);
      sharedUniforms.uPlaneConstant.value = currentDepth;
      sharedUniforms.uPalette.value = palIdx;
      sharedUniforms.uTime.value = clock.elapsedTime;
      frontMat.uniforms.uPalette.value = palIdx;
      backMat.uniforms.uPalette.value = palIdx;

      wandFrame.position.copy(currentNormal).multiplyScalar(-currentDepth);
      wandFrame.quaternion.setFromUnitVectors(upVec, currentNormal);

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      if (modelFront) disposeObject(modelFront);
      if (modelBack) disposeObject(modelBack);
      frontMat.dispose();
      backMat.dispose();
      frameGeo.dispose();
      gridMat.dispose();
      renderer.dispose();
    };
  }, [selected]);

  const cyclePalette = () => {
    const order: ColorPaletteId[] = ['mri', 'thermal', 'xray'];
    setPalette(order[(order.indexOf(palette) + 1) % order.length]);
    spatialSound.playFocusHover();
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full overflow-hidden bg-[#05070d] text-white select-none">
      <div ref={mountRef} className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing" />

      {/* Minimal Top Bar */}
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
        <button
          onClick={() => setPickerOpen((v) => !v)}
          className="pointer-events-auto h-10 max-w-[56%] px-3.5 alq-glass-pill flex items-center gap-2 text-[12.5px] font-bold"
        >
          <span className="truncate">{isAr ? selected.ar : selected.en}</span>
          <ChevronDown className="w-4 h-4 shrink-0" />
        </button>

        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            onClick={openQrPairing}
            className={`h-10 px-3.5 text-[12px] font-bold flex items-center gap-1.5 ${
              pairStatus === 'connected' ? 'alq-glass-cyan' : 'alq-glass-pill'
            }`}
          >
            {pairStatus === 'connected' ? <Wifi className="w-4 h-4" /> : <QrCode className="w-4 h-4" />}
            <span>{pairStatus === 'connected' ? t('الهاتف متصل', 'Phone Live') : t('ربط الهاتف QR', 'Phone QR')}</span>
          </button>

          <button
            onClick={() => void requestGyroPermission()}
            className="h-10 w-10 alq-glass-pill flex items-center justify-center sm:hidden"
            aria-label="Gyro"
          >
            <Compass className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Bottom Minimal Glass Control Bar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(94vw,520px)] alq-glass p-2.5 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-bold w-11 text-center">{t('العمق', 'Depth')}</span>
          <input
            type="range"
            min={-70}
            max={70}
            value={Math.round(depth * 100)}
            disabled={locked}
            onChange={(e) => {
              remoteWandRef.current.active = false;
              setDepth(Number(e.target.value) / 100);
            }}
            className="flex-1 accent-sky-400 cursor-pointer"
          />
          <span className="font-mono text-[11px] w-9 text-center">{Math.round(depth * 100)}</span>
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
                setTiltX(Number(e.target.value));
              }}
              aria-label="Tilt X"
              className="flex-1 accent-sky-400 cursor-pointer"
            />
            <input
              type="range"
              min={-85}
              max={85}
              value={tiltZ}
              disabled={locked}
              onChange={(e) => {
                remoteWandRef.current.active = false;
                setTiltZ(Number(e.target.value));
              }}
              aria-label="Tilt Z"
              className="flex-1 accent-sky-400 cursor-pointer"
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
                setDepth(0.02);
                setTiltX(18);
                setTiltZ(-12);
                spatialSound.playFocusHover();
              }}
              className="h-9 w-9 rounded-[12px] bg-white/25 hover:bg-white/40 flex items-center justify-center"
              aria-label="Reset"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* QR Pairing Modal (Desktop -> Phone Slice Wand) */}
      {qrOpen && (
        <div onClick={() => setQrOpen(false)} className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 backdrop-blur-md p-4">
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
              <img src={qrDataUrl} alt="QR" className="w-48 h-48 rounded-2xl bg-white p-2 shadow-xl" />
            ) : (
              <div className="w-48 h-48 rounded-2xl bg-white/20 flex items-center justify-center text-[12px] font-bold">…</div>
            )}
            <span className="text-[11.5px] font-semibold">
              {pairStatus === 'connected' ? t('متصل!', 'Connected!') : t('حرّك الهاتف لتقطيع المجسم هنا', 'Move phone to slice 3D here')}
            </span>
          </div>
        </div>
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

/** Phone-side Physical Slice Wand Controller (opened automatically when phone scans Desktop QR) */
const PhoneWandController: React.FC<{ hostId: string; lang: 'ar' | 'en' }> = ({ hostId, lang }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [status, setStatus] = useState<'ready' | 'connecting' | 'live' | 'error'>('ready');
  const [depth, setDepth] = useState<number>(0);
  const [locked, setLocked] = useState<boolean>(false);
  const [palette, setPalette] = useState<ColorPaletteId>('mri');
  const connRef = useRef<DataConnection | null>(null);
  const peerRef = useRef<PeerT | null>(null);
  const depthRef = useRef(0);
  depthRef.current = depth;
  const lockedRef = useRef(false);
  lockedRef.current = locked;
  const palRef = useRef<ColorPaletteId>('mri');
  palRef.current = palette;

  const connect = async () => {
    setStatus('connecting');
    await requestGyroPermission();
    try {
      const { Peer } = await import('peerjs');
      const peer = new Peer();
      peerRef.current = peer;
      peer.on('open', () => {
        const conn = peer.connect(hostId, { reliable: false });
        connRef.current = conn;
        conn.on('open', () => setStatus('live'));
        conn.on('close', () => setStatus('ready'));
        conn.on('error', () => setStatus('error'));
      });
      peer.on('error', () => setStatus('error'));
    } catch {
      setStatus('error');
    }
  };

  useEffect(() => {
    if (status !== 'live') return;
    const euler = new THREE.Euler();
    const vec = new THREE.Vector3();
    let lastSend = 0;

    const onOrient = (e: DeviceOrientationEvent) => {
      const now = performance.now();
      if (now - lastSend < 20 || !connRef.current?.open) return; // 50Hz live stream
      lastSend = now;
      const b = THREE.MathUtils.degToRad((e.beta ?? 45) - 45);
      const g = THREE.MathUtils.degToRad(e.gamma ?? 0);
      euler.set(b, 0, -g, 'XYZ');
      vec.set(0, -1, 0).applyEuler(euler).normalize();
      connRef.current.send({
        t: 'wand',
        nx: vec.x,
        ny: vec.y,
        nz: vec.z,
        depth: depthRef.current,
        locked: lockedRef.current,
        palette: palRef.current,
      } satisfies WandPacket);
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [status]);

  useEffect(() => {
    return () => {
      connRef.current?.close();
      peerRef.current?.destroy();
    };
  }, []);

  const pushState = (nextDepth: number, nextLocked: boolean, nextPal: ColorPaletteId) => {
    if (!connRef.current?.open) return;
    connRef.current.send({
      t: 'wand',
      nx: 0,
      ny: -1,
      nz: 0,
      depth: nextDepth,
      locked: nextLocked,
      palette: nextPal,
    } satisfies WandPacket);
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="w-full h-full bg-[#070b14] text-white flex flex-col items-center justify-between p-5 select-none">
      {/* Glowing Physical Slice-Frame Border */}
      <div className="w-full flex-1 rounded-[24px] border-2 border-sky-400/75 shadow-[inset_0_0_40px_rgba(56,189,248,0.22)] flex flex-col items-center justify-center gap-5 p-6">
        <div className="px-4 py-1.5 alq-glass text-[12px] font-bold flex items-center gap-2">
          <span className={`w-2.5 h-2.5 rounded-full ${status === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-sky-300'}`} />
          <span>{status === 'live' ? t('متصل بالشاشة', 'Live Wand') : t('إطار القطع المكاني', '3D Slice Wand')}</span>
        </div>

        {status !== 'live' ? (
          <button onClick={() => void connect()} className="h-14 px-8 alq-glass-cyan text-[15px] font-extrabold">
            {status === 'connecting' ? '…' : t('ابدأ الربط', 'Start Wand')}
          </button>
        ) : (
          <div className="w-full max-w-[300px] space-y-4">
            <div className="alq-glass p-4 space-y-2">
              <div className="flex justify-between text-[12px] font-bold">
                <span>{t('عمق القطع', 'Slice Depth')}</span>
                <span className="font-mono">{Math.round(depth * 100)}</span>
              </div>
              <input
                type="range"
                min={-70}
                max={70}
                value={Math.round(depth * 100)}
                onChange={(e) => {
                  const v = Number(e.target.value) / 100;
                  setDepth(v);
                  pushState(v, locked, palette);
                }}
                className="w-full accent-sky-400"
              />
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => {
                  const next = !locked;
                  setLocked(next);
                  pushState(depth, next, palette);
                }}
                className={`flex-1 h-12 font-bold text-[13px] flex items-center justify-center gap-1.5 ${locked ? 'alq-glass-cyan' : 'alq-glass-pill'}`}
              >
                {locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                <span>{locked ? t('مقفول', 'Locked') : t('قفل', 'Lock')}</span>
              </button>
              <button
                onClick={() => {
                  const order: ColorPaletteId[] = ['mri', 'thermal', 'xray'];
                  const next = order[(order.indexOf(palette) + 1) % order.length];
                  setPalette(next);
                  pushState(depth, locked, next);
                }}
                className="flex-1 h-12 alq-glass-pill font-bold text-[13px] uppercase flex items-center justify-center gap-1.5"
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
