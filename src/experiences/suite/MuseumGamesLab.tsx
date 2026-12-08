import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  Shovel,
  Puzzle,
  Search,
  UserCheck,
  Columns2,
  Sparkles,
  RotateCcw,
  ArrowRight,
  Camera,
  CameraOff,
  Play,
  Pause,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../../data/alqamiArtifacts';
import { assetUrl } from '../../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../../utils/modelMemory';
import { spatialSound } from '../../utils/spatialSound';
import { startLiveCamera, stopLiveCamera } from '../arCamera';
import { ARCameraVideo, ARTogglePill, useLiveARCamera } from './LiveARBackdrop';

type GameTool = 'dig' | 'jar' | 'detail' | 'pose' | 'compare' | 'morph';

function recordCollection(id: string) {
  try {
    const cur = new Set<string>(JSON.parse(localStorage.getItem('alqami9_collected_cards') || '[]'));
    cur.add(id);
    localStorage.setItem('alqami9_collected_cards', JSON.stringify([...cur]));
  } catch { /* ignore */ }
}

export interface MuseumGamesLabProps {
  lang?: 'ar' | 'en';
  onInspectInSliceAR?: (artifactId: string) => void;
}

export const MuseumGamesLab: React.FC<MuseumGamesLabProps> = ({ lang = 'ar', onInspectInSliceAR }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);
  const [tool, setTool] = useState<GameTool>('dig');

  const photoArtifacts = useMemo(() => ALQAMI_ARTIFACTS.filter((a) => Boolean(a.image)), []);
  const glbArtifacts = useMemo(() => ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model.flat), []);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full flex flex-col bg-[#080b12] text-white overflow-hidden">
      <div className="shrink-0 z-20 flex items-center justify-start sm:justify-center gap-1.5 px-3 py-2 bg-black/25 backdrop-blur-md overflow-x-auto [scrollbar-width:none]">
        {[
          { id: 'dig' as GameTool, ar: 'احفر واكتشف', en: 'Dig It Up', Icon: Shovel },
          { id: 'jar' as GameTool, ar: 'أعد بناء الجرة', en: 'Rebuild Jar', Icon: Puzzle },
          { id: 'detail' as GameTool, ar: 'جد التفصيل', en: 'Find Detail', Icon: Search },
          { id: 'pose' as GameTool, ar: 'قف كالتمثال', en: 'Statue Pose', Icon: UserCheck },
          { id: 'compare' as GameTool, ar: 'قارن 3D', en: 'Compare', Icon: Columns2 },
          { id: 'morph' as GameTool, ar: 'تحوّل الجسيمات', en: 'Morph', Icon: Sparkles },
        ].map(({ id, ar, en, Icon }) => (
          <button
            key={id}
            onClick={() => {
              spatialSound.playPinchTap();
              setTool(id);
            }}
            className={`h-8 px-3 text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              tool === id ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{isAr ? ar : en}</span>
          </button>
        ))}
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden">
        {tool === 'dig' && <ExcavationGame lang={lang} pool={photoArtifacts} onOpen3D={onInspectInSliceAR} />}
        {tool === 'jar' && <RebuildJarGame lang={lang} />}
        {tool === 'detail' && <DetailHuntGame lang={lang} pool={photoArtifacts} />}
        {tool === 'pose' && <StatuePoseGame lang={lang} />}
        {tool === 'compare' && <PhotoCompare3D lang={lang} pool={glbArtifacts} />}
        {tool === 'morph' && <ParticleMorph3D lang={lang} pool={glbArtifacts} />}
      </div>
    </div>
  );
};

// ── 1. DIG IT UP: TACTILE VIRTUAL EXCAVATION (ExcavationView.swift) ──────────────────────────────────────────────
const ExcavationGame: React.FC<{ lang: 'ar' | 'en'; pool: AlqamiArtifact[]; onOpen3D?: (id: string) => void }> = ({
  lang,
  pool,
  onOpen3D,
}) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [artifact, setArtifact] = useState<AlqamiArtifact>(() => pool[Math.floor(Math.random() * pool.length)] || pool[0]);
  const [progress, setProgress] = useState(0);
  const [found, setFound] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const clearedRef = useRef<Set<number>>(new Set());
  const draggingRef = useRef(false);

  const initEarth = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    clearedRef.current.clear();
    setProgress(0);
    setFound(false);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#6b4f33';
    ctx.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < 280; i++) {
      const x = (((i * 7919) % 1000) / 1000) * c.width;
      const y = (((i * 104729) % 1000) / 1000) * c.height;
      const r = 2 + ((i * 31) % 7);
      const shade = 48 + ((i * 13) % 34);
      ctx.fillStyle = `rgb(${shade + 42},${shade + 22},${shade})`;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }, []);

  useEffect(() => {
    initEarth();
  }, [artifact, initEarth]);

  const brushAt = (clientX: number, clientY: number) => {
    if (found) return;
    const c = canvasRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * c.width;
    const y = ((clientY - rect.top) / rect.height) * c.height;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(x, y, 28, 0, Math.PI * 2);
    ctx.fill();

    const cells = 24;
    const cx = Math.floor((x / c.width) * cells);
    const cy = Math.floor((y / c.height) * cells);
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx >= 0 && ny >= 0 && nx < cells && ny < cells) clearedRef.current.add(ny * cells + nx);
      }
    }
    const pct = Math.min(1, clearedRef.current.size / (cells * cells * 0.68));
    setProgress(pct);
    if (pct >= 1) {
      setFound(true);
      recordCollection(artifact.id);
      spatialSound.playAlqamiChime();
    }
  };

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-4 overflow-y-auto">
      <div className="alq-glass px-4 py-2 text-[13px] font-bold text-center">
        {found
          ? artifact.title[lang]
          : t('شيء مدفون هنا… أزِل التراب بإصبعك أو الماوس', 'Something is buried here… brush the earth away')}
      </div>

      <div className="relative w-[min(86vw,380px)] aspect-square rounded-2xl overflow-hidden border border-white/50 shadow-2xl touch-none">
        <img src={assetUrl(artifact.image)} alt={artifact.title.en} className="w-full h-full object-cover" />
        <canvas
          ref={canvasRef}
          width={380}
          height={380}
          onPointerDown={(e) => {
            draggingRef.current = true;
            brushAt(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (draggingRef.current) brushAt(e.clientX, e.clientY);
          }}
          onPointerUp={() => { draggingRef.current = false; }}
          onPointerLeave={() => { draggingRef.current = false; }}
          className={`absolute inset-0 w-full h-full cursor-crosshair transition-opacity duration-500 ${
            found ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        />
      </div>

      <div className="w-[min(86vw,380px)] h-2 rounded-full bg-white/20 overflow-hidden">
        <div className="h-full bg-white transition-all duration-150" style={{ width: `${Math.round(progress * 100)}%` }} />
      </div>

      {found && (
        <div className="w-[min(90vw,420px)] alq-glass p-3.5 space-y-2.5 text-center">
          <div className="text-[11.5px] opacity-85 line-clamp-3">{artifact.description[lang]}</div>
          <div className="flex justify-center gap-2">
            {onOpen3D && artifact.model?.glb && !artifact.model.flat && (
              <button onClick={() => onOpen3D(artifact.id)} className="h-9 px-4 alq-glass-active text-[12px] font-bold">
                {t('افتح في SLICE-AR', 'Inspect 3D')}
              </button>
            )}
            <button
              onClick={() => setArtifact(pool[Math.floor(Math.random() * pool.length)] || pool[0])}
              className="h-9 px-4 alq-glass-pill text-[12px] font-bold flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('احفر مرة أخرى', 'Dig Again')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ── 2. REBUILD THE JAR: 3D SHATTER & MEND IN REAL LIVE-CAMERA AR! ───────────────────────────────
const RebuildJarGame: React.FC<{ lang: 'ar' | 'en' }> = ({ lang }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [placed, setPlaced] = useState(0);
  const [holding, setHolding] = useState(false);
  const resetFnRef = useRef<() => void>(() => {});
  const { videoRef, arOn, busy, gyroRef, toggleAR } = useLiveARCamera(true, 'environment');
  const arOnRef = useRef(arOn);
  arOnRef.current = arOn;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 560;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 40);
    camera.position.set(0, 1.45, 3.25);
    camera.lookAt(0, 0.2, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    container.replaceChildren(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfff6e5, 0x26201c, 1.9));
    const key = new THREE.DirectionalLight(0xffe7c2, 2.2);
    key.position.set(3, 5, 4);
    scene.add(key);

    // Table surface
    const tableGeo = new THREE.CylinderGeometry(2.2, 2.2, 0.08, 48);
    const tableMat = new THREE.MeshStandardMaterial({ color: 0x1b1e28, roughness: 0.85 });
    const table = new THREE.Mesh(tableGeo, tableMat);
    table.position.y = -0.58;
    scene.add(table);

    // Faint translucent ghost jar silhouette in center
    const profilePts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.30, 0.02),
      new THREE.Vector2(0.52, 0.32),
      new THREE.Vector2(0.56, 0.65),
      new THREE.Vector2(0.32, 0.96),
      new THREE.Vector2(0.28, 1.15),
      new THREE.Vector2(0.36, 1.24),
    ];
    const ghostGeo = new THREE.LatheGeometry(profilePts, 32);
    const ghostMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      wireframe: true,
      transparent: true,
      opacity: 0.22,
    });
    const ghostJar = new THREE.Mesh(ghostGeo, ghostMat);
    ghostJar.position.y = -0.54;
    scene.add(ghostJar);

    // Build 8 curved terracotta pottery shards (2 rings x 4 quadrants)
    interface ShardObj {
      mesh: THREE.Mesh;
      homePos: THREE.Vector3;
      homeRot: THREE.Euler;
      scatterPos: THREE.Vector3;
      scatterRot: THREE.Euler;
      placed: boolean;
    }
    const shards: ShardObj[] = [];
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0xb96c45,
      roughness: 0.68,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    const shardGeos: THREE.BufferGeometry[] = [];

    for (let ring = 0; ring < 2; ring++) {
      const subPts = ring === 0 ? profilePts.slice(0, 4) : profilePts.slice(3);
      for (let q = 0; q < 4; q++) {
        const phiStart = (q * Math.PI) / 2;
        const g = new THREE.LatheGeometry(subPts, 10, phiStart, Math.PI / 2);
        shardGeos.push(g);
        const m = new THREE.Mesh(g, shardMat.clone());
        const ang = phiStart + Math.PI / 4 + ring * 0.35;
        const r = 1.1 + ring * 0.32;
        const homePos = new THREE.Vector3(0, -0.54, 0);
        const scatterPos = new THREE.Vector3(Math.cos(ang) * r, -0.46, Math.sin(ang) * r * 0.8);
        const scatterRot = new THREE.Euler((Math.random() - 0.5) * 1.2, ang, (Math.random() - 0.5) * 1.1);
        m.position.copy(scatterPos);
        m.rotation.copy(scatterRot);
        scene.add(m);
        shards.push({
          mesh: m,
          homePos,
          homeRot: new THREE.Euler(0, 0, 0),
          scatterPos,
          scatterRot,
          placed: false,
        });
      }
    }

    let heldIdx: number | null = null;

    const resetJar = () => {
      heldIdx = null;
      setHolding(false);
      setPlaced(0);
      shards.forEach((s) => {
        s.placed = false;
        s.mesh.position.copy(s.scatterPos);
        s.mesh.rotation.copy(s.scatterRot);
      });
      spatialSound.playSnap();
    };
    resetFnRef.current = resetJar;

    const raycaster = new THREE.Raycaster();
    const onPointerDown = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);

      if (heldIdx !== null) {
        // Snap held shard straight into its home position on the jar!
        const s = shards[heldIdx];
        s.placed = true;
        s.mesh.position.copy(s.homePos);
        s.mesh.rotation.copy(s.homeRot);
        heldIdx = null;
        setHolding(false);
        const count = shards.filter((x) => x.placed).length;
        setPlaced(count);
        if (count === shards.length) spatialSound.playAlqamiChime();
        else spatialSound.playSnap();
        return;
      }

      const unplacedMeshes = shards.filter((s) => !s.placed).map((s) => s.mesh);
      const hits = raycaster.intersectObjects(unplacedMeshes, false);
      if (hits.length > 0) {
        const idx = shards.findIndex((s) => s.mesh === hits[0].object);
        if (idx >= 0) {
          heldIdx = idx;
          setHolding(true);
          spatialSound.playPinchTap();
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);

    const onResize = () => {
      const rw = container.clientWidth || 800;
      const rh = container.clientHeight || 560;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    const clock = new THREE.Clock();
    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const el = clock.elapsedTime;
      const g = gyroRef.current;
      if (g.active) {
        camera.position.set(Math.sin(g.yaw * 0.5) * 3.2, 1.45 + g.pitch * 0.65, Math.cos(g.yaw * 0.5) * 3.2);
        camera.lookAt(0, 0.2, 0);
      }
      table.visible = !arOnRef.current;
      ghostJar.rotation.y = Math.sin(el * 0.4) * 0.08;
      if (heldIdx !== null) {
        const s = shards[heldIdx];
        s.mesh.position.lerp(new THREE.Vector3(0, 0.35 + Math.sin(el * 4) * 0.05, 0.9), 0.18);
        s.mesh.rotation.y += 0.03;
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      tableGeo.dispose(); tableMat.dispose();
      ghostGeo.dispose(); ghostMat.dispose();
      shardGeos.forEach((g) => g.dispose());
      shardMat.dispose();
      shards.forEach((s) => (s.mesh.material as THREE.Material).dispose());
      renderer.dispose();
    };
  }, []);

  return (
    <div className="relative w-full h-full overflow-hidden">
      <ARCameraVideo videoRef={videoRef} arOn={arOn} />
      <div ref={mountRef} className="absolute inset-0 z-10 cursor-pointer" />
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2">
        <div className="alq-glass px-4 py-2 text-[12px] font-bold">
          {placed === 8
            ? t('أصلحت الجرة كما يفعل المرمّمون!', 'You mended the jar, as conservators do!')
            : holding
            ? t('اضغط في الوسط لتركيب الشظية في مكانها', 'Tap center to snap shard into place')
            : t('اضغط على أي شظية فخارية لالتقاطها', 'Tap any scattered pottery shard to pick it up')}
        </div>
        <ARTogglePill arOn={arOn} busy={busy} onClick={() => void toggleAR()} />
      </div>

      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2">
        <div className="alq-glass px-4 py-2 font-mono text-[14px] font-extrabold">{placed} / 8</div>
        <button onClick={() => resetFnRef.current()} className="h-10 px-4 alq-glass-active text-[12px] font-bold flex items-center gap-1.5">
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{t('اكسرها من جديد', 'Break Again')}</span>
        </button>
      </div>
    </div>
  );
};

// ── 3. FIND THE DETAIL CLOSE-LOOKING PUZZLE (LookingPuzzles.swift) ───────────────────────────────────────────────
const DetailHuntGame: React.FC<{ lang: 'ar' | 'en'; pool: AlqamiArtifact[] }> = ({ lang, pool }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const pickNext = () => ({
    art: pool[Math.floor(Math.random() * pool.length)] || pool[0],
    tx: 0.2 + Math.random() * 0.55,
    ty: 0.2 + Math.random() * 0.55,
  });

  const [state, setState] = useState(pickNext);
  const [round, setRound] = useState(1);
  const [score, setScore] = useState(0);
  const [result, setResult] = useState<boolean | null>(null);

  const onWholeClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (result !== null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    const hit = Math.hypot(u - state.tx, v - state.ty) < 0.18;
    setResult(hit);
    if (hit) {
      setScore((s) => s + 1);
      recordCollection(state.art.id);
      spatialSound.playAlqamiChime();
    } else {
      spatialSound.playPinchTap();
    }
  };

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-4 overflow-y-auto">
      <div className="w-[min(92vw,520px)] flex items-center justify-between alq-glass px-4 py-2 text-[12.5px] font-bold">
        <span>{t(`الجولة ${round} من 3`, `Round ${round} of 3`)}</span>
        <span className="font-mono">★ {score}</span>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4">
        {/* Cropped detail lens */}
        <div className="w-28 h-28 rounded-2xl overflow-hidden border-2 border-white shadow-xl shrink-0 relative">
          <img
            src={assetUrl(state.art.image)}
            alt="detail"
            style={{
              transform: `scale(3.6) translate(${(0.5 - state.tx) * 100}%, ${(0.5 - state.ty) * 100}%)`,
            }}
            className="w-full h-full object-cover"
          />
        </div>

        {/* Full photo target */}
        <div
          onClick={onWholeClick}
          className="relative w-[min(86vw,340px)] aspect-square rounded-2xl overflow-hidden border border-white/45 cursor-crosshair shadow-2xl"
        >
          <img src={assetUrl(state.art.image)} alt={state.art.title.en} className="w-full h-full object-cover" />
          {result !== null && (
            <div
              style={{ left: `${state.tx * 100}%`, top: `${state.ty * 100}%`, transform: 'translate(-50%,-50%)' }}
              className="absolute w-20 h-20 rounded-xl border-2 border-white shadow-[0_0_24px_rgba(255,255,255,0.9)]"
            />
          )}
        </div>
      </div>

      {result !== null && (
        <div className="alq-glass px-4 py-2.5 flex items-center gap-3">
          <span className="text-[12.5px] font-bold">
            {result ? t('أحسنت! هنا بالضبط', 'Well spotted!') : t('الإطار الأبيض يريك مكانه', 'Highlighted in white')}
          </span>
          <button
            onClick={() => {
              setResult(null);
              if (round >= 3) {
                setRound(1);
                setScore(0);
              } else {
                setRound((r) => r + 1);
              }
              setState(pickNext());
            }}
            className="h-8 px-3 alq-glass-active text-[11.5px] font-bold flex items-center gap-1"
          >
            <span>{round < 3 ? t('التالي', 'Next') : t('إعادة', 'Play Again')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

// ── 4. POSE LIKE THE STATUE (PoseGameView.swift + MediaPipe PoseLandmarker) ──────────────────────────────────────
const STATUE_POSES = [
  { id: 'worshipper', ar: 'المتعبّد السومري (تل أسمر)', en: 'Sumerian Worshipper', hintAr: 'شبّك يديك أمام الصدر', hintEn: 'Clasp both hands at chest' },
  { id: 'king', ar: 'الملك حامل القربان', en: 'King with Offering', hintAr: 'ارفع يداً فوق الرأس والأخرى للأسفل', hintEn: 'Raise one hand high, one down' },
  { id: 'protector', ar: 'الحارس المجنّح', en: 'Winged Protector', hintAr: 'مدّ ذراعيك جانباً كجناحين', hintEn: 'Stretch both arms wide like wings' },
  { id: 'scribe', ar: 'الكاتب الرافديني', en: 'Ancient Scribe', hintAr: 'ارفع يديك كأنك تكتب على لوح', hintEn: 'Hold one hand as tablet, write with other' },
];

const StatuePoseGame: React.FC<{ lang: 'ar' | 'en' }> = ({ lang }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [poseIdx, setPoseIdx] = useState(0);
  const [camOn, setCamOn] = useState(false);
  const [score, setScore] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pose = STATUE_POSES[poseIdx];

  const toggleCam = async () => {
    spatialSound.playPinchTap();
    if (camOn) {
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCamOn(false);
      setScore(0);
      return;
    }
    if (videoRef.current) {
      try {
        const { stream } = await startLiveCamera(videoRef.current, 'user');
        streamRef.current = stream;
        setCamOn(true);
      } catch {
        setCamOn(false);
      }
    }
  };

  useEffect(() => {
    if (!camOn) return;
    let cancelled = false;
    let rafId = 0;
    let landmarker: { detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: Array<Array<{ x: number; y: number }>> }; close?: () => void } | null = null;
    const init = async () => {
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm');
        if (cancelled) return;
        landmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
        });
        let lastTs = -1;
        const step = () => {
          if (cancelled) return;
          rafId = requestAnimationFrame(step);
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || !landmarker) return;
          const now = performance.now();
          if (now - lastTs < 60) return;
          lastTs = now;
          try {
            const lm = landmarker.detectForVideo(v, now)?.landmarks?.[0];
            if (!lm || lm.length < 17) return;
            const nose = lm[0], lSh = lm[11], rSh = lm[12], lWr = lm[15], rWr = lm[16];
            const chestX = (lSh.x + rSh.x) * 0.5;
            const chestY = (lSh.y + rSh.y) * 0.5 + 0.08;
            let s = 0;
            if (poseIdx === 0) {
              const close = Math.max(0, 1 - Math.hypot(lWr.x - rWr.x, lWr.y - rWr.y) / 0.28);
              const atChest = Math.max(0, 1 - Math.hypot((lWr.x + rWr.x) * 0.5 - chestX, (lWr.y + rWr.y) * 0.5 - chestY) / 0.32);
              s = close * 0.5 + atChest * 0.5;
            } else if (poseIdx === 1) {
              const high = Math.max(lWr.y < nose.y ? 1 : 0, rWr.y < nose.y ? 1 : 0);
              const low = Math.max(lWr.y > chestY + 0.12 ? 1 : 0, rWr.y > chestY + 0.12 ? 1 : 0);
              s = high * 0.6 + low * 0.4;
            } else if (poseIdx === 2) {
              const spread = Math.min(1, Math.abs(lWr.x - rWr.x) / 0.65);
              const level = Math.max(0, 1 - (Math.abs(lWr.y - lSh.y) + Math.abs(rWr.y - rSh.y)) / 0.4);
              s = spread * 0.6 + level * 0.4;
            } else {
              const near = Math.max(0, 1 - Math.hypot(lWr.x - rWr.x, lWr.y - rWr.y) / 0.32);
              s = near * 0.8 + 0.2;
            }
            setScore(Math.round(Math.min(1, Math.max(0, s)) * 100));
          } catch { /* ignore */ }
        };
        rafId = requestAnimationFrame(step);
      } catch { /* ignore */ }
    };
    void init();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      landmarker?.close?.();
    };
  }, [camOn, poseIdx]);

  useEffect(() => () => stopLiveCamera(streamRef.current, videoRef.current), []);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0a0d16]">
      <video ref={videoRef} playsInline muted autoPlay className={`absolute inset-0 w-full h-full object-cover -scale-x-100 ${camOn ? 'opacity-100' : 'opacity-0'}`} />
      <div className="relative z-10 w-full h-full p-4 flex flex-col justify-between items-center">
        <div className="alq-glass px-4 py-2.5 text-center max-w-md">
          <div className="text-[14px] font-extrabold">{isAr ? pose.ar : pose.en}</div>
          <div className="text-[11.5px] opacity-85">{isAr ? pose.hintAr : pose.hintEn}</div>
        </div>

        {camOn ? (
          <div className="alq-glass px-6 py-3 font-mono text-[42px] font-extrabold">{score}%</div>
        ) : (
          <button onClick={() => void toggleCam()} className="h-12 px-7 alq-glass-active text-[14px] font-extrabold flex items-center gap-2">
            <Camera className="w-4 h-4" />
            <span>{t('تشغيل الكاميرا وتتبع الوقفة', 'Start Pose Camera')}</span>
          </button>
        )}

        <div className="flex gap-2">
          {camOn && (
            <button onClick={() => void toggleCam()} className="h-10 px-4 alq-glass-pill text-[12px] font-bold flex items-center gap-1.5">
              <CameraOff className="w-4 h-4" />
              <span>OFF</span>
            </button>
          )}
          <button
            onClick={() => {
              setPoseIdx((i) => (i + 1) % STATUE_POSES.length);
              setScore(0);
              spatialSound.playPinchTap();
            }}
            className="h-10 px-5 alq-glass-active text-[12.5px] font-bold"
          >
            {t('الوضعية التالية', 'Next Pose')}
          </button>
        </div>
      </div>
    </div>
  );
};

