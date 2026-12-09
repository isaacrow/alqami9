import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Atom,
  Hand,
  RotateCcw,
  Sparkles,
  Grid,
  Plus,
  Droplets,
  Trash2,
  X,
} from 'lucide-react';
import { spatialSound } from '../utils/spatialSound';
import { ARCameraVideo, ARTogglePill, useLiveARCamera } from './suite/LiveARBackdrop';

interface ElementDef {
  symbol: string;
  num: number;
  nameAr: string;
  nameEn: string;
  valence: number;
  radius: number;
  color: number;
  emissive: number;
  category: 'nonmetal' | 'noble' | 'alkali' | 'alkaline' | 'metalloid' | 'halogen' | 'transition';
  col: number;
  row: number;
}

const ELEMENTS: ElementDef[] = [
  { symbol: 'H',  num: 1,  nameAr: 'هيدروجين', nameEn: 'Hydrogen',  valence: 1, radius: 0.145, color: 0xe2e8f0, emissive: 0x64748b, category: 'nonmetal',   col: 1,  row: 1 },
  { symbol: 'He', num: 2,  nameAr: 'هيليوم',   nameEn: 'Helium',    valence: 0, radius: 0.14,  color: 0xfde68a, emissive: 0xb45309, category: 'noble',      col: 10, row: 1 },
  { symbol: 'Li', num: 3,  nameAr: 'ليثيوم',   nameEn: 'Lithium',   valence: 1, radius: 0.19,  color: 0xc084fc, emissive: 0x6b21a8, category: 'alkali',     col: 1,  row: 2 },
  { symbol: 'Be', num: 4,  nameAr: 'بيريليوم', nameEn: 'Beryllium', valence: 2, radius: 0.18,  color: 0x86efac, emissive: 0x15803d, category: 'alkaline',   col: 2,  row: 2 },
  { symbol: 'B',  num: 5,  nameAr: 'بورون',    nameEn: 'Boron',     valence: 3, radius: 0.175, color: 0xfdba74, emissive: 0x9a3412, category: 'metalloid',  col: 5,  row: 2 },
  { symbol: 'C',  num: 6,  nameAr: 'كربون',    nameEn: 'Carbon',    valence: 4, radius: 0.195, color: 0x334155, emissive: 0x1e293b, category: 'nonmetal',   col: 6,  row: 2 },
  { symbol: 'N',  num: 7,  nameAr: 'نيتروجين', nameEn: 'Nitrogen',  valence: 3, radius: 0.19,  color: 0x3b82f6, emissive: 0x1d4ed8, category: 'nonmetal',   col: 7,  row: 2 },
  { symbol: 'O',  num: 8,  nameAr: 'أوكسجين',  nameEn: 'Oxygen',    valence: 2, radius: 0.215, color: 0xef233c, emissive: 0x991b1b, category: 'nonmetal',   col: 8,  row: 2 },
  { symbol: 'F',  num: 9,  nameAr: 'فلور',     nameEn: 'Fluorine',  valence: 1, radius: 0.175, color: 0x4ade80, emissive: 0x15803d, category: 'halogen',    col: 9,  row: 2 },
  { symbol: 'Ne', num: 10, nameAr: 'نيون',     nameEn: 'Neon',      valence: 0, radius: 0.17,  color: 0xf472b6, emissive: 0x9d174d, category: 'noble',      col: 10, row: 2 },
  { symbol: 'Na', num: 11, nameAr: 'صوديوم',   nameEn: 'Sodium',    valence: 1, radius: 0.22,  color: 0xa78bfa, emissive: 0x5b21b6, category: 'alkali',     col: 1,  row: 3 },
  { symbol: 'Mg', num: 12, nameAr: 'مغنيسيوم', nameEn: 'Magnesium', valence: 2, radius: 0.21,  color: 0x34d399, emissive: 0x065f46, category: 'alkaline',   col: 2,  row: 3 },
  { symbol: 'Al', num: 13, nameAr: 'ألمنيوم',  nameEn: 'Aluminum',  valence: 3, radius: 0.21,  color: 0x94a3b8, emissive: 0x475569, category: 'transition', col: 5,  row: 3 },
  { symbol: 'Si', num: 14, nameAr: 'سيليكون',  nameEn: 'Silicon',   valence: 4, radius: 0.205, color: 0xf59e0b, emissive: 0x92400e, category: 'metalloid',  col: 6,  row: 3 },
  { symbol: 'P',  num: 15, nameAr: 'فوسفور',   nameEn: 'Phosphorus',valence: 3, radius: 0.20,  color: 0xfb923c, emissive: 0x9a3412, category: 'nonmetal',   col: 7,  row: 3 },
  { symbol: 'S',  num: 16, nameAr: 'كبريت',    nameEn: 'Sulfur',    valence: 2, radius: 0.21,  color: 0xfacc15, emissive: 0xa16207, category: 'nonmetal',   col: 8,  row: 3 },
  { symbol: 'Cl', num: 17, nameAr: 'كلور',     nameEn: 'Chlorine',  valence: 1, radius: 0.20,  color: 0x22c55e, emissive: 0x166534, category: 'halogen',    col: 9,  row: 3 },
  { symbol: 'Ar', num: 18, nameAr: 'آرغون',    nameEn: 'Argon',     valence: 0, radius: 0.19,  color: 0x38bdf8, emissive: 0x0369a1, category: 'noble',      col: 10, row: 3 },
  { symbol: 'Fe', num: 26, nameAr: 'حديد',     nameEn: 'Iron',      valence: 2, radius: 0.22,  color: 0xd97706, emissive: 0x78350f, category: 'transition', col: 3,  row: 4 },
  { symbol: 'Cu', num: 29, nameAr: 'نحاس',     nameEn: 'Copper',    valence: 2, radius: 0.215, color: 0xea580c, emissive: 0x7c2d12, category: 'transition', col: 4,  row: 4 },
  { symbol: 'Au', num: 79, nameAr: 'ذهب',      nameEn: 'Gold',      valence: 1, radius: 0.23,  color: 0xfbbf24, emissive: 0x92400e, category: 'transition', col: 5,  row: 4 },
];

