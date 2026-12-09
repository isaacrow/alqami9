import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Camera, CameraOff } from 'lucide-react';
import { spatialSound } from '../../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from '../arCamera';

export interface LiveGyroPose {
  yaw: number;
  pitch: number;
  roll: number;
  heading: number;
  active: boolean;
  /** Gimbal-lock-free 3D phone camera quaternion (zeroed to initial facing direction!) */
  quat: THREE.Quaternion;
}

const ZEE = new THREE.Vector3(0, 0, 1);
const EULER_TMP = new THREE.Euler();
const Q0_TMP = new THREE.Quaternion();
const Q1_UPRIGHT = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X (portrait camera faces -Z!)
const RAW_QUAT = new THREE.Quaternion();
const BASE_YAW_INV = new THREE.Quaternion();
const FWD_TMP = new THREE.Vector3();

function computeDeviceQuaternion(alphaDeg: number, betaDeg: number, gammaDeg: number, out: THREE.Quaternion) {
  const alpha = THREE.MathUtils.degToRad(alphaDeg);
  const beta = THREE.MathUtils.degToRad(betaDeg);
  const gamma = THREE.MathUtils.degToRad(gammaDeg);
  const screenAngle =
    typeof window !== 'undefined' && window.screen?.orientation?.angle != null
      ? THREE.MathUtils.degToRad(window.screen.orientation.angle)
      : 0;
  EULER_TMP.set(beta, alpha, -gamma, 'YXZ');
  out.setFromEuler(EULER_TMP);
  out.multiply(Q1_UPRIGHT);
  out.multiply(Q0_TMP.setFromAxisAngle(ZEE, -screenAngle));
}

function isIOSMotionPermissionRequired(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    DeviceOrientationEvent?: { requestPermission?: () => Promise<string> };
  };
  return typeof win.DeviceOrientationEvent?.requestPermission === 'function';
}

/**
 * Bulletproof Cross-Platform Real AR Camera + Gimbal-Lock-Free 3D Quaternion Gyro Hook
 * (works on iPhone Safari, Android Chrome, iPad, and Desktop webcams).
 */
export function useLiveARCamera(autoTry = true, initialFacing: 'environment' | 'user' = 'environment') {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>(initialFacing);
  const [arOn, setArOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [motionLive, setMotionLive] = useState(false);
  const [needsMotionTap, setNeedsMotionTap] = useState<boolean>(() => isIOSMotionPermissionRequired());
  const [supportsWebXR, setSupportsWebXR] = useState(false);

  const gyroRef = useRef<LiveGyroPose>({
    yaw: 0,
    pitch: 0,
    roll: 0,
    heading: 0,
    active: false,
    quat: new THREE.Quaternion(),
  });
  const baseRef = useRef<{ a: number; b: number; g: number; baseYawRad: number | null } | null>(null);
  const startingRef = useRef(false);

  useEffect(() => {
    const nav = navigator as Navigator & { xr?: { isSessionSupported?: (m: string) => Promise<boolean> } };
    if (nav.xr?.isSessionSupported) {
      void nav.xr.isSessionSupported('immersive-ar').then((ok) => setSupportsWebXR(Boolean(ok))).catch(() => {});
    }
  }, []);

  const recenterGyro = useCallback(() => {
    baseRef.current = null;
  }, []);

  const startAR = useCallback(
    async (overrideFacing?: 'environment' | 'user') => {
      if (startingRef.current || !videoRef.current) return false;
      const targetFacing = overrideFacing ?? facing;
      startingRef.current = true;
      setBusy(true);
      setError(null);

      // CRITICAL on iOS Safari: call requestPermission synchronously inside the user tap!
      const gyroPromise = requestGyroPermission()
        .then((ok) => {
          if (ok) setNeedsMotionTap(false);
          return ok;
        })
        .catch(() => false);

      try {
        stopLiveCamera(streamRef.current, videoRef.current);
        streamRef.current = null;
        const { stream } = await startLiveCamera(videoRef.current, targetFacing);
        await gyroPromise;
        streamRef.current = stream;
        baseRef.current = null;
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
    },
    [facing]
  );

  const stopAR = useCallback(() => {
    stopLiveCamera(streamRef.current, videoRef.current);
    streamRef.current = null;
    baseRef.current = null;
    setArOn(false);
  }, []);

  const toggleAR = useCallback(async () => {
    spatialSound.playPinchTap();
    if (arOn && !needsMotionTap) {
      stopAR();
    } else {
      await startAR();
    }
  }, [arOn, needsMotionTap, startAR, stopAR]);

  const flipCamera = useCallback(async () => {
    spatialSound.playPinchTap();
    const next: 'environment' | 'user' = facing === 'environment' ? 'user' : 'environment';
    setFacing(next);
    await startAR(next);
  }, [facing, startAR]);

  // Auto-start camera when entering an AR view (safe delay so previous tab releases camera cleanly)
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
          setArOn(true);
          setError(null);
        })
        .catch(() => {
          /* mobile browsers may require direct user tap via CTA button */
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

  // Continuous live gimbal-lock-free 3D quaternion + compass tracking
  useEffect(() => {
    const onOrient = (e: DeviceOrientationEvent) => {
      const wk = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof wk === 'number' && Number.isFinite(wk)) {
        gyroRef.current.heading = wk;
      } else if (e.alpha != null) {
        gyroRef.current.heading = (360 - e.alpha) % 360;
      }
      if (e.alpha == null || e.beta == null || e.gamma == null) return;

      computeDeviceQuaternion(e.alpha, e.beta, e.gamma, RAW_QUAT);

      if (!baseRef.current) {
        // Compute initial horizontal forward yaw so AR content ALWAYS opens directly in front of you (-Z)!
        FWD_TMP.set(0, 0, -1).applyQuaternion(RAW_QUAT);
        const initYaw = Math.atan2(-FWD_TMP.x, -FWD_TMP.z);
        baseRef.current = { a: e.alpha, b: e.beta, g: e.gamma, baseYawRad: initYaw };
      }
      const b = baseRef.current;
      let da = e.alpha - b.a;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      gyroRef.current.yaw = (da * Math.PI) / 180;
      gyroRef.current.pitch = Math.max(-1.1, Math.min(1.1, ((e.beta - b.b) * Math.PI) / 180));
      gyroRef.current.roll = Math.max(-0.9, Math.min(0.9, ((e.gamma - b.g) * Math.PI) / 180));

      // Apply horizontal heading zero-offset around world Y axis -> TRUE gimbal-lock-free 360° AR camera!
      BASE_YAW_INV.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(b.baseYawRad ?? 0));
      gyroRef.current.quat.copy(BASE_YAW_INV).multiply(RAW_QUAT);

      if (!gyroRef.current.active) {
        gyroRef.current.active = true;
        setMotionLive(true);
        setNeedsMotionTap(false);
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, []);

  return {
    videoRef,
    arOn,
    busy,
    error,
    facing,
    motionLive,
    needsMotionTap,
    supportsWebXR,
    gyroRef,
    toggleAR,
    startAR,
    stopAR,
    flipCamera,
    recenterGyro,
  };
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
    style={{ visibility: arOn ? 'visible' : 'hidden' }}
    className={`absolute inset-0 z-0 w-full h-full object-cover pointer-events-none ${
      mirror ? '-scale-x-100' : ''
    } ${dim ? 'opacity-85' : 'opacity-100'}`}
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
