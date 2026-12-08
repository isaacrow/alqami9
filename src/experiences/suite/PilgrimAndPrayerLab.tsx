import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Compass,
  Clock,
  MapPin,
  CreditCard,
  Download,
  Navigation,
  Camera,
  CameraOff,
  ShieldAlert,
} from 'lucide-react';
import { spatialSound } from '../../utils/spatialSound';
import { requestGyroPermission, startLiveCamera, stopLiveCamera } from '../arCamera';
import { ARCameraVideo, ARTogglePill, useLiveARCamera } from './LiveARBackdrop';
import {
  KARBALA_LAT,
  KARBALA_LON,
  PrayerKey,
  PrayerMethod,
  computePrayerTimes,
  geoBearingDegrees,
  geoDistanceMeters,
  qiblaBearing,
} from './prayerMath';

interface SavedSpot {
  lat: number;
  lon: number;
  note: string;
  savedAt: string;
}

interface PilgrimCardData {
  name: string;
  group: string;
  phone: string;
  stay: string;
  emergency: string;
  note: string;
}

const PRAYER_LABELS: Record<PrayerKey, { ar: string; en: string }> = {
  fajr: { ar: 'الفجر', en: 'Fajr' },
  sunrise: { ar: 'الشروق', en: 'Sunrise' },
  dhuhr: { ar: 'الظهر', en: 'Dhuhr' },
  asr: { ar: 'العصر', en: 'Asr' },
  maghrib: { ar: 'المغرب', en: 'Maghrib' },
  isha: { ar: 'العشاء', en: 'Isha' },
};

export interface PilgrimAndPrayerLabProps {
  lang?: 'ar' | 'en';
}

