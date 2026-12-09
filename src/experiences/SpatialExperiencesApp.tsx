import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Scissors,
  Sparkles,
  Droplets,
  Activity,
  Wind,
  Disc3,
  Globe,
  Orbit,
  Scan,
  Compass,
  Atom,
  Building2,
  Map as MapIcon,
} from 'lucide-react';
import { spatialSound } from '../utils/spatialSound';
import { PhonePairQRButton } from './PhonePairQRButton';

const SliceARLab = lazy(() => import('./SliceARLab'));
const ChemistryARLab = lazy(() => import('./ChemistryARLab'));
const VirtualMuseumARLab = lazy(() => import('./VirtualMuseumARLab'));
const MapTableARLab = lazy(() => import('./MapTableARLab'));
const VolumetricSliceWandLab = lazy(() => import('./VolumetricSliceWandLab'));
const PhoneSpatialWand = lazy(() => import('./PhoneSpatialWand'));
const RoomPortalLab = lazy(() => import('./RoomPortalLab'));
const LivingReliefProjector = lazy(() => import('./LivingReliefProjector'));
const HologramTelemetryLab = lazy(() => import('./HologramTelemetryLab'));
const LivingCanvasGallery = lazy(() => import('./LivingCanvasGallery'));
const AlqamiVinylCrateShowcase = lazy(() => import('../components/effects/AlqamiVinylCrateShowcase'));
const AlqamiSuiteHub = lazy(() => import('./suite/AlqamiSuiteHub'));

export type ExperienceModeId =
  | 'slice-ar'
  | 'astra-lab'
  | 'virtual-museum'
  | 'map-table'
  | 'mri-wand'
  | 'ios-suite'
  | 'portal'
  | 'nineveh'
  | 'telemetry'
  | 'hokusai'
  | 'crate';

interface ExperienceTab {
  id: ExperienceModeId;
  ar: string;
  en: string;
  Icon: React.ComponentType<{ className?: string }>;
}

const TABS: ExperienceTab[] = [
  { id: 'slice-ar', ar: 'SLICE-AR', en: 'SLICE-AR', Icon: Scissors },
  { id: 'astra-lab', ar: 'كيمياء AR', en: 'Astra Lab', Icon: Atom },
  { id: 'virtual-museum', ar: 'المتحف AR', en: 'Museum AR', Icon: Building2 },
  { id: 'map-table', ar: 'الخريطة AR', en: 'Map AR', Icon: MapIcon },
  { id: 'mri-wand', ar: 'MRI QR', en: 'MRI QR', Icon: Scan },
  { id: 'ios-suite', ar: 'علقمي iOS', en: 'Alqami iOS', Icon: Compass },
  { id: 'portal', ar: 'الغرفة', en: 'Portal', Icon: Sparkles },
  { id: 'nineveh', ar: 'نينوى', en: 'Nineveh', Icon: Droplets },
  { id: 'telemetry', ar: 'اليدين', en: 'Hands', Icon: Activity },
  { id: 'hokusai', ar: 'اللوحة', en: 'Canvas', Icon: Wind },
  { id: 'crate', ar: 'خزانة', en: 'Crate', Icon: Disc3 },
];

function parseInitialMode(): ExperienceModeId {
  const m = new URLSearchParams(window.location.search).get('mode')?.toLowerCase();
  if (
    m === 'slice-ar' ||
    m === 'astra-lab' ||
    m === 'virtual-museum' ||
    m === 'map-table' ||
    m === 'mri-wand' ||
    m === 'ios-suite' ||
    m === 'portal' ||
    m === 'nineveh' ||
    m === 'telemetry' ||
    m === 'hokusai' ||
    m === 'crate'
  ) {
    return m;
  }
  return 'slice-ar';
}

