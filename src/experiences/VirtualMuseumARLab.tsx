import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  Building2,
  Hand,
  ArrowDownToLine,
  Volume2,
  VolumeX,
  ArrowRight,
  RotateCcw,
  Scissors,
  ChevronDown,
  Move,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { ARCameraVideo, ARTogglePill, useLiveARCamera } from './suite/LiveARBackdrop';

const PER_ROOM = 8;

interface StationRuntime {
  id: string;
  artifact: AlqamiArtifact;
  root: THREE.Group;
  pieceHolder: THREE.Group;
  ring: THREE.Mesh;
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  homeScale: number;
  riseProgress: number;
}

function makePlaqueTexture(title: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 112;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#141418';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(217,176,97,0.65)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, c.width - 8, c.height - 8);
  ctx.fillStyle = '#f2cc7a';
  ctx.font = 'bold 30px "IBM Plex Sans Arabic", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const clipped = title.length > 32 ? title.slice(0, 31) + '…' : title;
  ctx.fillText(clipped, c.width / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const VirtualMuseumARLab: React.FC<{
  lang: 'ar' | 'en';
  onInspectInSliceAR?: (artifactId: string) => void;
}> = ({ lang, onInspectInSliceAR }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const ar = useLiveARCamera(true, 'environment');
  const mountRef = useRef<HTMLDivElement | null>(null);

  const real3DArtifacts = useMemo(
    () => ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model?.flat),
    []
  );

  const CATEGORY_NAMES: Record<string, { ar: string; en: string }> = {
    manuscripts: { ar: 'المخطوطات', en: 'Manuscripts' },
    'islamic-art': { ar: 'الفنون الإسلامية', en: 'Islamic Art' },
    heritage: { ar: 'التراث', en: 'Heritage' },
    history: { ar: 'التاريخ', en: 'History' },
    museum: { ar: 'المتحف', en: 'Museum' },
    artifact: { ar: 'النفائس', en: 'Artifacts' },
    culture: { ar: 'الثقافة', en: 'Culture' },
  };

  const categories = useMemo(() => {
    const map = new Map<string, { id: string; ar: string; en: string }>();
    for (const a of real3DArtifacts) {
      const key = String(a.category || 'artifact');
      if (!map.has(key)) {
        const meta = CATEGORY_NAMES[key] || { ar: key, en: key };
        map.set(key, { id: key, ar: meta.ar, en: meta.en });
      }
    }
    return [...map.values()];
  }, [real3DArtifacts]);

  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [roomPage, setRoomPage] = useState(0);
  const [roomPickerOpen, setRoomPickerOpen] = useState(false);
  const [status, setStatus] = useState<'aim' | 'loading' | 'open'>('open');
  const [loadedCount, setLoadedCount] = useState(0);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [liftedId, setLiftedId] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);

  const roomPieces = useMemo(() => {
    const filtered = selectedCategory
      ? real3DArtifacts.filter((a) => String(a.category || 'artifact') === selectedCategory)
      : real3DArtifacts;
    if (!filtered.length) return [];
    const start = (roomPage * PER_ROOM) % filtered.length;
    const doubled = [...filtered, ...filtered];
    return doubled.slice(start, start + Math.min(PER_ROOM, filtered.length));
  }, [real3DArtifacts, selectedCategory, roomPage]);

  const focusedArtifact = useMemo(
    () => roomPieces.find((a) => a.id === focusedId) || null,
    [roomPieces, focusedId]
  );

  const stateRef = useRef({
    status,
    focusedId,
    liftedId,
    arActive: ar.arOn,
  });
  stateRef.current = { status, focusedId, liftedId, arActive: ar.arOn };

  const controlsRef = useRef<{
    toggleLift: () => void;
    recenter: () => void;
    walk: (forward: number, strafe: number) => void;
    focusById: (id: string) => void;
  } | null>(null);

  const stopSpeech = useCallback(() => {
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    setSpeaking(false);
  }, []);

  const toggleVoice = useCallback(() => {
    if (!focusedArtifact) return;
    if (speaking) {
      stopSpeech();
      return;
    }
    const text = isAr
      ? `${focusedArtifact.title.ar}. ${focusedArtifact.description?.ar || focusedArtifact.period?.ar || ''}`
      : `${focusedArtifact.title.en}. ${focusedArtifact.description?.en || focusedArtifact.period?.en || ''}`;
    try {
      window.speechSynthesis?.cancel();
      const utt = new SpeechSynthesisUtterance(text.slice(0, 520));
      utt.lang = isAr ? 'ar-IQ' : 'en-US';
      utt.rate = 0.96;
      utt.onend = () => setSpeaking(false);
      utt.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis?.speak(utt);
    } catch {
      setSpeaking(false);
    }
  }, [focusedArtifact, speaking, stopSpeech, isAr]);

  useEffect(() => () => stopSpeech(), [stopSpeech]);

  // Main Three.js 200° Arc Virtual Museum Scene (1:1 port of Alqami iOS VirtualMuseumView.swift!)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = container.clientWidth || 960;
    const h = container.clientHeight || 640;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(56, w / h, 0.05, 40);
    // Visitor eye height = 1.52m standing at center of the 200° plinth arc!
    const camPos = new THREE.Vector3(0, 1.52, 0.85);
    let camYaw = 0;
    let camPitch = -0.06;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(1.6, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.replaceChildren(renderer.domElement);

    // Warm museum 14:00 sunlight + gallery fill (exact RealityToolkit.makeSun(hour: 14) feel!)
    scene.add(new THREE.HemisphereLight(0xfff8eb, 0x262936, 1.55));
    const sun = new THREE.DirectionalLight(0xfff4df, 2.3);
    sun.position.set(2.5, 5.5, 3.2);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0xf3d28c, 0.9);
    rim.position.set(-3.5, 3.0, -2.5);
    scene.add(rim);

    const galleryAnchor = new THREE.Group();
    scene.add(galleryAnchor);

    // Exact VirtualMuseumView.swift translucent dark gallery floor (6m x 4.4m at z=-1.2)
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x141418,
      roughness: 0.85,
      metalness: 0.1,
      transparent: true,
      opacity: 0.36,
    });
    const floorGeo = new THREE.PlaneGeometry(6.4, 4.8);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(0, 0.002, -1.1);
    galleryAnchor.add(floorMesh);

    // Subtle golden gallery arc guide on floor
    const arcGeo = new THREE.RingGeometry(2.36, 2.42, 64, 1, Math.PI * 0.45 - Math.PI * 0.55, Math.PI * 1.1);
    const arcMat = new THREE.MeshBasicMaterial({
      color: 0xd9b061,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
    });
    const arcRing = new THREE.Mesh(arcGeo, arcMat);
    arcRing.rotation.x = -Math.PI / 2;
    arcRing.position.set(0, 0.008, 0.6);
    galleryAnchor.add(arcRing);

    // Shared architectural plinth materials (exact Swift RGB values!)
    const stoneMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0.78, 0.74, 0.67),
      roughness: 0.55,
      clearcoat: 0.3,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1f, roughness: 0.4 });
    const goldCapMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.85, 0.69, 0.38),
      metalness: 0.92,
      roughness: 0.25,
    });
    const focusRingMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.78, 0.4) });

    const stations: StationRuntime[] = [];
    const disposables: Array<{ dispose: () => void }> = [
      floorGeo, floorMat, arcGeo, arcMat, stoneMat, darkMat, goldCapMat, focusRingMat,
    ];

    let disposed = false;
    setLoadedCount(0);
    setStatus('loading');
    setLiftedId(null);
    setFocusedId(roomPieces[0]?.id || null);

    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);

    const count = roomPieces.length;
    const spread = Math.PI * 1.1; // 200° sweeping arc around the visitor!
    const radius = 2.4;

    roomPieces.forEach((artifact, index) => {
      const root = new THREE.Group();
      root.userData.stationId = artifact.id;
      const angle = count > 1 ? -spread / 2 + (spread * index) / (count - 1) : 0;
      root.position.set(Math.sin(angle) * radius, 0, -Math.cos(angle) * radius + 0.6);
      root.rotation.y = -angle; // faces visitor in the middle!

      const plinthH = 0.9;
      const plinthGeo = new THREE.BoxGeometry(0.5, plinthH, 0.5);
      const plinth = new THREE.Mesh(plinthGeo, stoneMat);
      plinth.position.y = plinthH / 2;
      plinth.userData.stationId = artifact.id;
      root.add(plinth);

      const footGeo = new THREE.BoxGeometry(0.58, 0.06, 0.58);
      const foot = new THREE.Mesh(footGeo, darkMat);
      foot.position.y = 0.03;
      root.add(foot);

      const capGeo = new THREE.BoxGeometry(0.54, 0.018, 0.54);
      const cap = new THREE.Mesh(capGeo, goldCapMat);
      cap.position.y = plinthH - 0.009;
      root.add(cap);

      // Front museum plaque with crisp Arabic/English artifact title
      const plaqueTex = makePlaqueTexture(isAr ? artifact.title.ar : artifact.title.en);
      const plaqueGeo = new THREE.PlaneGeometry(0.44, 0.095);
      const plaqueMat = new THREE.MeshBasicMaterial({ map: plaqueTex });
      const plaque = new THREE.Mesh(plaqueGeo, plaqueMat);
      plaque.position.set(0, plinthH - 0.13, 0.252);
      root.add(plaque);

      // Gold focus ring that lights up around the focused piece!
      const ringGeo = new THREE.BoxGeometry(0.6, 0.014, 0.6);
      const ring = new THREE.Mesh(ringGeo, focusRingMat);
      ring.position.y = plinthH + 0.005;
      ring.visible = index === 0;
      root.add(ring);

      const pieceHolder = new THREE.Group();
      pieceHolder.position.set(0, plinthH + 0.02, 0);
      pieceHolder.userData.stationId = artifact.id;
      root.add(pieceHolder);

      disposables.push(plinthGeo, footGeo, capGeo, plaqueTex, plaqueGeo, plaqueMat, ringGeo);

      root.scale.setScalar(0.01);
      galleryAnchor.add(root);

      const station: StationRuntime = {
        id: artifact.id,
        artifact,
        root,
        pieceHolder,
        ring,
        homePos: pieceHolder.position.clone(),
        homeQuat: pieceHolder.quaternion.clone(),
        homeScale: 1,
        riseProgress: 0,
      };
      stations.push(station);

      // Load real museum GLB artifact onto its plinth!
      const glbUrl = artifact.model!.glb!.includes('/models/alkafeel/')
        ? artifact.model!.glb!.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
        : artifact.model!.glb!;

      loader.load(
        assetUrl(glbUrl),
        (gltf) => {
          if (disposed) {
            disposeObject(gltf.scene);
            return;
          }
          downscaleTextures(gltf.scene, 512);
          const box = new THREE.Box3().setFromObject(gltf.scene);
          const sz = box.getSize(new THREE.Vector3());
          const ctr = box.getCenter(new THREE.Vector3());
          const fit = 0.44 / (Math.max(sz.x, sz.y, sz.z) || 1);
          gltf.scene.scale.setScalar(fit);
          gltf.scene.position.set(-ctr.x * fit, -box.min.y * fit, -ctr.z * fit);
          gltf.scene.traverse((o) => { o.userData.stationId = artifact.id; });
          pieceHolder.add(gltf.scene);
          setLoadedCount((n) => {
            const next = n + 1;
            if (next >= count) setStatus('open');
            return next;
          });
        },
        undefined,
        () => {
          if (disposed) return;
          // Graceful golden artifact bust fallback if a model fails offline
          const fallbackGeo = new THREE.OctahedronGeometry(0.16, 1);
          const fallbackMesh = new THREE.Mesh(fallbackGeo, goldCapMat);
          fallbackMesh.position.y = 0.18;
          fallbackMesh.userData.stationId = artifact.id;
          pieceHolder.add(fallbackMesh);
          disposables.push(fallbackGeo);
          setLoadedCount((n) => {
            const next = n + 1;
            if (next >= count) setStatus('open');
            return next;
          });
        }
      );
    });

    if (count === 0) setStatus('open');

    // Interactive lift / recenter / walk controls
    let liftedDist = 0.68;
    let liftQuat = new THREE.Quaternion();

    const toggleLift = () => {
      const curLifted = stateRef.current.liftedId;
      if (curLifted) {
        setLiftedId(null);
        stopSpeech();
        spatialSound.playPinchTap();
        return;
      }
      const targetId = stateRef.current.focusedId || stations[0]?.id;
      if (!targetId) return;
      liftedDist = 0.68;
      liftQuat.identity();
      setFocusedId(targetId);
      setLiftedId(targetId);
      spatialSound.playAlqamiChime();
    };

    const recenter = () => {
      camPos.set(0, 1.52, 0.85);
      camYaw = 0;
      camPitch = -0.06;
      ar.recenterGyro();
      spatialSound.playPinchTap();
    };

    const walk = (forward: number, strafe: number) => {
      const fx = -Math.sin(camYaw);
      const fz = -Math.cos(camYaw);
      const rx = Math.cos(camYaw);
      const rz = -Math.sin(camYaw);
      camPos.x = THREE.MathUtils.clamp(camPos.x + (fx * forward + rx * strafe) * 0.42, -2.2, 2.2);
      camPos.z = THREE.MathUtils.clamp(camPos.z + (fz * forward + rz * strafe) * 0.42, -1.6, 2.1);
    };

    const focusById = (id: string) => {
      setFocusedId(id);
      const st = stations.find((s) => s.id === id);
      if (st) {
        const dx = st.root.position.x - camPos.x;
        const dz = st.root.position.z - camPos.z;
        camYaw = Math.atan2(-dx, -dz);
      }
    };

    controlsRef.current = { toggleLift, recenter, walk, focusById };

    // Pointer look-around, tap-to-focus/lift, and drag-to-turn lifted piece!
    const raycaster = new THREE.Raycaster();
    let pointerDown: { id: number; x: number; y: number; moved: number } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      renderer.domElement.setPointerCapture(e.pointerId);
      pointerDown = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!pointerDown || pointerDown.id !== e.pointerId) return;
      const dx = e.clientX - pointerDown.x;
      const dy = e.clientY - pointerDown.y;
      pointerDown.x = e.clientX;
      pointerDown.y = e.clientY;
      pointerDown.moved += Math.hypot(dx, dy);

      if (stateRef.current.liftedId) {
        // Exact VirtualMuseumView.swift: sideways turns lifted piece, up/down brings it nearer/farther!
        const qY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx * 0.014);
        const qX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy * 0.008);
        liftQuat.premultiply(qY).multiply(qX);
        liftedDist = THREE.MathUtils.clamp(liftedDist + dy * 0.0022, 0.42, 1.25);
      } else {
        camYaw -= dx * 0.0055;
        camPitch = THREE.MathUtils.clamp(camPitch - dy * 0.0042, -0.65, 0.55);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!pointerDown || pointerDown.id !== e.pointerId) return;
      const wasTap = pointerDown.moved < 10;
      pointerDown = null;
      if (!wasTap) return;

      const rect = renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      raycaster.setFromCamera(new THREE.Vector2(nx, ny), camera);
      const hits = raycaster.intersectObjects(galleryAnchor.children, true);
      const hitStationId = hits.find((h) => h.object.userData?.stationId)?.object.userData.stationId as string | undefined;
      if (hitStationId) {
        if (stateRef.current.focusedId === hitStationId) {
          toggleLift();
        } else {
          setFocusedId(hitStationId);
          spatialSound.playPinchTap();
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'w' || e.key === 'ArrowUp') walk(1, 0);
      if (e.key === 's' || e.key === 'ArrowDown') walk(-1, 0);
      if (e.key === 'a' || e.key === 'ArrowLeft') walk(0, -1);
      if (e.key === 'd' || e.key === 'ArrowRight') walk(0, 1);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('keydown', onKeyDown);

    const onResize = () => {
      const rw = container.clientWidth || 960;
      const rh = container.clientHeight || 640;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    const clock = new THREE.Clock();
    const fwd = new THREE.Vector3();
    const worldTarget = new THREE.Vector3();
    const localTarget = new THREE.Vector3();
    const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    const yawQuat = new THREE.Quaternion();
    const yAxis = new THREE.Vector3(0, 1, 0);
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const st = stateRef.current;

      // TRUE gimbal-lock-free 3D Quaternion Phone AR (look 360° around your real room!) + touch drag offset
      const g = ar.gyroRef.current;
      camera.position.lerp(camPos, 0.22);
      if (st.arActive && g.active) {
        yawQuat.setFromAxisAngle(yAxis, camYaw);
        camera.quaternion.copy(yawQuat).multiply(g.quat);
      } else {
        tmpEuler.set(THREE.MathUtils.clamp(camPitch, -0.75, 0.65), camYaw, 0, 'YXZ');
        camera.quaternion.setFromEuler(tmpEuler);
      }
      camera.updateMatrixWorld(true);

      // Smoothly rise plinths from floor + animate lifted piece floating in front of visitor!
      for (const s of stations) {
        if (s.riseProgress < 1) {
          s.riseProgress = Math.min(1, s.riseProgress + dt * 2.2);
          const ease = 1 - Math.pow(1 - s.riseProgress, 3);
          s.root.scale.setScalar(Math.max(0.01, ease));
        }

        s.ring.visible = s.id === st.focusedId;

        if (s.id === st.liftedId) {
          camera.getWorldDirection(fwd);
          worldTarget.copy(camera.position).addScaledVector(fwd, liftedDist);
          worldTarget.y -= 0.14;
          localTarget.copy(worldTarget);
          s.root.worldToLocal(localTarget);
          s.pieceHolder.position.lerp(localTarget, 0.14);
          s.pieceHolder.scale.lerp(new THREE.Vector3(0.85, 0.85, 0.85), 0.14);
          // Slow graceful rotation when floating in front of visitor!
          liftQuat.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.32));
          s.pieceHolder.quaternion.slerp(liftQuat, 0.18);
        } else {
          s.pieceHolder.position.lerp(s.homePos, 0.12);
          s.pieceHolder.quaternion.slerp(s.homeQuat, 0.12);
          s.pieceHolder.scale.lerp(new THREE.Vector3(1, 1, 1), 0.12);
        }
      }

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      stations.forEach((s) => disposeObject(s.root));
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    };
  }, [roomPieces, isAr, stopSpeech]);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className={`relative w-full h-full ${ar.arOn ? 'bg-black' : 'bg-[#090b10]'} text-white overflow-hidden select-none`}>
      {/* Layer 0: Live Real AR Camera */}
      <ARCameraVideo videoRef={ar.videoRef} arOn={ar.arOn} mirror={ar.facing === 'user'} />

      {/* Layer 1: Live 200° Arc 3D Museum Plinths Canvas */}
      <div ref={mountRef} className="absolute inset-0 z-10 touch-none" />

      {/* Center Subtle Aim Reticle + 1-Tap AR Camera & iOS Motion Activation */}
      {!liftedId && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3">
          <div className="w-7 h-7 rounded-full border border-white/45 shadow-[0_0_12px_rgba(255,255,255,0.2)]" />
          {(!ar.arOn || ar.needsMotionTap) && (
            <button
              onClick={() => void ar.startAR()}
              className="pointer-events-auto h-11 px-5 alq-glass-active text-[12px] font-extrabold shadow-xl"
            >
              {ar.busy
                ? '…'
                : !ar.arOn
                  ? t('اضغط لتفعيل كاميرا AR الحقيقية', 'Tap to Start Real AR Camera')
                  : t('اضغط لتفعيل حركة 360° AR', 'Tap to Unlock 360° AR Motion')}
            </button>
          )}
          {ar.error && (
            <div className="px-3 py-1 rounded-full bg-black/70 border border-white/25 text-[10.5px] text-amber-200">
              {ar.error}
            </div>
          )}
        </div>
      )}

      {/* Top Glass Header (Exact Alqami iOS VirtualMuseumView.swift layout!) */}
      <div className="relative z-30 p-3 flex items-start justify-between gap-2 pointer-events-none">
        <div className="alq-glass px-3.5 py-2 max-w-[65%] pointer-events-auto">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-[13px] font-extrabold">{t('المتحف الافتراضي', 'Virtual Museum')}</span>
            {status === 'loading' && (
              <span className="text-[10.5px] opacity-75 font-mono">
                {loadedCount}/{roomPieces.length}
              </span>
            )}
          </div>
          <div className="text-[10.5px] opacity-80 mt-0.5 leading-snug">
            {liftedId
              ? t('اسحب لتدوير القطعة أو تقريبها أمامك', 'Drag to rotate or move the floating piece closer')
              : t('اضغط على أي قطعة للتركيز أو ارفعها من قاعدتها وتجوّل بين القاعة', 'Tap any piece on its plinth to focus or lift it in AR')}
          </div>
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <ARTogglePill arOn={ar.arOn} busy={ar.busy} onClick={() => void ar.toggleAR()} labelOn="AR ON" labelOff={t('تفعيل AR', 'Start AR')} />
          {ar.arOn && (
            <button onClick={() => void ar.flipCamera()} className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold" title={t('تبديل الكاميرا', 'Flip Camera')}>
              {ar.facing === 'environment' ? t('أمامية', 'Front') : t('خلفية', 'Rear')}
            </button>
          )}
          <div className="relative">
            <button
              onClick={() => setRoomPickerOpen((v) => !v)}
              className="h-8 px-2.5 alq-glass-pill text-[11px] font-bold flex items-center gap-1"
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>{selectedCategory ? (isAr ? categories.find((c) => c.id === selectedCategory)?.ar : selectedCategory) : t('كل القاعات', 'All Rooms')}</span>
              <ChevronDown className="w-3 h-3" />
            </button>
            {roomPickerOpen && (
              <div className="absolute end-0 mt-1.5 w-52 max-h-64 overflow-y-auto alq-glass p-1.5 space-y-1 z-50">
                <button
                  onClick={() => { setSelectedCategory(''); setRoomPage(0); setRoomPickerOpen(false); }}
                  className={`w-full text-start px-2.5 py-1.5 rounded-lg text-[11px] font-bold ${!selectedCategory ? 'bg-white/25' : 'hover:bg-white/10'}`}
                >
                  {t('كل المجموعة', 'Whole collection')}
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => { setSelectedCategory(cat.id); setRoomPage(0); setRoomPickerOpen(false); }}
                    className={`w-full text-start px-2.5 py-1.5 rounded-lg text-[11px] font-bold ${selectedCategory === cat.id ? 'bg-white/25' : 'hover:bg-white/10'}`}
                  >
                    {isAr ? cat.ar : cat.en}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Quick Piece Strip (jump straight to any of the 8 plinths in this room!) */}
      <div className="absolute top-[86px] left-1/2 -translate-x-1/2 z-20 max-w-[94vw] flex items-center gap-1 overflow-x-auto [scrollbar-width:none] px-1">
        {roomPieces.map((p, idx) => (
          <button
            key={p.id}
            onClick={() => controlsRef.current?.focusById(p.id)}
            className={`h-7 px-2.5 text-[10.5px] font-bold whitespace-nowrap shrink-0 ${
              focusedId === p.id ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
          >
            {idx + 1}. {(isAr ? p.title.ar : p.title.en).slice(0, 18)}
          </button>
        ))}
      </div>

      {/* Bottom Glass Artifact Card & Room Controls (Exact VirtualMuseumView.swift bottom sheet!) */}
      <div className="absolute bottom-3 left-3 right-3 z-30 flex flex-col items-center gap-2 pointer-events-none">
        {focusedArtifact && (
          <div className="w-full max-w-xl alq-glass p-3 space-y-2 pointer-events-auto">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[13.5px] font-extrabold text-amber-200 truncate">
                  {isAr ? focusedArtifact.title.ar : focusedArtifact.title.en}
                </div>
                <div className="text-[11px] opacity-75 truncate">
                  {isAr ? focusedArtifact.period?.ar : focusedArtifact.period?.en}
                </div>
              </div>
              {liftedId && (
                <span className="px-2 py-0.5 rounded-full bg-amber-300/20 border border-amber-300/45 text-[10px] font-bold text-amber-200 shrink-0">
                  {t('مرفوعة أمامك', 'Floating')}
                </span>
              )}
            </div>

            {liftedId && (focusedArtifact.description?.ar || focusedArtifact.description?.en) && (
              <p className="text-[11px] opacity-85 line-clamp-2 leading-relaxed">
                {isAr ? focusedArtifact.description?.ar : focusedArtifact.description?.en}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => controlsRef.current?.toggleLift()}
                className="h-9 px-4 alq-glass-active text-[11.5px] font-extrabold flex items-center gap-1.5"
              >
                {liftedId ? <ArrowDownToLine className="w-3.5 h-3.5" /> : <Hand className="w-3.5 h-3.5" />}
                <span>{liftedId ? t('أعدها', 'Put it back') : t('ارفعها', 'Lift it')}</span>
              </button>
              <button
                onClick={toggleVoice}
                className={`h-9 px-3 text-[11.5px] font-bold flex items-center gap-1 ${speaking ? 'alq-glass-active' : 'alq-glass-pill'}`}
              >
                {speaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{t('قصتها', 'Story')}</span>
              </button>
              {onInspectInSliceAR && (
                <button
                  onClick={() => onInspectInSliceAR(focusedArtifact.id)}
                  className="h-9 px-3 alq-glass-pill text-[11.5px] font-bold flex items-center gap-1"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>SLICE-AR</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Walk + Next Room + Recenter Dock */}
        <div className="w-full max-w-xl flex items-center justify-between gap-2 pointer-events-auto">
          <button
            onClick={() => { stopSpeech(); setRoomPage((p) => p + 1); spatialSound.playPinchTap(); }}
            className="h-9 px-3.5 alq-glass-pill text-[11.5px] font-bold flex items-center gap-1.5"
          >
            <span>{t('القاعة التالية', 'Next room')}</span>
            <ArrowRight className={`w-3.5 h-3.5 ${isAr ? 'rotate-180' : ''}`} />
          </button>

          {/* Compact Walk Step Pad */}
          <div className="alq-glass px-1.5 py-1 flex items-center gap-1">
            <Move className="w-3.5 h-3.5 opacity-60 mx-1" />
            <button onClick={() => controlsRef.current?.walk(1, 0)} className="h-7 px-2 alq-glass-pill text-[10.5px] font-bold">↑</button>
            <button onClick={() => controlsRef.current?.walk(-1, 0)} className="h-7 px-2 alq-glass-pill text-[10.5px] font-bold">↓</button>
            <button onClick={() => controlsRef.current?.walk(0, -1)} className="h-7 px-2 alq-glass-pill text-[10.5px] font-bold">←</button>
            <button onClick={() => controlsRef.current?.walk(0, 1)} className="h-7 px-2 alq-glass-pill text-[10.5px] font-bold">→</button>
          </div>

          <button
            onClick={() => controlsRef.current?.recenter()}
            className="h-9 px-3 alq-glass-pill text-[11.5px] font-bold flex items-center gap-1"
            title={t('أعد القاعة أمامي', 'Recenter')}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('أمامي', 'Recenter')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default VirtualMuseumARLab;
