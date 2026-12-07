import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Camera, CameraOff, Sparkles, Box, RotateCcw, Hand, Scissors } from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from './arCamera';

const HERO_RELIC_IDS = [
  'ALQ-SWD-005',
  'ALQ-HLM-001',
  'ALQ-STE-003',
  'KFL-KSH-2165',
  'KFL-SWD-2126',
  'ANE-020',
  'ANE-023',
];

type PortalPhase = 'room' | 'dissolving' | 'chamber' | 'collapsing';
type ChestState = 'closed' | 'opening' | 'revealed';

const DISSOLVE_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DISSOLVE_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform vec3 uPortalDir;
  varying vec3 vDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  void main() {
    float ang = acos(clamp(dot(normalize(vDir), normalize(uPortalDir)), -1.0, 1.0)) / 3.14159265;
    vec2 voxelUv = floor(vec2(atan(vDir.x, -vDir.z) * 16.0, vDir.y * 18.0));
    float cellNoise = hash(voxelUv) * 0.085;
    float edgeDist = ang + cellNoise - uProgress;
    if (edgeDist > 0.09) discard;

    float yaw = atan(vDir.x, -vDir.z);
    float archWave = smoothstep(0.35, 0.95, abs(sin(yaw * 4.0)));
    float masonry = smoothstep(0.02, 0.08, abs(fract(vDir.y * 14.0) - 0.5)) *
                    smoothstep(0.02, 0.07, abs(fract(yaw * 9.0 + floor(vDir.y * 14.0) * 0.5) - 0.5));
    vec3 stoneDark = vec3(0.055, 0.052, 0.068);
    vec3 stoneWarm = vec3(0.16, 0.11, 0.08);
    float torchGlow = exp(-abs(vDir.y + 0.08) * 3.2) * (0.45 + 0.55 * archWave);
    float floorMask = smoothstep(-0.18, -0.52, vDir.y);
    vec3 chamberCol = mix(stoneDark, stoneWarm, torchGlow * 0.85) * (0.78 + 0.22 * masonry);
    chamberCol = mix(chamberCol, vec3(0.04, 0.038, 0.05), floorMask);

    float rib = smoothstep(0.95, 0.99, abs(cos(yaw * 8.0))) * smoothstep(0.1, 0.7, vDir.y);
    chamberCol += vec3(0.55, 0.42, 0.16) * rib * 0.28;

    float waveBand = smoothstep(0.09, 0.0, abs(edgeDist));
    vec2 gridFrac = fract(vec2(atan(vDir.x, -vDir.z) * 16.0, vDir.y * 18.0));
    float wire = 1.0 - smoothstep(0.0, 0.09, min(min(gridFrac.x, 1.0 - gridFrac.x), min(gridFrac.y, 1.0 - gridFrac.y)));
    float pulse = 0.78 + 0.22 * sin(uTime * 10.0 + ang * 24.0);
    vec3 energyCol = mix(vec3(0.05, 0.58, 1.0), vec3(0.62, 0.92, 1.0), wire) * pulse;

    vec3 finalCol = mix(chamberCol, energyCol * 1.55, clamp(waveBand * (0.45 + 0.9 * wire), 0.0, 1.0));
    float alpha = smoothstep(0.09, -0.02, edgeDist);
    if (edgeDist > 0.0) alpha = max(alpha, wire * waveBand * 0.95);
    gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.97));
  }