const ELEMENT_MAP = new Map(ELEMENTS.map((e) => [e.symbol, e]));

const CAT_TILE_COLORS: Record<ElementDef['category'], string> = {
  nonmetal: 'bg-sky-500/35 border-sky-300/50',
  noble: 'bg-pink-500/35 border-pink-300/50',
  alkali: 'bg-purple-500/35 border-purple-300/50',
  alkaline: 'bg-emerald-500/35 border-emerald-300/50',
  metalloid: 'bg-amber-500/35 border-amber-300/50',
  halogen: 'bg-lime-500/35 border-lime-300/50',
  transition: 'bg-orange-500/35 border-orange-300/50',
};

interface KnownMolecule {
  formula: string;
  nameAr: string;
  nameEn: string;
  badge?: 'water' | 'gas' | 'crystal';
}

const KNOWN_MOLECULES: Record<string, KnownMolecule> = {
  H2:   { formula: 'H2',   nameAr: 'هيدروجين',     nameEn: 'Hydrogen',        badge: 'gas' },
  O2:   { formula: 'O2',   nameAr: 'أوكسجين',      nameEn: 'Oxygen',          badge: 'gas' },
  N2:   { formula: 'N2',   nameAr: 'نيتروجين',     nameEn: 'Nitrogen',        badge: 'gas' },
  H2O:  { formula: 'H2O',  nameAr: 'الماء',        nameEn: 'Water',           badge: 'water' },
  H2O2: { formula: 'H2O2', nameAr: 'بيروكسيد',     nameEn: 'Peroxide',        badge: 'water' },
  CO2:  { formula: 'CO2',  nameAr: 'ثاني أوكسيد الكربون', nameEn: 'Carbon Dioxide', badge: 'gas' },
  CO:   { formula: 'CO',   nameAr: 'أول أوكسيد الكربون',  nameEn: 'Carbon Monoxide', badge: 'gas' },
  CH4:  { formula: 'CH4',  nameAr: 'ميثان',        nameEn: 'Methane',         badge: 'gas' },
  NH3:  { formula: 'NH3',  nameAr: 'أمونيا',       nameEn: 'Ammonia',         badge: 'gas' },
  NaCl: { formula: 'NaCl', nameAr: 'ملح الطعام',   nameEn: 'Table Salt',      badge: 'crystal' },
  HCl:  { formula: 'HCl',  nameAr: 'حمض الهيدروكلوريك', nameEn: 'Hydrogen Chloride', badge: 'water' },
  SO2:  { formula: 'SO2',  nameAr: 'ثاني أوكسيد الكبريت', nameEn: 'Sulfur Dioxide', badge: 'gas' },
  FeO:  { formula: 'FeO',  nameAr: 'أوكسيد الحديد', nameEn: 'Iron Oxide',     badge: 'crystal' },
  CuO:  { formula: 'CuO',  nameAr: 'أوكسيد النحاس', nameEn: 'Copper Oxide',   badge: 'crystal' },
};

interface AtomNode {
  id: number;
  el: ElementDef;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  mesh: THREE.Mesh;
  halo: THREE.Mesh;
  ring: THREE.Mesh;
  grabbedBy: string | null;
}

interface BondEdge {
  id: string;
  a: number;
  b: number;
  order: number;
  restLen: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
}

interface ClusterLabel {
  id: string;
  title: string;
  subtitle?: string;
  badge?: 'water' | 'gas' | 'crystal';
  complete: boolean;
  x: number;
  y: number;
}

function formatFormula(atoms: AtomNode[]): string {
  const counts = new Map<string, number>();
  for (const a of atoms) counts.set(a.el.symbol, (counts.get(a.el.symbol) || 0) + 1);
  // Standard Hill-like order: C, H, then alphabetical (except H2O, NaCl, HCl)
  const keys = [...counts.keys()];
  if (counts.size === 2 && counts.has('H') && counts.has('O')) {
    const h = counts.get('H')!;
    const o = counts.get('O')!;
    if (h === 1 && o === 1) return 'HO';
    return `H${h > 1 ? h : ''}O${o > 1 ? o : ''}`;
  }
  if (counts.size === 2 && counts.has('Na') && counts.has('Cl')) return 'NaCl';
  if (counts.size === 2 && counts.has('H') && counts.has('Cl')) return 'HCl';
  if (counts.size === 2 && counts.has('N') && counts.has('H')) {
    const h = counts.get('H')!;
    return `NH${h > 1 ? h : ''}`;
  }
  keys.sort((a, b) => {
    if (a === 'C') return -1;
    if (b === 'C') return 1;
    if (a === 'H' && counts.has('C')) return -1;
    if (b === 'H' && counts.has('C')) return 1;
    return a.localeCompare(b);
  });
  return keys.map((k) => `${k}${counts.get(k)! > 1 ? counts.get(k) : ''}`).join('');
}

