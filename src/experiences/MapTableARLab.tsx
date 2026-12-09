import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  Map as MapIcon,
  Building2,
  Star,
  RotateCcw,
  Navigation,
  Search,
  Scissors,
  Layers,
  X,
  Volume2,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { IRAQ_MONUMENTS, IraqMonument, MUSEUM_FLOORPLAN, MuseumRoom } from '../data/iraqMonuments';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { ARCameraVideo, ARTogglePill, useLiveARCamera } from './suite/LiveARBackdrop';

type MapKind = 'iraq' | 'museum';

interface TableItem {
  id: string;
  kind: 'monument' | 'room' | 'artifact';
  title: string;
  subtitle: string;
  rows: string[];
  unesco?: boolean;
  sensory?: string[];
  monument?: IraqMonument;
  room?: MuseumRoom;
  artifact?: AlqamiArtifact;
  worldNode?: THREE.Object3D;
}

const IRAQ_LAT_MIN = 28.8;
const IRAQ_LAT_MAX = 37.7;
const IRAQ_LON_MIN = 38.45;
const IRAQ_LON_MAX = 49.05;

function latLonToTableXZ(lat: number, lon: number, side: number): [number, number] {
  const u = (lon - IRAQ_LON_MIN) / (IRAQ_LON_MAX - IRAQ_LON_MIN);
  const v = (IRAQ_LAT_MAX - lat) / (IRAQ_LAT_MAX - IRAQ_LAT_MIN);
  return [(u - 0.5) * side, (v - 0.5) * side];
}

