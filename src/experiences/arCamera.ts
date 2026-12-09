/**
 * Reliable cross-platform camera & gyroscope helpers for WebAR experiences
 * (works on iOS Safari, Android Chrome, and Desktop browsers with graceful fallback).
 */

export async function startLiveCamera(
  video: HTMLVideoElement,
  preferredFacing: 'environment' | 'user' = 'environment'
): Promise<{ stream: MediaStream; facing: 'environment' | 'user' | 'default' }> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera API requires HTTPS');
  }

  // Ensure mobile Safari inline playback attributes BEFORE attaching stream
  video.muted = true;
  video.autoplay = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.setAttribute('muted', '');

  const attempts: Array<{ constraints: MediaStreamConstraints; facing: 'environment' | 'user' | 'default' }> = [
    {
      constraints: {
        video: { facingMode: { ideal: preferredFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      },
      facing: preferredFacing,
    },
    {
      constraints: {
        video: { facingMode: preferredFacing === 'environment' ? 'user' : 'environment' },
        audio: false,
      },
      facing: preferredFacing === 'environment' ? 'user' : 'environment',
    },
    {
      constraints: { video: true, audio: false },
      facing: 'default',
    },
  ];

  let lastErr: unknown = null;
  for (const attempt of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(attempt.constraints);
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // iOS Safari fallback: retry play once metadata is ready
        await new Promise<void>((resolve) => {
          const done = () => {
            video.removeEventListener('loadedmetadata', done);
            void video.play().catch(() => {});
            resolve();
          };
          video.addEventListener('loadedmetadata', done, { once: true });
          window.setTimeout(done, 450);
        });
      }
      return { stream, facing: attempt.facing };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Camera unavailable');
}

export function stopLiveCamera(stream: MediaStream | null, video?: HTMLVideoElement | null): void {
  const isSharedRemote = Boolean((stream as (MediaStream & { __alqamiRemotePhone?: boolean }) | null)?.__alqamiRemotePhone);
  if (!isSharedRemote) {
    stream?.getTracks().forEach((tr) => tr.stop());
  }
  if (video) {
    video.pause();
    video.srcObject = null;
  }
}

export async function requestGyroPermission(): Promise<boolean> {
  const win = window as unknown as {
    DeviceOrientationEvent?: { requestPermission?: () => Promise<'granted' | 'denied'> };
    DeviceMotionEvent?: { requestPermission?: () => Promise<'granted' | 'denied'> };
  };
  let granted = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  if (typeof win.DeviceOrientationEvent?.requestPermission === 'function') {
    try {
      const res = await win.DeviceOrientationEvent.requestPermission();
      granted = res === 'granted';
    } catch {
      granted = false;
    }
  }
  if (typeof win.DeviceMotionEvent?.requestPermission === 'function') {
    try {
      await win.DeviceMotionEvent.requestPermission();
    } catch {
      /* ignore motion fallback */
    }
  }
  return granted;
}