export const ChemistryARLab: React.FC<{ lang: 'ar' | 'en' }> = ({ lang }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const ar = useLiveARCamera(true, 'environment');
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [tableOpen, setTableOpen] = useState(true);
  const [handsOn, setHandsOn] = useState(false);
  const [handDetected, setHandDetected] = useState(false);
  const [labels, setLabels] = useState<ClusterLabel[]>([]);
  const [banner, setBanner] = useState<string | null>(null);
  const [atomCount, setAtomCount] = useState(0);

  const actionsRef = useRef<{
    spawnElement: (sym: string, pos?: [number, number, number]) => number;
    loadPreset: (preset: 'video-demo' | 'h2o' | 'co2' | 'ch4' | 'nh3' | 'nacl') => void;
    clearAll: () => void;
  } | null>(null);

  const handPinchesRef = useRef<Array<{ id: string; nx: number; ny: number; pinched: boolean }>>([]);
  const handsOnRef = useRef(false);
  handsOnRef.current = handsOn;
  const isArRef = useRef(isAr);
  isArRef.current = isAr;

  const flashBanner = useCallback((msg: string) => {
    setBanner(msg);
    window.setTimeout(() => setBanner((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  // Optional MediaPipe 2-Hand Pinch Tracker (uses active camera video stream!)
  useEffect(() => {
    if (!handsOn) {
      handPinchesRef.current = [];
      setHandDetected(false);
      return;
    }
    let cancelled = false;
    let rafId = 0;
    let landmarker: { detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: Array<Array<{ x: number; y: number; z: number }>> }; close?: () => void } | null = null;

    (async () => {
      try {
        if (!ar.arOn) await ar.startAR();
        const mp = await import('@mediapipe/tasks-vision');
        const vision = await mp.FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
        );
        if (cancelled) return;
        landmarker = await mp.HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
        let lastT = -1;
        const loop = () => {
          if (cancelled) return;
          rafId = requestAnimationFrame(loop);
          const v = ar.videoRef.current;
          if (!landmarker || !v || v.readyState < 2 || v.currentTime === lastT) return;
          lastT = v.currentTime;
          try {
            const res = landmarker.detectForVideo(v, performance.now());
            const lms = res.landmarks || [];
            setHandDetected(lms.length > 0);
            handPinchesRef.current = lms.map((hand, idx) => {
              const thumb = hand[4];
              const index = hand[8];
              const dist = Math.hypot(thumb.x - index.x, thumb.y - index.y);
              const mx = (thumb.x + index.x) * 0.5;
              const my = (thumb.y + index.y) * 0.5;
              return {
                id: `hand-${idx}`,
                nx: mx * 2 - 1,
                ny: -(my * 2 - 1),
                pinched: dist < 0.068,
              };
            });
          } catch {
            /* ignore single frame */
          }
        };
        rafId = requestAnimationFrame(loop);
      } catch {
        setHandsOn(false);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      handPinchesRef.current = [];
      try { landmarker?.close?.(); } catch { /* ignore */ }
    };
  }, [handsOn, ar.arOn, ar.startAR]);

  // Main Three.js Interactive Molecular Physics + Covalent Bond Engine
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = container.clientWidth || 960;
    const h = container.clientHeight || 640;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, w / h, 0.1, 40);
    camera.position.set(0, 0.2, 3.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    container.replaceChildren(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 1.5));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 5, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x38bdf8, 1.2);
    rim.position.set(-4, -2, 3);
    scene.add(rim);

    const world = new THREE.Group();
    scene.add(world);

    // Subtle spatial floating grid ring (like Astra Specs AR floor reference)
    const refRing = new THREE.Mesh(
      new THREE.RingGeometry(1.45, 1.47, 72),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.14, side: THREE.DoubleSide })
    );
    refRing.rotation.x = -Math.PI / 2;
    refRing.position.y = -1.05;
    scene.add(refRing);

    const sphereGeo = new THREE.SphereGeometry(1, 32, 24);
    const haloGeo = new THREE.SphereGeometry(1.34, 20, 16);
    const ringGeo = new THREE.TorusGeometry(1.42, 0.08, 12, 40);
    const bondGeo = new THREE.CylinderGeometry(0.036, 0.036, 1, 16);

    const atoms: AtomNode[] = [];
    const bonds: BondEdge[] = [];
    let nextId = 1;
    const completedNotified = new Set<string>();

    const bondCountOf = (atomId: number) =>
      bonds.reduce((sum, b) => sum + (b.a === atomId || b.b === atomId ? b.order : 0), 0);

    const hasBond = (a: number, b: number) =>
      bonds.some((ed) => (ed.a === a && ed.b === b) || (ed.a === b && ed.b === a));

    const createBond = (aNode: AtomNode, bNode: AtomNode, order = 1) => {
      if (hasBond(aNode.id, bNode.id)) return;
      const mat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.85,
        roughness: 0.25,
        metalness: 0.15,
        transparent: true,
        opacity: 0.92,
      });
      const mesh = new THREE.Mesh(bondGeo, mat);
      world.add(mesh);
      const restLen = aNode.el.radius + bNode.el.radius + 0.34;
      bonds.push({
        id: `${Math.min(aNode.id, bNode.id)}-${Math.max(aNode.id, bNode.id)}`,
        a: aNode.id,
        b: bNode.id,
        order,
        restLen,
        mesh,
        mat,
      });
      spatialSound.playPinchTap();
    };

    const removeBondAt = (idx: number) => {
      const ed = bonds[idx];
      if (!ed) return;
      world.remove(ed.mesh);
      ed.mat.dispose();
      bonds.splice(idx, 1);
      spatialSound.playPinchTap();
    };

    const spawnElement = (sym: string, pos?: [number, number, number]): number => {
      const el = ELEMENT_MAP.get(sym) || ELEMENTS[0];
      const mat = new THREE.MeshPhysicalMaterial({
        color: el.color,
        emissive: el.emissive,
        emissiveIntensity: 0.32,
        roughness: 0.18,
        metalness: el.category === 'transition' ? 0.65 : 0.08,
        clearcoat: 0.85,
        transparent: true,
        opacity: 0.92,
      });
      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.scale.setScalar(el.radius);

      const haloMat = new THREE.MeshBasicMaterial({
        color: el.color,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      });
      const halo = new THREE.Mesh(haloGeo, haloMat);
      mesh.add(halo);

      // Glowing teal pinch-ring (exact Astra Specs look!)
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x2dd4bf,
        transparent: true,
        opacity: 0.92,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.visible = false;
      mesh.add(ring);

      const p = pos
        ? new THREE.Vector3(pos[0], pos[1], pos[2])
        : new THREE.Vector3((Math.random() - 0.5) * 1.1, 0.35 + (Math.random() - 0.5) * 0.45, (Math.random() - 0.5) * 0.3);
      mesh.position.copy(p);
      world.add(mesh);

      const id = nextId++;
      mesh.userData.atomId = id;
      atoms.push({
        id,
        el,
        pos: p,
        vel: new THREE.Vector3(),
        mesh,
        halo,
        ring,
        grabbedBy: null,
      });
      setAtomCount(atoms.length);
      spatialSound.playPinchTap();
      return id;
    };

    const clearAll = () => {
      for (const b of bonds) {
        world.remove(b.mesh);
        b.mat.dispose();
      }
      bonds.length = 0;
      for (const a of atoms) {
        world.remove(a.mesh);
        (a.mesh.material as THREE.Material).dispose();
        (a.halo.material as THREE.Material).dispose();
        (a.ring.material as THREE.Material).dispose();
      }
      atoms.length = 0;
      completedNotified.clear();
      setAtomCount(0);
    };

    const loadPreset = (preset: 'video-demo' | 'h2o' | 'co2' | 'ch4' | 'nh3' | 'nacl') => {
      clearAll();
      if (preset === 'video-demo') {
        // Exact Video 1 opening: Hydrogen · H2 floating below + Oxygen · O ready above!
        const h1 = spawnElement('H', [-0.34, -0.32, 0.1]);
        const h2 = spawnElement('H', [0.34, -0.32, 0.1]);
        const a1 = atoms.find((a) => a.id === h1)!;
        const a2 = atoms.find((a) => a.id === h2)!;
        createBond(a1, a2);
        spawnElement('O', [0.05, 0.42, 0]);
      } else if (preset === 'h2o') {
        const oId = spawnElement('O', [0, 0.18, 0]);
        const h1 = spawnElement('H', [-0.52, -0.22, 0]);
        const h2 = spawnElement('H', [0.52, -0.22, 0]);
        const o = atoms.find((a) => a.id === oId)!;
        createBond(o, atoms.find((a) => a.id === h1)!);
        createBond(o, atoms.find((a) => a.id === h2)!);
      } else if (preset === 'co2') {
        const cId = spawnElement('C', [0, 0.05, 0]);
        const o1 = spawnElement('O', [-0.74, 0.05, 0]);
        const o2 = spawnElement('O', [0.74, 0.05, 0]);
        const c = atoms.find((a) => a.id === cId)!;
        createBond(c, atoms.find((a) => a.id === o1)!, 2);
        createBond(c, atoms.find((a) => a.id === o2)!, 2);
      } else if (preset === 'ch4') {
        const cId = spawnElement('C', [0, 0.05, 0]);
        const h1 = spawnElement('H', [0, 0.72, 0]);
        const h2 = spawnElement('H', [-0.62, -0.32, 0.34]);
        const h3 = spawnElement('H', [0.62, -0.32, 0.34]);
        const h4 = spawnElement('H', [0, -0.32, -0.64]);
        const c = atoms.find((a) => a.id === cId)!;
        [h1, h2, h3, h4].forEach((hid) => createBond(c, atoms.find((a) => a.id === hid)!));
      } else if (preset === 'nh3') {
        const nId = spawnElement('N', [0, 0.22, 0]);
        const h1 = spawnElement('H', [-0.58, -0.22, 0.28]);
        const h2 = spawnElement('H', [0.58, -0.22, 0.28]);
        const h3 = spawnElement('H', [0, -0.22, -0.58]);
        const n = atoms.find((a) => a.id === nId)!;
        [h1, h2, h3].forEach((hid) => createBond(n, atoms.find((a) => a.id === hid)!));
      } else if (preset === 'nacl') {
        const na = spawnElement('Na', [-0.42, 0.04, 0]);
        const cl = spawnElement('Cl', [0.42, 0.04, 0]);
        createBond(atoms.find((a) => a.id === na)!, atoms.find((a) => a.id === cl)!);
      }
    };

    actionsRef.current = { spawnElement, loadPreset, clearAll };
    loadPreset('video-demo');

    // Pointer drag + multi-touch 2-finger bond breaking!
    const raycaster = new THREE.Raycaster();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const activeDrags = new Map<string, { atom: AtomNode; planeZ: number }>();
    let orbitDrag: { id: number; x: number; y: number } | null = null;
    let worldYaw = 0;
    let worldPitch = 0;

    const hitWorldPoint = (ndcX: number, ndcY: number, zPlane: number, out: THREE.Vector3) => {
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      dragPlane.set(new THREE.Vector3(0, 0, 1), -zPlane);
      raycaster.ray.intersectPlane(dragPlane, out);
      return out;
    };

    const pickAtom = (ndcX: number, ndcY: number): AtomNode | null => {
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      const hits = raycaster.intersectObjects(atoms.map((a) => a.mesh), false);
      if (hits.length > 0) {
        const aid = hits[0].object.userData.atomId as number;
        return atoms.find((a) => a.id === aid) || null;
      }
      // Generous spatial grab radius (like hand pinch in Video 1!)
      const p = new THREE.Vector3();
      let best: AtomNode | null = null;
      let bestD = 0.24;
      for (const a of atoms) {
        p.copy(a.pos).applyMatrix4(world.matrixWorld).project(camera);
        const d = Math.hypot(p.x - ndcX, p.y - ndcY);
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
      return best;
    };

    const onPointerDown = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      const atom = pickAtom(nx, ny);
      renderer.domElement.setPointerCapture(e.pointerId);
      if (atom) {
        const keyId = `ptr-${e.pointerId}`;
        atom.grabbedBy = keyId;
        activeDrags.set(keyId, { atom, planeZ: atom.pos.z });
        spatialSound.playPinchTap();
      } else {
        orbitDrag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const keyId = `ptr-${e.pointerId}`;
      const drag = activeDrags.get(keyId);
      if (drag) {
        const rect = renderer.domElement.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
        const wp = new THREE.Vector3();
        hitWorldPoint(nx, ny, drag.planeZ, wp);
        world.worldToLocal(wp);
        drag.atom.pos.lerp(wp, 0.72);
        drag.atom.vel.set(0, 0, 0);
      } else if (orbitDrag && orbitDrag.id === e.pointerId) {
        const dx = e.clientX - orbitDrag.x;
        const dy = e.clientY - orbitDrag.y;
        orbitDrag.x = e.clientX;
        orbitDrag.y = e.clientY;
        worldYaw += dx * 0.008;
        worldPitch = THREE.MathUtils.clamp(worldPitch + dy * 0.006, -0.9, 0.9);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const keyId = `ptr-${e.pointerId}`;
      const drag = activeDrags.get(keyId);
      if (drag) {
        drag.atom.grabbedBy = null;
        activeDrags.delete(keyId);
      }
      if (orbitDrag && orbitDrag.id === e.pointerId) orbitDrag = null;
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);

    const onResize = () => {
      const rw = container.clientWidth || 960;
      const rh = container.clientHeight || 640;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    const up = new THREE.Vector3(0, 1, 0);
    const diff = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const tmpProj = new THREE.Vector3();
    const handTarget = new THREE.Vector3();
    const clock = new THREE.Clock();
    let lastLabelSync = 0;
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.04, clock.getDelta());
      const elapsed = clock.elapsedTime;

      world.rotation.y += (worldYaw - world.rotation.y) * 0.16;
      world.rotation.x += (worldPitch - world.rotation.x) * 0.16;
      world.updateMatrixWorld(true);

      // 1. Apply 2-Hand MediaPipe Pinch Grabs (exact Video 1 interaction!)
      const activeHandIds = new Set<string>();
      for (const hPinch of handPinchesRef.current) {
        if (!hPinch.pinched) continue;
        activeHandIds.add(hPinch.id);
        let held = atoms.find((a) => a.grabbedBy === hPinch.id) || null;
        if (!held) {
          const picked = pickAtom(hPinch.nx, hPinch.ny);
          if (picked && !picked.grabbedBy) {
            picked.grabbedBy = hPinch.id;
            held = picked;
            spatialSound.playPinchTap();
          }
        }
        if (held) {
          hitWorldPoint(hPinch.nx, hPinch.ny, 0, handTarget);
          world.worldToLocal(handTarget);
          held.pos.lerp(handTarget, 0.55);
          held.vel.set(0, 0, 0);
        }
      }
      for (const a of atoms) {
        if (a.grabbedBy?.startsWith('hand-') && !activeHandIds.has(a.grabbedBy)) {
          a.grabbedBy = null;
        }
      }

      // 2. Covalent Bond Spring Physics + Stretch-to-Break (Orange-Red Glow -> SNAP!)
      for (let i = bonds.length - 1; i >= 0; i--) {
        const b = bonds[i];
        const aNode = atoms.find((a) => a.id === b.a);
        const bNode = atoms.find((a) => a.id === b.b);
        if (!aNode || !bNode) {
          removeBondAt(i);
          continue;
        }
        diff.subVectors(bNode.pos, aNode.pos);
        const dist = diff.length() || 0.001;
        const stretch = (dist - b.restLen) / b.restLen;

        // Break bond if stretched beyond 1.95x rest length (exact Video 1 00:06!)
        if (dist > b.restLen * 1.95) {
          removeBondAt(i);
          flashBanner(isArRef.current ? 'انكسرت الرابطة التساهمية!' : 'Covalent bond broken!');
          continue;
        }

        // Color shifts smoothly from luminous cyan -> fiery orange-red as tension builds!
        const tension = THREE.MathUtils.clamp((stretch - 0.12) / 0.72, 0, 1);
        b.mat.color.setRGB(
          THREE.MathUtils.lerp(0.22, 1.0, tension),
          THREE.MathUtils.lerp(0.74, 0.34, tension),
          THREE.MathUtils.lerp(0.97, 0.08, tension)
        );
        b.mat.emissive.setRGB(
          THREE.MathUtils.lerp(0.02, 0.95, tension),
          THREE.MathUtils.lerp(0.52, 0.22, tension),
          THREE.MathUtils.lerp(0.78, 0.04, tension)
        );

        const force = (dist - b.restLen) * 14.0;
        diff.normalize();
        if (!aNode.grabbedBy) aNode.vel.addScaledVector(diff, force * dt);
        if (!bNode.grabbedBy) bNode.vel.addScaledVector(diff, -force * dt);
      }

      // 3. Valence Angular Repulsion (creates true 104.5° H2O V-angle, 180° CO2, 109.5° CH4!)
      for (const center of atoms) {
        const neighbors = bonds
          .filter((b) => b.a === center.id || b.b === center.id)
          .map((b) => atoms.find((a) => a.id === (b.a === center.id ? b.b : b.a))!)
          .filter(Boolean);
        if (neighbors.length >= 2) {
          for (let i = 0; i < neighbors.length; i++) {
            for (let j = i + 1; j < neighbors.length; j++) {
              const n1 = neighbors[i];
              const n2 = neighbors[j];
              diff.subVectors(n2.pos, n1.pos);
              const d = diff.length() || 0.001;
              // Target inter-ligand distance: 104.5° for O(H2O), 180° for C(CO2), 109.5° for CH4
              const targetAngle = center.el.symbol === 'O' ? 1.82 : neighbors.length === 2 ? Math.PI : 1.91;
              const desiredD = 2 * (center.el.radius + n1.el.radius + 0.34) * Math.sin(targetAngle * 0.5);
              if (d < desiredD) {
                const push = (desiredD - d) * 6.5 * dt;
                diff.normalize();
                if (!n1.grabbedBy) n1.vel.addScaledVector(diff, -push);
                if (!n2.grabbedBy) n2.vel.addScaledVector(diff, push);
              }
            }
          }
        }
      }

      // 4. Magnetic Auto-Bonding when free valences approach each other!
      for (let i = 0; i < atoms.length; i++) {
        for (let j = i + 1; j < atoms.length; j++) {
          const a1 = atoms[i];
          const a2 = atoms[j];
          if (hasBond(a1.id, a2.id)) continue;
          const dist = a1.pos.distanceTo(a2.pos);
          const minSep = a1.el.radius + a2.el.radius + 0.08;
          if (dist < minSep) {
            diff.subVectors(a2.pos, a1.pos).normalize();
            const repel = (minSep - dist) * 18 * dt;
            if (!a1.grabbedBy) a1.vel.addScaledVector(diff, -repel);
            if (!a2.grabbedBy) a2.vel.addScaledVector(diff, repel);
          }
          const free1 = a1.el.valence - bondCountOf(a1.id);
          const free2 = a2.el.valence - bondCountOf(a2.id);
          if (free1 > 0 && free2 > 0 && dist < a1.el.radius + a2.el.radius + 0.48) {
            // Double bond automatically for C=O when valence allows (e.g. CO2)
            const order = (a1.el.symbol === 'C' && a2.el.symbol === 'O') || (a1.el.symbol === 'O' && a2.el.symbol === 'C')
              ? Math.min(2, free1, free2)
              : 1;
            createBond(a1, a2, order);
          }
        }
      }

      // 5. Integrate motion + gentle zero-gravity float + soft bounds
      for (const a of atoms) {
        if (!a.grabbedBy) {
          a.vel.y += Math.sin(elapsed * 1.6 + a.id * 1.9) * 0.04 * dt;
          a.vel.multiplyScalar(0.88);
          a.pos.addScaledVector(a.vel, dt);
          a.pos.x = THREE.MathUtils.clamp(a.pos.x, -1.75, 1.75);
          a.pos.y = THREE.MathUtils.clamp(a.pos.y, -0.95, 1.05);
          a.pos.z = THREE.MathUtils.clamp(a.pos.z, -0.8, 0.8);
        }
        a.mesh.position.copy(a.pos);
        a.ring.visible = Boolean(a.grabbedBy);
        if (a.ring.visible) a.ring.lookAt(camera.position);
      }

      // 6. Position Bond Cylinders
      for (const b of bonds) {
        const aNode = atoms.find((a) => a.id === b.a);
        const bNode = atoms.find((a) => a.id === b.b);
        if (!aNode || !bNode) continue;
        mid.addVectors(aNode.pos, bNode.pos).multiplyScalar(0.5);
        diff.subVectors(bNode.pos, aNode.pos);
        const len = diff.length() || 0.001;
        b.mesh.position.copy(mid);
        b.mesh.scale.set(b.order > 1 ? 1.35 : 1, len, b.order > 1 ? 1.35 : 1);
        b.mesh.quaternion.setFromUnitVectors(up, diff.normalize());
      }

      renderer.render(scene, camera);

      // 7. Connected-Component Molecule Recognition & Screen-Space Floating Labels (12Hz)
      const now = performance.now();
      if (now - lastLabelSync > 85) {
        lastLabelSync = now;
        const visited = new Set<number>();
        const nextLabels: ClusterLabel[] = [];
        const cw = container.clientWidth || 960;
        const ch = container.clientHeight || 640;

        for (const a of atoms) {
          if (visited.has(a.id)) continue;
          const comp: AtomNode[] = [];
          const q = [a];
          visited.add(a.id);
          while (q.length > 0) {
            const cur = q.shift()!;
            comp.push(cur);
            for (const ed of bonds) {
              const otherId = ed.a === cur.id ? ed.b : ed.b === cur.id ? ed.a : null;
              if (otherId && !visited.has(otherId)) {
                const other = atoms.find((x) => x.id === otherId);
                if (other) {
                  visited.add(otherId);
                  q.push(other);
                }
              }
            }
          }

          // Centroid top of cluster
          const top = new THREE.Vector3();
          let maxY = -99;
          for (const c of comp) {
            top.add(c.pos);
            if (c.pos.y + c.el.radius > maxY) maxY = c.pos.y + c.el.radius;
          }
          top.divideScalar(comp.length);
          top.y = maxY + 0.19;
          top.applyMatrix4(world.matrixWorld);
          tmpProj.copy(top).project(camera);

          const sx = (tmpProj.x * 0.5 + 0.5) * cw;
          const sy = (-tmpProj.y * 0.5 + 0.5) * ch;

          if (comp.length === 1) {
            const el = comp[0].el;
            nextLabels.push({
              id: `a-${comp[0].id}`,
              title: `${el.symbol} · ${isArRef.current ? el.nameAr : el.nameEn}`,
              complete: el.valence === 0,
              x: sx,
              y: sy,
            });
          } else {
            const formula = formatFormula(comp);
            const openValences = comp.reduce((acc, n) => acc + Math.max(0, n.el.valence - bondCountOf(n.id)), 0);
            const known = KNOWN_MOLECULES[formula];
            const complete = openValences === 0;
            const clusterKey = `${formula}-${comp.map((c) => c.id).sort().join(',')}`;

            if (complete && known && !completedNotified.has(clusterKey)) {
              completedNotified.add(clusterKey);
              spatialSound.playAlqamiChime();
              flashBanner(
                isArRef.current
                  ? `تم تشكيل ${known.nameAr} · ${known.formula}!`
                  : `Formed ${known.nameEn} · ${known.formula}!`
              );
            }

            nextLabels.push({
              id: clusterKey,
              title: known ? `${isArRef.current ? known.nameAr : known.nameEn} · ${known.formula}` : formula,
              subtitle: !complete ? (isArRef.current ? 'نموذج غير مكتمل' : 'Incomplete neutral model') : undefined,
              badge: complete ? known?.badge : undefined,
              complete,
              x: sx,
              y: sy,
            });
          }
        }
        setLabels(nextLabels);
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      clearAll();
      sphereGeo.dispose();
      haloGeo.dispose();
      ringGeo.dispose();
      bondGeo.dispose();
      renderer.dispose();
    };
  }, [flashBanner]);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full bg-[#070b14] text-white overflow-hidden select-none">
      {/* Layer 0: Real Live AR Camera Backdrop */}
      <ARCameraVideo videoRef={ar.videoRef} arOn={ar.arOn} />

      {/* Layer 1: Live Interactive 3D Molecular Physics Canvas */}
      <div ref={mountRef} className="absolute inset-0 z-10 touch-none" />

      {/* Layer 2: Floating Molecule & Atom Labels (with Water Droplets Badge on H2O!) */}
      <div className="absolute inset-0 z-20 pointer-events-none overflow-hidden">
        {labels.map((lb) => (
          <div
            key={lb.id}
            style={{ left: `${lb.x}px`, top: `${lb.y}px` }}
            className="absolute -translate-x-1/2 -translate-y-full flex flex-col items-center gap-1 transition-all duration-75"
          >
            {lb.badge === 'water' && (
              <div className="w-9 h-9 rounded-full bg-sky-400/20 border border-sky-300/60 backdrop-blur-md flex items-center justify-center shadow-[0_0_24px_rgba(56,189,248,0.55)] animate-bounce">
                <Droplets className="w-4.5 h-4.5 text-sky-300" />
              </div>
            )}
            <div className="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-md border border-white/25 text-[12px] font-bold tracking-wide whitespace-nowrap shadow-lg">
              {lb.title}
            </div>
            {lb.subtitle && (
              <div className="px-2 py-0.5 rounded-full bg-black/45 border border-amber-300/40 text-[10px] font-medium text-amber-200 whitespace-nowrap">
                {lb.subtitle}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Top Glass Bar */}
      <div className="relative z-30 p-3 flex items-center justify-between gap-2 pointer-events-none">
        <div className="px-3.5 py-1.5 alq-glass flex items-center gap-2 pointer-events-auto">
          <Atom className="w-4 h-4 text-sky-300" />
          <span className="text-[12px] font-extrabold">{t('مختبر الكيمياء AR', 'Astra Chemistry AR')}</span>
          <span className="text-[10.5px] opacity-75 font-mono">{atomCount}</span>
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <ARTogglePill arOn={ar.arOn} busy={ar.busy} onClick={() => void ar.toggleAR()} labelOn="AR ON" labelOff={t('كاميرا AR', 'AR Cam')} />
          <button
            onClick={() => setHandsOn((v) => !v)}
            className={`h-8 px-2.5 text-[11px] font-bold flex items-center gap-1 ${handsOn ? 'alq-glass-active' : 'alq-glass-pill'}`}
          >
            <Hand className="w-3.5 h-3.5" />
            <span>{handsOn ? (handDetected ? t('اليد نشطة', 'Hand Live') : t('اليدين', 'Hands')) : t('اليدين', 'Hands')}</span>
          </button>
          <button
            onClick={() => setTableOpen((v) => !v)}
            className={`h-8 px-2.5 text-[11px] font-bold flex items-center gap-1 ${tableOpen ? 'alq-glass-active' : 'alq-glass-pill'}`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>{t('الجدول الدوري', 'Periodic Table')}</span>
          </button>
        </div>
      </div>

      {/* Floating Interactive Periodic Table Panel (Video 1 00:02!) */}
      {tableOpen && (
        <div className="absolute top-14 left-3 z-30 w-[min(92vw,370px)] alq-glass p-3 space-y-2 shadow-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-extrabold tracking-wide">
              {t('الجدول الدوري — اضغط لإضافة ذرة', 'Periodic Table — Tap to Spawn')}
            </span>
            <button onClick={() => setTableOpen(false)} className="w-6 h-6 alq-glass-pill flex items-center justify-center">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {ELEMENTS.map((el) => (
              <button
                key={el.symbol}
                onClick={() => actionsRef.current?.spawnElement(el.symbol)}
                title={isAr ? el.nameAr : el.nameEn}
                className={`h-11 rounded-lg border ${CAT_TILE_COLORS[el.category]} hover:scale-105 active:scale-95 transition flex flex-col items-center justify-center leading-none`}
              >
                <span className="text-[8px] opacity-75">{el.num}</span>
                <span className="text-[12.5px] font-extrabold">{el.symbol}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Reaction Toast Banner */}
      {banner && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-40 px-4 py-1.5 alq-glass-active text-[12px] font-extrabold flex items-center gap-1.5 shadow-xl">
          <Sparkles className="w-3.5 h-3.5" />
          <span>{banner}</span>
        </div>
      )}

      {/* Bottom Compact Pure-Glass Action Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 max-w-[96vw] alq-glass p-1.5 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        <button
          onClick={() => actionsRef.current?.loadPreset('video-demo')}
          className="h-9 px-3 alq-glass-active text-[11px] font-extrabold whitespace-nowrap flex items-center gap-1"
        >
          <Droplets className="w-3.5 h-3.5" />
          <span>H₂ + O → H₂O</span>
        </button>
        <button
          onClick={() => actionsRef.current?.spawnElement('H')}
          className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap flex items-center gap-0.5"
        >
          <Plus className="w-3 h-3" /> H
        </button>
        <button
          onClick={() => actionsRef.current?.spawnElement('O')}
          className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap flex items-center gap-0.5"
        >
          <Plus className="w-3 h-3" /> O
        </button>
        <button
          onClick={() => actionsRef.current?.spawnElement('C')}
          className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap flex items-center gap-0.5"
        >
          <Plus className="w-3 h-3" /> C
        </button>
        <button onClick={() => actionsRef.current?.loadPreset('co2')} className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap">
          CO₂
        </button>
        <button onClick={() => actionsRef.current?.loadPreset('ch4')} className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap">
          CH₄
        </button>
        <button onClick={() => actionsRef.current?.loadPreset('nh3')} className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap">
          NH₃
        </button>
        <button onClick={() => actionsRef.current?.loadPreset('nacl')} className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap">
          NaCl
        </button>
        <button
          onClick={() => actionsRef.current?.clearAll()}
          className="h-9 w-9 alq-glass-pill flex items-center justify-center shrink-0"
          aria-label="Clear"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => actionsRef.current?.loadPreset('video-demo')}
          className="h-9 w-9 alq-glass-pill flex items-center justify-center shrink-0"
          aria-label="Reset"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

export default ChemistryARLab;
