import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  MapPin,
  Sparkles,
  Stars,
  History,
  Compass,
  Camera,
  CameraOff,
  Search,
  Award,
  Navigation,
} from 'lucide-react';
import { IRAQ_MONUMENTS, IraqMonument } from '../../data/iraqMonuments';
import { ALQAMI_ARTIFACTS } from '../../data/alqamiArtifacts';
import { assetUrl } from '../../utils/assetUrl';
import { disposeObject, downscaleTextures, getDracoLoader } from '../../utils/modelMemory';
import { spatialSound } from '../../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from '../arCamera';
import {
  BABYLONIAN_CONSTELLATIONS,
  KARBALA_LAT,
  KARBALA_LON,
  geoBearingDegrees,
  geoDistanceMeters,
  starHorizontal,
} from './prayerMath';
import { ARCameraVideo, ARTogglePill, useLiveARCamera } from './LiveARBackdrop';

type IraqTool = 'map' | 'geo-ar' | 'sky' | 'globe' | 'then-now';

export interface IraqHeritageLabProps {
  lang?: 'ar' | 'en';
}

export const IraqHeritageLab: React.FC<IraqHeritageLabProps> = ({ lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const [tool, setTool] = useState<IraqTool>('map');
  const [selected, setSelected] = useState<IraqMonument>(
    () => IRAQ_MONUMENTS.find((m) => m.id === 'Q3250647') || IRAQ_MONUMENTS[0]
  );
  const [coords, setCoords] = useState<{ lat: number; lon: number }>({ lat: KARBALA_LAT, lon: KARBALA_LON });
  const [heading, setHeading] = useState<number>(0);

  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => { /* fallback Karbala */ },
      { enableHighAccuracy: false, timeout: 6000 }
    );
  }, []);

  useEffect(() => {
    const onOrient = (e: DeviceOrientationEvent) => {
      const webkit = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof webkit === 'number' && Number.isFinite(webkit)) {
        setHeading(webkit);
      } else if (e.alpha != null) {
        setHeading((360 - e.alpha) % 360);
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, []);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full flex flex-col bg-[#070a12] text-white overflow-hidden">
      {/* Compact Sub-Tool Switcher */}
      <div className="shrink-0 z-20 flex items-center justify-start sm:justify-center gap-1.5 px-3 py-2 bg-black/25 backdrop-blur-md overflow-x-auto [scrollbar-width:none]">
        {[
          { id: 'map' as IraqTool, ar: 'خريطة العراق (48)', en: 'Iraq Map (48)', Icon: MapPin },
          { id: 'geo-ar' as IraqTool, ar: 'معالم AR حية', en: 'Geo-AR', Icon: Compass },
          { id: 'sky' as IraqTool, ar: 'السماء البابلية', en: 'Babylonian Sky', Icon: Stars },
          { id: 'globe' as IraqTool, ar: 'كرة الرمال AR', en: 'Snow Globe AR', Icon: Sparkles },
          { id: 'then-now' as IraqTool, ar: 'الأمس واليوم AR', en: 'Then & Now AR', Icon: History },
        ].map(({ id, ar, en, Icon }) => (
          <button
            key={id}
            onClick={() => {
              spatialSound.playPinchTap();
              setTool(id);
            }}
            className={`h-8 px-3 text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap ${
              tool === id ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{isAr ? ar : en}</span>
          </button>
        ))}
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden">
        {tool === 'map' && (
          <IraqMonumentsMap
            lang={lang}
            selected={selected}
            onSelect={setSelected}
            coords={coords}
            heading={heading}
            onOpenTool={(next) => setTool(next)}
          />
        )}
        {tool === 'geo-ar' && <GeoARMonumentView lang={lang} monument={selected} coords={coords} />}
        {tool === 'sky' && <BabylonianSkyAR lang={lang} coords={coords} />}
        {tool === 'globe' && <GoldenSandGlobe lang={lang} monument={selected} />}
        {tool === 'then-now' && <ThenNowCamera lang={lang} monument={selected} />}
      </div>
    </div>
  );
};

// ── 1. IRAQ 48 MONUMENTS INTERACTIVE MAP & GEO-AR RADAR ──────────────────────────────────────────────────────────
const IraqMonumentsMap: React.FC<{
  lang: 'ar' | 'en';
  selected: IraqMonument;
  onSelect: (m: IraqMonument) => void;
  coords: { lat: number; lon: number };
  heading: number;
  onOpenTool: (t: IraqTool) => void;
}> = ({ lang, selected, onSelect, coords, heading, onOpenTool }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [search, setSearch] = useState('');
  const [unescoOnly, setUnescoOnly] = useState(false);

  // Project Iraq bounding box (lat 29.0..37.5, lon 38.8..48.8) onto clean SVG coordinates
  const project = (lat: number, lon: number) => ({
    x: ((lon - 38.6) / (48.9 - 38.6)) * 100,
    y: (1 - (lat - 29.0) / (37.5 - 29.0)) * 100,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return IRAQ_MONUMENTS.filter((m) => {
      if (unescoOnly && !m.isWorldHeritage) return false;
      if (!q) return true;
      return `${m.nameAr} ${m.nameEn} ${m.summaryAr} ${m.summaryEn}`.toLowerCase().includes(q);
    });
  }, [search, unescoOnly]);

  const distKm = geoDistanceMeters(coords.lat, coords.lon, selected.latitude, selected.longitude) / 1000;
  const bearing = geoBearingDegrees(coords.lat, coords.lon, selected.latitude, selected.longitude);
  const relBearing = bearing - heading;

  return (
    <div className="w-full h-full grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-3 p-3 overflow-y-auto lg:overflow-hidden">
      {/* Interactive SVG Iraq Heritage Map + Geo-AR Compass */}
      <div className="relative min-h-[340px] lg:min-h-0 alq-glass overflow-hidden flex items-center justify-center bg-[#090e1a]">
        <svg viewBox="0 0 100 100" className="w-full h-full max-w-[680px] p-4 select-none">
          {/* Subtle lat/lon grid */}
          {[20, 40, 60, 80].map((v) => (
            <g key={v} stroke="rgba(255,255,255,0.08)" strokeWidth="0.25">
              <line x1={v} y1={0} x2={v} y2={100} />
              <line x1={0} y1={v} x2={100} y2={v} />
            </g>
          ))}
          {/* Stylized Tigris & Euphrates rivers */}
          <path
            d="M 38,8 Q 48,30 55,48 T 74,78 L 88,92"
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="0.9"
            strokeDasharray="1.6 1.2"
          />
          <path
            d="M 22,22 Q 40,42 52,60 T 76,82 L 88,92"
            fill="none"
            stroke="rgba(255,255,255,0.18)"
            strokeWidth="0.85"
            strokeDasharray="1.6 1.2"
          />
          {/* User Position Pulse */}
          {(() => {
            const u = project(coords.lat, coords.lon);
            return (
              <g transform={`translate(${u.x}, ${u.y})`}>
                <circle r="2.6" fill="rgba(52,211,153,0.25)" />
                <circle r="1.1" fill="#34d399" />
              </g>
            );
          })()}
          {/* 48 Monument Pins */}
          {filtered.map((m) => {
            const pt = project(m.latitude, m.longitude);
            const isSel = m.id === selected.id;
            return (
              <g
                key={m.id}
                transform={`translate(${pt.x}, ${pt.y})`}
                onClick={() => {
                  onSelect(m);
                  spatialSound.playFocusHover();
                }}
                className="cursor-pointer"
              >
                {isSel && <circle r="3.4" fill="rgba(255,255,255,0.32)" stroke="#ffffff" strokeWidth="0.4" />}
                <circle
                  r={isSel ? 1.8 : m.isWorldHeritage ? 1.45 : 1.1}
                  fill={isSel ? '#ffffff' : m.isWorldHeritage ? '#fbbf24' : 'rgba(255,255,255,0.72)'}
                />
              </g>
            );
          })}
        </svg>

        {/* Live Geo-AR Radar Overlay Card */}
        <div className="absolute bottom-3 inset-x-3 alq-glass p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {selected.imageURL && (
              <img src={selected.imageURL} alt={selected.nameEn} className="w-14 h-14 rounded-xl object-cover shrink-0 bg-black/40" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[13.5px] font-bold truncate">{isAr ? selected.nameAr : selected.nameEn}</span>
                {selected.isWorldHeritage && (
                  <span className="px-1.5 py-0.5 rounded-md bg-white/25 text-[9.5px] font-bold flex items-center gap-0.5 shrink-0">
                    <Award className="w-2.5 h-2.5" /> UNESCO
                  </span>
                )}
              </div>
              <div className="text-[11px] opacity-85 truncate">{isAr ? selected.summaryAr : selected.summaryEn}</div>
              <div className="text-[10.5px] font-mono opacity-80 mt-0.5 flex items-center gap-2">
                <span>{distKm < 1 ? `${Math.round(distKm * 1000)} m` : `${distKm.toFixed(1)} km`}</span>
                {selected.height && <span>· {selected.height}m {t('ارتفاع', 'tall')}</span>}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="w-10 h-10 rounded-full bg-white/20 border border-white/40 flex items-center justify-center" title={t('الاتجاه', 'Bearing')}>
              <Navigation
                className="w-4 h-4 transition-transform duration-200"
                style={{ transform: `rotate(${relBearing}deg)` }}
              />
            </div>
            <button onClick={() => onOpenTool('geo-ar')} className="h-9 px-3 alq-glass-active text-[11px] font-bold">
              {t('عرض AR', 'Geo-AR')}
            </button>
            <button onClick={() => onOpenTool('globe')} className="h-9 px-3 alq-glass-pill text-[11px] font-bold">
              {t('كرة الرمال', 'Globe')}
            </button>
            <button onClick={() => onOpenTool('then-now')} className="h-9 px-3 alq-glass-pill text-[11px] font-bold">
              {t('الأمس واليوم', 'Then & Now')}
            </button>
          </div>
        </div>
      </div>

      {/* Right Scrollable Monument Directory */}
      <div className="alq-glass flex flex-col overflow-hidden max-h-[360px] lg:max-h-none">
        <div className="p-2.5 border-b border-white/25 flex items-center gap-2">
          <Search className="w-4 h-4 shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('ابحث في ٤٨ معلماً…', 'Search 48 monuments…')}
            className="flex-1 bg-transparent text-[12px] outline-none placeholder:text-white/70"
          />
          <button
            onClick={() => setUnescoOnly((v) => !v)}
            className={`px-2 py-1 rounded-lg text-[10px] font-bold ${unescoOnly ? 'alq-glass-active' : 'bg-white/20'}`}
          >
            UNESCO
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {filtered.map((m) => (
            <button
              key={m.id}
              onClick={() => {
                onSelect(m);
                spatialSound.playFocusHover();
              }}
              className={`w-full p-2 rounded-xl flex items-center gap-2.5 text-start transition ${
                m.id === selected.id ? 'alq-glass-active' : 'hover:bg-white/15'
              }`}
            >
              {m.imageURL ? (
                <img src={m.imageURL} alt={m.nameEn} loading="lazy" className="w-10 h-10 rounded-lg object-cover shrink-0 bg-black/40" />
              ) : (
                <div className="w-10 h-10 rounded-lg bg-white/20 flex items-center justify-center shrink-0">
                  <MapPin className="w-4 h-4" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-bold truncate">{isAr ? m.nameAr : m.nameEn}</div>
                <div className="text-[10px] opacity-75 truncate">
                  {m.height ? `${m.height}m · ` : ''}
                  {m.isWorldHeritage ? 'UNESCO · ' : ''}
                  {isAr ? m.summaryAr : m.summaryEn}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

// ── 1B. REAL LIVE-CAMERA GEO-AR MONUMENT VIEW (GeoARView.swift) ──────────────────────────────────────────────────
const GeoARMonumentView: React.FC<{ lang: 'ar' | 'en'; monument: IraqMonument; coords: { lat: number; lon: number } }> = ({
  lang,
  monument,
  coords,
}) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const { videoRef, arOn, busy, gyroRef, toggleAR } = useLiveARCamera(true, 'environment');
  const [scale1to1, setScale1to1] = useState(true);
  const [relAngle, setRelAngle] = useState(0);

  const distM = geoDistanceMeters(coords.lat, coords.lon, monument.latitude, monument.longitude);
  const bearing = geoBearingDegrees(coords.lat, coords.lon, monument.latitude, monument.longitude);

  useEffect(() => {
    const id = window.setInterval(() => {
      let diff = bearing - gyroRef.current.heading;
      while (diff > 180) diff -= 360;
      while (diff < -180) diff += 360;
      setRelAngle(diff);
    }, 60);
    return () => window.clearInterval(id);
  }, [bearing, gyroRef]);

  // Project monument floating beacon horizontally onto the live AR camera field of view (~70 deg FOV)
  const screenX = Math.max(8, Math.min(92, 50 + (relAngle / 42) * 50));

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#070b14]">
      <ARCameraVideo videoRef={videoRef} arOn={arOn} />

      {/* Floating AR Monument Horizon Pin over Live Camera */}
      <div
        style={{ left: `${screenX}%`, top: '44%', transform: 'translate(-50%, -50%)' }}
        className="absolute z-10 flex flex-col items-center gap-2 transition-[left] duration-100 pointer-events-none"
      >
        <div className="alq-glass p-2.5 flex flex-col items-center gap-1.5 text-center w-[210px] shadow-2xl">
          {monument.imageURL && (
            <img
              src={monument.imageURL}
              alt={monument.nameEn}
              className={`w-full rounded-xl object-cover ${scale1to1 ? 'h-32' : 'h-20'}`}
            />
          )}
          <div className="text-[13px] font-extrabold">{isAr ? monument.nameAr : monument.nameEn}</div>
          <div className="font-mono text-[11px] opacity-85">
            {distM < 1000 ? `${Math.round(distM)} m` : `${(distM / 1000).toFixed(1)} km`} · {monument.height || 20}m
          </div>
        </div>
        <div className="w-0.5 h-16 bg-gradient-to-b from-white to-transparent" />
        <div className="w-4 h-4 rounded-full border-2 border-white bg-white/40 shadow-[0_0_20px_#fff]" />
      </div>

      {/* Top AR Controls */}
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2">
        <div className="alq-glass px-3.5 py-2 text-[11.5px] font-bold flex items-center gap-2">
          <Navigation className="w-4 h-4 transition-transform" style={{ transform: `rotate(${relAngle}deg)` }} />
          <span>{Math.round(bearing)}° · {isAr ? monument.nameAr : monument.nameEn}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setScale1to1((v) => !v)}
            className={`h-9 px-3 text-[11px] font-bold ${scale1to1 ? 'alq-glass-active' : 'alq-glass-pill'}`}
          >
            {scale1to1 ? '1:1' : t('طاولة', 'Table')}
          </button>
          <ARTogglePill arOn={arOn} busy={busy} onClick={() => void toggleAR()} />
        </div>
      </div>
    </div>
  );
};

// ── 2. BABYLONIAN SKY AR (Exact MUL.APIN J2000 Astronomical Sky Engine!) ─────────────────────────────────────────
const BabylonianSkyAR: React.FC<{ lang: 'ar' | 'en'; coords: { lat: number; lon: number } }> = ({ lang, coords }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camOn, setCamOn] = useState(false);
  const viewRef = useRef({ az: 1.8, alt: 0.55, gyro: false });

  const toggleCam = async () => {
    spatialSound.playPinchTap();
    if (camOn) {
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCamOn(false);
      return;
    }
    await requestGyroPermission();
    viewRef.current.gyro = true;
    if (videoRef.current) {
      try {
        const { stream } = await startLiveCamera(videoRef.current, 'environment');
        streamRef.current = stream;
        setCamOn(true);
      } catch {
        setCamOn(false);
      }
    }
  };

  useEffect(() => {
    const onOrient = (e: DeviceOrientationEvent) => {
      if (!viewRef.current.gyro) return;
      const webkit = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof webkit === 'number' && Number.isFinite(webkit)) {
        viewRef.current.az = (webkit * Math.PI) / 180;
      } else if (e.alpha != null) {
        viewRef.current.az = ((360 - e.alpha) * Math.PI) / 180;
      }
      if (e.beta != null) {
        viewRef.current.alt = THREE.MathUtils.clamp(((e.beta - 90) * Math.PI) / 180, -0.4, Math.PI / 2);
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => {
      window.removeEventListener('deviceorientation', onOrient);
      stopLiveCamera(streamRef.current, videoRef.current);
    };
  }, []);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    // Background ambient field stars
    const bgStars = Array.from({ length: 240 }, (_, i) => ({
      az: ((i * 7919) % 1000) / 1000 * Math.PI * 2,
      alt: (((i * 104729) % 1000) / 1000) * Math.PI * 0.9 - 0.35,
      r: 0.8 + (i % 3) * 0.55,
    }));

    let dragging = false;
    let lx = 0;
    let ly = 0;
    const onDown = (e: PointerEvent) => { dragging = true; lx = e.clientX; ly = e.clientY; viewRef.current.gyro = false; };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      viewRef.current.az -= (e.clientX - lx) * 0.0055;
      viewRef.current.alt = THREE.MathUtils.clamp(viewRef.current.alt + (e.clientY - ly) * 0.0055, -0.4, Math.PI / 2 - 0.05);
      lx = e.clientX;
      ly = e.clientY;
    };
    const onUp = () => { dragging = false; };
    c.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    let rafId = 0;
    const draw = () => {
      rafId = requestAnimationFrame(draw);
      const rect = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (c.width !== Math.floor(rect.width * dpr) || c.height !== Math.floor(rect.height * dpr)) {
        c.width = Math.max(1, Math.floor(rect.width * dpr));
        c.height = Math.max(1, Math.floor(rect.height * dpr));
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = rect.width;
      const h = rect.height;
      ctx.clearRect(0, 0, w, h);

      if (!camOn) {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#040814');
        g.addColorStop(0.7, '#0b142a');
        g.addColorStop(1, '#191a2e');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      const vAz = viewRef.current.az;
      const vAlt = viewRef.current.alt;
      const fov = 1.18;
      const projectSky = (alt: number, az: number) => {
        let dAz = az - vAz;
        while (dAz > Math.PI) dAz -= Math.PI * 2;
        while (dAz < -Math.PI) dAz += Math.PI * 2;
        const dAlt = alt - vAlt;
        if (Math.abs(dAz) > fov || Math.abs(dAlt) > fov) return null;
        return { x: w * 0.5 + (dAz / fov) * w * 0.68, y: h * 0.5 - (dAlt / fov) * h * 0.68 };
      };

      // Ambient stars
      ctx.fillStyle = 'rgba(255,248,230,0.45)';
      for (const s of bgStars) {
        const p = projectSky(s.alt, s.az);
        if (!p) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Real-time MUL.APIN Babylonian Constellations!
      const now = new Date();
      for (const con of BABYLONIAN_CONSTELLATIONS) {
        const pts = con.stars.map((st) => {
          const { alt, az } = starHorizontal(st, coords.lat, coords.lon, now);
          return { alt, az, p: projectSky(alt, az) };
        });

        ctx.strokeStyle = 'rgba(250, 204, 110, 0.72)';
        ctx.lineWidth = 1.8;
        for (const [a, b] of con.lines) {
          const pa = pts[a]?.p;
          const pb = pts[b]?.p;
          if (pa && pb) {
            ctx.beginPath();
            ctx.moveTo(pa.x, pa.y);
            ctx.lineTo(pb.x, pb.y);
            ctx.stroke();
          }
        }

        let sumX = 0, sumY = 0, nVis = 0;
        for (const pt of pts) {
          if (!pt.p) continue;
          sumX += pt.p.x;
          sumY += pt.p.y;
          nVis++;
          const grad = ctx.createRadialGradient(pt.p.x, pt.p.y, 0.5, pt.p.x, pt.p.y, 9);
          grad.addColorStop(0, 'rgba(255,250,225,1)');
          grad.addColorStop(0.4, 'rgba(250,204,110,0.65)');
          grad.addColorStop(1, 'rgba(250,204,110,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pt.p.x, pt.p.y, 9, 0, Math.PI * 2);
          ctx.fill();
        }

        if (nVis > 0) {
          ctx.font = 'bold 13px system-ui, sans-serif';
          ctx.fillStyle = '#fff8e1';
          ctx.textAlign = 'center';
          ctx.fillText(isAr ? con.ar : con.en, sumX / nVis, sumY / nVis - 14);
        }
      }

      // Cardinal compass markers on horizon (alt = 0)
      const cardinals = [
        { az: 0, label: isAr ? 'شمال N' : 'N' },
        { az: Math.PI / 2, label: isAr ? 'شرق E' : 'E' },
        { az: Math.PI, label: isAr ? 'جنوب S' : 'S' },
        { az: (Math.PI * 3) / 2, label: isAr ? 'غرب W' : 'W' },
      ];
      ctx.font = 'bold 11px monospace';
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      for (const cd of cardinals) {
        const p = projectSky(0, cd.az);
        if (p) ctx.fillText(cd.label, p.x, p.y);
      }
    };
    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      c.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [camOn, coords, isAr]);

  return (
    <div className="relative w-full h-full overflow-hidden">
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover ${camOn ? 'opacity-85' : 'opacity-0 pointer-events-none'}`}
      />
      <canvas ref={canvasRef} className="absolute inset-0 z-10 w-full h-full cursor-grab active:cursor-grabbing" />

      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto alq-glass px-3.5 py-2 text-[11.5px] font-bold flex items-center gap-2">
          <Compass className="w-4 h-4" />
          <span>{t('ألواح «مول أبين» البابلية — اسحب أو ارفع الهاتف', 'MUL.APIN Babylonian Sky — Drag or Aim Skyward')}</span>
        </div>
        <button onClick={() => void toggleCam()} className={`pointer-events-auto h-9 px-3 text-[11.5px] font-bold flex items-center gap-1.5 ${camOn ? 'alq-glass-active' : 'alq-glass-pill'}`}>
          {camOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
          <span>{camOn ? 'AR ON' : 'AR'}</span>
        </button>
      </div>
    </div>
  );
};

// ── 3. SHAKEABLE GOLDEN SAND SNOW GLOBE IN REAL LIVE-CAMERA AR! ────
const GoldenSandGlobe: React.FC<{ lang: 'ar' | 'en'; monument: IraqMonument }> = ({ lang, monument }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const swirlImpulseRef = useRef<number>(0.85);
  const { videoRef, arOn, busy, gyroRef, toggleAR } = useLiveARCamera(true, 'environment');

  const featuredGlb = useMemo(() => {
    const a = ALQAMI_ARTIFACTS.find((x) => Boolean(x.model?.glb) && !x.model.flat && x.id === 'KFL-KSH-2165')
      || ALQAMI_ARTIFACTS.find((x) => Boolean(x.model?.glb) && !x.model.flat);
    if (!a?.model.glb) return null;
    return a.model.glb.includes('/models/alkafeel/')
      ? a.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
      : a.model.glb;
  }, []);

  useEffect(() => {
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (!a) return;
      const g = Math.hypot(a.x || 0, a.y || 0, a.z || 0) / 9.81;
      if (g > 1.9) {
        swirlImpulseRef.current = Math.min(1.3, swirlImpulseRef.current + 0.7);
      }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 50);
    camera.position.set(0, 0.45, 3.2);
    camera.lookAt(0, 0.15, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    container.replaceChildren(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfff6e5, 0x26211c, 1.8));
    const sun = new THREE.DirectionalLight(0xffe6b3, 2.4);
    sun.position.set(3, 5, 4);
    scene.add(sun);

    const root = new THREE.Group();
    scene.add(root);

    // Dark wood pedestal + gold band (exact SnowGlobeView.swift proportions!)
    const baseGeo = new THREE.CylinderGeometry(0.76, 0.88, 0.42, 48);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x3b2314, roughness: 0.48, metalness: 0.1 });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.68;
    root.add(baseMesh);

    const bandGeo = new THREE.CylinderGeometry(0.80, 0.81, 0.08, 48);
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xd9b061, roughness: 0.24, metalness: 0.92 });
    const bandMesh = new THREE.Mesh(bandGeo, bandMat);
    bandMesh.position.y = -0.50;
    root.add(bandMesh);

    // Glass Sphere
    const globeR = 0.96;
    const globeGeo = new THREE.SphereGeometry(globeR, 48, 36);
    const globeMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.05,
      metalness: 0.08,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    const globeMesh = new THREE.Mesh(globeGeo, globeMat);
    globeMesh.position.y = 0.32;
    root.add(globeMesh);

    // Miniature artifact inside globe
    let loadedModel: THREE.Object3D | null = null;
    if (featuredGlb) {
      const loader = new GLTFLoader();
      loader.setDRACOLoader(getDracoLoader());
      loader.setMeshoptDecoder(MeshoptDecoder);
      loader.load(assetUrl(featuredGlb), (gltf) => {
        downscaleTextures(gltf.scene, 512);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const sz = box.getSize(new THREE.Vector3());
        const ctr = box.getCenter(new THREE.Vector3());
        const s = 0.92 / (Math.max(sz.x, sz.y, sz.z) || 1);
        gltf.scene.scale.setScalar(s);
        gltf.scene.position.set(-ctr.x * s, 0.02 - ctr.y * s, -ctr.z * s);
        loadedModel = gltf.scene;
        root.add(gltf.scene);
      });
    }

    // 800 Golden Sand Grains with swirling physics + gravity settling
    const count = 800;
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    const center = new THREE.Vector3(0, 0.32, 0);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * (globeR * 0.78);
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = -0.45 + Math.random() * 0.14;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const sandGeo = new THREE.BufferGeometry();
    sandGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const sandMat = new THREE.PointsMaterial({
      color: 0xf6cf71,
      size: 0.026,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sandPts = new THREE.Points(sandGeo, sandMat);
    root.add(sandPts);

    let yaw = 0;
    let dragging = false;
    let lx = 0;
    const onDown = (e: PointerEvent) => { dragging = true; lx = e.clientX; };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      yaw += (e.clientX - lx) * 0.01;
      lx = e.clientX;
    };
    const onUp = () => { dragging = false; };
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
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.04, clock.getDelta());
      const g = gyroRef.current;
      root.rotation.y = yaw + clock.elapsedTime * 0.18 + (g.active ? g.yaw * 0.65 : 0);
      root.rotation.x = g.active ? g.pitch * 0.35 : 0;

      if (swirlImpulseRef.current > 0.02) {
        const imp = swirlImpulseRef.current;
        swirlImpulseRef.current *= 0.9;
        for (let i = 0; i < count; i++) {
          const x = pos[i * 3];
          const z = pos[i * 3 + 2];
          vel[i * 3] += (-z * 2.4 + (Math.random() - 0.5) * 1.4) * imp * dt * 10;
          vel[i * 3 + 1] += (0.8 + Math.random() * 1.8) * imp * dt * 8;
          vel[i * 3 + 2] += (x * 2.4 + (Math.random() - 0.5) * 1.4) * imp * dt * 10;
        }
      }

      const pAttr = sandGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        vel[i * 3] *= 0.975;
        vel[i * 3 + 1] = vel[i * 3 + 1] * 0.975 - 0.42 * dt;
        vel[i * 3 + 2] *= 0.975;
        let x = pos[i * 3] + vel[i * 3] * dt;
        let y = pos[i * 3 + 1] + vel[i * 3 + 1] * dt;
        let z = pos[i * 3 + 2] + vel[i * 3 + 2] * dt;

        // Keep inside glass sphere & above wood floor
        if (y < -0.44) {
          y = -0.44;
          vel[i * 3 + 1] = 0;
          vel[i * 3] *= 0.6;
          vel[i * 3 + 2] *= 0.6;
        }
        const dx = x - center.x;
        const dy = y - center.y;
        const dz = z - center.z;
        const dist = Math.hypot(dx, dy, dz);
        const maxR = globeR * 0.92;
        if (dist > maxR) {
          const k = maxR / dist;
          x = center.x + dx * k;
          y = center.y + dy * k;
          z = center.z + dz * k;
          vel[i * 3] *= -0.35;
          vel[i * 3 + 1] *= -0.35;
          vel[i * 3 + 2] *= -0.35;
        }
        pos[i * 3] = x;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = z;
      }
      pAttr.needsUpdate = true;
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (loadedModel) disposeObject(loadedModel);
      baseGeo.dispose(); baseMat.dispose();
      bandGeo.dispose(); bandMat.dispose();
      globeGeo.dispose(); globeMat.dispose();
      sandGeo.dispose(); sandMat.dispose();
      renderer.dispose();
    };
  }, [featuredGlb]);

  return (
    <div
      className="relative w-full h-full overflow-hidden"
      style={!arOn ? { background: 'radial-gradient(circle at 50% 45%, #231e18 0%, #0d0c10 70%)' } : undefined}
    >
      <ARCameraVideo videoRef={videoRef} arOn={arOn} />
      <div ref={mountRef} className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing" />
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2">
        <div className="alq-glass px-4 py-1.5 text-[12px] font-bold">
          {isAr ? monument.nameAr : monument.nameEn}
        </div>
        <ARTogglePill arOn={arOn} busy={busy} onClick={() => void toggleAR()} />
      </div>
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20">
        <button
          onClick={() => {
            swirlImpulseRef.current = 1.25;
            spatialSound.playAlqamiChime();
          }}
          className="h-11 px-6 alq-glass-active text-[13px] font-extrabold flex items-center gap-2"
        >
          <Sparkles className="w-4 h-4" />
          <span>{t('هزّ الكرة الذهبية', 'Shake Golden Sand')}</span>
        </button>
      </div>
    </div>
  );
};

