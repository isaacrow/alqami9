import React, { Suspense, lazy, useState } from 'react';
import { MapPin, Gamepad2, Headphones, Compass } from 'lucide-react';
import { spatialSound } from '../../utils/spatialSound';

const IraqHeritageLab = lazy(() => import('./IraqHeritageLab'));
const MuseumGamesLab = lazy(() => import('./MuseumGamesLab'));
const ToursAndMapLab = lazy(() => import('./ToursAndMapLab'));
const PilgrimAndPrayerLab = lazy(() => import('./PilgrimAndPrayerLab'));

type SuiteSection = 'iraq' | 'play' | 'tours' | 'pilgrim';

export interface AlqamiSuiteHubProps {
  lang?: 'ar' | 'en';
  onInspectInSliceAR?: (artifactId: string) => void;
}

export const AlqamiSuiteHub: React.FC<AlqamiSuiteHubProps> = ({ lang = 'ar', onInspectInSliceAR }) => {
  const isAr = lang === 'ar';
  const [section, setSection] = useState<SuiteSection>(() => {
    const s = new URLSearchParams(window.location.search).get('section')?.toLowerCase();
    if (s === 'iraq' || s === 'play' || s === 'tours' || s === 'pilgrim') return s;
    return 'iraq';
  });

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="w-full h-full flex flex-col bg-[#070a12] text-white overflow-hidden">
      {/* Main 4-Pillar iOS Suite Bar */}
      <div className="shrink-0 z-30 flex items-center justify-start sm:justify-center gap-1.5 px-3 py-2 border-b border-white/15 bg-black/30 backdrop-blur-xl overflow-x-auto [scrollbar-width:none]">
        {[
          { id: 'iraq' as SuiteSection, ar: 'العراق والسماء', en: 'Iraq & Sky', Icon: MapPin },
          { id: 'play' as SuiteSection, ar: 'ألعاب 3D ومقارنة', en: 'Play & Morph', Icon: Gamepad2 },
          { id: 'tours' as SuiteSection, ar: 'الجولات والخريطة', en: 'Tours & Map', Icon: Headphones },
          { id: 'pilgrim' as SuiteSection, ar: 'الصلاة والزائر', en: 'Prayer & Pilgrim', Icon: Compass },
        ].map(({ id, ar, en, Icon }) => (
          <button
            key={id}
            onClick={() => {
              spatialSound.playPinchTap();
              setSection(id);
            }}
            className={`h-9 px-3.5 text-[11.5px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              section === id ? 'alq-glass-active' : 'alq-glass-pill'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{isAr ? ar : en}</span>
          </button>
        ))}
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden">
        <Suspense
          fallback={
            <div className="w-full h-full flex items-center justify-center">
              <div className="px-4 py-2 alq-glass text-[12px] font-bold">…</div>
            </div>
          }
        >
          {section === 'iraq' && <IraqHeritageLab lang={lang} />}
          {section === 'play' && <MuseumGamesLab lang={lang} onInspectInSliceAR={onInspectInSliceAR} />}
          {section === 'tours' && <ToursAndMapLab lang={lang} onInspectInSliceAR={onInspectInSliceAR} />}
          {section === 'pilgrim' && <PilgrimAndPrayerLab lang={lang} />}
        </Suspense>
      </div>
    </div>
  );
};

export default AlqamiSuiteHub;