// ── 5. PHOTO VS 3D MODEL WIPE COMPARE IN REAL LIVE-CAMERA AR! ────────────────────────────────────────────────────
const PhotoCompare3D: React.FC<{ lang: 'ar' | 'en'; pool: AlqamiArtifact[] }> = ({ lang, pool }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [idx, setIdx] = useState(0);
  const [split, setSplit] = useState(50);
  const artifact = pool[idx] || pool[0];
  const mountRef = useRef<HTMLDivElement | null>(null);
  const { videoRef, arOn, busy, toggleAR } = useLiveARCamera(true, 'environment');

  useEffect(() => {
    const container = mountRef.current;
    if (!container || !artifact?.model?.glb) return;
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 560;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 40);
    camera.position.set(0, 0.2, 2.35);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    container.replaceChildren(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x222836, 1.9));
    const dir = new THREE.DirectionalLight(0xfff5e4, 2.3);
    dir.position.set(3, 5, 4);
    scene.add(dir);

    const pivot = new THREE.Group();
    scene.add(pivot);

    const glbUrl = artifact.model.glb.includes('/models/alkafeel/')
      ? artifact.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
      : artifact.model.glb;

    let disposed = false;
    let modelObj: THREE.Object3D | null = null;
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(assetUrl(glbUrl), (gltf) => {
      if (disposed) return;
      downscaleTextures(gltf.scene, 1024);
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const sz = box.getSize(new THREE.Vector3());
      const ctr = box.getCenter(new THREE.Vector3());
      const s = 1.35 / (Math.max(sz.x, sz.y, sz.z) || 1);
      gltf.scene.scale.setScalar(s);
      gltf.scene.position.copy(ctr).multiplyScalar(-s);
      modelObj = gltf.scene;
      pivot.add(gltf.scene);
    });

    let dragging = false, lx = 0;
    const onDown = (e: PointerEvent) => { dragging = true; lx = e.clientX; };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      pivot.rotation.y += (e.clientX - lx) * 0.01;
      lx = e.clientX;
    };
    const onUp = () => { dragging = false; };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!dragging) pivot.rotation.y += 0.004;
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (modelObj) disposeObject(modelObj);
      renderer.dispose();
    };
  }, [artifact]);

  return (
    <div dir="ltr" className="relative w-full h-full overflow-hidden bg-[#0a0d14]">
      <ARCameraVideo videoRef={videoRef} arOn={arOn} />
      <div ref={mountRef} className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing" />

      {/* Museum Photo clipped by vertical wipe slider */}
      <div
        className="absolute inset-0 z-20 pointer-events-none overflow-hidden bg-black"
        style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
      >
        <img src={assetUrl(artifact.image)} alt={artifact.title.en} className="w-full h-full object-contain" />
      </div>

      {/* Wipe Divider Line */}
      <div style={{ left: `${split}%` }} className="absolute inset-y-0 z-30 w-0.5 bg-white shadow-[0_0_16px_#fff] pointer-events-none" />

      <div className="absolute top-3 inset-x-3 z-40 flex items-center justify-between gap-2">
        <span className="alq-glass px-3 py-1.5 text-[11.5px] font-bold">{t('صورة المتحف', 'Museum Photo')}</span>
        <button onClick={() => setIdx((i) => (i + 1) % Math.min(24, pool.length))} className="h-9 px-3 alq-glass-active text-[11.5px] font-bold">
          {artifact.title[lang]} ↻
        </button>
        <ARTogglePill arOn={arOn} busy={busy} onClick={() => void toggleAR()} />
      </div>

      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-40 w-[min(90vw,400px)] alq-glass px-4 py-2.5 flex items-center gap-3">
        <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} className="flex-1 accent-white" />
        <span className="font-mono text-[11.5px] font-bold w-9">{split}%</span>
      </div>
    </div>
  );
};

