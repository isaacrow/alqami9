import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Camera, CameraOff, Hand, Layers, Minimize2, ChevronDown, X } from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from './arCamera';
import { PhoneSpatialPacket, sharedPhoneState } from './spatialRelay';

interface ModeSpec {
  id: string;
  ar: string;
  en: string;
  color: string;
  yBand: [number, number];
}

const MODES: ModeSpec[] = [
  { id: 'epigraphy', ar: 'النقوش', en: 'Epigraphy', color: '#ff6b2b', yBand: [0.05, 0.45] },
  { id: 'metal', ar: 'المعدن', en: 'Metal', color: '#f59e0b', yBand: [-0.25, 0.25] },
  { id: 'pigment', ar: 'الأصباغ', en: 'Pigment', color: '#fb7185', yBand: [0.15, 0.65] },
  { id: 'core', ar: 'البنية', en: 'Core', color: '#38bdf8', yBand: [-0.55, -0.05] },
  { id: 'all', ar: 'الكل', en: 'All', color: '#34d399', yBand: [-0.65, 0.65] },
];

const ARCHIVE_SLICES = [
  { id: 'AX-01', z: 0.45 },
  { id: 'AX-02', z: 0.28 },
  { id: 'AX-03', z: 0.12 },
  { id: 'AX-04', z: -0.05 },
  { id: 'AX-05', z: -0.2 },
  { id: 'AX-06', z: -0.35 },
  { id: 'AX-07', z: -0.48 },
  { id: 'AX-08', z: -0.6 },
];

export interface HologramTelemetryLabProps {
  initialArtifactId?: string;
  lang?: 'ar' | 'en';
}

