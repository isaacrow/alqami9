import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Droplets, Trees, Palette, Flame, Camera, CameraOff } from 'lucide-react';
import { assetUrl } from '../utils/assetUrl';
import { spatialSound } from '../utils/spatialSound';
import { startLiveCamera, stopLiveCamera } from './arCamera';

type ReliefSceneId = 'nineveh-650bce' | 'nimrud-ashurnasirpal' | 'babylon-lion';

const SCENES: Array<{ id: ReliefSceneId; ar: string; en: string; photo?: string }> = [
  { id: 'nineveh-650bce', ar: 'نينوى 650 ق.م', en: 'Nineveh' },
  { id: 'nimrud-ashurnasirpal', ar: 'نمرود', en: 'Nimrud', photo: './images/ane/ane-19.jpg' },
  { id: 'babylon-lion', ar: 'أسد بابل', en: 'Babylon', photo: './images/ane/ane-23.jpg' },
];

const CANAL_PATHS: Array<Array<[number, number]>> = [
  [[0.98, 0.14], [0.78, 0.145], [0.58, 0.16], [0.44, 0.21], [0.29, 0.29], [0.14, 0.37], [0.03, 0.43]],
  [[0.64, 0.16], [0.72, 0.23], [0.84, 0.29], [0.96, 0.33]],
  [[0.46, 0.205], [0.54, 0.29], [0.66, 0.37], [0.80, 0.43]],
  [[0.29, 0.29], [0.39, 0.35], [0.51, 0.41], [0.68, 0.36]],
];

const GARDEN_TREES: Array<{ x: number; y: number; scale: number; phaseStart: number; kind: 'palm' | 'cypress' }> = [
  { x: 0.91, y: 0.11, scale: 1.0, phaseStart: 0.18, kind: 'cypress' },
  { x: 0.85, y: 0.11, scale: 1.15, phaseStart: 0.20, kind: 'palm' },
  { x: 0.79, y: 0.11, scale: 0.95, phaseStart: 0.22, kind: 'cypress' },
  { x: 0.72, y: 0.12, scale: 1.05, phaseStart: 0.24, kind: 'palm' },
  { x: 0.65, y: 0.13, scale: 0.92, phaseStart: 0.26, kind: 'cypress' },
  { x: 0.78, y: 0.23, scale: 1.0, phaseStart: 0.30, kind: 'palm' },
  { x: 0.88, y: 0.25, scale: 0.95, phaseStart: 0.33, kind: 'cypress' },
  { x: 0.62, y: 0.25, scale: 1.05, phaseStart: 0.35, kind: 'palm' },
  { x: 0.54, y: 0.24, scale: 1.1, phaseStart: 0.38, kind: 'cypress' },
  { x: 0.45, y: 0.27, scale: 1.0, phaseStart: 0.41, kind: 'palm' },
  { x: 0.36, y: 0.31, scale: 1.05, phaseStart: 0.45, kind: 'cypress' },
  { x: 0.27, y: 0.34, scale: 0.98, phaseStart: 0.48, kind: 'palm' },
  { x: 0.19, y: 0.38, scale: 0.95, phaseStart: 0.52, kind: 'cypress' },
  { x: 0.11, y: 0.41, scale: 0.88, phaseStart: 0.56, kind: 'palm' },
  { x: 0.68, y: 0.34, scale: 1.0, phaseStart: 0.44, kind: 'cypress' },
  { x: 0.77, y: 0.37, scale: 0.96, phaseStart: 0.47, kind: 'palm' },
  { x: 0.87, y: 0.38, scale: 0.9, phaseStart: 0.50, kind: 'cypress' },
  { x: 0.58, y: 0.39, scale: 0.92, phaseStart: 0.53, kind: 'palm' },
  { x: 0.46, y: 0.39, scale: 0.9, phaseStart: 0.55, kind: 'cypress' },
  { x: 0.32, y: 0.42, scale: 0.85, phaseStart: 0.58, kind: 'palm' },
  { x: 0.22, y: 0.44, scale: 0.85, phaseStart: 0.60, kind: 'cypress' },
];

