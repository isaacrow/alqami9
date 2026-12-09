import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff } from 'lucide-react';
import { spatialSound } from '../../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from '../arCamera';

export interface LiveGyroPose {
  yaw: number;
  pitch: number;
  roll: number;
  heading: number;
  active: boolean;
}

/**
 * Reusable "Camera Everywhere" Live AR Backdrop + Gyroscope Hook
 * (inspired by Alqami-build-89.ipa's CameraPicture.swift).
 * Draws the live rear camera behind transparent Three.js / AR HUD canvases,
 * with automatic start attempt + 1-tap AR toggle & iOS gyro permission.
 */
export function useLiveARCamera(autoTry = true, initialFacing: 'environment' | 'user' = 'environment') {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>(initialFacing);
  const [arOn, setArOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gyroRef = useRef<LiveGyroPose>({ yaw: 0, pitch: 0, roll: 0, heading: 0, active: false });
  const baseRef = useRef<{ a: number; b: number; g: number } | null>(null);
  const startingRef = useRef(false);

  const startAR = useCallback(async (overrideFacing?: 'environment' | 'user') => {
    if (startingRef.current || !videoRef.current) return false;
    const targetFacing = overrideFacing ?? facing;
    startingRef.current = true;
    setBusy(true);
    setError(null);
    // Request iOS gyro/motion permission immediately inside the user gesture!
    const gyroPromise = requestGyroPermission().catch(() => false);
    try {
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      const { stream } = await startLiveCamera(videoRef.current, targetFacing);
      await gyroPromise;
      streamRef.current = stream;
      baseRef.current = null;
      gyroRef.current.active = true;
      setArOn(true);
      return true;
    } catch (err) {
      await gyroPromise;
      setArOn(false);
      setError(err instanceof Error ? err.message : 'Camera unavailable');
      return false;
    } finally {
      startingRef.current = false;
      setBusy(false);
    }
  }, [facing]);

  const stopAR = useCallback(() => {
    stopLiveCamera(streamRef.current, videoRef.current);
    streamRef.current = null;
    gyroRef.current.active = false;
    baseRef.current = null;
    setArOn(false);
  }, []);

  const toggleAR = useCallback(async () => {
    spatialSound.playPinchTap();
    if (arOn) {
      stopAR();
    } else {
      await startAR();
    }
  }, [arOn, startAR, stopAR]);

  const flipCamera = useCallback(async () => {
    spatialSound.playPinchTap();
    const next: 'environment' | 'user' = facing === 'environment' ? 'user' : 'environment';
    setFacing(next);
    await startAR(next);
  }, [facing, startAR]);

  // Attempt automatic camera startup when entering an AR view (with safe delay after previous tab cleanup!)
  useEffect(() => {
    if (!autoTry) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || !videoRef.current || streamRef.current || startingRef.current) return;
      startingRef.current = true;
      void startLiveCamera(videoRef.current, initialFacing)
        .then(({ stream }) => {
          if (cancelled) {
            stream.getTracks().forEach((tr) => tr.stop());
            return;
          }
          streamRef.current = stream;
          gyroRef.current.active = true;
          setArOn(true);
          setError(null);
        })
        .catch(() => {
          /* user can tap the AR button to grant permission via gesture */
        })
        .finally(() => {
          startingRef.current = false;
        });
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
      startingRef.current = false;
    };
  }, [autoTry, initialFacing]);

  // Continuous live gyroscope + compass tracking
  useEffect(() => {
    const onOrient = (e: DeviceOrientationEvent) => {
      const wk = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof wk === 'number' && Number.isFinite(wk)) {
        gyroRef.current.heading = wk;
      } else if (e.alpha != null) {
        gyroRef.current.heading = (360 - e.alpha) % 360;
      }
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      if (!baseRef.current) baseRef.current = { a: e.alpha, b: e.beta, g: e.gamma };
      const b = baseRef.current;
      let da = e.alpha - b.a;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      gyroRef.current.yaw = (da * Math.PI) / 180;
      gyroRef.current.pitch = Math.max(-0.9, Math.min(0.9, ((e.beta - b.b) * Math.PI) / 180));
      gyroRef.current.roll = Math.max(-0.8, Math.min(0.8, ((e.gamma - b.g) * Math.PI) / 180));
      gyroRef.current.active = true;
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, []);

  return { videoRef, arOn, busy, error, facing, gyroRef, toggleAR, startAR, stopAR, flipCamera };
}

export const ARCameraVideo: React.FC<{
  videoRef: React.RefObject<HTMLVideoElement | null>;
  arOn: boolean;
  mirror?: boolean;
  dim?: boolean;
}> = ({ videoRef, arOn, mirror = false, dim = false }) => (
  <video
    ref={videoRef}
    playsInline
    muted
    autoPlay
    className={`absolute inset-0 z-0 w-full h-full object-cover transition-opacity duration-300 ${
      mirror ? '-scale-x-100' : ''
    } ${arOn ? (dim ? 'opacity-85' : 'opacity-100') : 'opacity-0 pointer-events-none'}`}
  />
);

export const ARTogglePill: React.FC<{
  arOn: boolean;
  busy?: boolean;
  onClick: () => void;
  labelOn?: string;
  labelOff?: string;
}> = ({ arOn, busy, onClick, labelOn = 'AR ON', labelOff = 'AR' }) => (
  <button
    onClick={onClick}
    className={`h-9 px-3 text-[11.5px] font-bold flex items-center gap-1.5 ${
      arOn ? 'alq-glass-active' : 'alq-glass-pill'
    }`}
  >
    {arOn ? <Camera className="w-3.5 h-3.5" /> : <CameraOff className="w-3.5 h-3.5" />}
    <span>{busy ? '…' : arOn ? labelOn : labelOff}</span>
  </button>
);