export const SpatialExperiencesApp: React.FC = () => {
  const [mode, setMode] = useState<ExperienceModeId>(parseInitialMode);
  const [artifactId, setArtifactId] = useState<string | undefined>(
    () => new URLSearchParams(window.location.search).get('artifact') || undefined
  );
  const [lang, setLang] = useState<'ar' | 'en'>(() => {
    const q = new URLSearchParams(window.location.search).get('lang')?.toLowerCase();
    if (q === 'en' || q === 'ar') return q;
    try {
      return localStorage.getItem('alqami_lang') === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });

  const isAr = lang === 'ar';
  const wandRoomId = new URLSearchParams(window.location.search).get('wand');
  const isWandController = Boolean(wandRoomId);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = isAr ? 'rtl' : 'ltr';
    try {
      localStorage.setItem('alqami_lang', lang);
    } catch {
      /* ignore */
    }
  }, [lang, isAr]);

  const switchMode = (next: ExperienceModeId, nextArtifact?: string) => {
    spatialSound.playPinchTap();
    setMode(next);
    if (nextArtifact) setArtifactId(nextArtifact);
    const url = new URL(window.location.href);
    url.searchParams.set('mode', next);
    if (nextArtifact) url.searchParams.set('artifact', nextArtifact);
    window.history.replaceState({}, '', url.toString());
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 flex flex-col bg-[#080b12] text-white overflow-hidden">
      {!isWandController && (
        <header className="relative z-40 shrink-0 flex items-center justify-between gap-2 px-2.5 sm:px-4 pt-[calc(env(safe-area-inset-top)+8px)] pb-2 bg-black/25 backdrop-blur-xl">
          <a href="./index.html" className="h-9 px-3 alq-glass-pill flex items-center gap-1 text-[12px] font-bold shrink-0">
            <ArrowLeft className={`w-3.5 h-3.5 ${isAr ? 'rotate-180' : ''}`} />
          </a>

          <nav className="flex-1 flex items-center justify-start gap-1.5 overflow-x-auto [scrollbar-width:none] py-0.5">
            {TABS.map(({ id, ar, en, Icon }) => (
              <button
                key={id}
                onClick={() => switchMode(id)}
                className={`h-9 px-3 text-[11.5px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  mode === id ? 'alq-glass-active' : 'alq-glass-pill'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{isAr ? ar : en}</span>
              </button>
            ))}
            <a href="./memories.html?mode=portal" className="h-9 px-3 alq-glass-pill text-[11.5px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0">
              <Orbit className="w-3.5 h-3.5" />
              <span>{isAr ? 'غاوس' : 'Splat'}</span>
            </a>
          </nav>

          <div className="flex items-center gap-1.5 shrink-0">
            <PhonePairQRButton lang={lang} />
            <button onClick={() => setLang(isAr ? 'en' : 'ar')} className="h-9 px-3 alq-glass-pill text-[11.5px] font-bold flex items-center gap-1 shrink-0">
              <Globe className="w-3.5 h-3.5" />
              <span>{isAr ? 'EN' : 'ع'}</span>
            </button>
          </div>
        </header>
      )}

      <main className="relative flex-1 min-h-0 overflow-hidden">
        <Suspense
          fallback={
            <div className="w-full h-full flex items-center justify-center bg-[#080b12]">
              <div className="px-4 py-2 alq-glass text-[12px] font-bold">…</div>
            </div>
          }
        >
          {wandRoomId ? (
            <PhoneSpatialWand roomId={wandRoomId} lang={lang} />
          ) : (
            <>
              {mode === 'slice-ar' && <SliceARLab initialArtifactId={artifactId} lang={lang} />}
              {mode === 'astra-lab' && <ChemistryARLab lang={lang} onInspectInSliceAR={(id) => switchMode('slice-ar', id)} />}
              {mode === 'virtual-museum' && <VirtualMuseumARLab lang={lang} onInspectInSliceAR={(id) => switchMode('slice-ar', id)} />}
              {mode === 'map-table' && <MapTableARLab lang={lang} onInspectInSliceAR={(id) => switchMode('slice-ar', id)} />}
              {mode === 'mri-wand' && <VolumetricSliceWandLab initialArtifactId={artifactId} lang={lang} />}
              {mode === 'ios-suite' && <AlqamiSuiteHub lang={lang} onInspectInSliceAR={(id) => switchMode('slice-ar', id)} />}
              {mode === 'portal' && <RoomPortalLab lang={lang} onInspectInSliceAR={(id) => switchMode('slice-ar', id)} />}
              {mode === 'nineveh' && <LivingReliefProjector lang={lang} />}
              {mode === 'telemetry' && <HologramTelemetryLab initialArtifactId={artifactId} lang={lang} />}
              {mode === 'hokusai' && <LivingCanvasGallery lang={lang} />}
              {mode === 'crate' && (
                <div className="w-full h-full p-2 sm:p-4 bg-[#07090e]">
                  <AlqamiVinylCrateShowcase
                    lang={lang}
                    onSelectArtifact={(a) => switchMode('telemetry', a.id)}
                    onOpenSliceAR={(a) => switchMode('slice-ar', a.id)}
                  />
                </div>
              )}
            </>
          )}
        </Suspense>
      </main>
    </div>
  );
};

export default SpatialExperiencesApp;