function drawProgressivePolyline(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>, w: number, h: number, t: number) {
  if (t <= 0 || pts.length < 2) return;
  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot((pts[i + 1][0] - pts[i][0]) * w, (pts[i + 1][1] - pts[i][1]) * h);
    segLens.push(l);
    total += l;
  }
  let remain = total * Math.min(1, t);
  ctx.beginPath();
  ctx.moveTo(pts[0][0] * w, pts[0][1] * h);
  for (let i = 0; i < segLens.length; i++) {
    if (remain <= 0) break;
    const frac = Math.min(1, remain / Math.max(1, segLens[i]));
    ctx.lineTo((pts[i][0] + (pts[i + 1][0] - pts[i][0]) * frac) * w, (pts[i][1] + (pts[i + 1][1] - pts[i][1]) * frac) * h);
    remain -= segLens[i];
  }
  ctx.stroke();
}

export interface LivingReliefProjectorProps {
  lang?: 'ar' | 'en';
}

export const LivingReliefProjector: React.FC<LivingReliefProjectorProps> = ({ lang = 'ar' }) => {
  const isAr = lang === 'ar';

  const [sceneId, setSceneId] = useState<ReliefSceneId>('nineveh-650bce');
  const [playing, setPlaying] = useState<boolean>(true);
  const [progress, setProgress] = useState<number>(0);
  const [showWater, setShowWater] = useState<boolean>(true);
  const [showGardens, setShowGardens] = useState<boolean>(true);
  const [showPolychrome, setShowPolychrome] = useState<boolean>(true);
  const [torchLight, setTorchLight] = useState<boolean>(true);
  const [arWallMode, setArWallMode] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const photoCacheRef = useRef<Record<string, HTMLImageElement>>({});
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0.55, y: 0.35 });

  const stateRef = useRef({ sceneId, playing, progress, showWater, showGardens, showPolychrome, torchLight, arWallMode });
  stateRef.current = { sceneId, playing, progress, showWater, showGardens, showPolychrome, torchLight, arWallMode };

  useEffect(() => {
    SCENES.forEach((sc) => {
      if (!sc.photo) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = assetUrl(sc.photo);
      photoCacheRef.current[sc.id] = img;
    });
    return () => stopLiveCamera(streamRef.current, videoRef.current);
  }, []);

  const toggleAR = useCallback(async () => {
    spatialSound.playPinchTap();
    if (arWallMode) {
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      setArWallMode(false);
      return;
    }
    if (!videoRef.current) return;
    try {
      const { stream } = await startLiveCamera(videoRef.current, 'environment');
      streamRef.current = stream;
      setArWallMode(true);
    } catch {
      setArWallMode(false);
    }
  }, [arWallMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let last = performance.now();
    let localProg = stateRef.current.progress;
    let lastSyncedInt = Math.round(localProg);

    const drawChariotRegister = (w: number, yTop: number, regH: number, stoneTint: string) => {
      ctx.save();
      ctx.strokeStyle = stoneTint;
      ctx.fillStyle = 'rgba(28, 17, 12, 0.32)';
      ctx.lineWidth = Math.max(1.4, w * 0.0024);
      ctx.beginPath();
      ctx.moveTo(0, yTop);
      ctx.lineTo(w, yTop);
      ctx.moveTo(0, yTop + regH);
      ctx.lineTo(w, yTop + regH);
      ctx.stroke();

      for (let c = 0; c < 3; c++) {
        const cx = w * (0.17 + c * 0.33);
        const cy = yTop + regH * 0.62;
        const r = regH * 0.27;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        for (let s = 0; s < 8; s++) {
          const a = (s * Math.PI) / 4;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.roundRect(cx - r * 0.9, cy - r * 1.45, r * 1.3, r * 1.25, 4);
        ctx.fill();
        ctx.stroke();
        const hx = cx + r * 2.15;
        ctx.beginPath();
        ctx.ellipse(hx, cy - r * 0.55, r * 1.05, r * 0.42, -0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    };

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stateRef.current;

      if (!st.playing) localProg = st.progress;
      else {
        localProg = (localProg + dt * 9.5) % 105;
        const clamped = Math.min(100, localProg);
        if (Math.abs(Math.round(clamped) - lastSyncedInt) >= 1) {
          lastSyncedInt = Math.round(clamped);
          setProgress(lastSyncedInt);
        }
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = canvas.clientWidth || 800;
      const ch = canvas.clientHeight || 600;
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      const p = Math.min(1, localProg / 100);
      const time = now * 0.001;

      if (st.sceneId === 'nineveh-650bce') {
        if (!st.arWallMode) {
          const stoneGrad = ctx.createLinearGradient(0, 0, 0, ch);
          stoneGrad.addColorStop(0, '#3a2d28');
          stoneGrad.addColorStop(0.5, '#694330');
          stoneGrad.addColorStop(1, '#4f2f21');
          ctx.fillStyle = stoneGrad;
          ctx.fillRect(0, 0, cw, ch);
        }
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 225, 195, 0.24)';
        ctx.lineWidth = 2;
        for (let i = 0; i < 6; i++) {
          const ax = cw * (0.61 + i * 0.062);
          ctx.fillStyle = 'rgba(42, 24, 16, 0.52)';
          ctx.beginPath();
          ctx.moveTo(ax, ch * 0.24);
          ctx.lineTo(ax, ch * 0.16 + 12);
          ctx.quadraticCurveTo(ax + cw * 0.024, ch * 0.16 - 6, ax + cw * 0.048, ch * 0.16 + 12);
          ctx.lineTo(ax + cw * 0.048, ch * 0.24);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();

        drawChariotRegister(cw, ch * 0.5, ch * 0.23, 'rgba(245, 200, 160, 0.24)');
        drawChariotRegister(cw, ch * 0.74, ch * 0.23, 'rgba(245, 200, 160, 0.2)');

        if (st.showWater && p > 0.01) {
          const waterT = Math.min(1, p / 0.48);
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          CANAL_PATHS.forEach((path, idx) => {
            const branchT = Math.max(0, Math.min(1, (waterT - idx * 0.12) / 0.65));
            if (branchT <= 0) return;
            ctx.shadowColor = '#38bdf8';
            ctx.shadowBlur = 14;
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.88)';
            ctx.lineWidth = Math.max(4, cw * (idx === 0 ? 0.016 : 0.011));
            drawProgressivePolyline(ctx, path, cw, ch, branchT);
            ctx.shadowBlur = 0;
            ctx.strokeStyle = 'rgba(224, 247, 255, 0.92)';
            ctx.lineWidth = Math.max(1.8, cw * 0.0045);
            ctx.setLineDash([8, 12]);
            ctx.lineDashOffset = -time * 42;
            drawProgressivePolyline(ctx, path, cw, ch, branchT);
            ctx.setLineDash([]);
          });
          ctx.restore();
        }

        if (st.showGardens && p > 0.16) {
          ctx.save();
          GARDEN_TREES.forEach((tr, idx) => {
            const grow = Math.max(0, Math.min(1, (p - tr.phaseStart) / 0.16));
            if (grow <= 0) return;
            const ease = 1 - Math.pow(1 - grow, 3);
            const tx = tr.x * cw;
            const ty = tr.y * ch;
            const sz = Math.min(cw, ch) * 0.044 * tr.scale * ease;
            const sway = Math.sin(time * 2.1 + idx) * 2.2 * ease;
            ctx.strokeStyle = `rgba(120, 82, 52, ${0.85 * ease})`;
            ctx.lineWidth = Math.max(1.8, sz * 0.14);
            ctx.beginPath();
            ctx.moveTo(tx, ty + sz * 0.9);
            ctx.quadraticCurveTo(tx + sway * 0.5, ty + sz * 0.35, tx + sway, ty - sz * 0.2);
            ctx.stroke();

            if (tr.kind === 'cypress') {
              const grad = ctx.createRadialGradient(tx + sway, ty - sz * 0.4, 2, tx + sway, ty - sz * 0.2, sz * 0.85);
              grad.addColorStop(0, `rgba(187, 247, 208, ${0.95 * ease})`);
              grad.addColorStop(0.55, `rgba(74, 222, 128, ${0.88 * ease})`);
              grad.addColorStop(1, `rgba(22, 101, 52, ${0.82 * ease})`);
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.ellipse(tx + sway, ty - sz * 0.35, sz * 0.38, sz * 0.72, 0, 0, Math.PI * 2);
              ctx.fill();
            } else {
              ctx.strokeStyle = `rgba(134, 239, 172, ${0.92 * ease})`;
              ctx.lineWidth = Math.max(1.6, sz * 0.11);
              for (let f = -2; f <= 2; f++) {
                const ang = -Math.PI / 2 + f * 0.46;
                ctx.beginPath();
                ctx.moveTo(tx + sway, ty - sz * 0.18);
                ctx.quadraticCurveTo(tx + sway + Math.cos(ang) * sz * 0.65, ty - sz * 0.45, tx + sway + Math.cos(ang) * sz * 0.95, ty - sz * 0.1 + Math.abs(f) * sz * 0.18);
                ctx.stroke();
              }
            }
          });
          ctx.restore();
        }

        if (st.showPolychrome && p > 0.55) {
          const palT = Math.max(0, Math.min(1, (p - 0.56) / 0.36));
          const ease = 1 - Math.pow(1 - palT, 3);
          ctx.save();
          ctx.fillStyle = `rgba(217, 138, 76, ${0.38 * ease})`;
          ctx.fillRect(cw * 0.6, ch * 0.145, cw * 0.38, ch * 0.095);

          const steleH = ch * 0.3 * ease;
          const steleX = cw * 0.39;
          const steleY = ch * 0.46 - steleH;
          const steleW = cw * 0.068;
          const steleGrad = ctx.createLinearGradient(steleX, steleY, steleX + steleW, steleY);
          steleGrad.addColorStop(0, '#f5ebd6');
          steleGrad.addColorStop(0.5, '#fffaf0');
          steleGrad.addColorStop(1, '#cbb694');
          ctx.fillStyle = steleGrad;
          ctx.fillRect(steleX, steleY, steleW, steleH);

          const pavT = Math.max(0, Math.min(1, (p - 0.68) / 0.28));
          if (pavT > 0) {
            const px = cw * 0.46, pw = cw * 0.21, ph = ch * 0.15 * pavT, py = ch * 0.21 - ph * 0.65;
            ctx.fillStyle = `rgba(210, 62, 68, ${0.95 * pavT})`;
            ctx.fillRect(px, py, pw, ph);
            ctx.fillStyle = `rgba(255, 232, 168, ${0.95 * pavT})`;
            const sw = pw / 9;
            for (let i = 0; i < 9; i++) ctx.fillRect(px + i * sw + 2, py - 7 * pavT, sw * 0.62, 7 * pavT);
            ctx.fillStyle = `rgba(253, 242, 224, ${0.88 * pavT})`;
            for (let c = 0; c < 4; c++) ctx.fillRect(px + pw * (0.14 + c * 0.23), py + ph * 0.18, pw * 0.075, ph * 0.78);
          }
          ctx.restore();
        }
      } else {
        const img = photoCacheRef.current[st.sceneId];
        if (img && img.complete && img.naturalWidth > 0) {
          const ir = img.naturalWidth / img.naturalHeight;
          const cr = cw / ch;
          let dw = cw, dh = ch, dx = 0, dy = 0;
          if (ir > cr) { dh = cw / ir; dy = (ch - dh) / 2; }
          else { dw = ch * ir; dx = (cw - dw) / 2; }
          if (!st.arWallMode) { ctx.fillStyle = '#0d0b0a'; ctx.fillRect(0, 0, cw, ch); }
          ctx.save();
          ctx.filter = st.showPolychrome
            ? `grayscale(${Math.round((1 - p) * 92)}%) contrast(${108 + Math.round(p * 18)}%) saturate(${60 + Math.round(p * 115)}%) brightness(${68 + Math.round(p * 38)}%)`
            : 'grayscale(90%) brightness(75%)';
          ctx.globalAlpha = st.arWallMode ? 0.78 : 1;
          ctx.drawImage(img, dx, dy, dw, dh);
          ctx.restore();

          if (st.showPolychrome && p > 0.02) {
            const sweepX = dx + dw * p;
            ctx.save();
            const scanGrad = ctx.createLinearGradient(sweepX - 36, 0, sweepX + 12, 0);
            scanGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
            scanGrad.addColorStop(0.75, 'rgba(56, 189, 248, 0.55)');
            scanGrad.addColorStop(1, 'rgba(255, 214, 10, 0.95)');
            ctx.fillStyle = scanGrad;
            ctx.fillRect(sweepX - 36, dy, 48, dh);
            ctx.restore();
          }
        }
      }

      if (st.torchLight) {
        const lx = pointerRef.current.x * cw;
        const ly = pointerRef.current.y * ch;
        const torchGrad = ctx.createRadialGradient(lx, ly, 12, lx, ly, Math.max(cw, ch) * 0.6);
        torchGrad.addColorStop(0, 'rgba(255, 224, 155, 0.22)');
        torchGrad.addColorStop(1, st.arWallMode ? 'rgba(0,0,0,0.05)' : 'rgba(5, 3, 2, 0.45)');
        ctx.fillStyle = torchGrad;
        ctx.fillRect(0, 0, cw, ch);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative w-full h-full overflow-hidden bg-[#0c0908] text-white select-none"
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        pointerRef.current = { x: (e.clientX - rect.left) / Math.max(1, rect.width), y: (e.clientY - rect.top) / Math.max(1, rect.height) };
      }}
    >
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
          arWallMode ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      <canvas ref={canvasRef} className={`absolute inset-0 w-full h-full z-10 ${arWallMode ? 'mix-blend-screen' : ''}`} />

      {/* Minimal Top Bar */}
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {SCENES.map((sc) => (
            <button
              key={sc.id}
              onClick={() => { setSceneId(sc.id); setProgress(0); setPlaying(true); spatialSound.playFocusHover(); }}
              className={`h-10 px-3.5 text-[12px] font-bold ${sc.id === sceneId ? 'alq-glass-active' : 'alq-glass-pill'}`}
            >
              {isAr ? sc.ar : sc.en}
            </button>
          ))}
        </div>

        <button
          onClick={() => void toggleAR()}
          className={`h-10 px-3.5 text-[12px] font-bold flex items-center gap-1.5 ${arWallMode ? 'alq-glass-cyan' : 'alq-glass-pill'}`}
        >
          {arWallMode ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
          <span>AR</span>
        </button>
      </div>

      {/* Minimal Bottom Glass Control Bar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(94vw,520px)] alq-glass p-2.5 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setPlaying((v) => !v); spatialSound.playPinchTap(); }}
            className="w-9 h-9 rounded-[12px] alq-glass-active flex items-center justify-center shrink-0"
          >
            {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={progress}
            onChange={(e) => { setPlaying(false); setProgress(Number(e.target.value)); }}
            className="flex-1 accent-sky-400 cursor-pointer"
          />
          <span className="font-mono text-[11.5px] font-bold w-9 text-center">{progress}%</span>
          <button
            onClick={() => { setProgress(0); setPlaying(true); spatialSound.playFocusHover(); }}
            className="w-9 h-9 rounded-[12px] bg-white/25 hover:bg-white/40 flex items-center justify-center shrink-0"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-center gap-1.5">
          {[
            { active: showWater, toggle: () => setShowWater((v) => !v), Icon: Droplets, label: isAr ? 'مياه' : 'Water' },
            { active: showGardens, toggle: () => setShowGardens((v) => !v), Icon: Trees, label: isAr ? 'حدائق' : 'Gardens' },
            { active: showPolychrome, toggle: () => setShowPolychrome((v) => !v), Icon: Palette, label: isAr ? 'ألوان' : 'Color' },
            { active: torchLight, toggle: () => setTorchLight((v) => !v), Icon: Flame, label: isAr ? 'شعلة' : 'Torch' },
          ].map(({ active, toggle, Icon, label }) => (
            <button
              key={label}
              onClick={() => { toggle(); spatialSound.playFocusHover(); }}
              className={`h-8 px-3 rounded-[12px] text-[11px] font-bold flex items-center gap-1 transition ${
                active ? 'alq-glass-active' : 'bg-white/15 hover:bg-white/25'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export default LivingReliefProjector;
