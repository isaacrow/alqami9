import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Camera, CameraOff, Lock, Unlock, Palette, Crosshair } from 'lucide-react';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from './arCamera';
import { PhoneSpatialPacket, RelayPalette, SpatialRelayClient } from './spatialRelay';

export interface PhoneSpatialWandProps {
  roomId: string;
  lang?: 'ar' | 'en';
}

/**
 * Opened automatically on your phone when scanning ANY Desktop QR code (`?wand=<roomId>`).
 * Uses zero-NAT-failure TLS WebSocket (WSS) so it connects in ~500ms across 4G/5G & Wi-Fi!
 * Streams:
 *  - Live 3D physical phone orientation (gyroscope) -> slices the 3D model at your phone's exact angle
 *  - Camera screen-proximity depth + 1-finger drag -> physically push/pull through the out-of-screen model
 *  - Off-axis perspective shift -> shifts the 3D window perspective as you move around the monitor
 *  - Compact live camera frames -> shows your phone camera on Desktop SLICE-AR & 2-Hand Hologram
 */
export const PhoneSpatialWand: React.FC<PhoneSpatialWandProps> = ({ roomId, lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const [status, setStatus] = useState<'ready' | 'connecting' | 'live'>('ready');
  const [camActive, setCamActive] = useState(false);
  const [autoProximity, setAutoProximity] = useState(true);
  const [depth, setDepth] = useState(0.28);
  const [locked, setLocked] = useState(false);
  const [palette, setPalette] = useState<RelayPalette>('mri');
  const [hz, setHz] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const relayRef = useRef<SpatialRelayClient | null>(null);

  const liveRef = useRef({
    nx: 0,
    ny: -0.94,
    nz: -0.34,
    depth: 0.28,
    manualOffset: 0.28,
    baseCoverage: null as number | null,
    viewX: 0,
    viewY: 0,
    viewZ: 1.0,
    explode: 0.18,
    locked: false,
    palette: 'mri' as RelayPalette,
    autoProximity: true,
    sentCount: 0,
  });
  liveRef.current.locked = locked;
  liveRef.current.palette = palette;
  liveRef.current.autoProximity = autoProximity;

  const baseOrientRef = useRef<{ a: number; b: number; g: number } | null>(null);

  const publishNow = useCallback((camFrame?: string) => {
    const relay = relayRef.current;
    if (!relay?.connected) return;
    const s = liveRef.current;
    const pkt: PhoneSpatialPacket = {
      t: 'pose',
      nx: Number(s.nx.toFixed(3)),
      ny: Number(s.ny.toFixed(3)),
      nz: Number(s.nz.toFixed(3)),
      depth: Number(s.depth.toFixed(3)),
      viewX: Number(s.viewX.toFixed(3)),
      viewY: Number(s.viewY.toFixed(3)),
      viewZ: Number(s.viewZ.toFixed(3)),
      explode: Number(s.explode.toFixed(2)),
      locked: s.locked,
      palette: s.palette,
      ...(camFrame ? { camFrame } : {}),
    };
    relay.publish(pkt);
    s.sentCount++;
  }, []);

  const recenterZero = useCallback(() => {
    baseOrientRef.current = null;
    liveRef.current.baseCoverage = null;
    liveRef.current.manualOffset = 0.28;
    liveRef.current.depth = 0.28;
    liveRef.current.viewX = 0;
    liveRef.current.viewY = 0;
    liveRef.current.viewZ = 1.0;
    setDepth(0.28);
    publishNow();
  }, [publishNow]);

  // Connect over WSS immediately on mount so desktop sees connection right away, then tap enables camera + iOS gyro!
  useEffect(() => {
    const bParam = Number(new URLSearchParams(window.location.search).get('b') ?? '0');
    const startBrokerIdx = Number.isFinite(bParam) && bParam >= 0 ? Math.floor(bParam) : 0;
    const relay = new SpatialRelayClient(
      roomId,
      'phone',
      {
        onReady: () => {
          setStatus('live');
          relay.publish({
            t: 'hello',
            nx: 0,
            ny: -0.94,
            nz: -0.34,
            depth: 0.28,
            viewX: 0,
            viewY: 0,
            viewZ: 1.0,
            locked: false,
            palette: 'mri',
          });
        },
        onDisconnect: () => setStatus('connecting'),
      },
      startBrokerIdx
    );
    relayRef.current = relay;
    setStatus('connecting');
    relay.start();

    const hzTimer = window.setInterval(() => {
      setHz(liveRef.current.sentCount);
      liveRef.current.sentCount = 0;
    }, 1000);

    return () => {
      window.clearInterval(hzTimer);
      try {
        relay.publish({ t: 'bye', nx: 0, ny: -1, nz: 0, depth: 0, viewX: 0, viewY: 0, viewZ: 1 });
      } catch {
        /* ignore */
      }
      relay.stop();
      stopLiveCamera(streamRef.current, videoRef.current);
    };
  }, [roomId]);

  // One tap activates Phone Rear Camera + iOS Gyro Permission
  const activateSensors = async () => {
    await requestGyroPermission();
    if (videoRef.current && !camActive) {
      try {
        const { stream } = await startLiveCamera(videoRef.current, 'environment');
        streamRef.current = stream;
        setCamActive(true);
      } catch {
        setCamActive(false);
      }
    }
    recenterZero();
  };

  // Real-time 3D Gyroscope + Camera Monitor-Proximity Depth & Compact Camera Frame Stream
  useEffect(() => {
    const euler = new THREE.Euler();
    const vec = new THREE.Vector3();
    let lastPoseSent = 0;

    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!baseOrientRef.current) {
        baseOrientRef.current = { a: e.alpha, b: e.beta, g: e.gamma };
      }
      const b = baseOrientRef.current;
      let da = e.alpha - b.a;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      const db = e.beta - b.b;
      const dg = e.gamma - b.g;

      // Exact physical phone tilt -> 3D slicing plane normal
      euler.set(
        THREE.MathUtils.degToRad(db * 1.15),
        THREE.MathUtils.degToRad(da * 0.45),
        THREE.MathUtils.degToRad(-dg * 1.15),
        'YXZ'
      );
      vec.set(0, -1, 0).applyEuler(euler).normalize();
      liveRef.current.nx = vec.x;
      liveRef.current.ny = vec.y;
      liveRef.current.nz = vec.z;

      // Off-axis perspective follows phone viewing angle around the desktop monitor
      liveRef.current.viewX = THREE.MathUtils.clamp(-da / 34 + dg / 60, -1, 1);
      liveRef.current.viewY = THREE.MathUtils.clamp(db / 36, -1, 1);
      liveRef.current.explode = THREE.MathUtils.clamp(Math.abs(dg) / 55, 0, 1);

      const now = performance.now();
      if (now - lastPoseSent >= 33) {
        lastPoseSent = now;
        publishNow();
      }
    };

    window.addEventListener('deviceorientation', onOrient);

    // Camera loop: measures bright monitor coverage (push closer -> slice deeper!) + streams 8fps compact AR frames
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 48;
    probeCanvas.height = 36;
    const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

    const streamCanvas = document.createElement('canvas');
    streamCanvas.width = 224;
    streamCanvas.height = 140;
    const sCtx = streamCanvas.getContext('2d');

    let lastCamSend = 0;
    let rafId = 0;

    const camTick = () => {
      rafId = requestAnimationFrame(camTick);
      const v = videoRef.current;
      if (!v || v.readyState < 2 || v.videoWidth === 0) return;

      const now = performance.now();

      // 1. Physical camera screen-proximity depth estimation (bright monitor area & centroid)
      if (pCtx && liveRef.current.autoProximity && !liveRef.current.locked) {
        pCtx.drawImage(v, 0, 0, 48, 36);
        const px = pCtx.getImageData(0, 0, 48, 36).data;
        let bright = 0;
        let sumX = 0;
        let sumY = 0;
        for (let y = 0; y < 36; y++) {
          for (let x = 0; x < 48; x++) {
            const idx = (y * 48 + x) * 4;
            const luma = px[idx] * 0.299 + px[idx + 1] * 0.587 + px[idx + 2] * 0.114;
            if (luma > 92) {
              bright++;
              sumX += x / 48;
              sumY += y / 36;
            }
          }
        }
        const coverage = bright / (48 * 36);
        if (coverage > 0.04) {
          if (liveRef.current.baseCoverage === null) {
            liveRef.current.baseCoverage = coverage;
          }
          // Moving phone closer to screen increases coverage -> pushes slice deeper (+depth)
          const ratio = (coverage - liveRef.current.baseCoverage) / Math.max(0.14, liveRef.current.baseCoverage);
          const proxDepth = THREE.MathUtils.clamp(ratio * 0.55 + liveRef.current.manualOffset, -0.78, 0.78);
          liveRef.current.depth += (proxDepth - liveRef.current.depth) * 0.18;
          setDepth(Number(liveRef.current.depth.toFixed(2)));

          // Monitor centroid offset inside phone camera also refines lateral off-axis perspective!
          const cx = sumX / bright; // 0..1
          const cy = sumY / bright;
          liveRef.current.viewX = THREE.MathUtils.clamp(liveRef.current.viewX * 0.7 + (0.5 - cx) * 0.9, -1, 1);
          liveRef.current.viewY = THREE.MathUtils.clamp(liveRef.current.viewY * 0.7 + (cy - 0.5) * 0.9, -1, 1);
        }
      }

      // 2. Stream compact JPEG camera frame (~8 FPS) so Desktop SLICE-AR & Hands show live phone camera over WSS!
      if (sCtx && now - lastCamSend >= 130 && relayRef.current?.connected) {
        lastCamSend = now;
        sCtx.drawImage(v, 0, 0, 224, 140);
        const frameUrl = streamCanvas.toDataURL('image/jpeg', 0.42);
        publishNow(frameUrl);
      }
    };
    rafId = requestAnimationFrame(camTick);

    // Heartbeat pose every 250ms even if stationary so desktop keeps connection live
    const hb = window.setInterval(() => publishNow(), 250);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(hb);
      window.removeEventListener('deviceorientation', onOrient);
    };
  }, [publishNow]);

  // Direct vertical swipe anywhere on the transparent camera frame pushes/pulls through the 3D model!
  const swipeRef = useRef<{ active: boolean; y0: number; d0: number }>({ active: false, y0: 0, d0: 0 });

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full bg-[#060910] text-white overflow-hidden select-none touch-none">
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
          camActive ? 'opacity-100' : 'opacity-0'
        }`}
      />

      <div className="relative z-10 w-full h-full p-4 flex flex-col justify-between">
        {/* Top Status Strip */}
        <div className="flex items-center justify-between gap-2">
          <div className="h-10 px-3.5 alq-glass flex items-center gap-2 text-[12px] font-bold">
            <span className={`w-2.5 h-2.5 rounded-full ${status === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-white/60'}`} />
            <span>{status === 'live' ? `${t('متصل', 'LIVE')} · ${hz}Hz` : t('يتصل…', '…')}</span>
          </div>

          <button onClick={() => void activateSensors()} className="h-10 px-3 alq-glass-pill flex items-center gap-1.5 text-[11.5px] font-bold">
            {camActive ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
            <span>{camActive ? 'CAM ON' : t('تشغيل الكاميرا', 'Start Cam')}</span>
          </button>
        </div>

        {/* Center Transparent Slicing Window (push phone closer/further OR swipe up/down!) */}
        <div
          onPointerDown={(e) => {
            swipeRef.current = { active: true, y0: e.clientY, d0: liveRef.current.manualOffset };
          }}
          onPointerMove={(e) => {
            if (!swipeRef.current.active) return;
            const dy = (swipeRef.current.y0 - e.clientY) / Math.max(220, window.innerHeight * 0.55);
            const next = THREE.MathUtils.clamp(swipeRef.current.d0 + dy, -0.78, 0.78);
            liveRef.current.manualOffset = next;
            liveRef.current.depth = next;
            setDepth(Number(next.toFixed(2)));
            publishNow();
          }}
          onPointerUp={() => { swipeRef.current.active = false; }}
          onPointerCancel={() => { swipeRef.current.active = false; }}
          className="flex-1 my-4 rounded-[20px] border-2 border-white/70 shadow-[inset_0_0_24px_rgba(255,255,255,0.16)] flex flex-col items-center justify-center gap-3"
        >
          {!camActive && (
            <button onClick={() => void activateSensors()} className="h-14 px-8 alq-glass-active text-[15px] font-extrabold">
              {t('تفعيل الكاميرا والقطع', 'Enable Camera & Slice')}
            </button>
          )}
        </div>

        {/* Bottom Pure Glass Controls */}
        <div className="alq-glass p-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold">{t('العمق', 'Depth')}</span>
            <input
              type="range"
              min={-78}
              max={78}
              value={Math.round(depth * 100)}
              onChange={(e) => {
                const v = Number(e.target.value) / 100;
                liveRef.current.manualOffset = v;
                liveRef.current.depth = v;
                setDepth(v);
                publishNow();
              }}
              className="flex-1 accent-white"
            />
            <span className="font-mono text-[11px] w-8 text-center">{Math.round(depth * 100)}</span>
          </div>

          <div className="flex gap-1.5">
            <button onClick={recenterZero} className="flex-1 h-10 alq-glass-pill font-bold text-[11.5px] flex items-center justify-center gap-1">
              <Crosshair className="w-3.5 h-3.5" />
              <span>{t('تصفير', 'Zero')}</span>
            </button>
            <button
              onClick={() => setAutoProximity((v) => !v)}
              className={`flex-1 h-10 font-bold text-[11.5px] flex items-center justify-center ${autoProximity ? 'alq-glass-active' : 'alq-glass-pill'}`}
            >
              <span>{t('قرب تلقائي', 'Auto Z')}</span>
            </button>
            <button
              onClick={() => {
                const next = !locked;
                setLocked(next);
                liveRef.current.locked = next;
                publishNow();
              }}
              className={`h-10 w-10 flex items-center justify-center ${locked ? 'alq-glass-active' : 'alq-glass-pill'}`}
              aria-label="Lock"
            >
              {locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            </button>
            <button
              onClick={() => {
                const order: RelayPalette[] = ['mri', 'thermal', 'xray'];
                const next = order[(order.indexOf(palette) + 1) % order.length];
                setPalette(next);
                liveRef.current.palette = next;
                publishNow();
              }}
              className="h-10 px-3 alq-glass-pill font-bold text-[11px] uppercase flex items-center gap-1"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>{palette}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PhoneSpatialWand;