// ── 6. 5,000-POINT 3D PARTICLE MORPH IN REAL LIVE-CAMERA AR! ───────────────────────────────────────────────────
const ParticleMorph3D: React.FC<{ lang: 'ar' | 'en'; pool: AlqamiArtifact[] }> = ({ lang, pool }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [idx, setIdx] = useState(0);
  const [auto, setAuto] = useState(true);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const scatterRef = useRef(0);
  const targetsRef = useRef<Float32Array | null>(null);
  const count = 5000;
  const artifact = pool[idx] || pool[0];
  const { videoRef, arOn, busy, gyroRef, toggleAR } = useLiveARCamera(true, 'environment');
  const arOnRef = useRef(arOn);
  arOnRef.current = arOn;

  // Auto-cycle every 7s when enabled
  useEffect(() => {
    if (!auto) return;
    const id = window.setInterval(() => setIdx((i) => (i + 1) % Math.min(18, pool.length)), 7500);
    return () => window.clearInterval(id);
  }, [auto, pool.length]);

  // Sample 5,000 surface vertices from current artifact's GLB
  useEffect(() => {
    if (!artifact?.model?.glb) return;
    const glbUrl = artifact.model.glb.includes('/models/alkafeel/')
      ? artifact.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
      : artifact.model.glb;
    let cancelled = false;
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(assetUrl(glbUrl), (gltf) => {
      if (cancelled) return;
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const sz = box.getSize(new THREE.Vector3());
      const ctr = box.getCenter(new THREE.Vector3());
      const s = 1.45 / (Math.max(sz.x, sz.y, sz.z) || 1);
      gltf.scene.updateMatrixWorld(true);
      const raw: number[] = [];
      const v = new THREE.Vector3();
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.geometry) return;
        const p = m.geometry.getAttribute('position');
        if (!p) return;
        const step = Math.max(1, Math.floor(p.count / 2500));
        for (let i = 0; i < p.count; i += step) {
          v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
          raw.push((v.x - ctr.x) * s, (v.y - ctr.y) * s, (v.z - ctr.z) * s);
        }
      });
      disposeObject(gltf.scene);
      const nRaw = Math.floor(raw.length / 3);
      if (nRaw > 0) {
        const tgt = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          const j = (i % nRaw) * 3;
          tgt[i * 3] = raw[j];
          tgt[i * 3 + 1] = raw[j + 1];
          tgt[i * 3 + 2] = raw[j + 2];
        }
        targetsRef.current = tgt;
      }
    });
    return () => { cancelled = true; };
  }, [artifact]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 560;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 40);
    camera.position.set(0, 0.1, 2.6);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    container.replaceChildren(renderer.domElement);

    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 2;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 2;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 2;
      const g = i % 2 === 0;
      col[i * 3] = g ? 1.0 : 0.72;
      col[i * 3 + 1] = g ? 0.86 : 0.94;
      col[i * 3 + 2] = g ? 0.48 : 1.0;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.026,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pts = new THREE.Points(geo, mat);
    scene.add(pts);

    const onMove = () => { scatterRef.current = Math.min(1, scatterRef.current + 0.18); };
    renderer.domElement.addEventListener('pointermove', onMove);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const g = gyroRef.current;
      pts.rotation.y += 0.005;
      pts.rotation.x = g.active ? g.pitch * 0.45 : 0;
      const tgt = targetsRef.current;
      const sc = scatterRef.current;
      scatterRef.current *= 0.9;
      if (tgt) {
        const attr = geo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < count * 3; i++) {
          if (sc > 0.06) vel[i] += (Math.random() - 0.5) * sc * 0.08;
          vel[i] = vel[i] * 0.88 + (tgt[i] - pos[i]) * 0.06;
          pos[i] += vel[i];
        }
        attr.needsUpdate = true;
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointermove', onMove);
      geo.dispose();
      mat.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#050810]">
      <ARCameraVideo videoRef={videoRef} arOn={arOn} dim />
      <div ref={mountRef} className="absolute inset-0 z-10 cursor-pointer" />
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2">
        <div className="alq-glass px-4 py-1.5 text-[12.5px] font-bold">
          {artifact.title[lang]}
        </div>
        <ARTogglePill arOn={arOn} busy={busy} onClick={() => void toggleAR()} />
      </div>
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2">
        <button onClick={() => setIdx((i) => (i + 1) % Math.min(18, pool.length))} className="h-10 px-4 alq-glass-active text-[12px] font-bold flex items-center gap-1.5">
          <Sparkles className="w-4 h-4" />
          <span>{t('الشكل التالي', 'Next Shape')}</span>
        </button>
        <button onClick={() => setAuto((v) => !v)} className="h-10 w-10 alq-glass-pill flex items-center justify-center">
          {auto ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
        </button>
        <button onClick={() => { scatterRef.current = 1.6; spatialSound.playPinchTap(); }} className="h-10 px-4 alq-glass-pill text-[12px] font-bold">
          {t('بعثرها', 'Scatter')}
        </button>
      </div>
    </div>
  );
};

export default MuseumGamesLab;
