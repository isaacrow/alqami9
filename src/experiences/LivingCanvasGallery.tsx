import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Wind, Mic, MicOff, SlidersHorizontal, Upload, Volume2, VolumeX } from 'lucide-react';
import { spatialSound } from '../utils/spatialSound';

type GalleryMode = 'wind' | 'parallax';
type ArtworkPreset = 'karbala-dusk' | 'tigris-baghdad' | 'babylon-gardens';

interface FlyingSheet {
  x: number; y: number; vx: number; vy: number; rot: number; vrot: number; w: number; h: number; gold: boolean; seed: number;
}

export interface LivingCanvasGalleryProps {
  lang?: 'ar' | 'en';
}

export const LivingCanvasGallery: React.FC<LivingCanvasGalleryProps> = ({ lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const [mode, setMode] = useState<GalleryMode>('wind');
  const [preset, setPreset] = useState<ArtworkPreset>('karbala-dusk');
  const [micActive, setMicActive] = useState<boolean>(false);
  const [windAudioOn, setWindAudioOn] = useState<boolean>(false);
  const [breathLevel, setBreathLevel] = useState<number>(0);
  const [blowingManual, setBlowingManual] = useState<boolean>(false);
  const [parallaxVal, setParallaxVal] = useState<number>(0);
  const [customImgUrl, setCustomImgUrl] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const customImgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const windGainRef = useRef<GainNode | null>(null);
  const windFilterRef = useRef<BiquadFilterNode | null>(null);

  const physicsRef = useRef({ windForce: 0, targetWind: 0, parallax: 0, targetParallax: 0, mode, preset, blowingManual });
  physicsRef.current.mode = mode;
  physicsRef.current.preset = preset;
  physicsRef.current.blowingManual = blowingManual;
  physicsRef.current.targetParallax = parallaxVal;

  // Start / Stop real Breath Mic directly inside user click handler (iOS Safari compatible!)
  const toggleMic = useCallback(async () => {
    spatialSound.playPinchTap();
    if (micActive) {
      micStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      micStreamRef.current = null;
      analyserRef.current = null;
      setMicActive(false);
      return;
    }
    try {
      const ctx = audioCtxRef.current || new AudioContext();
      audioCtxRef.current = ctx;
      await ctx.resume();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
      micStreamRef.current = stream;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      src.connect(analyser);
      analyserRef.current = analyser;
      setMicActive(true);
    } catch {
      setMicActive(false);
    }
  }, [micActive]);

  const toggleWindAudio = useCallback(async () => {
    const next = !windAudioOn;
    setWindAudioOn(next);
    if (!next) {
      if (windGainRef.current && audioCtxRef.current) {
        windGainRef.current.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.12);
      }
      return;
    }
    const ctx = audioCtxRef.current || new AudioContext();
    audioCtxRef.current = ctx;
    await ctx.resume();
    if (!windGainRef.current) {
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      noise.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 320;
      filter.Q.value = 1.4;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
      windFilterRef.current = filter;
      windGainRef.current = gain;
    }
  }, [windAudioOn]);

  useEffect(() => {
    return () => {
      micStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      void audioCtxRef.current?.close();
    };
  }, []);

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      customImgRef.current = img;
      setCustomImgUrl(url);
      spatialSound.playAlqamiChime();
    };
    img.src = url;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sheets: FlyingSheet[] = Array.from({ length: 46 }, (_, i) => ({
      x: 0.1 + ((i * 37) % 80) * 0.01,
      y: 0.55 + ((i * 53) % 35) * 0.01,
      vx: 0, vy: 0, rot: ((i * 29) % 360) * (Math.PI / 180), vrot: 0,
      w: 7 + (i % 5) * 2.2, h: 9 + (i % 4) * 2.4, gold: i % 3 === 0, seed: i * 1.7,
    }));

    const freqData = new Uint8Array(128);
    let rafId = 0;
    let last = performance.now();
    let tickCount = 0;

    const paletteFor = (p: ArtworkPreset) => {
      if (p === 'tigris-baghdad') return { skyTop: '#0d3b66', skyMid: '#3a7ca5', skyLow: '#d9dcd6', water: '#1d4e89', dome: '#38bdf8', tree: '#14532d' };
      if (p === 'babylon-gardens') return { skyTop: '#172554', skyMid: '#1d4ed8', skyLow: '#fde68a', water: '#0c4a6e', dome: '#f59e0b', tree: '#166534' };
      return { skyTop: '#0b2545', skyMid: '#1d4e89', skyLow: '#f4d58d', water: '#133c55', dome: '#ffd60a', tree: '#1b4332' };
    };

    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth || 720, h = canvas.clientHeight || 420;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const ph = physicsRef.current;
      const pal = paletteFor(ph.preset);
      const time = now * 0.001;

      let micWind = 0;
      if (analyserRef.current) {
        analyserRef.current.getByteTimeDomainData(freqData);
        let sumSq = 0;
        for (let i = 0; i < freqData.length; i++) { const n = (freqData[i] - 128) / 128; sumSq += n * n; }
        micWind = Math.max(0, Math.min(1, (Math.sqrt(sumSq / freqData.length) - 0.025) * 4.8));
      }

      const rawTarget = Math.max(micWind, ph.blowingManual ? 0.92 : 0);
      ph.targetWind = rawTarget > ph.targetWind ? rawTarget : Math.max(0, ph.targetWind - dt * 1.1);
      ph.windForce += (ph.targetWind - ph.windForce) * Math.min(1, dt * 6.5);
      ph.parallax += (ph.targetParallax - ph.parallax) * Math.min(1, dt * 7.5);

      if (windGainRef.current && windFilterRef.current && audioCtxRef.current && windAudioOn) {
        const nowA = audioCtxRef.current.currentTime;
        windGainRef.current.gain.setTargetAtTime(ph.windForce * 0.16, nowA, 0.08);
        windFilterRef.current.frequency.setTargetAtTime(220 + ph.windForce * 900, nowA, 0.08);
      }

      tickCount++;
      if (tickCount % 4 === 0) setBreathLevel(Math.round(ph.windForce * 100));

      const wind = ph.windForce;
      const px = ph.mode === 'parallax' ? ph.parallax : 0;

      if (customImgRef.current) {
        const pad = w * 0.08;
        ctx.drawImage(customImgRef.current, -pad + px * pad * 0.85, -pad * 0.2, w + pad * 2, h + pad * 0.4);
      } else {
        const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
        sky.addColorStop(0, pal.skyTop);
        sky.addColorStop(0.55, pal.skyMid);
        sky.addColorStop(1, pal.skyLow);
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        // Layer 1: Horizon & Shrine Dome
        ctx.save();
        ctx.translate(px * w * 0.035, 0);
        ctx.fillStyle = 'rgba(255, 240, 195, 0.85)';
        ctx.beginPath();
        ctx.arc(w * 0.74, h * 0.28, Math.min(w, h) * 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(15, 32, 56, 0.45)';
        ctx.beginPath();
        ctx.moveTo(-w * 0.2, h * 0.62);
        ctx.quadraticCurveTo(w * 0.25, h * 0.46, w * 0.52, h * 0.58);
        ctx.quadraticCurveTo(w * 0.82, h * 0.44, w * 1.2, h * 0.60);
        ctx.lineTo(w * 1.2, h); ctx.lineTo(-w * 0.2, h); ctx.closePath(); ctx.fill();

        const domeX = w * 0.56, domeBaseY = h * 0.56;
        ctx.fillStyle = pal.dome;
        ctx.beginPath();
        ctx.arc(domeX, domeBaseY - h * 0.02, w * 0.068, Math.PI, 0);
        ctx.lineTo(domeX + w * 0.068, domeBaseY + h * 0.04);
        ctx.lineTo(domeX - w * 0.068, domeBaseY + h * 0.04);
        ctx.closePath(); ctx.fill();
        for (const offset of [-w * 0.11, w * 0.11]) {
          ctx.fillStyle = '#e5c158';
          ctx.fillRect(domeX + offset - 6, domeBaseY - h * 0.15, 12, h * 0.19);
          ctx.fillStyle = pal.dome;
          ctx.beginPath();
          ctx.arc(domeX + offset, domeBaseY - h * 0.15, 8, Math.PI, 0);
          ctx.fill();
        }
        ctx.restore();

        // Layer 2: Rippled Water
        ctx.save();
        ctx.translate(px * w * 0.06, 0);
        ctx.fillStyle = pal.water;
        ctx.fillRect(-w * 0.2, h * 0.58, w * 1.4, h * 0.2);
        ctx.strokeStyle = 'rgba(255, 240, 195, 0.32)';
        ctx.lineWidth = 1.6;
        for (let r = 0; r < 14; r++) {
          const ry = h * (0.60 + r * 0.013);
          ctx.beginPath();
          for (let x = -w * 0.15; x <= w * 1.15; x += 22) {
            const wy = ry + Math.sin(x * 0.03 + time * (2.5 + wind * 9) + r) * (1.2 + wind * 6.5);
            if (x === -w * 0.15) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
          }
          ctx.stroke();
        }
        ctx.restore();

        // Layer 3: Promenade & Figures
        ctx.save();
        ctx.translate(px * w * 0.1, 0);
        ctx.fillStyle = '#2b211a';
        ctx.fillRect(-w * 0.25, h * 0.74, w * 1.5, h * 0.28);
        [0.22, 0.34, 0.45, 0.62, 0.73].forEach((fxr, idx) => {
          const fx = w * fxr, fy = h * 0.77;
          const lean = wind * 14 + Math.sin(time * 2 + idx) * (1 + wind * 4);
          ctx.fillStyle = idx % 2 === 0 ? '#1d4ed8' : '#0f766e';
          ctx.beginPath();
          ctx.moveTo(fx - 12, fy);
          ctx.quadraticCurveTo(fx + lean * 0.5, fy - 34, fx + lean, fy - 54);
          ctx.lineTo(fx + 14 + lean * 0.6, fy - 48);
          ctx.lineTo(fx + 16, fy); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#f5e6cc';
          ctx.beginPath(); ctx.arc(fx + lean + 2, fy - 62, 8.5, 0, Math.PI * 2); ctx.fill();
        });
        ctx.restore();

        // Layer 4: Wind-Bending Trees
        ctx.save();
        ctx.translate(px * w * 0.14, 0);
        [0.14, 0.21, 0.86].forEach((txr, idx) => {
          const bx = w * txr, by = h * 0.82, treeH = h * (idx === 1 ? 0.56 : 0.48);
          const bend = (wind * 115 + Math.sin(time * (2.2 + wind * 8) + idx) * (4 + wind * 24)) * (idx === 2 ? 0.85 : 1);
          ctx.strokeStyle = '#1c1510';
          ctx.lineWidth = idx === 1 ? 9 : 7;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(bx + bend * 0.35, by - treeH * 0.55, bx + bend, by - treeH);
          ctx.stroke();

          const tipX = bx + bend, tipY = by - treeH;
          ctx.strokeStyle = pal.tree;
          ctx.lineWidth = 3.5;
          for (let f = -3; f <= 3; f++) {
            const baseAng = -Math.PI / 2 + f * 0.38 + wind * 0.55;
            const flutter = Math.sin(time * (4 + wind * 14) + f * 2) * (3 + wind * 10);
            ctx.beginPath();
            ctx.moveTo(tipX, tipY);
            ctx.quadraticCurveTo(tipX + Math.cos(baseAng) * 34 + wind * 25, tipY + Math.sin(baseAng) * 28 + flutter, tipX + Math.cos(baseAng) * 62 + wind * 44, tipY + Math.sin(baseAng) * 22 + 18 + flutter);
            ctx.stroke();
          }
        });
        ctx.restore();

        // Layer 5: Foreground Pillars (strongest parallax)
        if (ph.mode === 'parallax') {
          ctx.save();
          ctx.translate(px * w * 0.24, 0);
          ctx.fillStyle = '#18120e';
          ctx.fillRect(w * 0.04, 0, w * 0.055, h);
          ctx.fillRect(w * 0.905, 0, w * 0.055, h);
          ctx.fillRect(-w * 0.3, 0, w * 1.6, h * 0.075);
          const lx = w * 0.5, ls = Math.sin(time * 2.4) * 5 + px * 16;
          ctx.strokeStyle = '#d4a537';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(lx, h * 0.075); ctx.lineTo(lx + ls, h * 0.19); ctx.stroke();
          ctx.fillStyle = '#ffd60a';
          ctx.beginPath(); ctx.ellipse(lx + ls, h * 0.21, 9, 13, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
      }

      // Wind-blown manuscript sheets
      ctx.save();
      sheets.forEach((s) => {
        if (wind > 0.06) {
          s.vx += (wind * 0.65 + Math.sin(time * 3 + s.seed) * 0.08) * dt;
          s.vy += (-wind * 0.52 + Math.cos(time * 4 + s.seed) * 0.16) * dt;
          s.vrot += (wind * 4.5 + Math.sin(s.seed) * 2) * dt;
        } else {
          s.vx *= 0.95; s.vy += 0.18 * dt; s.vrot *= 0.94;
        }
        s.vx = Math.max(-0.5, Math.min(1.4, s.vx));
        s.vy = Math.max(-0.9, Math.min(0.45, s.vy));
        s.x += s.vx * dt; s.y += s.vy * dt; s.rot += s.vrot * dt;
        if (s.x > 1.08) { s.x = -0.05; s.y = 0.35 + ((s.seed * 17) % 50) * 0.01; }
        if (s.y < -0.08) { s.y = 0.82; s.x = ((s.seed * 23) % 70) * 0.01; }
        if (s.y > 0.88) { s.y = 0.88; s.vy = 0; s.vx *= 0.85; }
        ctx.save();
        ctx.translate(s.x * w, s.y * h);
        ctx.rotate(s.rot);
        ctx.fillStyle = s.gold ? 'rgba(255, 224, 130, 0.92)' : 'rgba(250, 245, 232, 0.92)';
        ctx.fillRect(-s.w / 2, -s.h / 2, s.w, s.h);
        ctx.restore();
      });
      ctx.restore();
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [windAudioOn]);

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative w-full h-full overflow-hidden flex flex-col items-center justify-between px-4 py-3 select-none text-white"
      style={{ background: 'radial-gradient(ellipse at 50% 18%, #3c342b 0%, #1d1915 48%, #0d0b0a 100%)' }}
    >
      <input ref={fileInputRef} type="file" accept="image/*" onChange={handleUpload} className="hidden" />

      {/* Minimal Top Glass Strip */}
      <div className="relative z-20 w-full max-w-[820px] flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex p-1 alq-glass gap-1">
          <button onClick={() => setMode('wind')} className={`h-8 px-3 rounded-[12px] text-[12px] font-bold flex items-center gap-1.5 ${mode === 'wind' ? 'alq-glass-active' : 'hover:bg-white/20'}`}>
            <Wind className="w-3.5 h-3.5" />
            <span>{t('الريح', 'Wind')}</span>
          </button>
          <button onClick={() => setMode('parallax')} className={`h-8 px-3 rounded-[12px] text-[12px] font-bold flex items-center gap-1.5 ${mode === 'parallax' ? 'alq-glass-active' : 'hover:bg-white/20'}`}>
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{t('العمق', 'Depth')}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {([
            ['karbala-dusk', t('كربلاء', 'Karbala')],
            ['tigris-baghdad', t('دجلة', 'Tigris')],
            ['babylon-gardens', t('بابل', 'Babylon')],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => { setCustomImgUrl(null); customImgRef.current = null; setPreset(id); }}
              className={`h-9 px-3 text-[11.5px] font-bold ${!customImgUrl && preset === id ? 'alq-glass-active' : 'alq-glass-pill'}`}
            >
              {label}
            </button>
          ))}
          <button onClick={() => fileInputRef.current?.click()} className="h-9 w-9 alq-glass-pill flex items-center justify-center" aria-label="Upload">
            <Upload className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Museum Wooden Frame */}
      <div className="relative z-10 flex-1 w-full max-w-[820px] flex items-center justify-center py-3 min-h-0">
        <div
          className="relative w-full max-h-full aspect-[16/10] rounded-[12px] p-[14px] sm:p-[18px] shadow-[0_32px_80px_rgba(0,0,0,0.85)]"
          style={{ background: 'linear-gradient(145deg, #6e4a2e 0%, #4b311d 48%, #342113 100%)' }}
        >
          <div className="relative w-full h-full rounded-[4px] overflow-hidden bg-black">
            <canvas
              ref={canvasRef}
              onPointerMove={(e) => {
                if (mode === 'wind' && e.buttons > 0) physicsRef.current.targetWind = Math.min(1, physicsRef.current.targetWind + 0.14);
              }}
              className="w-full h-full block"
            />
          </div>
        </div>
      </div>

      {/* Minimal Bottom Glass Pedestal */}
      <div className="relative z-20 w-full max-w-[660px] alq-glass p-2.5">
        {mode === 'wind' ? (
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => void toggleMic()} className={`h-10 px-4 text-[12px] font-bold flex items-center gap-1.5 ${micActive ? 'alq-glass-cyan' : 'alq-glass-pill'}`}>
              {micActive ? <Mic className="w-4 h-4 animate-pulse" /> : <MicOff className="w-4 h-4" />}
              <span>{t('ميكروفون', 'Mic')}</span>
            </button>

            <button
              onPointerDown={() => setBlowingManual(true)}
              onPointerUp={() => setBlowingManual(false)}
              onPointerLeave={() => setBlowingManual(false)}
              className={`h-10 px-4 text-[12px] font-bold flex items-center gap-1.5 ${blowingManual ? 'alq-glass-active' : 'alq-glass-pill'}`}
            >
              <Wind className="w-4 h-4" />
              <span>{t('انفخ', 'Blow')}</span>
            </button>

            <button onClick={() => void toggleWindAudio()} className="h-10 w-10 alq-glass-pill flex items-center justify-center" aria-label="Sound">
              {windAudioOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <div className="flex items-center gap-2 flex-1 min-w-[120px] px-2">
              <div className="flex-1 h-2 rounded-full bg-white/25 overflow-hidden">
                <div className="h-full rounded-full bg-white transition-all duration-75" style={{ width: `${breathLevel}%` }} />
              </div>
              <span className="font-mono text-[11px] font-bold w-8 text-end">{breathLevel}%</span>
            </div>
          </div>
        ) : (
          <div className="relative w-full h-11 rounded-xl bg-black/25 flex items-center px-5">
            <div className="w-full h-1.5 rounded-full bg-white/35" />
            <input
              type="range"
              min={-100}
              max={100}
              value={Math.round(parallaxVal * 100)}
              onChange={(e) => setParallaxVal(Number(e.target.value) / 100)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-20"
            />
            <div
              style={{ left: `calc(${((parallaxVal + 1) / 2) * 86 + 7}%)` }}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-12 h-8 rounded-t-xl rounded-b-md bg-gradient-to-b from-[#a47148] to-[#6f4518] border border-amber-200/60 shadow-lg pointer-events-none"
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default LivingCanvasGallery;
