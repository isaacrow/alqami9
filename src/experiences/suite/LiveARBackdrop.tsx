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
export function useLiveARCamera(autoTry = true, facing: 'environment' | 'user' = 'environment') {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [arOn, setArOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const gyroRef = useRef<LiveGyroPose>({ yaw: 0, pitch: 0, roll: 0, heading: 0, active: false });
  const baseRef = useRef<{ a: number; b: number; g: number } | null>(null);

  const startAR = useCallback(async () => {
    if (busy || !videoRef.current) return false;
    setBusy(true);
    try {
      const [{ stream }] = await Promise.all([
        startLiveCamera(videoRef.current, facing),
        requestGyroPermission(),
      ]);
      streamRef.current = stream;
      baseRef.current = null;
      gyroRef.current.active = true;
      setArOn(true);
      return true;
    } catch {
      setArOn(false);
      return false;
    } finally {
      setBusy(false);
    }
  }, [busy, facing]);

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

  // Attempt automatic rear camera startup when entering an AR view (works immediately once permission granted!)
  useEffect(() => {
    if (!autoTry) return;
    const timer = window.setTimeout(() => {
      if (videoRef.current && !streamRef.current) {
        void startLiveCamera(videoRef.current, facing)
          .then(({ stream }) => {
            streamRef.current = stream;
            gyroRef.current.active = true;
            setArOn(true);
          })
          .catch(() => {
            /* user can tap the AR button to grant permission via gesture */
          });
      }
    }, 150);
    return () => {
      window.clearTimeout(timer);
      stopLiveCamera(streamRef.current, videoRef.current);
      streamRef.current = null;
    };
  }, [autoTry, facing]);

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

  return { videoRef, arOn, busy, gyroRef, toggleAR, startAR, stopAR };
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