function makeIraqSatelliteTexture(isAr: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d')!;

  // Rich dark-satellite Earth relief base
  const bg = ctx.createLinearGradient(0, 0, 1024, 1024);
  bg.addColorStop(0, '#1c2620');
  bg.addColorStop(0.35, '#2b2820');
  bg.addColorStop(0.7, '#342c20');
  bg.addColorStop(1, '#1d2729');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle lat/lon coordinate graticule
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 10; i++) {
    const p = (i / 10) * 1024;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, 1024); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(1024, p); ctx.stroke();
  }

  const toXY = (lat: number, lon: number): [number, number] => [
    ((lon - IRAQ_LON_MIN) / (IRAQ_LON_MAX - IRAQ_LON_MIN)) * 1024,
    ((IRAQ_LAT_MAX - lat) / (IRAQ_LAT_MAX - IRAQ_LAT_MIN)) * 1024,
  ];

  // Iraq authentic geographic polygon
  const border: Array<[number, number]> = [
    [37.35, 42.36], [37.15, 44.78], [35.85, 46.15], [34.35, 45.45],
    [33.15, 46.15], [31.0, 47.9], [29.95, 48.55], [29.1, 46.55],
    [29.1, 44.7], [30.05, 42.2], [32.2, 39.2], [33.38, 38.8],
    [34.35, 40.98], [36.0, 41.2], [37.08, 42.35],
  ];
  ctx.beginPath();
  border.forEach(([lat, lon], idx) => {
    const [x, y] = toXY(lat, lon);
    if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.closePath();
  const fill = ctx.createRadialGradient(540, 500, 40, 512, 512, 490);
  fill.addColorStop(0, 'rgba(138, 118, 86, 0.56)');
  fill.addColorStop(0.55, 'rgba(98, 86, 63, 0.44)');
  fill.addColorStop(1, 'rgba(62, 74, 58, 0.42)');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(242, 206, 126, 0.72)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Zagros northern mountains subtle contour glow
  const zagros = ctx.createRadialGradient(610, 175, 10, 610, 175, 220);
  zagros.addColorStop(0, 'rgba(120, 148, 112, 0.35)');
  zagros.addColorStop(1, 'rgba(120, 148, 112, 0)');
  ctx.fillStyle = zagros;
  ctx.fillRect(0, 0, 1024, 420);

  // Tigris River (دجلة)
  const tigris: Array<[number, number]> = [
    [37.1, 42.36], [36.34, 43.13], [35.46, 43.26], [34.2, 43.88],
    [33.31, 44.36], [32.5, 45.82], [31.83, 47.15], [31.0, 47.44], [29.95, 48.45],
  ];
  // Euphrates River (الفرات)
  const euphrates: Array<[number, number]> = [
    [34.45, 40.95], [34.12, 42.37], [33.42, 43.3], [32.54, 44.42],
    [32.02, 44.35], [31.32, 45.29], [31.05, 46.26], [31.0, 47.44],
  ];

  const drawRiver = (pts: Array<[number, number]>) => {
    ctx.beginPath();
    pts.forEach(([lat, lon], idx) => {
      const [x, y] = toXY(lat, lon);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
    ctx.lineWidth = 10;
    ctx.stroke();
  };
  drawRiver(tigris);
  drawRiver(euphrates);

  // Southern Marshes emerald shimmer
  const [mx, my] = toXY(31.1, 47.0);
  const marsh = ctx.createRadialGradient(mx, my, 4, mx, my, 58);
  marsh.addColorStop(0, 'rgba(34, 197, 94, 0.35)');
  marsh.addColorStop(1, 'rgba(34, 197, 94, 0)');
  ctx.fillStyle = marsh;
  ctx.beginPath(); ctx.arc(mx, my, 58, 0, Math.PI * 2); ctx.fill();

  // Key Iraqi cities labels
  const cities: Array<[number, number, string, string]> = [
    [33.31, 44.36, 'بغداد', 'Baghdad'],
    [32.61, 44.03, 'كربلاء', 'Karbala'],
    [32.0,  44.33, 'النجف', 'Najaf'],
    [36.34, 43.13, 'الموصل', 'Mosul'],
    [36.19, 44.01, 'أربيل', 'Erbil'],
    [34.2,  43.88, 'سامراء', 'Samarra'],
    [32.54, 44.42, 'بابل', 'Babylon'],
    [30.51, 47.81, 'البصرة', 'Basra'],
    [31.05, 46.26, 'ذي قار · أور', 'Ur'],
  ];
  ctx.font = 'bold 20px "IBM Plex Sans Arabic", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const [lat, lon, arName, enName] of cities) {
    const [cx, cy] = toXY(lat, lon);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillText(isAr ? arName : enName, cx + 1, cy + 25);
    ctx.fillStyle = 'rgba(255,248,225,0.82)';
    ctx.fillText(isAr ? arName : enName, cx, cy + 24);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeRoomBadgeTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 384;
  c.height = 84;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(10, 14, 24, 0.82)';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, c.width - 4, c.height - 4);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px "IBM Plex Sans Arabic", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.slice(0, 26), c.width / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildMonumentMiniature(m: IraqMonument, goldMat: THREE.Material, stoneMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const h = Math.min(0.11, Math.max(0.032, 0.03 + 0.045 * Math.log10(Math.max(m.height || 12, 2))));
  const name = (m.nameEn + ' ' + m.nameAr).toLowerCase();
  const mat = m.isWorldHeritage ? goldMat : stoneMat;

  if (name.includes('ziggurat') || name.includes('زقورة') || name.includes('ur') || name.includes('أور') || name.includes('عقرقوف')) {
    // Stepped Mesopotamian Ziggurat miniature
    for (let i = 0; i < 3; i++) {
      const s = 0.044 - i * 0.011;
      const tier = new THREE.Mesh(new THREE.BoxGeometry(s, h * 0.34, s), mat);
      tier.position.y = (i + 0.5) * h * 0.32;
      g.add(tier);
    }
  } else if (name.includes('minaret') || name.includes('ملوية') || name.includes('samarra') || name.includes('سامراء') || name.includes('منارة')) {
    // Iconic Spiral Minaret spire
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.022, h * 1.15, 16), mat);
    cone.position.y = h * 0.58;
    g.add(cone);
  } else if (name.includes('shrine') || name.includes('mosque') || name.includes('مرقد') || name.includes('جامع') || name.includes('ضريح') || name.includes('كربلاء') || name.includes('نجف')) {
    // Golden Shrine Dome + Base
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.036, h * 0.48, 0.036), stoneMat);
    base.position.y = h * 0.24;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.019, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), goldMat);
    dome.position.y = h * 0.52;
    g.add(base, dome);
  } else if (name.includes('taq') || name.includes('arch') || name.includes('gate') || name.includes('طاق') || name.includes('بوابة')) {
    // Arch / Gate miniature
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.007, 10, 18, Math.PI), mat);
    arch.position.y = h * 0.45;
    const pL = new THREE.Mesh(new THREE.BoxGeometry(0.012, h * 0.5, 0.016), mat);
    pL.position.set(-0.02, h * 0.25, 0);
    const pR = pL.clone();
    pR.position.x = 0.02;
    g.add(arch, pL, pR);
  } else {
    // Architectural column / citadel miniature
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.02, h, 8), mat);
    body.position.y = h * 0.5;
    g.add(body);
  }
  return g;
}