export const HologramTelemetryLab: React.FC<HologramTelemetryLabProps> = ({ initialArtifactId, lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const featuredArtifacts = useMemo(
    () => ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model.flat).slice(0, 32),
    []
  );

  const [artifact, setArtifact] = useState<AlqamiArtifact>(() => {
    if (initialArtifactId) {
      const found = ALQAMI_ARTIFACTS.find((a) => a.id.toLowerCase() === initialArtifactId.toLowerCase());
      if (found && !found.model.flat) return found;
    }
    return featuredArtifacts.find((a) => a.id === 'ALQ-HLM-001') || featuredArtifacts[0];
  });

  const [modeId, setModeId] = useState<string>('epigraphy');
  const [explode, setExplode] = useState<number>(0.18);
  const [webcamOn, setWebcamOn] = useState<boolean>(false);
  const [handTrackOn, setHandTrackOn] = useState<boolean>(false);
  const [zoomedSlice, setZoomedSlice] = useState<(typeof ARCHIVE_SLICES)[number] | null>(null);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [pointCount, setPointCount] = useState<number>(0);
  const [telemetry, setTelemetry] = useState({ lx: 0.5, ly: 0.5, rx: 0.5, ry: 0.5, hands: 0, fps: 60 });
  const [phoneCamFrame, setPhoneCamFrame] = useState<string | null>(sharedPhoneState.lastCamFrame);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const monoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const phoneImgRef = useRef<HTMLImageElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);

  const activeMode = useMemo(() => MODES.find((m) => m.id === modeId) ?? MODES[0], [modeId]);
  const ctrlRef = useRef({ yaw: 0.25, pitch: 0.14, scale: 1.0, explode: 0.18, mode: activeMode, sliceY: null as number | null });
  ctrlRef.current.explode = explode;
  ctrlRef.current.mode = activeMode;
  ctrlRef.current.sliceY = zoomedSlice ? zoomedSlice.z : null;

  const toggleWebcam = useCallback(async (alsoHands = false) => {
    spatialSound.playPinchTap();
    if (webcamOn && !alsoHands) {
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      setWebcamOn(false);
      setHandTrackOn(false);
      return;
    }
    if (!webcamOn && videoRef.current) {
      try {
        const [{ stream }] = await Promise.all([
          startLiveCamera(videoRef.current, 'user'),
          requestGyroPermission(),
        ]);
        streamRef.current = stream;
        setWebcamOn(true);
        if (alsoHands) setHandTrackOn(true);
      } catch {
        setWebcamOn(false);
        setHandTrackOn(false);
      }
    } else if (alsoHands) {
      setHandTrackOn((v) => !v);
    }
  }, [webcamOn]);

  // Live drive Hologram yaw/pitch/explode + camera backdrop from connected Phone QR (WSS spatial relay!) & standalone gyro
  useEffect(() => {
    const applyPkt = (pkt: PhoneSpatialPacket) => {
      ctrlRef.current.yaw = pkt.viewX * 1.45;
      ctrlRef.current.pitch = THREE.MathUtils.clamp(pkt.viewY * 0.9, -1.0, 1.0);
      if (typeof pkt.explode === 'number') {
        ctrlRef.current.explode = pkt.explode;
        setExplode(pkt.explode);
      }
      if (pkt.camFrame) setPhoneCamFrame(pkt.camFrame);
    };

    if (sharedPhoneState.connected && sharedPhoneState.lastPacket) {
      applyPkt(sharedPhoneState.lastPacket);
      if (sharedPhoneState.lastCamFrame) setPhoneCamFrame(sharedPhoneState.lastCamFrame);
    }

    const onSpatialPhone = (e: Event) => {
      const detail = (e as CustomEvent<{ connected: boolean; pkt: PhoneSpatialPacket | null }>).detail;
      if (!detail?.connected) {
        setPhoneCamFrame(null);
        return;
      }
      if (detail.pkt) applyPkt(detail.pkt);
    };

    let base: { a: number; b: number; g: number } | null = null;
    const onOrient = (e: DeviceOrientationEvent) => {
      if (sharedPhoneState.connected) return;
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!base) base = { a: e.alpha, b: e.beta, g: e.gamma };
      let da = e.alpha - base.a;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      ctrlRef.current.yaw = THREE.MathUtils.degToRad(da) * 0.85;
      ctrlRef.current.pitch = THREE.MathUtils.clamp(THREE.MathUtils.degToRad(e.beta - base.b) * 0.65, -0.95, 0.95);
    };
    window.addEventListener('alqami:spatial-phone', onSpatialPhone);
    window.addEventListener('deviceorientation', onOrient);
    return () => {
      window.removeEventListener('alqami:spatial-phone', onSpatialPhone);
      window.removeEventListener('deviceorientation', onOrient);
      stopLiveCamera(streamRef.current, videoRef.current);
    };
  }, []);

  // Real MediaPipe 21-joint 2-Hand Tracking
  useEffect(() => {
    if (!handTrackOn || !webcamOn) return;
    let cancelled = false;
    let rafId = 0;
    let landmarker: { detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: Array<Array<{ x: number; y: number; z: number }>> }; close?: () => void } | null = null;
    let prevCenter: { x: number; y: number } | null = null;

    const init = async () => {
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm');
        if (cancelled) return;
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
        });
        if (cancelled) { landmarker.close?.(); return; }

        let lastTs = -1;
        const step = () => {
          if (cancelled) return;
          rafId = requestAnimationFrame(step);
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0 || !landmarker) return;
          const now = performance.now();
          if (now - lastTs < 34) return;
          lastTs = now;
          let hands: Array<Array<{ x: number; y: number; z: number }>> = [];
          try {
            hands = landmarker.detectForVideo(v, now)?.landmarks ?? [];
          } catch {
            return;
          }
          if (hands.length === 1) {
            const w = hands[0][9];
            if (prevCenter) {
              ctrlRef.current.yaw -= (w.x - prevCenter.x) * 4.5;
              ctrlRef.current.pitch = THREE.MathUtils.clamp(ctrlRef.current.pitch + (w.y - prevCenter.y) * 3.5, -1.1, 1.1);
            }
            prevCenter = { x: w.x, y: w.y };
            setTelemetry((p) => ({ ...p, lx: w.x, ly: w.y, hands: 1 }));
          } else if (hands.length >= 2) {
            const h1 = hands[0][9];
            const h2 = hands[1][9];
            const dist = Math.hypot(h1.x - h2.x, h1.y - h2.y);
            ctrlRef.current.scale += (THREE.MathUtils.clamp(0.55 + dist * 1.9, 0.65, 1.75) - ctrlRef.current.scale) * 0.22;
            setExplode(Number(THREE.MathUtils.clamp((dist - 0.22) * 1.6, 0, 1).toFixed(2)));
            setTelemetry((p) => ({ ...p, lx: h1.x, ly: h1.y, rx: h2.x, ry: h2.y, hands: 2 }));
            prevCenter = null;
          } else {
            prevCenter = null;
            setTelemetry((p) => (p.hands === 0 ? p : { ...p, hands: 0 }));
          }
        };
        rafId = requestAnimationFrame(step);
      } catch {
        setHandTrackOn(false);
      }
    };
    void init();
    return () => { cancelled = true; cancelAnimationFrame(rafId); landmarker?.close?.(); };
  }, [handTrackOn, webcamOn]);

  // Monochrome optical feed canvas
  useEffect(() => {
    const c = monoCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    let rafId = 0;
    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);
      const w = c.width, h = c.height, v = videoRef.current, pImg = phoneImgRef.current;
      if (webcamOn && v && v.readyState >= 2) {
        ctx.save();
        ctx.scale(-1, 1);
        ctx.filter = 'grayscale(100%) contrast(135%)';
        ctx.drawImage(v, -w, 0, w, h);
        ctx.restore();
      } else if (pImg && pImg.complete && pImg.naturalWidth > 0) {
        ctx.save();
        ctx.filter = 'grayscale(100%) contrast(135%)';
        ctx.drawImage(pImg, 0, 0, w, h);
        ctx.restore();
      } else {
        ctx.fillStyle = '#090d14';
        ctx.fillRect(0, 0, w, h);
        const tSec = now * 0.001;
        const gx = w * 0.5 + Math.sin(tSec * 1.4) * 16;
        const gy = h * 0.5 + Math.cos(tSec * 1.1) * 9;
        ctx.strokeStyle = '#ff6b2b';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(gx, gy, 13, 0, Math.PI * 2);
        ctx.moveTo(gx - 20, gy); ctx.lineTo(gx + 20, gy);
        ctx.moveTo(gx, gy - 20); ctx.lineTo(gx, gy + 20);
        ctx.stroke();
      }
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [webcamOn]);

  // Three.js Volumetric Point-Cloud + Explodable Wireframe Shell (with live Slice Archive Z-cut!)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    const w = container.clientWidth || 900;
    const h = container.clientHeight || 650;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 100);
    camera.position.set(0, 0.1, 2.75);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    container.replaceChildren(renderer.domElement);

    const root = new THREE.Group();
    scene.add(root);
    const shellGroup = new THREE.Group();
    const cloudGroup = new THREE.Group();
    root.add(shellGroup);
    root.add(cloudGroup);

    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);

    let disposed = false;
    let cloudGeo: THREE.BufferGeometry | null = null;
    let basePositions: Float32Array | null = null;
    let normalsDir: Float32Array | null = null;
    let colorAttr: THREE.BufferAttribute | null = null;
    const wireShells: THREE.Mesh[] = [];

    const recolorPoints = (mode: ModeSpec, sliceY: number | null) => {
      if (!cloudGeo || !basePositions || !colorAttr) return;
      const highlight = new THREE.Color(mode.color);
      const baseCool = new THREE.Color('#c8e6ff');
      const count = basePositions.length / 3;
      const [yMin, yMax] = sliceY !== null ? [sliceY - 0.12, sliceY + 0.12] : mode.yBand;
      const tmp = new THREE.Color();
      for (let i = 0; i < count; i++) {
        const y = basePositions[i * 3 + 1];
        if (y >= yMin && y <= yMax) {
          const mid = (yMin + yMax) * 0.5;
          const half = Math.max(0.04, (yMax - yMin) * 0.5);
          tmp.copy(baseCool).lerp(highlight, 0.4 + (1 - Math.abs(y - mid) / half) * 0.6);
        } else {
          tmp.copy(baseCool).multiplyScalar(sliceY !== null ? 0.18 : 0.52);
        }
        colorAttr.setXYZ(i, tmp.r, tmp.g, tmp.b);
      }
      colorAttr.needsUpdate = true;
    };

    const glbUrl = artifact.model.glb.includes('/models/alkafeel/')
      ? artifact.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
      : artifact.model.glb;

    loader.load(assetUrl(glbUrl), (gltf) => {
      if (disposed) return;
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const sz = box.getSize(new THREE.Vector3());
      const ctr = box.getCenter(new THREE.Vector3());
      const s = 1.35 / (Math.max(sz.x, sz.y, sz.z) || 1);

      const ptsArr: number[] = [];
      const tmpV = new THREE.Vector3();
      const wireMat = new THREE.MeshBasicMaterial({ color: 0xa5d8ff, wireframe: true, transparent: true, opacity: 0.22, depthWrite: false });

      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        const pos = mesh.geometry.getAttribute('position');
        if (!pos) return;
        const stride = Math.max(1, Math.floor(pos.count / 9000));
        for (let i = 0; i < pos.count; i += stride) {
          tmpV.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
          ptsArr.push((tmpV.x - ctr.x) * s, (tmpV.y - ctr.y) * s, (tmpV.z - ctr.z) * s);
        }
        const cloneGeo = mesh.geometry.clone();
        cloneGeo.applyMatrix4(mesh.matrixWorld);
        cloneGeo.translate(-ctr.x, -ctr.y, -ctr.z);
        cloneGeo.scale(s, s, s);
        const wMesh = new THREE.Mesh(cloneGeo, wireMat);
        shellGroup.add(wMesh);
        wireShells.push(wMesh);
      });
      disposeObject(gltf.scene);

      const nPts = Math.floor(ptsArr.length / 3);
      setPointCount(nPts);
      basePositions = new Float32Array(ptsArr);
      normalsDir = new Float32Array(ptsArr.length);
      for (let i = 0; i < nPts; i++) {
        const vx = basePositions[i * 3], vy = basePositions[i * 3 + 1], vz = basePositions[i * 3 + 2];
        const len = Math.hypot(vx, vy, vz) || 1;
        normalsDir[i * 3] = vx / len;
        normalsDir[i * 3 + 1] = vy / len;
        normalsDir[i * 3 + 2] = vz / len;
      }

      cloudGeo = new THREE.BufferGeometry();
      cloudGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(basePositions), 3));
      colorAttr = new THREE.BufferAttribute(new Float32Array(ptsArr.length), 3);
      cloudGeo.setAttribute('color', colorAttr);
      recolorPoints(ctrlRef.current.mode, ctrlRef.current.sliceY);

      cloudGroup.add(
        new THREE.Points(
          cloudGeo,
          new THREE.PointsMaterial({ size: 0.022, vertexColors: true, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false })
        )
      );
    });

    let dragging = false, lastX = 0, lastY = 0;
    const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX; lastY = e.clientY; };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      ctrlRef.current.yaw += (e.clientX - lastX) * 0.008;
      ctrlRef.current.pitch = THREE.MathUtils.clamp(ctrlRef.current.pitch + (e.clientY - lastY) * 0.007, -1.2, 1.2);
      lastX = e.clientX; lastY = e.clientY;
    };
    const onUp = () => { dragging = false; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      ctrlRef.current.scale = THREE.MathUtils.clamp(ctrlRef.current.scale - e.deltaY * 0.001, 0.55, 1.85);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => {
      const rw = container.clientWidth || 900, rh = container.clientHeight || 650;
      camera.aspect = rw / rh; camera.updateProjectionMatrix(); renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let lastKey = '';
    let frames = 0;
    let fpsT = performance.now();
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const elapsed = clock.elapsedTime;
      const c = ctrlRef.current;
      const key = `${c.mode.id}:${c.sliceY}`;
      if (key !== lastKey) { lastKey = key; recolorPoints(c.mode, c.sliceY); }

      root.rotation.y = c.yaw + elapsed * 0.14;
      root.rotation.x = c.pitch;
      root.scale.setScalar(c.scale);

      shellGroup.scale.setScalar(1 + c.explode * 0.34);
      shellGroup.position.x = c.explode * 0.42;
      cloudGroup.position.x = -c.explode * 0.24;

      if (cloudGeo && basePositions && normalsDir) {
        const posAttr = cloudGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const jitter = c.explode * 0.12;
        for (let i = 0; i < basePositions.length; i += 3) {
          const wave = Math.sin(elapsed * 2.2 + basePositions[i + 1] * 6) * (0.004 + jitter * 0.15);
          arr[i] = basePositions[i] + normalsDir[i] * (jitter + wave);
          arr[i + 1] = basePositions[i + 1] + normalsDir[i + 1] * (jitter + wave);
          arr[i + 2] = basePositions[i + 2] + normalsDir[i + 2] * (jitter + wave);
        }
        posAttr.needsUpdate = true;
      }

      renderer.render(scene, camera);
      frames++;
      const now = performance.now();
      if (now - fpsT >= 900) {
        const fps = Math.round((frames * 1000) / (now - fpsT));
        frames = 0; fpsT = now;
        setTelemetry((p) => ({ ...p, fps }));
      }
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
      wireShells.forEach((m) => m.geometry.dispose());
      cloudGeo?.dispose();
      renderer.dispose();
    };
  }, [artifact]);

  return (
    <div dir="ltr" className="relative w-full h-full overflow-hidden bg-[#080c14] text-white select-none">
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover -scale-x-100 transition-opacity duration-300 ${
          webcamOn ? 'opacity-70' : 'opacity-0 pointer-events-none'
        }`}
      />

      {!webcamOn && phoneCamFrame && (
        <img
          ref={phoneImgRef}
          src={phoneCamFrame}
          alt=""
          className="absolute inset-0 z-0 w-full h-full object-cover opacity-70"
        />
      )}

      <div ref={mountRef} className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing" />

      {/* Top-Left Compact Glass Sensor + 4x2 Slice Archive */}
      <div className="absolute top-3 left-3 z-20 w-[184px] sm:w-[214px] flex flex-col gap-2">
        <div className="alq-glass p-2 space-y-1.5">
          <canvas ref={monoCanvasRef} width={200} height={74} className="w-full h-[64px] rounded-xl bg-black/80" />
          <div className="flex gap-1.5">
            <button onClick={() => void toggleWebcam(false)} className={`flex-1 h-8 rounded-[10px] text-[10.5px] font-bold flex items-center justify-center gap-1 ${webcamOn ? 'alq-glass-cyan' : 'bg-white/20 hover:bg-white/35'}`}>
              {webcamOn ? <Camera className="w-3.5 h-3.5" /> : <CameraOff className="w-3.5 h-3.5" />}
              <span>CAM</span>
            </button>
            <button onClick={() => void toggleWebcam(true)} className={`flex-1 h-8 rounded-[10px] text-[10.5px] font-bold flex items-center justify-center gap-1 ${handTrackOn ? 'alq-glass-active' : 'bg-white/20 hover:bg-white/35'}`}>
              <Hand className="w-3.5 h-3.5" />
              <span>HANDS</span>
            </button>
          </div>
        </div>

        <div className="alq-glass p-2 hidden sm:block">
          {zoomedSlice ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-mono font-bold">
                <span>{zoomedSlice.id}</span>
                <button onClick={() => setZoomedSlice(null)} className="flex items-center gap-0.5 underline">
                  <Minimize2 className="w-3 h-3" /> ALL
                </button>
              </div>
              <div className="relative aspect-square rounded-xl overflow-hidden bg-black">
                <img src={assetUrl(artifact.image)} alt={zoomedSlice.id} className="w-full h-full object-cover grayscale contrast-150 brightness-75" />
                <div className="absolute inset-0" style={{ background: `radial-gradient(circle at 50% ${Math.round((0.5 - zoomedSlice.z * 0.5) * 100)}%, ${activeMode.color}cc 0%, transparent 56%)`, mixBlendMode: 'screen' }} />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-1">
              {ARCHIVE_SLICES.map((sl) => (
                <button
                  key={sl.id}
                  onClick={() => { setZoomedSlice(sl); spatialSound.playFocusHover(); }}
                  className="relative aspect-square rounded-lg overflow-hidden bg-black/70 border border-white/30 hover:border-white transition"
                >
                  <img src={assetUrl(artifact.image)} alt={sl.id} className="w-full h-full object-cover grayscale contrast-150 brightness-75" />
                  <div className="absolute inset-0" style={{ background: `radial-gradient(circle at 50% ${Math.round((0.5 - sl.z * 0.5) * 100)}%, ${activeMode.color}aa 0%, transparent 62%)`, mixBlendMode: 'screen' }} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Top-Right Compact Mode & Model Picker */}
      <div className="absolute top-3 right-3 z-20 w-[186px] sm:w-[216px] alq-glass p-2.5 space-y-2">
        <button
          onClick={() => setPickerOpen((v) => !v)}
          className="w-full h-8 px-2.5 rounded-[10px] bg-white/25 hover:bg-white/40 text-[11px] font-bold flex items-center justify-between gap-1"
        >
          <span className="truncate">{artifact.title[lang]}</span>
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        </button>

        <div className="flex flex-wrap gap-1">
          {MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => { setModeId(m.id); spatialSound.playFocusHover(); }}
              className={`px-2.5 py-1 rounded-[10px] text-[10.5px] font-bold transition ${
                m.id === modeId ? 'alq-glass-active' : 'bg-white/20 hover:bg-white/35'
              }`}
            >
              {isAr ? m.ar : m.en}
            </button>
          ))}
        </div>
      </div>

      {/* Bottom Minimal Split Slider & Live Telemetry Pill */}
      <div className="absolute bottom-4 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto alq-glass px-3.5 py-2 flex items-center gap-2">
          <Layers className="w-4 h-4 shrink-0" />
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(explode * 100)}
            onChange={(e) => setExplode(Number(e.target.value) / 100)}
            className="w-24 sm:w-32 accent-white cursor-pointer"
          />
          <span className="font-mono text-[11px] font-bold w-8">{Math.round(explode * 100)}%</span>
        </div>

        <div className="pointer-events-auto alq-glass px-3 py-2 font-mono text-[10.5px] font-bold flex items-center gap-3">
          <span>{pointCount.toLocaleString()} PTS</span>
          <span>H:{telemetry.hands}</span>
          <span>{telemetry.fps} FPS</span>
        </div>
      </div>

      {pickerOpen && (
        <div className="absolute top-16 right-3 z-30 w-[260px] max-h-[55vh] alq-glass flex flex-col overflow-hidden">
          <div className="p-2 border-b border-white/30 flex items-center justify-between">
            <span className="text-[11.5px] font-bold px-1">{t('المجسمات', 'Models')}</span>
            <button onClick={() => setPickerOpen(false)} className="w-7 h-7 rounded-xl bg-white/25 flex items-center justify-center">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {featuredArtifacts.map((item) => (
              <button
                key={item.id}
                onClick={() => { setArtifact(item); setPickerOpen(false); spatialSound.playSnap(); }}
                className={`w-full p-1.5 rounded-[10px] flex items-center gap-2 text-start ${item.id === artifact.id ? 'alq-glass-active' : 'hover:bg-white/20'}`}
              >
                <img src={assetUrl(item.image)} alt={item.title.en} className="w-8 h-8 rounded-lg object-cover shrink-0" />
                <span className="text-[11.5px] font-bold truncate">{item.title[lang]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default HologramTelemetryLab;