// ── 4. THEN & NOW HISTORICAL PHOTO OVERLAY OVER LIVE CAMERA ──────────────────────────────────────────────────────
const ThenNowCamera: React.FC<{ lang: 'ar' | 'en'; monument: IraqMonument }> = ({ lang, monument }) => {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camOn, setCamOn] = useState(false);
  const [fade, setFade] = useState(0.62);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef({ active: false, x0: 0, y0: 0, ox: 0, oy: 0 });

  const toggleCam = async () => {
    spatialSound.playPinchTap();
    if (camOn) {
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCamOn(false);
      return;
    }
    if (videoRef.current) {
      try {
        const { stream } = await startLiveCamera(videoRef.current, 'environment');
        streamRef.current = stream;
        setCamOn(true);
      } catch {
        setCamOn(false);
      }
    }
  };

  useEffect(() => {
    // Auto-start live rear camera for Then & Now AR overlay
    if (videoRef.current && !streamRef.current) {
      void startLiveCamera(videoRef.current, 'environment')
        .then(({ stream }) => {
          streamRef.current = stream;
          setCamOn(true);
        })
        .catch(() => { /* wait for manual tap */ });
    }
    return () => stopLiveCamera(streamRef.current, videoRef.current);
  }, []);

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-[#0a0d14] touch-none"
      onPointerDown={(e) => {
        dragRef.current = { active: true, x0: e.clientX, y0: e.clientY, ox: offset.x, oy: offset.y };
      }}
      onPointerMove={(e) => {
        if (!dragRef.current.active) return;
        setOffset({ x: dragRef.current.ox + (e.clientX - dragRef.current.x0), y: dragRef.current.oy + (e.clientY - dragRef.current.y0) });
      }}
      onPointerUp={() => { dragRef.current.active = false; }}
    >
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 w-full h-full object-cover ${camOn ? 'opacity-100' : 'opacity-0'}`}
      />
      {monument.imageURL && (
        <img
          src={monument.imageURL}
          alt={monument.nameEn}
          draggable={false}
          style={{
            opacity: fade,
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
          }}
          className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
        />
      )}

      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2">
        <div className="alq-glass px-3.5 py-2 text-[12px] font-bold truncate">
          {isAr ? monument.nameAr : monument.nameEn}
        </div>
        <button onClick={() => void toggleCam()} className={`h-9 px-3 text-[11.5px] font-bold flex items-center gap-1.5 ${camOn ? 'alq-glass-active' : 'alq-glass-pill'}`}>
          {camOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
          <span>{camOn ? 'CAM ON' : t('تشغيل الكاميرا', 'Live Cam')}</span>
        </button>
      </div>

      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(92vw,420px)] alq-glass p-3 space-y-2">
        <div className="flex items-center gap-2 text-[11px] font-bold">
          <span>{t('اليوم', 'Today')}</span>
          <input type="range" min={0} max={100} value={Math.round(fade * 100)} onChange={(e) => setFade(Number(e.target.value) / 100)} className="flex-1 accent-white" />
          <span>{t('الصورة', 'Photo')}</span>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-bold">
          <span>{t('التكبير', 'Zoom')}</span>
          <input type="range" min={50} max={250} value={Math.round(zoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} className="flex-1 accent-white" />
          <span className="font-mono w-10 text-center">{Math.round(zoom * 100)}%</span>
        </div>
      </div>
    </div>
  );
};

export default IraqHeritageLab;