function roomColorHex(kind: string): number {
  switch (kind) {
    case 'gallery': return 0xebe6dc;
    case 'prayer':
    case 'ablution': return 0x59b373;
    case 'exit':
    case 'entrance': return 0xf29940;
    case 'wc': return 0x598ce6;
    default: return 0x7b818c;
  }
}

export const MapTableARLab: React.FC<{
  lang: 'ar' | 'en';
  onInspectInSliceAR?: (artifactId: string) => void;
}> = ({ lang, onInspectInSliceAR }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const ar = useLiveARCamera(true, 'environment');
  const mountRef = useRef<HTMLDivElement | null>(null);

  const [kind, setKind] = useState<MapKind>('iraq');
  const [floorIdx, setFloorIdx] = useState(0);
  const [roomFilter, setRoomFilter] = useState<string | null>(null);
  const [unescoOnly, setUnescoOnly] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [placed, setPlaced] = useState(true);
  const [focus, setFocus] = useState<TableItem | null>(null);
  const [wayfindingTarget, setWayfindingTarget] = useState<MuseumRoom | null>(null);

  const todayMonument = useMemo(() => {
    const day = new Date().getDate();
    return IRAQ_MONUMENTS[day % IRAQ_MONUMENTS.length];
  }, []);

  const filteredMonuments = useMemo(() => {
    const q = query.trim().toLowerCase();
    return IRAQ_MONUMENTS.filter((m) => {
      if (unescoOnly && !m.isWorldHeritage) return false;
      if (!q) return true;
      return m.nameAr.includes(query.trim()) || m.nameEn.toLowerCase().includes(q);
    });
  }, [unescoOnly, query]);

  const activeFloor = MUSEUM_FLOORPLAN[Math.min(floorIdx, MUSEUM_FLOORPLAN.length - 1)];

  const tableCtrlRef = useRef<{
    unfold: () => void;
    focusItemById: (id: string) => void;
  } | null>(null);

  const stateRef = useRef({ placed, arActive: ar.arOn });
  stateRef.current = { placed, arActive: ar.arOn };

  // Speak short summary if visitor clicks audio
  const speakFocus = useCallback(() => {
    if (!focus) return;
    try {
      window.speechSynthesis?.cancel();
      const utt = new SpeechSynthesisUtterance(`${focus.title}. ${focus.subtitle}`.slice(0, 320));
      utt.lang = isAr ? 'ar-IQ' : 'en-US';
      window.speechSynthesis?.speak(utt);
    } catch { /* ignore */ }
  }, [focus, isAr]);

  // Main Three.js 3D AR Tabletop Map Engine (exact MapTableView.swift!)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = container.clientWidth || 960;
    const h = container.clientHeight || 640;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, w / h, 0.05, 30);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.replaceChildren(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfffaf0, 0x1e293b, 1.65));
    const dir = new THREE.DirectionalLight(0xfff6e5, 2.2);
    dir.position.set(2.5, 4.5, 2.8);
    scene.add(dir);
    const rim = new THREE.DirectionalLight(0x7dd3fc, 0.9);
    rim.position.set(-2.5, 2.2, -2.5);
    scene.add(rim);

    const tableRoot = new THREE.Group();
    scene.add(tableRoot);

    const slabMat = new THREE.MeshStandardMaterial({ color: 0x13151b, roughness: 0.4, metalness: 0.25 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xebb955, metalness: 0.85, roughness: 0.25 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xd9cbb8, roughness: 0.55, metalness: 0.1 });
    const markerMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92 });
    const unescoMarkerMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.95 });
    const highlightRingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });

    const disposables: Array<{ dispose: () => void }> = [
      slabMat, goldMat, stoneMat, markerMat, unescoMarkerMat, highlightRingMat,
    ];

    const highlightRing = new THREE.Mesh(new THREE.RingGeometry(0.026, 0.036, 28), highlightRingMat);
    highlightRing.rotation.x = -Math.PI / 2;
    highlightRing.visible = false;
    tableRoot.add(highlightRing);

    const tableItems: TableItem[] = [];
    const pickTargets: THREE.Object3D[] = [];
    const loadedGlbs: THREE.Object3D[] = [];
    let disposed = false;

    const SIDE = 1.1; // Exact MapTableModel.size = 1.1m!

    if (kind === 'iraq') {
      const slabGeo = new THREE.BoxGeometry(SIDE + 0.04, 0.018, SIDE + 0.04);
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.y = 0.009;
      tableRoot.add(slab);

      const mapTex = makeIraqSatelliteTexture(isAr);
      const surfaceGeo = new THREE.PlaneGeometry(SIDE, SIDE);
      const surfaceMat = new THREE.MeshBasicMaterial({ map: mapTex });
      const surface = new THREE.Mesh(surfaceGeo, surfaceMat);
      surface.rotation.x = -Math.PI / 2;
      surface.position.y = 0.019;
      tableRoot.add(surface);
      disposables.push(slabGeo, mapTex, surfaceGeo, surfaceMat);

      const placedSpots: Array<[number, number]> = [];
      for (const m of filteredMonuments) {
        const [x, z] = latLonToTableXZ(m.latitude, m.longitude, SIDE);
        if (Math.abs(x) > SIDE * 0.49 || Math.abs(z) > SIDE * 0.49) continue;

        const node = new THREE.Group();
        node.position.set(x, 0.02, z);
        tableRoot.add(node);

        const dotGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.004, 14);
        const dot = new THREE.Mesh(dotGeo, m.isWorldHeritage ? unescoMarkerMat : markerMat);
        dot.userData.itemId = `monument:${m.id}`;
        node.add(dot);
        disposables.push(dotGeo);
        pickTargets.push(dot);

        // One sculpted 3D miniature per neighborhood (exact MapTableView.swift spacing rule!)
        const crowded = placedSpots.some(([px, pz]) => Math.hypot(px - x, pz - z) < 0.068);
        if (!crowded) {
          placedSpots.push([x, z]);
          const mini = buildMonumentMiniature(m, goldMat, stoneMat);
          mini.traverse((o) => { o.userData.itemId = `monument:${m.id}`; });
          node.add(mini);
          pickTargets.push(mini);
        }

        const rows: string[] = [];
        if (m.height) rows.push(`${isAr ? 'الارتفاع' : 'Height'}: ${Math.round(m.height)} ${isAr ? 'م' : 'm'}`);
        if (m.isWorldHeritage) rows.push(isAr ? 'موقع تراث عالمي (يونسكو)' : 'UNESCO World Heritage');

        tableItems.push({
          id: `monument:${m.id}`,
          kind: 'monument',
          title: isAr ? m.nameAr : m.nameEn,
          subtitle: (isAr ? m.summaryAr : m.summaryEn) || '',
          rows,
          unesco: m.isWorldHeritage,
          monument: m,
          worldNode: node,
        });
      }
      setFocus(tableItems[0] || null);
    } else {
      // Exact MapTableView.swift Museum 3D Dollhouse Floor Plan!
      const floor = activeFloor;
      const scale = SIDE / Math.max(floor.width, floor.height);
      const mapW = floor.width * scale;
      const mapD = floor.height * scale;

      const slabGeo = new THREE.BoxGeometry(mapW + 0.04, 0.018, mapD + 0.04);
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.y = 0.009;
      tableRoot.add(slab);
      disposables.push(slabGeo);

      const loader = new GLTFLoader();
      loader.setDRACOLoader(getDracoLoader());
      loader.setMeshoptDecoder(MeshoptDecoder);

      for (const room of floor.rooms) {
        const matchesFilter =
          !roomFilter ||
          (roomFilter === 'prayer' && (room.kind === 'prayer' || room.kind === 'ablution')) ||
          (roomFilter === 'exit' && (room.kind === 'exit' || room.kind === 'entrance')) ||
          room.kind === roomFilter;

        const rw = Math.max(0.01, room.w * scale - 0.006);
        const rd = Math.max(0.01, room.h * scale - 0.006);
        const cx = (room.x + room.w / 2) * scale - mapW / 2;
        const cz = (room.y + room.h / 2) * scale - mapD / 2;
        const tall = room.kind === 'gallery' ? 0.022 : 0.012;

        const tileMat = new THREE.MeshStandardMaterial({
          color: roomColorHex(room.kind),
          roughness: 0.65,
          transparent: !matchesFilter,
          opacity: matchesFilter ? 1.0 : 0.22,
        });
        const tileGeo = new THREE.BoxGeometry(rw, tall, rd);
        const tile = new THREE.Mesh(tileGeo, tileMat);
        tile.position.set(cx, 0.019 + tall / 2, cz);
        tile.userData.itemId = `room:${room.id}`;
        tableRoot.add(tile);
        pickTargets.push(tile);
        disposables.push(tileGeo, tileMat);

        const held = room.prefixes
          ? ALQAMI_ARTIFACTS.filter((a) => room.prefixes!.some((pre) => a.id.startsWith(pre)))
          : [];

        // Floating room badge
        const badgeTex = makeRoomBadgeTexture(isAr ? room.name.ar : room.name.en);
        const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, transparent: true, opacity: matchesFilter ? 0.92 : 0.3 });
        const badge = new THREE.Sprite(badgeMat);
        badge.position.set(cx, 0.019 + tall + (held.length ? 0.09 : 0.035), cz);
        badge.scale.set(0.16, 0.036, 1);
        tableRoot.add(badge);
        disposables.push(badgeTex, badgeMat);

        const roomNode = new THREE.Group();
        roomNode.position.set(cx, 0.019 + tall, cz);
        tableRoot.add(roomNode);

        tableItems.push({
          id: `room:${room.id}`,
          kind: 'room',
          title: isAr ? room.name.ar : room.name.en,
          subtitle: held.length
            ? `${held.length} ${isAr ? 'قطعة أثرية في هذه القاعة' : 'artifacts in this gallery'}`
            : isAr ? 'مرفق للزوار داخل المتحف' : 'Museum visitor facility',
          rows: held.slice(0, 3).map((a) => `· ${isAr ? a.title.ar : a.title.en}`),
          sensory: room.sensory,
          room,
          worldNode: roomNode,
        });

        // Stand up to 2 real 3D GLB museum miniatures right inside each gallery!
        const shown = held.filter((a) => a.model?.glb && !a.model.flat).slice(0, 2);
        shown.forEach((artifact, idx) => {
          const offset = (idx - (shown.length - 1) / 2) * Math.min(rw * 0.35, 0.08);
          const artNode = new THREE.Group();
          artNode.position.set(cx + offset, 0.019 + tall, cz);
          tableRoot.add(artNode);

          const itemId = `artifact:${artifact.id}`;
          tableItems.push({
            id: itemId,
            kind: 'artifact',
            title: isAr ? artifact.title.ar : artifact.title.en,
            subtitle: `${isAr ? room.name.ar : room.name.en} · ${isAr ? artifact.period?.ar || '' : artifact.period?.en || ''}`,
            rows: [isAr ? (artifact.period?.ar || '') : (artifact.period?.en || '')].filter(Boolean),
            artifact,
            room,
            worldNode: artNode,
          });

          const glbUrl = artifact.model!.glb!.includes('/models/alkafeel/')
            ? artifact.model!.glb!.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
            : artifact.model!.glb!;

          loader.load(assetUrl(glbUrl), (gltf) => {
            if (disposed) {
              disposeObject(gltf.scene);
              return;
            }
            downscaleTextures(gltf.scene, 256);
            const box = new THREE.Box3().setFromObject(gltf.scene);
            const sz = box.getSize(new THREE.Vector3());
            const ctr = box.getCenter(new THREE.Vector3());
            const fit = Math.min(0.068, Math.min(rw, rd) * 0.42) / (Math.max(sz.x, sz.y, sz.z) || 1);
            gltf.scene.scale.setScalar(fit);
            gltf.scene.position.set(-ctr.x * fit, -box.min.y * fit, -ctr.z * fit);
            gltf.scene.traverse((o) => { o.userData.itemId = itemId; });
            artNode.add(gltf.scene);
            pickTargets.push(gltf.scene);
            loadedGlbs.push(gltf.scene);
          });
        });
      }
      setFocus(tableItems[0] || null);
    }

    // Unfold animation & orbit controls
    let unfoldT = 0;
    let orbitYaw = 0.25;
    let orbitPitch = 0.72;
    let orbitDist = 1.48;
    const focusTarget = new THREE.Vector3(0, 0.03, 0);

    const unfold = () => {
      unfoldT = 0;
      ar.recenterGyro();
      setPlaced(true);
      spatialSound.playAlqamiChime();
    };

    const focusItemById = (id: string) => {
      const found = tableItems.find((i) => i.id === id);
      if (found) {
        setFocus(found);
        spatialSound.playPinchTap();
      }
    };

    tableCtrlRef.current = { unfold, focusItemById };

    // Pointer orbit, zoom & tap-to-inspect
    const raycaster = new THREE.Raycaster();
    let drag: { id: number; x: number; y: number; moved: number } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      renderer.domElement.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.moved += Math.hypot(dx, dy);
      orbitYaw -= dx * 0.008;
      orbitPitch = THREE.MathUtils.clamp(orbitPitch + dy * 0.006, 0.28, 1.38);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const wasTap = drag.moved < 10;
      drag = null;
      if (!wasTap) return;

      const rect = renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      raycaster.setFromCamera(new THREE.Vector2(nx, ny), camera);
      const hits = raycaster.intersectObjects(pickTargets, true);
      const hitId = hits.find((h) => h.object.userData?.itemId)?.object.userData.itemId as string | undefined;
      if (hitId) focusItemById(hitId);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbitDist = THREE.MathUtils.clamp(orbitDist + e.deltaY * 0.0016, 0.62, 2.45);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => {
      const rw = container.clientWidth || 960;
      const rh = container.clientHeight || 640;
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    };
    window.addEventListener('resize', onResize);

    const clock = new THREE.Clock();
    const tmpV = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const yawQuat = new THREE.Quaternion();
    let lastReticleCheck = 0;
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const st = stateRef.current;

      tableRoot.visible = st.placed;
      if (st.placed && unfoldT < 1) {
        unfoldT = Math.min(1, unfoldT + dt * 2.2);
        const ease = 1 - Math.pow(1 - unfoldT, 3);
        const s = Math.max(0.05, ease);
        tableRoot.scale.set(s, 1, s);
      }

      const g = ar.gyroRef.current;
      if (st.arActive && g.active) {
        // TRUE World-Locked Tabletop Quaternion AR: map sits on your real table in front of you while your phone looks across it!
        tableRoot.position.set(0, -0.58, -1.18);
        tableRoot.rotation.y = orbitYaw * 0.6;
        camera.position.set(0, 0.12, (orbitDist - 1.48) * 0.45);
        yawQuat.setFromAxisAngle(yAxis, 0);
        camera.quaternion.copy(yawQuat).multiply(g.quat);
      } else {
        tableRoot.position.set(0, 0, 0);
        tableRoot.rotation.y = 0;
        const yaw = orbitYaw;
        const pitch = THREE.MathUtils.clamp(orbitPitch, 0.26, 1.42);
        camera.position.set(
          Math.sin(yaw) * Math.cos(pitch) * orbitDist,
          Math.sin(pitch) * orbitDist,
          Math.cos(yaw) * Math.cos(pitch) * orbitDist
        );
        camera.lookAt(focusTarget);
      }
      camera.updateMatrixWorld(true);

      // Center aim reticle live proximity highlight (exact MapTableView.swift track() behavior!)
      const now = performance.now();
      if (st.placed && now - lastReticleCheck > 220 && tableItems.length > 0) {
        lastReticleCheck = now;
        let closest: TableItem | null = null;
        let bestD = 0.085;
        for (const it of tableItems) {
          if (!it.worldNode) continue;
          it.worldNode.getWorldPosition(tmpV).project(camera);
          const d = Math.hypot(tmpV.x, tmpV.y);
          if (d < bestD) {
            bestD = d;
            closest = it;
          }
        }
        if (closest) {
          setFocus((cur) => (cur?.id === closest!.id ? cur : closest));
          highlightRing.position.copy(closest.worldNode!.position);
          highlightRing.position.y += 0.004;
          highlightRing.visible = true;
        }
      }

      renderer.render(scene, camera);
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
      loadedGlbs.forEach((g) => disposeObject(g));
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    };
  }, [kind, activeFloor, filteredMonuments, roomFilter, isAr]);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className={`relative w-full h-full ${ar.arOn ? 'bg-black' : 'bg-[#070a10]'} text-white overflow-hidden select-none`}>
      {/* Layer 0: Live Real AR Camera */}
      <ARCameraVideo videoRef={ar.videoRef} arOn={ar.arOn} mirror={ar.facing === 'user'} />

      {/* Layer 1: 3D Tabletop Map Canvas */}
      <div ref={mountRef} className="absolute inset-0 z-10 touch-none" />

      {/* Center Aim Reticle + 1-Tap AR Camera & iOS Motion Activation */}
      <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3">
        {placed ? (
          <div
            className={`rounded-full border transition-all duration-150 ${
              focus ? 'w-11 h-11 border-2 border-white shadow-[0_0_16px_rgba(255,255,255,0.45)]' : 'w-8 h-8 border-white/50'
            }`}
          />
        ) : (
          <div className="text-3xl font-light text-white drop-shadow">+</div>
        )}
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

      {/* Top Glass Header + Iraq / Museum Segmented Picker (Exact MapTableView.swift!) */}
      <div className="relative z-30 p-3 flex flex-col gap-2 pointer-events-none">
        <div className="flex items-start justify-between gap-2">
          <div className="alq-glass px-3.5 py-2 max-w-[65%] pointer-events-auto">
            <div className="flex items-center gap-2">
              <MapIcon className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="text-[13px] font-extrabold">{t('الخريطة على الطاولة', 'The Map on the Table')}</span>
            </div>
            <div className="text-[10.5px] opacity-80 mt-0.5">
              {placed
                ? t('وجّه الدائرة أو اضغط على أي معلم أو قاعة · اسحب للتدوير والتقريب', 'Aim circle or tap any monument/gallery · Drag to orbit & zoom')
                : t('وجّه الصليب نحو الطاولة واضغط لوضع الخريطة', 'Aim at a table or floor and tap Place')}
            </div>
          </div>

          <div className="flex items-center gap-1.5 pointer-events-auto">
            <ARTogglePill arOn={ar.arOn} busy={ar.busy} onClick={() => void ar.toggleAR()} labelOn="AR ON" labelOff={t('تفعيل AR', 'Start AR')} />
            {ar.arOn && (
              <button onClick={() => void ar.flipCamera()} className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold">
                {ar.facing === 'environment' ? t('أمامية', 'Front') : t('خلفية', 'Rear')}
              </button>
            )}
            <button
              onClick={() => setSearchOpen((v) => !v)}
              className={`h-8 w-8 flex items-center justify-center ${searchOpen ? 'alq-glass-active' : 'alq-glass-pill'}`}
              aria-label="Search"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Segmented Iraq vs Museum Switcher + Floor/UNESCO Filters */}
        <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
          <div className="alq-glass p-1 flex items-center gap-1">
            <button
              onClick={() => { setKind('iraq'); setWayfindingTarget(null); spatialSound.playPinchTap(); }}
              className={`h-8 px-3 text-[11.5px] font-bold flex items-center gap-1 ${kind === 'iraq' ? 'alq-glass-active' : 'alq-glass-pill'}`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>{t('العراق (48 معلم)', 'Iraq (48 Sites)')}</span>
            </button>
            <button
              onClick={() => { setKind('museum'); spatialSound.playPinchTap(); }}
              className={`h-8 px-3 text-[11.5px] font-bold flex items-center gap-1 ${kind === 'museum' ? 'alq-glass-active' : 'alq-glass-pill'}`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>{t('المتحف 3D', 'Museum 3D')}</span>
            </button>
          </div>

          {kind === 'iraq' ? (
            <>
              <button
                onClick={() => setUnescoOnly((v) => !v)}
                className={`h-8 px-2.5 text-[11px] font-bold flex items-center gap-1 ${unescoOnly ? 'alq-glass-active' : 'alq-glass-pill'}`}
              >
                <Star className="w-3.5 h-3.5 text-amber-300" />
                <span>{t('يونسكو', 'UNESCO')}</span>
              </button>
              <button
                onClick={() => tableCtrlRef.current?.focusItemById(`monument:${todayMonument.id}`)}
                className="h-8 px-2.5 alq-glass-pill text-[11px] font-bold flex items-center gap-1"
              >
                <span className="opacity-70">{t('معلم اليوم:', 'Today:')}</span>
                <span className="text-amber-200">{isAr ? todayMonument.nameAr : todayMonument.nameEn}</span>
              </button>
            </>
          ) : (
            <>
              {MUSEUM_FLOORPLAN.map((fl, idx) => (
                <button
                  key={fl.id}
                  onClick={() => setFloorIdx(idx)}
                  className={`h-8 px-2.5 text-[11px] font-bold flex items-center gap-1 ${floorIdx === idx ? 'alq-glass-active' : 'alq-glass-pill'}`}
                >
                  <Layers className="w-3 h-3" />
                  <span>{isAr ? fl.name.ar : fl.name.en}</span>
                </button>
              ))}
              {([
                [null, t('الكل', 'All')],
                ['gallery', t('القاعات', 'Galleries')],
                ['prayer', t('الصلاة', 'Prayer')],
                ['wc', t('دورات المياه', 'WC')],
                ['exit', t('المخارج', 'Exits')],
              ] as Array<[string | null, string]>).map(([fid, label]) => (
                <button
                  key={label}
                  onClick={() => setRoomFilter(fid)}
                  className={`h-8 px-2.5 text-[10.5px] font-bold ${roomFilter === fid ? 'alq-glass-active' : 'alq-glass-pill'}`}
                >
                  {label}
                </button>
              ))}
            </>
          )}
        </div>

        {/* Optional Quick Search Bar */}
        {searchOpen && (
          <div className="w-full max-w-sm alq-glass px-3 py-1.5 flex items-center gap-2 pointer-events-auto">
            <Search className="w-3.5 h-3.5 opacity-70" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('ابحث عن معلم عراقي أو قاعة…', 'Search Iraq monument or gallery…')}
              className="flex-1 bg-transparent text-[12px] outline-none placeholder:text-white/50"
            />
            {query && (
              <button onClick={() => setQuery('')}>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Live AR Wayfinding Overlay Banner (Exact FloorPlanView -> WayfindingARView!) */}
      {wayfindingTarget && (
        <div className="absolute top-32 left-1/2 -translate-x-1/2 z-30 alq-glass-active px-4 py-2 flex items-center gap-3 shadow-2xl">
          <Navigation
            className="w-5 h-5 text-amber-300 transition-transform"
            style={{ transform: `rotate(${Math.round(THREE.MathUtils.radToDeg(-ar.gyroRef.current.yaw))}deg)` }}
          />
          <div>
            <div className="text-[12px] font-extrabold">
              {t('التوجيه بالواقع المعزز نحو', 'AR Wayfinding to')}: {isAr ? wayfindingTarget.name.ar : wayfindingTarget.name.en}
            </div>
            <div className="text-[10.5px] opacity-80">
              {Math.max(4, Math.round(Math.hypot(wayfindingTarget.x - 26, wayfindingTarget.y - 34)))} {t('متر من المدخل', 'm from entrance')}
            </div>
          </div>
          <button onClick={() => setWayfindingTarget(null)} className="w-7 h-7 alq-glass-pill flex items-center justify-center">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bottom Glass Record Card + Place/Replace Controls (Exact MapTableView.swift!) */}
      <div className="absolute bottom-3 left-3 right-3 z-30 flex flex-col items-center gap-2 pointer-events-none">
        {placed && focus && (
          <div className="w-full max-w-xl alq-glass p-3 space-y-2 pointer-events-auto">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {focus.unesco && <Star className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
                  <span className="text-[13.5px] font-extrabold truncate">{focus.title}</span>
                </div>
                {focus.subtitle && <div className="text-[11px] opacity-80 line-clamp-2 mt-0.5">{focus.subtitle}</div>}
              </div>
              <button onClick={speakFocus} className="h-8 w-8 alq-glass-pill flex items-center justify-center shrink-0">
                <Volume2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {(focus.rows.length > 0 || (focus.sensory && focus.sensory.length > 0)) && (
              <div className="flex flex-wrap gap-1.5">
                {focus.rows.map((r) => (
                  <span key={r} className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10.5px]">
                    {r}
                  </span>
                ))}
                {focus.sensory?.map((s) => (
                  <span key={s} className="px-2 py-0.5 rounded-full bg-emerald-400/15 border border-emerald-300/35 text-[10.5px] text-emerald-200">
                    {s}
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {focus.room && (
                <button
                  onClick={() => {
                    if (!ar.arOn) void ar.startAR();
                    setWayfindingTarget(focus.room!);
                    spatialSound.playAlqamiChime();
                  }}
                  className="h-9 px-3.5 alq-glass-active text-[11.5px] font-extrabold flex items-center gap-1.5"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>{t('خذني إلى هناك بالواقع المعزز', 'Take me there in AR')}</span>
                </button>
              )}
              {focus.artifact && onInspectInSliceAR && (
                <button
                  onClick={() => onInspectInSliceAR(focus.artifact!.id)}
                  className="h-9 px-3.5 alq-glass-active text-[11.5px] font-extrabold flex items-center gap-1.5"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>SLICE-AR</span>
                </button>
              )}
            </div>
          </div>
        )}

        <div className="w-full max-w-xl flex items-center justify-center gap-2 pointer-events-auto">
          {placed ? (
            <button
              onClick={() => setPlaced(false)}
              className="h-9 px-4 alq-glass-pill text-[11.5px] font-bold flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('ضعها في مكان آخر', 'Place it again')}</span>
            </button>
          ) : (
            <button
              onClick={() => tableCtrlRef.current?.unfold()}
              className="h-10 px-6 alq-glass-active text-[12.5px] font-extrabold flex items-center gap-2"
            >
              <MapIcon className="w-4 h-4" />
              <span>{t('ضع الخريطة هنا', 'Place the map here')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default MapTableARLab;
