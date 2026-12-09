import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  Atom,
  Hand,
  RotateCcw,
  Sparkles,
  Grid,
  Trash2,
  X,
  Camera,
  Scissors,
  Plus,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../utils/modelMemory';
import { spatialSound } from '../utils/spatialSound';
import { ARCameraVideo, ARTogglePill, useLiveARCamera } from './suite/LiveARBackdrop';

const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

interface FloatingModelNode {
  id: number;
  artifact: AlqamiArtifact;
  role: 'full' | 'shell' | 'core';
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotY: number;
  rotX: number;
  rotZ: number;
  scale: number;
  targetScale: number;
  group: THREE.Group;
  ring: THREE.Mesh;
  grabbedBy: string | null;
  partnerId: number | null;
}

interface TrackedHand {
  id: string;
  nx: number;
  ny: number;
  px: number;
  py: number;
  pinched: boolean;
  roll: number;
}

interface EnergyBond {
  id: string;
  a: number;
  b: number;
  restLen: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
}

interface FloatingLabel {
  id: string;
  title: string;
  subtitle?: string;
  complete?: boolean;
  x: number;
  y: number;
}

export const ChemistryARLab: React.FC<{
  lang: 'ar' | 'en';
  onInspectInSliceAR?: (artifactId: string) => void;
}> = ({ lang, onInspectInSliceAR }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  // FRONT CAMERA AR BY DEFAULT (mirrored like a real hand-tracking AR smart mirror!)
  const ar = useLiveARCamera(true, 'user');
  const mountRef = useRef<HTMLDivElement | null>(null);
  const handCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const real3DArtifacts = useMemo(
    () => ALQAMI_ARTIFACTS.filter((a) => Boolean(a.model?.glb) && !a.model?.flat).slice(0, 24),
    []
  );

  const [paletteOpen, setPaletteOpen] = useState(true);
  const [handsOn, setHandsOn] = useState(true);
  const [gestureMode, setGestureMode] = useState<'scale-rotate' | 'pull-split'>('scale-rotate');
  const [liveScaleReadout, setLiveScaleReadout] = useState<number>(1.0);
  const [handState, setHandState] = useState<'loading' | 'ready' | 'tracking' | 'pinching' | 'off'>('loading');
  const [handCount, setHandCount] = useState(0);
  const [labels, setLabels] = useState<FloatingLabel[]>([]);
  const [banner, setBanner] = useState<string | null>(null);
  const [activeCount, setActiveCount] = useState(0);

  const handPinchesRef = useRef<TrackedHand[]>([]);
  const gestureModeRef = useRef<'scale-rotate' | 'pull-split'>('scale-rotate');
  gestureModeRef.current = gestureMode;
  const liveScaleRef = useRef<number>(1.0);
  const isArRef = useRef(isAr);
  isArRef.current = isAr;
  const mirrorRef = useRef(ar.facing === 'user');
  mirrorRef.current = ar.facing === 'user';

  const actionsRef = useRef<{
    spawnArtifact: (art: AlqamiArtifact, pos?: [number, number, number], pairSplit?: boolean) => void;
    splitActive: () => void;
    clearAll: () => void;
    resetDefault: () => void;
  } | null>(null);

  const flashBanner = useCallback((msg: string) => {
    setBanner(msg);
    window.setTimeout(() => setBanner((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  // ── 1. LIVE 2-HAND MEDIAPIPE HAND TRACKING + GLOWING 21-JOINT SKELETON OVERLAY ──
  useEffect(() => {
    if (!handsOn) {
      handPinchesRef.current = [];
      setHandCount(0);
      setHandState('off');
      const ctx = handCanvasRef.current?.getContext('2d');
      if (ctx && handCanvasRef.current) ctx.clearRect(0, 0, handCanvasRef.current.width, handCanvasRef.current.height);
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let landmarker: {
      detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: Array<Array<{ x: number; y: number; z: number }>> };
      close?: () => void;
    } | null = null;

    setHandState('loading');

    (async () => {
      try {
        const mp = await import('@mediapipe/tasks-vision');
        const vision = await mp.FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
        );
        if (cancelled) return;
        const modelUrl =
          'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
        try {
          landmarker = await mp.HandLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: modelUrl, delegate: 'GPU' },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.35,
            minHandPresenceConfidence: 0.35,
            minTrackingConfidence: 0.35,
          });
        } catch {
          // Graceful CPU WASM fallback if mobile WebGL delegate is busy!
          landmarker = await mp.HandLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.35,
            minHandPresenceConfidence: 0.35,
            minTrackingConfidence: 0.35,
          });
        }
        if (cancelled) {
          landmarker?.close?.();
          return;
        }
        setHandState('ready');

        let lastVideoTime = -1;
        let lastRunTs = 0;
        const loop = () => {
          if (cancelled) return;
          rafId = requestAnimationFrame(loop);

          const v = ar.videoRef.current;
          const canvas = handCanvasRef.current;
          if (!landmarker || !v || v.readyState < 2 || v.videoWidth === 0) return;

          const now = performance.now();
          if (now - lastRunTs < 30 && v.currentTime === lastVideoTime) return;
          lastRunTs = now;
          lastVideoTime = v.currentTime;

          try {
            const res = landmarker.detectForVideo(v, now);
            const lms = res.landmarks || [];
            const mirrored = mirrorRef.current;

            const pinches: TrackedHand[] = [];
            let anyPinch = false;

            if (canvas) {
              const cw = canvas.clientWidth || window.innerWidth;
              const ch = canvas.clientHeight || window.innerHeight;
              if (canvas.width !== cw || canvas.height !== ch) {
                canvas.width = cw;
                canvas.height = ch;
              }
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.clearRect(0, 0, cw, ch);
                lms.forEach((hand, idx) => {
                  const mapX = (x: number) => (mirrored ? 1 - x : x);
                  const thumb = hand[4];
                  const index = hand[8];
                  const wrist = hand[0];
                  const midMcp = hand[9];
                  const dist = Math.hypot(thumb.x - index.x, thumb.y - index.y);
                  const pinched = dist < 0.088;
                  if (pinched) anyPinch = true;

                  const mx = mapX((thumb.x + index.x) * 0.5);
                  const my = (thumb.y + index.y) * 0.5;
                  const roll = Math.atan2(
                    midMcp.y - wrist.y,
                    mapX(midMcp.x) - mapX(wrist.x)
                  );
                  pinches.push({
                    id: `hand-${idx}`,
                    nx: mx * 2 - 1,
                    ny: -(my * 2 - 1),
                    px: mx,
                    py: my,
                    pinched,
                    roll,
                  });

                  // Draw sleek glowing Astra hand skeleton!
                  ctx.strokeStyle = pinched ? 'rgba(45, 212, 191, 0.94)' : 'rgba(255, 255, 255, 0.58)';
                  ctx.lineWidth = pinched ? 3 : 2;
                  ctx.beginPath();
                  for (const [a, b] of HAND_CONNECTIONS) {
                    ctx.moveTo(mapX(hand[a].x) * cw, hand[a].y * ch);
                    ctx.lineTo(mapX(hand[b].x) * cw, hand[b].y * ch);
                  }
                  ctx.stroke();

                  // Glowing Astra pinch ring right between thumb & index finger!
                  const px = mx * cw;
                  const py = my * ch;
                  ctx.beginPath();
                  ctx.arc(px, py, pinched ? 22 : 14, 0, Math.PI * 2);
                  ctx.strokeStyle = pinched ? '#2dd4bf' : 'rgba(255,255,255,0.75)';
                  ctx.lineWidth = pinched ? 4 : 2;
                  ctx.stroke();
                  if (pinched) {
                    ctx.beginPath();
                    ctx.arc(px, py, 6, 0, Math.PI * 2);
                    ctx.fillStyle = '#ffffff';
                    ctx.fill();
                  }
                });

                // Draw glowing 2-Hand Scale & Rotate Caliper Line when BOTH hands are visible!
                if (pinches.length === 2 && gestureModeRef.current === 'scale-rotate') {
                  const h0 = pinches[0];
                  const h1 = pinches[1];
                  const x0 = h0.px * cw, y0 = h0.py * ch;
                  const x1 = h1.px * cw, y1 = h1.py * ch;
                  ctx.save();
                  ctx.strokeStyle = '#2dd4bf';
                  ctx.lineWidth = 3;
                  ctx.setLineDash([8, 6]);
                  ctx.beginPath();
                  ctx.moveTo(x0, y0);
                  ctx.lineTo(x1, y1);
                  ctx.stroke();
                  ctx.setLineDash([]);
                  const cx = (x0 + x1) * 0.5;
                  const cy = (y0 + y1) * 0.5;
                  const badge = `${liveScaleRef.current.toFixed(2)}×`;
                  ctx.fillStyle = 'rgba(0,0,0,0.68)';
                  ctx.beginPath();
                  ctx.roundRect(cx - 34, cy - 15, 68, 30, 15);
                  ctx.fill();
                  ctx.strokeStyle = '#2dd4bf';
                  ctx.lineWidth = 2;
                  ctx.stroke();
                  ctx.fillStyle = '#ffffff';
                  ctx.font = 'bold 13px ui-monospace, monospace';
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.fillText(badge, cx, cy);
                  ctx.restore();
                }
              }
            }

            handPinchesRef.current = pinches;
            setHandCount(lms.length);
            setHandState(anyPinch ? 'pinching' : lms.length > 0 ? 'tracking' : 'ready');
          } catch {
            /* ignore transient frame */
          }
        };
        rafId = requestAnimationFrame(loop);
      } catch {
        setHandState('off');
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      handPinchesRef.current = [];
      try { landmarker?.close?.(); } catch { /* ignore */ }
    };
  }, [handsOn, ar.videoRef]);

  // ── 2. THREE.JS ASTRA MOVEMENT ENGINE FOR REAL EXISTING 3D MUSEUM MODELS ──
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = container.clientWidth || 960;
    const h = container.clientHeight || 640;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, w / h, 0.1, 40);
    camera.position.set(0, 0.12, 3.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(1.6, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.replaceChildren(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfffaf0, 0x1e293b, 1.75));
    const key = new THREE.DirectionalLight(0xffffff, 2.35);
    key.position.set(3, 5, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x2dd4bf, 1.15);
    rim.position.set(-4, -2, 3);
    scene.add(rim);

    const world = new THREE.Group();
    scene.add(world);

    const ringGeo = new THREE.TorusGeometry(0.46, 0.022, 12, 48);
    const bondGeo = new THREE.CylinderGeometry(0.028, 0.028, 1, 16);
    const coreWireMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.72,
    });

    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);

    const nodes: FloatingModelNode[] = [];
    const bonds: EnergyBond[] = [];
    let nextId = 1;
    let disposed = false;

    const createBond = (aNode: FloatingModelNode, bNode: FloatingModelNode, restLen = 0.92) => {
      if (bonds.some((b) => (b.a === aNode.id && b.b === bNode.id) || (b.a === bNode.id && b.b === aNode.id))) return;
      const mat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.9,
        roughness: 0.25,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(bondGeo, mat);
      world.add(mesh);
      bonds.push({
        id: `${Math.min(aNode.id, bNode.id)}-${Math.max(aNode.id, bNode.id)}`,
        a: aNode.id,
        b: bNode.id,
        restLen,
        mesh,
        mat,
      });
    };

    const removeBondAt = (idx: number) => {
      const b = bonds[idx];
      if (!b) return;
      world.remove(b.mesh);
      b.mat.dispose();
      bonds.splice(idx, 1);
      spatialSound.playPinchTap();
    };

    const loadGlbInto = (art: AlqamiArtifact, target: THREE.Group, targetSize: number, wireframeMode: boolean) => {
      const glbUrl = art.model!.glb!.includes('/models/alkafeel/')
        ? art.model!.glb!.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
        : art.model!.glb!;
      loader.load(assetUrl(glbUrl), (gltf) => {
        if (disposed) {
          disposeObject(gltf.scene);
          return;
        }
        downscaleTextures(gltf.scene, 512);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const sz = box.getSize(new THREE.Vector3());
        const ctr = box.getCenter(new THREE.Vector3());
        const s = targetSize / (Math.max(sz.x, sz.y, sz.z) || 1);
        gltf.scene.scale.setScalar(s);
        gltf.scene.position.copy(ctr).multiplyScalar(-s);
        if (wireframeMode) {
          gltf.scene.traverse((o) => {
            const m = o as THREE.Mesh;
            if (m.isMesh) m.material = coreWireMat;
          });
        }
        target.add(gltf.scene);
      });
    };

    const addNode = (art: AlqamiArtifact, pos: [number, number, number], role: 'full' | 'shell' | 'core'): FloatingModelNode => {
      const group = new THREE.Group();
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.92 });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.visible = false;
      group.add(ring);

      const modelWrap = new THREE.Group();
      group.add(modelWrap);
      loadGlbInto(art, modelWrap, role === 'core' ? 0.56 : 0.72, role === 'core');

      const p = new THREE.Vector3(pos[0], pos[1], pos[2]);
      group.position.copy(p);
      world.add(group);

      const node: FloatingModelNode = {
        id: nextId++,
        artifact: art,
        role,
        pos: p,
        vel: new THREE.Vector3(),
        rotY: 0,
        rotX: 0,
        rotZ: 0,
        scale: 1,
        targetScale: 1,
        group,
        ring,
        grabbedBy: null,
        partnerId: null,
      };
      group.userData.nodeId = node.id;
      nodes.push(node);
      setActiveCount(nodes.length);
      return node;
    };

    const spawnArtifact = (art: AlqamiArtifact, pos?: [number, number, number], pairSplit = false) => {
      // Keep scene crisp & responsive (max 4 floating models)
      while (nodes.length >= (pairSplit ? 3 : 4)) {
        const old = nodes.shift()!;
        for (let i = bonds.length - 1; i >= 0; i--) {
          if (bonds[i].a === old.id || bonds[i].b === old.id) removeBondAt(i);
        }
        world.remove(old.group);
        disposeObject(old.group);
      }

      if (pairSplit) {
        // Spawn sculpted 3D artifact + its holographic wireframe twin joined by an Astra energy bond!
        const left = addNode(art, [-0.52, -0.05, 0], 'shell');
        const right = addNode(art, [0.52, -0.05, 0], 'core');
        left.partnerId = right.id;
        right.partnerId = left.id;
        createBond(left, right, 1.04);
      } else {
        const p: [number, number, number] = pos ?? [(Math.random() - 0.5) * 1.1, (Math.random() - 0.5) * 0.45, 0];
        const added = addNode(art, p, 'full');
        if (nodes.length >= 2) {
          const prev = nodes[nodes.length - 2];
          createBond(prev, added, 1.08);
        }
      }
      spatialSound.playPinchTap();
    };

    const clearAll = () => {
      for (const b of bonds) {
        world.remove(b.mesh);
        b.mat.dispose();
      }
      bonds.length = 0;
      for (const n of nodes) {
        world.remove(n.group);
        disposeObject(n.group);
      }
      nodes.length = 0;
      setActiveCount(0);
    };

    const resetDefault = () => {
      clearAll();
      const first = real3DArtifacts.find((a) => a.id === 'KFL-KSH-2165') || real3DArtifacts[0];
      if (first) spawnArtifact(first, undefined, true);
    };

    const splitActive = () => {
      if (bonds.length > 0) {
        removeBondAt(0);
        if (nodes.length >= 2) {
          nodes[0].vel.x -= 2.2;
          nodes[1].vel.x += 2.2;
        }
        flashBanner(isArRef.current ? 'تم فصل النموذج ثلاثي الأبعاد!' : '3D Model bond snapped apart!');
      } else if (nodes.length === 1) {
        const cur = nodes[0];
        const twin = addNode(cur.artifact, [cur.pos.x + 0.72, cur.pos.y, cur.pos.z], 'core');
        cur.role = 'shell';
        cur.partnerId = twin.id;
        twin.partnerId = cur.id;
        createBond(cur, twin, 1.04);
      }
    };

    actionsRef.current = { spawnArtifact, splitActive, clearAll, resetDefault };
    resetDefault();

    // Pointer / Multi-Touch Grab + 2-Finger Pinch Scale & Mouse Wheel Scale!
    const raycaster = new THREE.Raycaster();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const ptrDrags = new Map<string, { node: FloatingModelNode; lastX: number; lastY: number }>();
    const activePtrs = new Map<number, { x: number; y: number }>();
    let touchPinchStartDist = 0;
    let touchPinchStartScale = 1;
    let touchPinchNode: FloatingModelNode | null = null;

    const ndcToWorld = (nx: number, ny: number, zPlane: number, out: THREE.Vector3) => {
      raycaster.setFromCamera(new THREE.Vector2(nx, ny), camera);
      dragPlane.set(new THREE.Vector3(0, 0, 1), -zPlane);
      raycaster.ray.intersectPlane(dragPlane, out);
      return out;
    };

    const pickNode = (nx: number, ny: number): FloatingModelNode | null => {
      const p = new THREE.Vector3();
      let best: FloatingModelNode | null = null;
      let bestD = 0.42;
      for (const n of nodes) {
        p.copy(n.pos).project(camera);
        const d = Math.hypot(p.x - nx, p.y - ny);
        if (d < bestD) {
          bestD = d;
          best = n;
        }
      }
      return best;
    };

    const onPointerDown = (e: PointerEvent) => {
      renderer.domElement.setPointerCapture(e.pointerId);
      activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePtrs.size === 2 && nodes.length > 0) {
        const [a, b] = [...activePtrs.values()];
        touchPinchStartDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        touchPinchNode = nodes[0];
        touchPinchStartScale = touchPinchNode.targetScale;
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      const node = pickNode(nx, ny);
      if (!node) return;
      const keyId = `ptr-${e.pointerId}`;
      node.grabbedBy = keyId;
      ptrDrags.set(keyId, { node, lastX: e.clientX, lastY: e.clientY });
      spatialSound.playPinchTap();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePtrs.has(e.pointerId)) {
        activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (activePtrs.size === 2 && touchPinchNode && touchPinchStartDist > 10) {
        const [a, b] = [...activePtrs.values()];
        const curDist = Math.hypot(a.x - b.x, a.y - b.y);
        const nextScale = THREE.MathUtils.clamp(touchPinchStartScale * (curDist / touchPinchStartDist), 0.45, 2.8);
        nodes.forEach((n) => { n.targetScale = nextScale; });
        liveScaleRef.current = nextScale;
        return;
      }
      const keyId = `ptr-${e.pointerId}`;
      const drag = ptrDrags.get(keyId);
      if (!drag) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      const wp = new THREE.Vector3();
      ndcToWorld(nx, ny, drag.node.pos.z, wp);
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      drag.node.pos.lerp(wp, 0.72);
      drag.node.rotY += dx * 0.015;
      drag.node.rotX = THREE.MathUtils.clamp(drag.node.rotX + dy * 0.01, -1.2, 1.2);
      drag.node.vel.set(0, 0, 0);
    };

    const onPointerUp = (e: PointerEvent) => {
      activePtrs.delete(e.pointerId);
      if (activePtrs.size < 2) touchPinchNode = null;
      const keyId = `ptr-${e.pointerId}`;
      const drag = ptrDrags.get(keyId);
      if (drag) {
        drag.node.grabbedBy = null;
        ptrDrags.delete(keyId);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (nodes.length === 0) return;
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      const next = THREE.MathUtils.clamp(nodes[0].targetScale * factor, 0.45, 2.8);
      nodes.forEach((n) => { n.targetScale = next; });
      liveScaleRef.current = next;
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

    const up = new THREE.Vector3(0, 1, 0);
    const diff = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const handWp = new THREE.Vector3();
    const tmpProj = new THREE.Vector3();
    const clock = new THREE.Clock();
    let lastLabelSync = 0;
    let rafId = 0;
    // Track 2-hand scale & rotate baseline + 1-hand open-palm spin baseline
    let twoHandBase: { dist: number; angle: number; midX: number; midY: number; baseScale: number; baseRotY: number; baseRotX: number; baseRotZ: number } | null = null;
    let singleHandPrev: { nx: number; ny: number; roll: number } | null = null;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.04, clock.getDelta());
      const elapsed = clock.elapsedTime;

      // 1. LIVE FRONT-CAMERA HAND GESTURES:
      //    - 2 Hands (Scale & Rotate mode): spread hands apart -> BIGGER (0.45x..2.8x!), bring closer -> SMALLER, tilt/move -> FULL 3D ROTATE!
      //    - 1 Hand Pinching: grab, move & 3D spin!
      //    - 1 Open Hand: wave left/right/up/down -> smooth 360° ROTATE!
      const hands = handPinchesRef.current;
      const activeHandIds = new Set<string>();

      if (hands.length === 2 && gestureModeRef.current === 'scale-rotate' && nodes.length > 0) {
        singleHandPrev = null;
        const h0 = hands[0];
        const h1 = hands[1];
        const dist = Math.max(0.06, Math.hypot(h1.px - h0.px, h1.py - h0.py));
        const angle = Math.atan2(h1.py - h0.py, h1.px - h0.px);
        const midX = (h0.nx + h1.nx) * 0.5;
        const midY = (h0.ny + h1.ny) * 0.5;

        if (!twoHandBase) {
          twoHandBase = {
            dist,
            angle,
            midX,
            midY,
            baseScale: nodes[0].targetScale,
            baseRotY: nodes[0].rotY,
            baseRotX: nodes[0].rotX,
            baseRotZ: nodes[0].rotZ,
          };
          spatialSound.playPinchTap();
        }
        const ratio = dist / twoHandBase.dist;
        const nextScale = THREE.MathUtils.clamp(twoHandBase.baseScale * Math.pow(ratio, 1.35), 0.45, 2.8);
        const dMidX = midX - twoHandBase.midX;
        const dMidY = midY - twoHandBase.midY;
        let dAng = angle - twoHandBase.angle;
        if (dAng > Math.PI) dAng -= Math.PI * 2;
        if (dAng < -Math.PI) dAng += Math.PI * 2;

        liveScaleRef.current = nextScale;
        nodes.forEach((n) => {
          n.grabbedBy = 'two-hand-scale';
          activeHandIds.add('two-hand-scale');
          n.targetScale = nextScale;
          n.rotY = twoHandBase!.baseRotY + dMidX * 3.6;
          n.rotX = THREE.MathUtils.clamp(twoHandBase!.baseRotX - dMidY * 2.4, -1.25, 1.25);
          n.rotZ = THREE.MathUtils.clamp(twoHandBase!.baseRotZ - dAng * 0.9, -1.1, 1.1);
        });
      } else {
        twoHandBase = null;
        if (hands.length === 1 && !hands[0].pinched && nodes.length > 0) {
          // 1 Open Hand (not pinching): wave/sweep to ROTATE the 3D models smoothly in 360°!
          const h0 = hands[0];
          if (singleHandPrev) {
            const dx = h0.nx - singleHandPrev.nx;
            const dy = h0.ny - singleHandPrev.ny;
            const dRoll = h0.roll - singleHandPrev.roll;
            if (Math.hypot(dx, dy) < 0.35) {
              nodes.forEach((n) => {
                n.rotY += dx * 3.2;
                n.rotX = THREE.MathUtils.clamp(n.rotX - dy * 2.1, -1.2, 1.2);
                if (Math.abs(dRoll) < 0.5) n.rotZ = THREE.MathUtils.clamp(n.rotZ - dRoll * 0.45, -0.9, 0.9);
              });
            }
          }
          singleHandPrev = { nx: h0.nx, ny: h0.ny, roll: h0.roll };
        } else {
          singleHandPrev = null;
        }

        // Pinching hands grab, move & spin individual 3D models (or pull apart in Pull mode!)
        for (const hp of hands) {
          if (!hp.pinched) continue;
          activeHandIds.add(hp.id);
          let held = nodes.find((n) => n.grabbedBy === hp.id) || null;
          if (!held) {
            const picked = pickNode(hp.nx, hp.ny) || nodes[0] || null;
            if (picked && !picked.grabbedBy) {
              picked.grabbedBy = hp.id;
              held = picked;
              spatialSound.playPinchTap();
            }
          }
          if (held) {
            ndcToWorld(hp.nx, hp.ny, 0, handWp);
            const dx = handWp.x - held.pos.x;
            const dy = handWp.y - held.pos.y;
            held.pos.lerp(handWp, 0.58);
            held.rotY += dx * 2.2;
            held.rotX = THREE.MathUtils.clamp(held.rotX - dy * 1.4, -1.2, 1.2);
            held.vel.set(0, 0, 0);
          }
        }
      }

      for (const n of nodes) {
        if (n.grabbedBy && (n.grabbedBy.startsWith('hand-') || n.grabbedBy === 'two-hand-scale') && !activeHandIds.has(n.grabbedBy)) {
          n.grabbedBy = null;
        }
      }

      // 2. Astra Stretch-to-Break Energy Bond Physics (Cyan -> Orange-Red -> SNAP!)
      for (let i = bonds.length - 1; i >= 0; i--) {
        const b = bonds[i];
        const aNode = nodes.find((n) => n.id === b.a);
        const bNode = nodes.find((n) => n.id === b.b);
        if (!aNode || !bNode) {
          removeBondAt(i);
          continue;
        }
        diff.subVectors(bNode.pos, aNode.pos);
        const dist = diff.length() || 0.001;
        const stretch = (dist - b.restLen) / b.restLen;

        if (dist > b.restLen * 1.85) {
          removeBondAt(i);
          flashBanner(isArRef.current ? 'انكسرت الرابطة — تفكّك النموذج!' : 'Bond snapped — 3D layer separated!');
          continue;
        }

        const tension = THREE.MathUtils.clamp((stretch - 0.1) / 0.65, 0, 1);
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

        const force = (dist - b.restLen) * 10.0;
        diff.normalize();
        if (!aNode.grabbedBy) aNode.vel.addScaledVector(diff, force * dt);
        if (!bNode.grabbedBy) bNode.vel.addScaledVector(diff, -force * dt);
      }

      // 3. Magnetic Re-Bonding when pushing two separated 3D pieces back together!
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a1 = nodes[i];
          const a2 = nodes[j];
          const already = bonds.some((b) => (b.a === a1.id && b.b === a2.id) || (b.a === a2.id && b.b === a1.id));
          if (already) continue;
          const dist = a1.pos.distanceTo(a2.pos);
          if (dist < 0.72) {
            createBond(a1, a2, 1.04);
            spatialSound.playAlqamiChime();
            flashBanner(
              isArRef.current
                ? `تم دمج ${a1.artifact.title.ar}!`
                : `Re-linked ${a1.artifact.title.en}!`
            );
          }
        }
      }

      // 4. Smooth Zero-Gravity Astra Floating + Smooth 3D Scale + Full 3D Rotation + Pinch Ring Highlight
      for (const n of nodes) {
        if (!n.grabbedBy) {
          n.vel.y += Math.sin(elapsed * 1.5 + n.id * 1.7) * 0.04 * dt;
          n.vel.multiplyScalar(0.88);
          n.pos.addScaledVector(n.vel, dt);
          n.pos.x = THREE.MathUtils.clamp(n.pos.x, -1.65, 1.65);
          n.pos.y = THREE.MathUtils.clamp(n.pos.y, -0.85, 0.85);
          n.pos.z = THREE.MathUtils.clamp(n.pos.z, -0.6, 0.6);
          if (hands.length === 0) n.rotY += dt * 0.36;
        }
        n.scale += (n.targetScale - n.scale) * 0.24;
        n.group.scale.setScalar(n.scale);
        n.group.position.copy(n.pos);
        n.group.rotation.set(n.rotX, n.rotY, n.rotZ);
        n.ring.visible = Boolean(n.grabbedBy);
        if (n.ring.visible) n.ring.lookAt(camera.position);
      }

      // 5. Position Glowing Energy Bonds
      for (const b of bonds) {
        const aNode = nodes.find((n) => n.id === b.a);
        const bNode = nodes.find((n) => n.id === b.b);
        if (!aNode || !bNode) continue;
        mid.addVectors(aNode.pos, bNode.pos).multiplyScalar(0.5);
        diff.subVectors(bNode.pos, aNode.pos);
        const len = diff.length() || 0.001;
        b.mesh.position.copy(mid);
        b.mesh.scale.set(1, len, 1);
        b.mesh.quaternion.setFromUnitVectors(up, diff.normalize());
      }

      renderer.render(scene, camera);

      // 6. Floating Astra Labels over every 3D Museum Model
      const now = performance.now();
      if (now - lastLabelSync > 90) {
        lastLabelSync = now;
        const cw = container.clientWidth || 960;
        const ch = container.clientHeight || 640;
        if (nodes[0]) {
          const rScale = Number(nodes[0].scale.toFixed(2));
          setLiveScaleReadout((prev) => (Math.abs(prev - rScale) >= 0.04 ? rScale : prev));
        }
        const nextLabels: FloatingLabel[] = nodes.map((n) => {
          tmpProj.set(n.pos.x, n.pos.y + 0.52 * n.scale, n.pos.z).project(camera);
          const roleSub =
            n.role === 'core'
              ? isArRef.current ? 'النواة الهندسية 3D' : 'Wireframe Core 3D'
              : n.role === 'shell'
                ? isArRef.current ? 'النموذج الأثري 3D' : 'Sculpted Artifact 3D'
                : undefined;
          return {
            id: `n-${n.id}`,
            title: isArRef.current ? n.artifact.title.ar : n.artifact.title.en,
            subtitle: roleSub,
            complete: bonds.some((b) => b.a === n.id || b.b === n.id),
            x: (tmpProj.x * 0.5 + 0.5) * cw,
            y: (-tmpProj.y * 0.5 + 0.5) * ch,
          };
        });
        setLabels(nextLabels);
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
      clearAll();
      ringGeo.dispose();
      bondGeo.dispose();
      coreWireMat.dispose();
      renderer.dispose();
    };
  }, [real3DArtifacts, flashBanner]);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full bg-[#070b14] text-white overflow-hidden select-none">
      {/* Layer 0: FRONT CAMERA Real AR Backdrop (Mirrored for natural 1:1 Hand Tracking!) */}
      <ARCameraVideo videoRef={ar.videoRef} arOn={ar.arOn} mirror={ar.facing === 'user'} />

      {/* Layer 1: Live Interactive 3D Museum Models (Astra Pinch & Pull Physics!) */}
      <div ref={mountRef} className="absolute inset-0 z-10 touch-none" />

      {/* Layer 2: Live 21-Joint MediaPipe Hand Skeleton + Teal Pinch Cursor Overlay */}
      <canvas ref={handCanvasRef} className="absolute inset-0 z-20 w-full h-full pointer-events-none" />

      {/* Layer 3: Floating Astra Labels over each 3D Museum Model */}
      <div className="absolute inset-0 z-20 pointer-events-none overflow-hidden">
        {labels.map((lb) => (
          <div
            key={lb.id}
            style={{ left: `${lb.x}px`, top: `${lb.y}px` }}
            className="absolute -translate-x-1/2 -translate-y-full flex flex-col items-center gap-0.5 transition-all duration-75"
          >
            <div className="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-md border border-white/25 text-[11.5px] font-bold whitespace-nowrap shadow-lg">
              {lb.title}
            </div>
            {lb.subtitle && (
              <div className="px-2 py-0.5 rounded-full bg-black/45 border border-cyan-300/40 text-[9.5px] font-semibold text-cyan-200 whitespace-nowrap">
                {lb.subtitle}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Prominent 1-Tap Front AR Camera + Hands Start Button if browser blocked auto-start */}
      {!ar.arOn && (
        <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none">
          <button
            onClick={() => {
              setHandsOn(true);
              void ar.startAR('user');
            }}
            className="pointer-events-auto h-12 px-6 alq-glass-active text-[13px] font-extrabold flex items-center gap-2 shadow-2xl"
          >
            <Camera className="w-4 h-4" />
            <span>{ar.busy ? '…' : t('تفعيل الكاميرا الأمامية وتتبع اليدين AR', 'Start Front Camera AR & Hand Tracking')}</span>
          </button>
        </div>
      )}

      {/* Top Glass Header */}
      <div className="relative z-30 p-3 flex items-center justify-between gap-2 pointer-events-none">
        <div className="px-3.5 py-1.5 alq-glass flex items-center gap-2 pointer-events-auto">
          <Atom className="w-4 h-4 text-teal-300" />
          <span className="text-[12px] font-extrabold">{t('أسترا 3D باليدين', 'Astra 3D Hand Lab')}</span>
          <span className="text-[10.5px] opacity-80 font-mono">{liveScaleReadout.toFixed(1)}×</span>
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            onClick={() => {
              const next = gestureMode === 'scale-rotate' ? 'pull-split' : 'scale-rotate';
              setGestureMode(next);
              spatialSound.playPinchTap();
            }}
            className="h-9 px-3 alq-glass-active text-[11px] font-extrabold flex items-center gap-1"
          >
            <span>{gestureMode === 'scale-rotate' ? t('تكبير وتدوير باليدين', '2-Hand Scale & Rotate') : t('فصل باليدين', '2-Hand Pull')}</span>
          </button>
          <ARTogglePill arOn={ar.arOn} busy={ar.busy} onClick={() => void ar.toggleAR()} labelOn={ar.facing === 'user' ? t('أمامية ON', 'Front AR') : 'Rear AR'} labelOff={t('تفعيل AR', 'Start AR')} />
          {ar.arOn && (
            <button onClick={() => void ar.flipCamera()} className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold">
              {ar.facing === 'user' ? t('خلفية', 'Rear') : t('أمامية', 'Front')}
            </button>
          )}
          <button
            onClick={() => setHandsOn((v) => !v)}
            className={`h-9 px-3 text-[11px] font-bold flex items-center gap-1.5 ${handsOn ? 'alq-glass-active' : 'alq-glass-pill'}`}
          >
            <Hand className="w-3.5 h-3.5" />
            <span>
              {!handsOn
                ? t('اليدين', 'Hands')
                : handState === 'loading'
                  ? t('تحميل اليد…', 'Loading…')
                  : handState === 'pinching'
                    ? t('قرص نشط!', 'Pinching!')
                    : handCount > 0
                      ? t(`${handCount} يد نشطة`, `${handCount} Hand Live`)
                      : t('أظهر يدك', 'Show Hand')}
            </span>
          </button>
          <button
            onClick={() => setPaletteOpen((v) => !v)}
            className={`h-9 px-2.5 text-[11px] font-bold flex items-center gap-1 ${paletteOpen ? 'alq-glass-active' : 'alq-glass-pill'}`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>{t('النماذج', 'Models')}</span>
          </button>
        </div>
      </div>

      {/* Floating Astra 3D Artifact Picker Grid (exact Astra Specs floating table look!) */}
      {paletteOpen && (
        <div className="absolute top-16 left-3 z-30 w-[min(92vw,340px)] max-h-[58vh] alq-glass p-2.5 flex flex-col gap-2 shadow-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold">
              {t('نماذج المتحف 3D — اضغط للإضافة', 'Museum 3D Models — Tap to Spawn')}
            </span>
            <button onClick={() => setPaletteOpen(false)} className="w-6 h-6 alq-glass-pill flex items-center justify-center">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5 overflow-y-auto pr-0.5">
            {real3DArtifacts.slice(0, 12).map((art) => (
              <button
                key={art.id}
                onClick={() => actionsRef.current?.spawnArtifact(art, undefined, false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/25 border border-white/20 transition flex flex-col items-center gap-1 text-center"
              >
                {art.image ? (
                  <img src={assetUrl(art.image)} alt={art.title[lang]} className="w-11 h-11 rounded-lg object-cover bg-black/30" />
                ) : (
                  <div className="w-11 h-11 rounded-lg bg-white/15 flex items-center justify-center">
                    <Plus className="w-4 h-4" />
                  </div>
                )}
                <span className="text-[9.5px] font-bold leading-tight line-clamp-2">
                  {isAr ? art.title.ar : art.title.en}
                </span>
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
          onClick={() => actionsRef.current?.splitActive()}
          className="h-9 px-3.5 alq-glass-active text-[11px] font-extrabold whitespace-nowrap flex items-center gap-1.5"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{t('فصل / ربط النموذج', 'Pull / Link 3D')}</span>
        </button>
        {real3DArtifacts.slice(0, 3).map((art) => (
          <button
            key={art.id}
            onClick={() => actionsRef.current?.spawnArtifact(art, undefined, true)}
            className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap"
          >
            {(isAr ? art.title.ar : art.title.en).slice(0, 16)}
          </button>
        ))}
        {onInspectInSliceAR && real3DArtifacts[0] && (
          <button
            onClick={() => onInspectInSliceAR(real3DArtifacts[0].id)}
            className="h-9 px-2.5 alq-glass-pill text-[11px] font-bold whitespace-nowrap flex items-center gap-1"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>SLICE-AR</span>
          </button>
        )}
        <button
          onClick={() => actionsRef.current?.clearAll()}
          className="h-9 w-9 alq-glass-pill flex items-center justify-center shrink-0"
          aria-label="Clear"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => actionsRef.current?.resetDefault()}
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