`;

export interface RoomPortalLabProps {
  lang?: 'ar' | 'en';
  onInspectInSliceAR?: (artifactId: string) => void;
}

export const RoomPortalLab: React.FC<RoomPortalLabProps> = ({ lang = 'ar', onInspectInSliceAR }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const relicPool = useMemo(() => {
    const hero = HERO_RELIC_IDS.map((id) => ALQAMI_ARTIFACTS.find((a) => a.id === id)).filter(
      (x): x is AlqamiArtifact => Boolean(x && x.model?.glb && !x.model.flat)
    );
    const extras = ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model.flat && !HERO_RELIC_IDS.includes(a.id)).slice(0, 12);
    return [...hero, ...extras];
  }, []);

  const [cameraOn, setCameraOn] = useState<boolean>(false);
  const [phase, setPhase] = useState<PortalPhase>('room');
  const [chestState, setChestState] = useState<ChestState>('closed');
  const [stageNum, setStageNum] = useState<number>(1);
  const [currentRelic, setCurrentRelic] = useState<AlqamiArtifact | null>(null);
  const [portalPct, setPortalPct] = useState<number>(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const gyroBaseRef = useRef<{ a: number; b: number } | null>(null);
  const gyroRef = useRef<{ yaw: number; pitch: number }>({ yaw: 0, pitch: 0 });

  const engineRef = useRef<{
    progress: number;
    targetProgress: number;
    lidAngle: number;
    targetLidAngle: number;
    relicLift: number;
    yaw: number;
    pitch: number;
    loadRelicModel?: (artifact: AlqamiArtifact) => void;
    onChestTap?: () => void;
  }>({
    progress: 0,
    targetProgress: 0,
    lidAngle: 0,
    targetLidAngle: 0,
    relicLift: 0,
    yaw: 0,
    pitch: -0.05,
  });

  const toggleCamera = useCallback(async () => {
    spatialSound.playPinchTap();
    if (cameraOn) {
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCameraOn(false);
      return;
    }
    if (!videoRef.current) return;
    try {
      const [{ stream }] = await Promise.all([
        startLiveCamera(videoRef.current, 'environment'),
        requestGyroPermission(),
      ]);
      streamRef.current = stream;
      gyroBaseRef.current = null;
      setCameraOn(true);
    } catch {
      setCameraOn(false);
    }
  }, [cameraOn]);

  useEffect(() => {
    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null) return;
      if (!gyroBaseRef.current) gyroBaseRef.current = { a: e.alpha, b: e.beta };
      let da = e.alpha - gyroBaseRef.current.a;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      gyroRef.current = {
        yaw: THREE.MathUtils.degToRad(da),
        pitch: THREE.MathUtils.clamp(THREE.MathUtils.degToRad(e.beta - gyroBaseRef.current.b) * 0.7, -0.7, 0.7),
      };
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => {
      window.removeEventListener('deviceorientation', onOrient);
      stopLiveCamera(streamRef.current, videoRef.current);
    };
  }, []);

  const ignitePortal = useCallback(async () => {
    spatialSound.playAlqamiChime();
    void requestGyroPermission();
    if (!cameraOn && videoRef.current) {
      startLiveCamera(videoRef.current, 'environment')
        .then(({ stream }) => {
          streamRef.current = stream;
          setCameraOn(true);
        })
        .catch(() => {});
    }
    setPhase('dissolving');
    engineRef.current.targetProgress = 1.25;
  }, [cameraOn]);

  const collapsePortal = useCallback(() => {
    spatialSound.playFocusHover();
    setPhase('collapsing');
    setChestState('closed');
    setCurrentRelic(null);
    engineRef.current.targetLidAngle = 0;
    engineRef.current.targetProgress = 0;
  }, []);

  const openMysteryChest = useCallback(() => {
    if (relicPool.length === 0) return;
    const nextRelic = relicPool[(stageNum - 1) % relicPool.length];
    setChestState('opening');
    setCurrentRelic(nextRelic);
    engineRef.current.targetLidAngle = -1.65;
    engineRef.current.relicLift = 0;
    engineRef.current.loadRelicModel?.(nextRelic);
    spatialSound.playAlqamiChime();
    window.setTimeout(() => setChestState('revealed'), 680);
  }, [relicPool, stageNum]);

  const collectRelic = useCallback(() => {
    if (!currentRelic) return;
    spatialSound.playSnap();
    setStageNum((n) => n + 1);
    setChestState('closed');
    setCurrentRelic(null);
    engineRef.current.targetLidAngle = 0;
  }, [currentRelic]);

  engineRef.current.onChestTap = () => {
    if (chestState === 'closed') openMysteryChest();
    else if (chestState === 'revealed') collectRelic();
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(62, w / h, 0.05, 100);
    camera.position.set(0, 1.35, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.3;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.replaceChildren(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment()).texture;
    scene.environment = envTex;

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.95));
    const chestLight = new THREE.PointLight(0xffd60a, 3.2, 8);
    chestLight.position.set(0, 1.4, -2.2);
    scene.add(chestLight);
    const portalKey = new THREE.DirectionalLight(0x38bdf8, 1.8);
    portalKey.position.set(2, 4, 2);
    scene.add(portalKey);

    const dissolveUniforms = {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uPortalDir: { value: new THREE.Vector3(0, 0, -1) },
    };
    const domeGeo = new THREE.SphereGeometry(18, 64, 40);
    const domeMat = new THREE.ShaderMaterial({
      vertexShader: DISSOLVE_VERT,
      fragmentShader: DISSOLVE_FRAG,
      uniforms: dissolveUniforms,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.position.set(0, 1.35, 0);
    scene.add(dome);

    const ringGeo = new THREE.TorusGeometry(0.65, 0.025, 16, 72);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 });
    const portalRing = new THREE.Mesh(ringGeo, ringMat);
    portalRing.position.set(0, 1.32, -2.5);
    scene.add(portalRing);

    const chestGroup = new THREE.Group();
    chestGroup.position.set(0, 0.52, -2.35);
    chestGroup.visible = false;
    scene.add(chestGroup);

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x2b1b12, roughness: 0.72, metalness: 0.15 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xd4a537, roughness: 0.28, metalness: 0.88, emissive: 0x4a3106, emissiveIntensity: 0.25 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffd60a, transparent: true, opacity: 0.85 });

    chestGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.44, 0.56), woodMat));
    for (const sx of [-0.58, 0.58]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.46, 0.59), brassMat);
      band.position.x = sx;
      chestGroup.add(band);
    }
    const runeBar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.03), glowMat);
    runeBar.position.set(0, 0.04, 0.29);
    chestGroup.add(runeBar);

    const lidPivot = new THREE.Group();
    lidPivot.position.set(0, 0.22, -0.28);
    const lidMesh = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.14, 0.6), woodMat);
    lidMesh.position.set(0, 0.07, 0.28);
    lidPivot.add(lidMesh);
    const lidTrim = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.04, 0.62), brassMat);
    lidTrim.position.set(0, 0.14, 0.28);
    lidPivot.add(lidTrim);
    chestGroup.add(lidPivot);

    const beamGeo = new THREE.ConeGeometry(0.62, 2.2, 24, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffd60a,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beamMesh = new THREE.Mesh(beamGeo, beamMat);
    beamMesh.position.set(0, 1.15, 0);
    beamMesh.rotation.x = Math.PI;
    chestGroup.add(beamMesh);

    const relicHolder = new THREE.Group();
    relicHolder.position.set(0, 0.25, 0);
    chestGroup.add(relicHolder);

    const emberCount = 140;
    const emberPos = new Float32Array(emberCount * 3);
    for (let i = 0; i < emberCount; i++) {
      emberPos[i * 3] = (Math.random() - 0.5) * 9;
      emberPos[i * 3 + 1] = Math.random() * 4.5;
      emberPos[i * 3 + 2] = (Math.random() - 0.5) * 9;
    }
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
    const emberMat = new THREE.PointsMaterial({ color: 0x7dd3fc, size: 0.04, transparent: true, opacity: 0.7 });
    const embers = new THREE.Points(emberGeo, emberMat);
    embers.visible = false;
    scene.add(embers);

    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);
    let activeRelicMesh: THREE.Object3D | null = null;

    engineRef.current.loadRelicModel = (artifact: AlqamiArtifact) => {
      if (activeRelicMesh) {
        relicHolder.remove(activeRelicMesh);
        disposeObject(activeRelicMesh);
        activeRelicMesh = null;
      }
      const glbUrl = artifact.model.glb.includes('/models/alkafeel/')
        ? artifact.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
        : artifact.model.glb;
      loader.load(assetUrl(glbUrl), (gltf) => {
        downscaleTextures(gltf.scene, 1024);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const sz = box.getSize(new THREE.Vector3());
        const ctr = box.getCenter(new THREE.Vector3());
        const s = 0.85 / (Math.max(sz.x, sz.y, sz.z) || 1);
        gltf.scene.scale.setScalar(s);
        gltf.scene.position.copy(ctr).multiplyScalar(-s);
        activeRelicMesh = gltf.scene;
        relicHolder.add(activeRelicMesh);
      });
    };

    const raycaster = new THREE.Raycaster();
    let dragging = false;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;
    const onDown = (e: PointerEvent) => {
      dragging = true;
      downX = lastX = e.clientX;
      downY = lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      engineRef.current.yaw -= (e.clientX - lastX) * 0.0055;
      engineRef.current.pitch = THREE.MathUtils.clamp(engineRef.current.pitch - (e.clientY - lastY) * 0.0045, -0.75, 0.75);
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      // Direct 3D tap on the chest opens/collects!
      if (Math.hypot(e.clientX - downX, e.clientY - downY) < 9 && chestGroup.visible) {
        const rect = renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1
        );
        raycaster.setFromCamera(ndc, camera);
        if (raycaster.intersectObject(chestGroup, true).length > 0) {
          engineRef.current.onChestTap?.();
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    const onResize = () => {
      const rw = container.clientWidth || 800;
      const rh = container.clientHeight || 600;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    const clock = new THREE.Clock();
    let rafId = 0;
    let lastPct = -1;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const elapsed = clock.elapsedTime;
      const eng = engineRef.current;

      const speed = eng.targetProgress > eng.progress ? 0.5 : 0.85;
      if (Math.abs(eng.targetProgress - eng.progress) > 0.002) {
        eng.progress += Math.sign(eng.targetProgress - eng.progress) * Math.min(Math.abs(eng.targetProgress - eng.progress), dt * speed);
        if (eng.progress >= 1.18 && eng.targetProgress > 1.0) setPhase('chamber');
        else if (eng.progress <= 0.01 && eng.targetProgress === 0) setPhase('room');
      }
      dissolveUniforms.uProgress.value = eng.progress;
      dissolveUniforms.uTime.value = elapsed;

      const pct = Math.min(100, Math.round((eng.progress / 1.15) * 100));
      if (pct !== lastPct) {
        lastPct = pct;
        setPortalPct(pct);
      }

      if (eng.progress < 0.02) {
        portalRing.visible = true;
        portalRing.scale.setScalar(1 + Math.sin(elapsed * 3.5) * 0.07);
        ringMat.opacity = 0.85;
      } else if (eng.progress < 0.55) {
        portalRing.visible = true;
        portalRing.scale.setScalar(1 + eng.progress * 7.5);
        ringMat.opacity = Math.max(0, 1 - eng.progress * 2.1);
      } else {
        portalRing.visible = false;
      }

      const showChamberProps = eng.progress > 0.45;
      chestGroup.visible = showChamberProps;
      embers.visible = showChamberProps;
      if (showChamberProps) {
        chestGroup.scale.setScalar(0.2 + 0.8 * Math.min(1, (eng.progress - 0.45) / 0.35));
        embers.rotation.y = elapsed * 0.06;
      }

      eng.lidAngle += (eng.targetLidAngle - eng.lidAngle) * Math.min(1, dt * 6);
      lidPivot.rotation.x = eng.lidAngle;

      const isOpen = eng.targetLidAngle < -0.5;
      beamMat.opacity += ((isOpen ? 0.34 : 0) - beamMat.opacity) * Math.min(1, dt * 5);
      beamMesh.rotation.y = elapsed * 0.8;

      eng.relicLift = isOpen ? Math.min(1, eng.relicLift + dt * 0.9) : Math.max(0, eng.relicLift - dt * 2.0);
      relicHolder.position.y = 0.15 + eng.relicLift * 0.82 + Math.sin(elapsed * 2.4) * 0.04 * eng.relicLift;
      relicHolder.rotation.y = elapsed * 0.85;
      relicHolder.visible = eng.relicLift > 0.05;

      camera.rotation.order = 'YXZ';
      camera.rotation.y = eng.yaw + gyroRef.current.yaw;
      camera.rotation.x = THREE.MathUtils.clamp(eng.pitch + gyroRef.current.pitch, -0.85, 0.85);

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('resize', onResize);
      if (activeRelicMesh) disposeObject(activeRelicMesh);
      domeGeo.dispose();
      domeMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      beamGeo.dispose();
      beamMat.dispose();
      emberGeo.dispose();
      emberMat.dispose();
      woodMat.dispose();
      brassMat.dispose();
      glowMat.dispose();
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full overflow-hidden bg-[#0a0d16] text-white select-none">
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
          cameraOn ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {!cameraOn && (
        <div
          className="absolute inset-0 z-0 pointer-events-none"
          style={{
            background: 'radial-gradient(circle at 50% 48%, rgba(56,189,248,0.18) 0%, #0d1220 72%)',
          }}
        />
      )}

      <div ref={mountRef} className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing" />

      {/* Minimal Top Bar */}
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto h-10 px-3.5 alq-glass flex items-center gap-2 text-[12px] font-bold">
          <span>{t(`مرحلة ${stageNum}`, `Stage ${stageNum}`)}</span>
          {portalPct > 0 && <span className="font-mono">{portalPct}%</span>}
        </div>

        <button
          onClick={() => void toggleCamera()}
          className={`pointer-events-auto h-10 px-3.5 text-[12px] font-bold flex items-center gap-1.5 ${
            cameraOn ? 'alq-glass-cyan' : 'alq-glass-pill'
          }`}
        >
          {cameraOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
          <span>AR</span>
        </button>
      </div>

      {/* Center Open Portal Pill */}
      {phase === 'room' && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <button
            onClick={() => void ignitePortal()}
            className="pointer-events-auto h-14 px-7 alq-glass-pill text-[15px] font-extrabold flex items-center gap-2.5"
          >
            <Sparkles className="w-5 h-5" />
            <span>{t('فتح البوابة', 'Open Portal')}</span>
          </button>
        </div>
      )}

      {/* Minimal Bottom Relic Actions */}
      {(phase === 'chamber' || phase === 'dissolving') && portalPct > 65 && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2.5 w-[min(92vw,420px)]">
          {chestState === 'revealed' && currentRelic && (
            <div className="w-full p-2.5 alq-glass flex items-center gap-3">
              <img src={assetUrl(currentRelic.image)} alt={currentRelic.title[lang]} className="w-12 h-12 rounded-xl object-cover shrink-0" />
              <p className="text-[13px] font-bold truncate flex-1">{currentRelic.title[lang]}</p>
              {onInspectInSliceAR && (
                <button
                  onClick={() => onInspectInSliceAR(currentRelic.id)}
                  className="h-9 px-3 alq-glass-cyan text-[11.5px] font-bold flex items-center gap-1 shrink-0"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>SLICE</span>
                </button>
              )}
            </div>
          )}

          <div className="flex items-center gap-2">
            {chestState === 'closed' ? (
              <button onClick={openMysteryChest} className="h-12 px-6 alq-glass-active text-[14px] font-extrabold flex items-center gap-2">
                <Hand className="w-4 h-4" />
                <span>{t('افتح الصندوق', 'Open Chest')}</span>
              </button>
            ) : (
              <button onClick={collectRelic} className="h-12 px-6 alq-glass-cyan text-[14px] font-extrabold flex items-center gap-2">
                <Box className="w-4 h-4" />
                <span>{t('التقاط', 'Take')}</span>
              </button>
            )}

            <button onClick={collapsePortal} className="h-12 w-12 alq-glass-pill flex items-center justify-center" aria-label="Collapse">
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default RoomPortalLab;
