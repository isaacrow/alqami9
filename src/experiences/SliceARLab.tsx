import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Camera,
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
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from './arCamera';
import { PhoneSpatialPacket, sharedPhoneState } from './spatialRelay';

type SliceAxis = 'y' | 'x' | 'z' | 'diag';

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

  const usableArtifacts = useMemo(
    () => ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model.flat),
    []
  );

  const [artifact, setArtifact] = useState<AlqamiArtifact>(() => {
    if (initialArtifactId) {
      const m = usableArtifacts.find((a) => a.id.toLowerCase() === initialArtifactId.toLowerCase());
      if (m) return m;
    }
    return (
      usableArtifacts.find((a) => a.id === 'KFL-KSH-2165') ||
      usableArtifacts.find((a) => a.id === 'ALQ-HLM-001') ||
      usableArtifacts[0]
    );
  });

  const [sliceActive, setSliceActive] = useState<boolean>(true);
  const [sliceLocked, setSliceLocked] = useState<boolean>(false);
  const [measureActive, setMeasureActive] = useState<boolean>(false);
  const [solidCap, setSolidCap] = useState<boolean>(true);
  const [scale1to1, setScale1to1] = useState<boolean>(false);
  const [arCameraOn, setArCameraOn] = useState<boolean>(false);
  const [arBusy, setArBusy] = useState<boolean>(false);
  const [sliceAxis, setSliceAxis] = useState<SliceAxis>('y');
  const [slicePos, setSlicePos] = useState<number>(0.12);
  const [sliceTilt, setSliceTilt] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [toast, setToast] = useState<string>('');

  const [pendingPointScreen, setPendingPointScreen] = useState<{ x: number; y: number } | null>(null);
  const [projectedMeasures, setProjectedMeasures] = useState<ProjectedMeasure[]>([]);
  const [measureCount, setMeasureCount] = useState<number>(0);
  const [phoneCamFrame, setPhoneCamFrame] = useState<string | null>(sharedPhoneState.lastCamFrame);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const gyroBaseRef = useRef<{ alpha: number; beta: number; gamma: number } | null>(null);
  const gyroDeltaRef = useRef<{ yaw: number; pitch: number; roll: number }>({ yaw: 0, pitch: 0, roll: 0 });
  const remotePhoneRef = useRef<{
    active: boolean;
    normal: THREE.Vector3;
    depth: number;
    viewX: number;
    viewY: number;
  }>({
    active: sharedPhoneState.connected,
    normal: new THREE.Vector3(0, -1, 0),
    depth: sharedPhoneState.lastPacket?.depth ?? 0.12,
    viewX: 0,
    viewY: 0,
  });

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2600);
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
    maxMm: parseArtifactMaxMm(artifact),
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
    maxMm: parseArtifactMaxMm(artifact),
  };

  const sceneRefs = useRef<{
    renderer?: THREE.WebGLRenderer;
    camera?: THREE.PerspectiveCamera;
    pivot?: THREE.Group;
    modelGroup?: THREE.Group;
    solidGroup?: THREE.Group;
    planeFrame?: THREE.LineSegments;
    clipPlane: THREE.Plane;
    lockedLocalPlane: THREE.Plane | null;
    orbit: { yaw: number; pitch: number; dist: number };
    pendingLocal: THREE.Vector3 | null;
    pairs: MeasurePair[];
  }>({
    clipPlane: new THREE.Plane(new THREE.Vector3(0, -1, 0), 100),
    lockedLocalPlane: null,
    orbit: { yaw: 0.35, pitch: 0.22, dist: 2.35 },
    pendingLocal: null,
    pairs: [],
  });

  // Start / stop live AR camera directly from user click gesture (works reliably on iOS Safari + Android + Desktop)
  const toggleAR = useCallback(async () => {
    spatialSound.playPinchTap();
    if (arCameraOn) {
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      gyroBaseRef.current = null;
      gyroDeltaRef.current = { yaw: 0, pitch: 0, roll: 0 };
      setArCameraOn(false);
      return;
    }
    if (!videoRef.current || arBusy) return;
    setArBusy(true);
    try {
      const [{ stream }] = await Promise.all([
        startLiveCamera(videoRef.current, 'environment'),
        requestGyroPermission(),
      ]);
      streamRef.current = stream;
      gyroBaseRef.current = null;
      setArCameraOn(true);
    } catch {
      flashToast(t('تعذّر تشغيل الكاميرا — اسمح بالوصول للكاميرا', 'Camera permission denied'));
      setArCameraOn(false);
    } finally {
      setArBusy(false);
    }
  }, [arCameraOn, arBusy, flashToast, t]);

  // Real gyroscope tracking while AR is ON (phone movement orbits around the anchored 3D slice)
  useEffect(() => {
    if (!arCameraOn) return;
    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!gyroBaseRef.current) {
        gyroBaseRef.current = { alpha: e.alpha, beta: e.beta, gamma: e.gamma };
      }
      const b = gyroBaseRef.current;
      let dAlpha = e.alpha - b.alpha;
      if (dAlpha > 180) dAlpha -= 360;
      if (dAlpha < -180) dAlpha += 360;
      gyroDeltaRef.current = {
        yaw: THREE.MathUtils.degToRad(dAlpha) * 0.85,
        pitch: THREE.MathUtils.clamp(THREE.MathUtils.degToRad(e.beta - b.beta) * 0.65, -0.75, 0.75),
        roll: THREE.MathUtils.clamp(THREE.MathUtils.degToRad(e.gamma - b.gamma), -0.8, 0.8),
      };
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [arCameraOn]);

  // Auto-drive 3D slice plane, perspective & live AR camera backdrop from connected Phone QR (WSS spatial relay!)
  useEffect(() => {
    const applyPkt = (pkt: PhoneSpatialPacket) => {
      remotePhoneRef.current.active = true;
      remotePhoneRef.current.normal.set(pkt.nx, pkt.ny, pkt.nz).normalize();
      remotePhoneRef.current.depth = pkt.depth;
      remotePhoneRef.current.viewX = pkt.viewX;
      remotePhoneRef.current.viewY = pkt.viewY;
      setSlicePos(Number(pkt.depth.toFixed(2)));
      if (typeof pkt.locked === 'boolean') setSliceLocked(pkt.locked);
      if (pkt.camFrame) setPhoneCamFrame(pkt.camFrame);
    };

    if (sharedPhoneState.connected && sharedPhoneState.lastPacket) {
      applyPkt(sharedPhoneState.lastPacket);
      if (sharedPhoneState.lastCamFrame) setPhoneCamFrame(sharedPhoneState.lastCamFrame);
    }

    const onSpatialPhone = (e: Event) => {
      const detail = (e as CustomEvent<{ connected: boolean; pkt: PhoneSpatialPacket | null }>).detail;
      if (!detail?.connected) {
        remotePhoneRef.current.active = false;
        setPhoneCamFrame(null);
        return;
      }
      if (detail.pkt) applyPkt(detail.pkt);
    };

    window.addEventListener('alqami:spatial-phone', onSpatialPhone);
    return () => {
      window.removeEventListener('alqami:spatial-phone', onSpatialPhone);
      stopLiveCamera(streamRef.current, videoRef.current);
    };
  }, []);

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
    setSlicePos(0.12);
    setSliceTilt(0);
    gyroBaseRef.current = null;
    sceneRefs.current.lockedLocalPlane = null;
    sceneRefs.current.orbit = { yaw: 0.35, pitch: 0.22, dist: 2.35 };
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

    if (arCameraOn && videoRef.current && videoRef.current.videoWidth > 0) {
      const v = videoRef.current;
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
      ctx.fillStyle = '#0e1118';
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.drawImage(canvas, 0, 0, out.width, out.height);

    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `slice-ar-${artifact.id}.png`;
    a.click();
    spatialSound.playSnap();
    flashToast(t('تم الحفظ', 'Saved'));
  };

  // Three.js Volumetric Slice & Measurement Engine
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    setLoading(true);
    clearMeasurements();
    sceneRefs.current.lockedLocalPlane = null;

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 100);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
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

    scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const key = new THREE.DirectionalLight(0xfff7e8, 2.5);
    key.position.set(3, 5, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x38bdf8, 1.4);
    rim.position.set(-4, 2, -3);
    scene.add(rim);

    const pivot = new THREE.Group();
    scene.add(pivot);

    const rectPts = new Float32Array([
      -0.78, 0, -0.78, 0.78, 0, -0.78,
      0.78, 0, -0.78, 0.78, 0, 0.78,
      0.78, 0, 0.78, -0.78, 0, 0.78,
      -0.78, 0, 0.78, -0.78, 0, -0.78,
    ]);
    const rectGeo = new THREE.BufferGeometry();
    rectGeo.setAttribute('position', new THREE.BufferAttribute(rectPts, 3));
    const planeFrame = new THREE.LineSegments(
      rectGeo,
      new THREE.LineBasicMaterial({ color: 0x00c8ff, transparent: true, opacity: 0.82 })
    );
    scene.add(planeFrame);

    sceneRefs.current.renderer = renderer;
    sceneRefs.current.camera = camera;
    sceneRefs.current.pivot = pivot;
    sceneRefs.current.planeFrame = planeFrame;

    const effectiveGlb = artifact.model.glb.includes('/models/alkafeel/')
      ? artifact.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
      : artifact.model.glb;

    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);

    let disposed = false;
    let modelGroup: THREE.Group | null = null;
    let solidGroup: THREE.Group | null = null;

    const solidInteriorMat = new THREE.MeshStandardMaterial({
      color: 0xe6dac6,
      emissive: 0x0d5c7a,
      emissiveIntensity: 0.35,
      roughness: 0.58,
      metalness: 0.12,
      side: THREE.BackSide,
      clippingPlanes: [sceneRefs.current.clipPlane],
    });

    loader.load(
      assetUrl(effectiveGlb),
      (gltf) => {
        if (disposed) return;
        downscaleTextures(gltf.scene, 1024);

        const box = new THREE.Box3().setFromObject(gltf.scene);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const normScale = 1.25 / maxDim;

        gltf.scene.scale.setScalar(normScale);
        gltf.scene.position.copy(center).multiplyScalar(-normScale);

        gltf.scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            m.clippingPlanes = [sceneRefs.current.clipPlane];
            m.clipShadows = true;
            m.side = THREE.FrontSide;
            m.needsUpdate = true;
          });
        });

        // Clean exact clone for BackSide solid volumetric interior (zero transform drift)
        const backClone = gltf.scene.clone(true);
        backClone.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) mesh.material = solidInteriorMat;
        });

        modelGroup = gltf.scene;
        solidGroup = backClone;
        pivot.add(modelGroup);
        pivot.add(solidGroup);
        sceneRefs.current.modelGroup = modelGroup;
        sceneRefs.current.solidGroup = solidGroup;
        setLoading(false);
      },
      undefined,
      () => {
        if (!disposed) setLoading(false);
      }
    );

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
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        sceneRefs.current.orbit.yaw -= (e.clientX - prev.x) * 0.0085;
        sceneRefs.current.orbit.pitch = THREE.MathUtils.clamp(
          sceneRefs.current.orbit.pitch + (e.clientY - prev.y) * 0.0075,
          -1.25,
          1.25
        );
      } else if (pointers.size === 2 && pinchDist0 > 10) {
        const [a, b] = [...pointers.values()];
        const k = Math.hypot(a.x - b.x, a.y - b.y) / pinchDist0;
        sceneRefs.current.orbit.dist = THREE.MathUtils.clamp(orbitDist0 / k, 0.85, 4.8);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      const elapsed = performance.now() - downPos.time;
      if (stateRef.current.measureActive && moved < 10 && elapsed < 400 && modelGroup) {
        const rect = renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1
        );
        raycaster.setFromCamera(ndc, camera);
        const targets: THREE.Object3D[] = [modelGroup];
        if (solidGroup && stateRef.current.solidCap) targets.push(solidGroup);
        const hits = raycaster.intersectObjects(targets, true);
        const validHit = hits.find(
          (hit) => !stateRef.current.sliceActive || sceneRefs.current.clipPlane.distanceToPoint(hit.point) >= -0.02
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
      if (!container) return;
      const rw = container.clientWidth || 800;
      const rh = container.clientHeight || 600;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();
    const tmpMid = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const st = stateRef.current;

      const gd = st.arCameraOn ? gyroDeltaRef.current : { yaw: 0, pitch: 0, roll: 0 };
      const rp = remotePhoneRef.current;
      const phoneYaw = rp.active ? rp.viewX * 1.15 : 0;
      const phonePitch = rp.active ? rp.viewY * 0.65 : 0;
      const yaw = sceneRefs.current.orbit.yaw + gd.yaw + phoneYaw;
      const pitch = THREE.MathUtils.clamp(sceneRefs.current.orbit.pitch + gd.pitch + phonePitch, -1.25, 1.25);
      const effectiveDist = st.scale1to1 ? Math.min(sceneRefs.current.orbit.dist, 1.55) : sceneRefs.current.orbit.dist;
      camera.position.set(
        Math.sin(yaw) * Math.cos(pitch) * effectiveDist,
        Math.sin(pitch) * effectiveDist,
        Math.cos(yaw) * Math.cos(pitch) * effectiveDist
      );
      camera.lookAt(0, 0, 0);

      const targetScale = st.scale1to1 ? 1.32 : 1.0;
      pivot.scale.lerp(tmpA.set(targetScale, targetScale, targetScale), 0.12);
      pivot.updateMatrixWorld();

      if (!st.sliceActive) {
        sceneRefs.current.clipPlane.set(new THREE.Vector3(0, -1, 0), 999);
        planeFrame.visible = false;
      } else if (st.sliceLocked && sceneRefs.current.lockedLocalPlane) {
        sceneRefs.current.clipPlane.copy(sceneRefs.current.lockedLocalPlane).applyMatrix4(pivot.matrixWorld);
        planeFrame.visible = true;
      } else if (rp.active) {
        sceneRefs.current.clipPlane.set(rp.normal.clone().normalize(), rp.depth * 0.72 * targetScale);
        planeFrame.visible = true;
      } else {
        const tiltRad = THREE.MathUtils.degToRad(st.sliceTilt) + (st.arCameraOn ? gd.roll * 0.4 : 0);
        const normal = new THREE.Vector3(0, -1, 0);
        if (st.sliceAxis === 'y') normal.set(Math.sin(tiltRad), -Math.cos(tiltRad), 0);
        else if (st.sliceAxis === 'x') normal.set(-Math.cos(tiltRad), Math.sin(tiltRad), 0);
        else if (st.sliceAxis === 'z') normal.set(0, Math.sin(tiltRad), -Math.cos(tiltRad));
        else normal.set(-0.58, -0.68, -0.45).normalize();
        normal.normalize();
        sceneRefs.current.clipPlane.set(normal, st.slicePos * 0.72 * targetScale);
        planeFrame.visible = true;
      }

      if (planeFrame.visible) {
        const n = sceneRefs.current.clipPlane.normal;
        planeFrame.position.copy(n).multiplyScalar(-sceneRefs.current.clipPlane.constant);
        planeFrame.quaternion.setFromUnitVectors(upVec, n);
        planeFrame.scale.setScalar(targetScale);
      }

      if (solidGroup) solidGroup.visible = st.sliceActive && st.solidCap;
      renderer.render(scene, camera);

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
      solidInteriorMat.dispose();
      rectGeo.dispose();
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [artifact, clearMeasurements]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? usableArtifacts.filter((a) => `${a.title.ar} ${a.title.en} ${a.id}`.toLowerCase().includes(q))
      : usableArtifacts;
    return list.slice(0, 40);
  }, [search, usableArtifacts]);

  const formatDist = (mm: number) => (mm >= 100 ? `${(mm / 10).toFixed(1)} cm` : `${mm.toFixed(1)} mm`);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full overflow-hidden bg-[#121620] text-white select-none">
      {/* Live Rear Camera Passthrough */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
          arCameraOn ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Live Connected Phone Camera AR Backdrop (over zero-NAT WSS relay!) */}
      {!arCameraOn && phoneCamFrame && (
        <img
          src={phoneCamFrame}
          alt=""
          className="absolute inset-0 z-0 w-full h-full object-cover"
        />
      )}

      {/* Matte Studio Backdrop when AR & Phone Camera are off */}
      {!arCameraOn && !phoneCamFrame && (
        <div
          className="absolute inset-0 z-0 pointer-events-none"
          style={{ background: 'radial-gradient(circle at 50% 44%, #252c3d 0%, #141824 58%, #0a0d14 100%)' }}
        />
      )}

      {/* Three.js Canvas */}
      <div
        ref={mountRef}
        className={`absolute inset-0 z-10 ${measureActive ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
      />

      {/* 3D Measurements Overlay */}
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

      {/* Minimal Top Bar */}
      <div className="absolute top-3 inset-x-3 z-30 flex items-center justify-between gap-2 pointer-events-none">
        <button
          onClick={() => setPickerOpen((v) => !v)}
          className="pointer-events-auto h-10 max-w-[66%] px-3.5 alq-glass-pill flex items-center gap-2 text-[12.5px] font-bold"
        >
          <span className="truncate">{artifact.title[lang]}</span>
          <ChevronDown className="w-4 h-4 shrink-0" />
        </button>

        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            onClick={() => {
              const order: SliceAxis[] = ['y', 'x', 'z', 'diag'];
              setSliceAxis(order[(order.indexOf(sliceAxis) + 1) % order.length]);
              spatialSound.playFocusHover();
            }}
            className="h-10 px-3 alq-glass-pill text-[11.5px] font-bold flex items-center gap-1 uppercase"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{sliceAxis}</span>
          </button>
          <button
            onClick={captureSnapshot}
            className="h-10 w-10 alq-glass-pill flex items-center justify-center"
            aria-label="Snapshot"
          >
            <Camera className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Slim Slice Depth & Tilt Glass Pill */}
      {sliceActive && (
        <div className="absolute right-3 top-1/2 -translate-y-1/2 z-30 flex flex-col items-center gap-2 p-2.5 alq-glass">
          <span className="text-[10px] font-mono font-bold">{Math.round(((slicePos + 1) / 2) * 100)}%</span>
          <input
            type="range"
            min={-100}
            max={100}
            value={Math.round(slicePos * 100)}
            disabled={sliceLocked}
            onChange={(e) => setSlicePos(Number(e.target.value) / 100)}
            className="h-32 accent-white cursor-pointer disabled:opacity-40"
            style={{ writingMode: 'vertical-lr' as React.CSSProperties['writingMode'], direction: 'rtl' }}
          />
          <input
            type="range"
            min={-45}
            max={45}
            value={sliceTilt}
            disabled={sliceLocked}
            onChange={(e) => setSliceTilt(Number(e.target.value))}
            className="w-11 accent-white cursor-pointer disabled:opacity-40"
          />
          <span className="text-[9.5px] font-mono">{sliceTilt}°</span>
        </div>
      )}

      {/* Minimal Measure Action Bar */}
      {measureActive && (
        <div className="absolute bottom-[82px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 alq-glass">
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

      {/* Bottom 7-Control Glass Dock */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 max-w-[96vw] overflow-x-auto [scrollbar-width:none]">
        <div className="inline-flex items-center gap-1.5 p-1.5 alq-glass">
          {[
            { id: 'slice', label: t('قطع', 'Slice'), active: sliceActive, Icon: Scissors, onClick: () => { setSliceActive((v) => !v); spatialSound.playPinchTap(); } },
            { id: 'lock', label: t('قفل', 'Lock'), active: sliceLocked, Icon: sliceLocked ? Lock : Unlock, onClick: toggleLock },
            { id: 'measure', label: t('قياس', 'Measure'), active: measureActive, Icon: Ruler, onClick: () => { setMeasureActive((v) => !v); spatialSound.playPinchTap(); } },
            { id: 'solid', label: t('مُصمَت', 'Solid'), active: solidCap, Icon: Layers, onClick: () => { setSolidCap((v) => !v); spatialSound.playFocusHover(); } },
            { id: 'reset', label: t('إعادة', 'Reset'), active: false, Icon: RotateCcw, onClick: resetAll },
            { id: 'scale', label: '1:1', active: scale1to1, Icon: Maximize2, onClick: () => { setScale1to1((v) => !v); spatialSound.playFocusHover(); } },
            { id: 'ar', label: arBusy ? '…' : 'AR', active: arCameraOn, Icon: Scan, onClick: () => void toggleAR() },
          ].map(({ id, label, active, Icon, onClick }) => (
            <button
              key={id}
              onClick={onClick}
              className={`h-10 px-3 rounded-[12px] flex items-center gap-1.5 text-[11.5px] font-bold whitespace-nowrap transition ${
                active ? 'alq-glass-cyan' : 'hover:bg-white/20'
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

      {pickerOpen && (
        <div className="absolute inset-x-3 top-16 bottom-20 z-40 max-w-[380px] alq-glass flex flex-col overflow-hidden">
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
            {filteredCatalog.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  setArtifact(item);
                  setPickerOpen(false);
                  spatialSound.playSnap();
                }}
                className={`w-full p-2 rounded-[12px] flex items-center gap-2.5 text-start transition ${
                  item.id === artifact.id ? 'alq-glass-active' : 'hover:bg-white/20'
                }`}
              >
                <img src={assetUrl(item.image)} alt={item.title[lang]} className="w-10 h-10 rounded-xl object-cover shrink-0 bg-black/30" />
                <span className="text-[12.5px] font-bold truncate">{item.title[lang]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default SliceARLab;