export const PilgrimAndPrayerLab: React.FC<PilgrimAndPrayerLabProps> = ({ lang = 'ar' }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const [tab, setTab] = useState<'prayer' | 'spot' | 'card'>('prayer');
  const [method, setMethod] = useState<PrayerMethod>('jafari');
  const [coords, setCoords] = useState<{ lat: number; lon: number; acc?: number }>({ lat: KARBALA_LAT, lon: KARBALA_LON });
  const [heading, setHeading] = useState<number>(0);
  const [now, setNow] = useState<Date>(() => new Date());

  // Live AR Qibla camera
  const [arQibla, setArQibla] = useState(false);
  const qiblaVideoRef = useRef<HTMLVideoElement | null>(null);
  const qiblaStreamRef = useRef<MediaStream | null>(null);

  // Saved Spot (Arbaeen / Karbala meeting point) + Real Live Camera AR Spot Beacon!
  const { videoRef: spotVideoRef, arOn: spotArOn, busy: spotBusy, toggleAR: toggleSpotAR } = useLiveARCamera(false, 'environment');
  const [spot, setSpot] = useState<SavedSpot | null>(() => {
    try {
      const raw = localStorage.getItem('alqami9_pilgrim_spot');
      return raw ? (JSON.parse(raw) as SavedSpot) : null;
    } catch {
      return null;
    }
  });
  const [spotNote, setSpotNote] = useState('');

  // Pilgrim Identity Card (Offline QR Lock Screen PNG!)
  const [card, setCard] = useState<PilgrimCardData>(() => {
    try {
      const raw = localStorage.getItem('alqami9_pilgrim_card');
      return raw
        ? (JSON.parse(raw) as PilgrimCardData)
        : { name: '', group: '', phone: '', stay: '', emergency: '', note: '' };
    } catch {
      return { name: '', group: '', phone: '', stay: '', emergency: '', note: '' };
    }
  });
  const [cardQr, setCardQr] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (p) => setCoords({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }),
        () => { /* fallback Karbala */ },
        { enableHighAccuracy: true, timeout: 7000 }
      );
    }
    const onOrient = (e: DeviceOrientationEvent) => {
      const wk = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof wk === 'number' && Number.isFinite(wk)) setHeading(wk);
      else if (e.alpha != null) setHeading((360 - e.alpha) % 360);
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('deviceorientation', onOrient);
      stopLiveCamera(qiblaStreamRef.current, qiblaVideoRef.current);
    };
  }, []);

  const times = useMemo(() => computePrayerTimes(now, coords.lat, coords.lon, method), [now, coords.lat, coords.lon, method]);
  const qiblaDeg = useMemo(() => qiblaBearing(coords.lat, coords.lon), [coords.lat, coords.lon]);
  const nextPrayer = useMemo(() => {
    const keys: PrayerKey[] = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
    for (const k of keys) {
      if (times[k].getTime() > now.getTime()) return { key: k, date: times[k] };
    }
    return { key: 'fajr' as PrayerKey, date: times.fajr };
  }, [times, now]);

  const toggleArQibla = async () => {
    spatialSound.playPinchTap();
    if (arQibla) {
      stopLiveCamera(qiblaStreamRef.current, qiblaVideoRef.current);
      qiblaStreamRef.current = null;
      setArQibla(false);
      return;
    }
    await requestGyroPermission();
    if (qiblaVideoRef.current) {
      try {
        const { stream } = await startLiveCamera(qiblaVideoRef.current, 'environment');
        qiblaStreamRef.current = stream;
        setArQibla(true);
      } catch {
        setArQibla(false);
      }
    }
  };

  // Generate Offline Plain-Text QR for Pilgrim Card
  useEffect(() => {
    try {
      localStorage.setItem('alqami9_pilgrim_card', JSON.stringify(card));
    } catch { /* ignore */ }
    const qrText = [
      card.name ? `الاسم / Name: ${card.name}` : '',
      card.group ? `المجموعة / Group: ${card.group}` : '',
      card.phone ? `الهاتف / Phone: ${card.phone}` : '',
      card.stay ? `السكن / Stay: ${card.stay}` : '',
      card.emergency ? `للطوارئ / Emergency: ${card.emergency}` : '',
      card.note ? `ملاحظة / Note: ${card.note}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    if (!qrText) {
      setCardQr('');
      return;
    }
    void QRCode.toDataURL(qrText, { width: 220, margin: 1 }).then(setCardQr);
  }, [card]);

  const downloadPilgrimCardPng = () => {
    const c = document.createElement('canvas');
    c.width = 720;
    c.height = 1120;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#0e1320';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(36, 36, 648, 1048);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 36px system-ui';
    ctx.fillText('بطاقة الزائر · Pilgrim Card', 360, 115);

    ctx.font = 'bold 30px system-ui';
    ctx.fillText(card.name || '—', 360, 190);
    ctx.font = '24px system-ui';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const lines = [
      card.group ? `المجموعة: ${card.group}` : '',
      card.phone ? `الهاتف: ${card.phone}` : '',
      card.stay ? `السكن: ${card.stay}` : '',
      card.emergency ? `الطوارئ: ${card.emergency}` : '',
      card.note ? `ملاحظة: ${card.note}` : '',
    ].filter(Boolean);
    lines.forEach((ln, i) => ctx.fillText(ln, 360, 260 + i * 48));

    const finish = () => {
      const a = document.createElement('a');
      a.href = c.toDataURL('image/png');
      a.download = 'alqami-pilgrim-card.png';
      a.click();
      spatialSound.playSnap();
    };

    if (cardQr) {
      const img = new Image();
      img.onload = () => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(190, 560, 340, 340);
        ctx.drawImage(img, 206, 576, 308, 308);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.font = '20px system-ui';
        ctx.fillText('إرشاد التائهين · يعمل دون إنترنت', 360, 965);
        finish();
      };
      img.src = cardQr;
    } else {
      finish();
    }
  };

  const saveMySpot = () => {
    const next: SavedSpot = {
      lat: coords.lat,
      lon: coords.lon,
      note: spotNote.trim() || t('نقطة اللقاء', 'Meeting spot'),
      savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setSpot(next);
    setSpotNote('');
    try {
      localStorage.setItem('alqami9_pilgrim_spot', JSON.stringify(next));
    } catch { /* ignore */ }
    spatialSound.playAlqamiChime();
  };

  const spotDist = spot ? geoDistanceMeters(coords.lat, coords.lon, spot.lat, spot.lon) : 0;
  const spotBear = spot ? geoBearingDegrees(coords.lat, coords.lon, spot.lat, spot.lon) - heading : 0;

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full flex flex-col bg-[#080c15] text-white overflow-hidden">
      <div className="shrink-0 z-20 flex items-center justify-center gap-1.5 px-3 py-2 bg-black/25 backdrop-blur-md">
        {[
          { id: 'prayer' as const, ar: 'الصلاة والقبلة', en: 'Prayer & Qibla', Icon: Clock },
          { id: 'spot' as const, ar: 'احفظ مكاني', en: 'Save Spot', Icon: MapPin },
          { id: 'card' as const, ar: 'بطاقة الزائر QR', en: 'Pilgrim Card', Icon: CreditCard },
        ].map(({ id, ar, en, Icon }) => (
          <button
            key={id}
            onClick={() => {
              spatialSound.playPinchTap();
              setTab(id);
            }}
            className={`h-8 px-3 text-[11px] font-bold flex items-center gap-1.5 ${
              tab === id ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{isAr ? ar : en}</span>
          </button>
        ))}
      </div>

      <div className="relative flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
        {tab === 'prayer' && (
          <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Offline Astronomical Prayer Schedule */}
            <div className="alq-glass p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-extrabold">{t('مواقيت الصلاة (فلكياً)', 'Offline Prayer Times')}</span>
                <div className="flex gap-1">
                  <button onClick={() => setMethod('jafari')} className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold ${method === 'jafari' ? 'alq-glass-active' : 'bg-white/20'}`}>
                    {t('جعفري', "Ja'fari")}
                  </button>
                  <button onClick={() => setMethod('mwl')} className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold ${method === 'mwl' ? 'alq-glass-active' : 'bg-white/20'}`}>
                    MWL
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {(Object.keys(PRAYER_LABELS) as PrayerKey[]).map((k) => {
                  const isNext = nextPrayer.key === k;
                  return (
                    <div
                      key={k}
                      className={`px-3.5 py-2.5 rounded-xl flex items-center justify-between text-[13px] font-bold ${
                        isNext ? 'alq-glass-active' : 'bg-white/15'
                      }`}
                    >
                      <span>{isAr ? PRAYER_LABELS[k].ar : PRAYER_LABELS[k].en}</span>
                      <span className="font-mono">
                        {times[k].toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="text-[10.5px] font-mono opacity-75">
                {coords.lat.toFixed(3)}°, {coords.lon.toFixed(3)}° · {t('يعمل دون إنترنت', '100% Offline')}
              </div>
            </div>

            {/* Live Qibla Compass (+ Optional AR Camera Overlay!) */}
            <div className="relative alq-glass p-4 min-h-[320px] flex flex-col items-center justify-between overflow-hidden">
              <video
                ref={qiblaVideoRef}
                playsInline
                muted
                autoPlay
                className={`absolute inset-0 z-0 w-full h-full object-cover ${arQibla ? 'opacity-80' : 'opacity-0 pointer-events-none'}`}
              />
              <div className="relative z-10 w-full flex items-center justify-between">
                <span className="text-[13px] font-bold flex items-center gap-1.5">
                  <Compass className="w-4 h-4" /> {t('اتجاه القبلة', 'Qibla Compass')}
                </span>
                <button onClick={() => void toggleArQibla()} className={`h-8 px-2.5 text-[11px] font-bold flex items-center gap-1 ${arQibla ? 'alq-glass-active' : 'alq-glass-pill'}`}>
                  {arQibla ? <Camera className="w-3.5 h-3.5" /> : <CameraOff className="w-3.5 h-3.5" />}
                  <span>AR</span>
                </button>
              </div>

              <div className="relative z-10 w-48 h-48 rounded-full border-2 border-white/60 bg-black/25 backdrop-blur-md flex items-center justify-center my-4">
                <span className="absolute top-2 text-[10px] font-mono font-bold">N</span>
                <div
                  className="transition-transform duration-150 flex flex-col items-center"
                  style={{ transform: `rotate(${qiblaDeg - heading}deg)` }}
                >
                  <Navigation className="w-16 h-16 fill-white text-white drop-shadow-lg" />
                </div>
              </div>

              <div className="relative z-10 font-mono text-[13px] font-bold">
                {Math.round(qiblaDeg)}° {t('نحو الكعبة المشرفة', 'to Kaaba')}
              </div>
            </div>
          </div>
        )}

        {tab === 'spot' && (
          <div className="relative max-w-lg mx-auto alq-glass p-5 flex flex-col items-center gap-4 text-center overflow-hidden min-h-[420px]">
            <ARCameraVideo videoRef={spotVideoRef} arOn={spotArOn} />
            <div className="relative z-10 w-full flex items-center justify-between">
              <span className="text-[12.5px] font-bold">{t('توجيه AR لنقطة اللقاء', 'AR Meeting Spot')}</span>
              <ARTogglePill arOn={spotArOn} busy={spotBusy} onClick={() => void toggleSpotAR()} />
            </div>
            {spot ? (
              <div className="relative z-10 flex flex-col items-center gap-3 my-auto">
                <div className="alq-glass px-4 py-1 text-[15px] font-extrabold">{spot.note}</div>
                <div className="w-40 h-40 rounded-full border-2 border-white/75 bg-black/25 backdrop-blur-md flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.28)]">
                  <Navigation
                    className={`w-16 h-16 transition-transform duration-150 ${spotDist < 25 ? 'text-emerald-300 fill-emerald-300' : 'text-white fill-white'}`}
                    style={{ transform: `rotate(${spotBear}deg)` }}
                  />
                </div>
                <div className="alq-glass px-4 py-1 text-[26px] font-mono font-extrabold">
                  {spotDist < 25
                    ? t('وصلت تقريباً', 'Almost there')
                    : spotDist < 1000
                    ? `${Math.round(spotDist)} m`
                    : `${(spotDist / 1000).toFixed(2)} km`}
                </div>
                <div className="text-[11px] opacity-90">
                  {t('حُفظ الساعة', 'Saved at')} {spot.savedAt}
                  {coords.acc ? ` · ±${coords.acc}m` : ''}
                </div>
              </div>
            ) : (
              <div className="relative z-10 py-6 text-[13px] opacity-90 my-auto">
                {t('قف في نقطة اللقاء واحفظ مكانك للعودة إليه في الزحام دون إنترنت.', 'Stand at your meeting point and save it to navigate back offline.')}
              </div>
            )}

            <input
              value={spotNote}
              onChange={(e) => setSpotNote(e.target.value)}
              placeholder={t('مثلاً: موكب أهل البصرة، الباب ٣', 'e.g. Gate 3, Mawkib')}
              className="relative z-10 w-full h-10 px-3 rounded-xl bg-black/35 backdrop-blur-md border border-white/45 text-[13px] outline-none placeholder:text-white/75"
            />
            <button onClick={saveMySpot} className="relative z-10 w-full h-11 alq-glass-active text-[13px] font-extrabold flex items-center justify-center gap-2">
              <MapPin className="w-4 h-4" />
              <span>{spot ? t('تحديث مكاني الآن', 'Update Saved Spot') : t('احفظ مكاني الآن', 'Save My Spot Now')}</span>
            </button>
          </div>
        )}

        {tab === 'card' && (
          <div className="max-w-3xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="alq-glass p-4 space-y-2.5">
              <div className="text-[13.5px] font-extrabold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" /> {t('بطاقة الزائر (إرشاد التائهين)', 'Offline Pilgrim ID Card')}
              </div>
              {[
                { key: 'name' as const, ar: 'الاسم الكامل', en: 'Full name' },
                { key: 'group' as const, ar: 'المجموعة / الحملة', en: 'Group / Caravan' },
                { key: 'phone' as const, ar: 'رقم الهاتف', en: 'Phone' },
                { key: 'stay' as const, ar: 'السكن / الفندق', en: 'Staying at' },
                { key: 'emergency' as const, ar: 'هاتف الطوارئ', en: 'Emergency contact' },
                { key: 'note' as const, ar: 'ملاحظة طبية أو إضافية', en: 'Medical / extra note' },
              ].map(({ key, ar, en }) => (
                <input
                  key={key}
                  value={card[key]}
                  onChange={(e) => setCard((p) => ({ ...p, [key]: e.target.value }))}
                  placeholder={isAr ? ar : en}
                  className="w-full h-9 px-3 rounded-xl bg-white/20 border border-white/35 text-[12.5px] outline-none placeholder:text-white/70"
                />
              ))}
            </div>

            <div className="alq-glass p-4 flex flex-col items-center justify-between gap-3 text-center">
              <div className="text-[13px] font-bold">{t('كود QR يقرؤه أي متطوع دون إنترنت', 'Offline Plain-Text QR for Volunteers')}</div>
              {cardQr ? (
                <img src={cardQr} alt="Pilgrim QR" className="w-48 h-48 rounded-2xl bg-white p-2 shadow-xl" />
              ) : (
                <div className="w-48 h-48 rounded-2xl bg-white/15 flex items-center justify-center text-[12px] px-4 opacity-80">
                  {t('أدخل اسمك ورقمك لتوليد البطاقة', 'Enter your details to generate QR')}
                </div>
              )}
              <button
                onClick={downloadPilgrimCardPng}
                className="w-full h-10 alq-glass-active text-[12.5px] font-extrabold flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>{t('حفظ لشاشة القفل PNG', 'Save Lock-Screen Card PNG')}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PilgrimAndPrayerLab;
