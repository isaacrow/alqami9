import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { Smartphone, Wifi, X } from 'lucide-react';
import { activePhone, HostStatus, PhoneCameraHost } from '../remoteCam/phoneCamera';
import { spatialSound } from '../utils/spatialSound';

export interface PhonePairQRButtonProps {
  lang?: 'ar' | 'en';
}

/**
 * Universal Phone-Camera + Gyroscope QR Pairing button for Desktop <-> Phone.
 * Connects over PeerJS WebRTC using ALQAMI's PhoneCameraHost so ALL tabs
 * (SLICE-AR, 2-Hand Hologram, MRI QR, Room Portal, Nineveh) instantly receive
 * the phone's live rear camera video + 60Hz orientation/perspective sensors!
 */
export const PhonePairQRButton: React.FC<PhonePairQRButtonProps> = ({ lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<HostStatus | null>(() =>
    activePhone?.connected ? { state: 'connected', label: 'phone' } : null
  );
  const [qrPng, setQrPng] = useState('');
  const hostRef = useRef<PhoneCameraHost | null>(activePhone);

  useEffect(() => {
    const onPhone = (e: Event) => {
      const connected = Boolean((e as CustomEvent<{ connected: boolean }>).detail?.connected);
      if (connected) {
        setStatus({ state: 'connected', label: 'phone' });
        setOpen(false);
      } else {
        setStatus((prev) => (prev?.state === 'connected' ? null : prev));
      }
    };
    window.addEventListener('alqami:phone', onPhone);
    return () => window.removeEventListener('alqami:phone', onPhone);
  }, []);

  const openPairModal = async () => {
    spatialSound.playPinchTap();
    setOpen(true);
    if (hostRef.current && status?.state === 'connected') return;
    if (!hostRef.current) {
      const host = new PhoneCameraHost((s) => {
        setStatus(s);
        if (s.state === 'waiting') {
          void QRCode.toDataURL(s.url, { width: 220, margin: 1 }).then(setQrPng);
        } else if (s.state === 'connected') {
          spatialSound.playAlqamiChime();
          setOpen(false);
        }
      });
      hostRef.current = host;
      await host.start();
    }
  };

  const disconnect = () => {
    hostRef.current?.stop();
    hostRef.current = null;
    setStatus(null);
    setQrPng('');
    setOpen(false);
    spatialSound.playFocusHover();
  };

  const isLive = status?.state === 'connected';

  return (
    <>
      <button
        onClick={() => void openPairModal()}
        className={`h-9 px-3 text-[11.5px] font-bold flex items-center gap-1.5 shrink-0 ${
          isLive ? 'alq-glass-cyan' : 'alq-glass-pill'
        }`}
        title={t('ربط كاميرا الهاتف QR', 'Pair Phone Camera QR')}
      >
        {isLive ? <Wifi className="w-3.5 h-3.5" /> : <Smartphone className="w-3.5 h-3.5" />}
        <span className="hidden sm:inline">{isLive ? t('الهاتف متصل', 'Phone Live') : t('هاتف QR', 'Phone QR')}</span>
      </button>

      {open &&
        createPortal(
          <div onClick={() => setOpen(false)} className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/55 backdrop-blur-md p-4">
            <div onClick={(e) => e.stopPropagation()} className="w-full max-w-[300px] alq-glass p-5 flex flex-col items-center gap-3 text-center">
              <div className="w-full flex items-center justify-between">
                <span className="text-[13px] font-bold flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4" /> {t('كاميرا الهاتف QR', 'Phone Camera QR')}
                </span>
                <button onClick={() => setOpen(false)} className="w-7 h-7 rounded-xl bg-white/25 flex items-center justify-center">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isLive ? (
                <div className="w-full space-y-3 py-2">
                  <div className="px-3 py-2 rounded-xl bg-white/25 border border-white/60 text-[12.5px] font-bold">
                    {t('كاميرا ومستشعرات الهاتف متصلة', 'Phone Camera & Gyro Live')}
                  </div>
                  <button onClick={disconnect} className="w-full h-10 alq-glass-pill text-[12px] font-bold">
                    {t('فصل الهاتف', 'Disconnect')}
                  </button>
                </div>
              ) : qrPng ? (
                <img src={qrPng} alt="Phone Camera QR" className="w-52 h-52 rounded-2xl bg-white p-2 shadow-xl" />
              ) : (
                <div className="w-52 h-52 rounded-2xl bg-white/20 flex items-center justify-center text-[13px] font-bold">…</div>
              )}

              {!isLive && (
                <span className="text-[11px] font-semibold">
                  {t('امسح الكود لفتح كاميرا الهاتف ومزامنة المنظور', 'Scan to stream phone camera & perspective')}
                </span>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export default PhonePairQRButton;
