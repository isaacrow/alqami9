import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Headphones,
  Map,
  Award,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Download,
  Navigation,
  Star,
  Sparkles,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../../data/alqamiArtifacts';
import { IRAQ_MONUMENTS, MUSEUM_FLOORPLAN, MuseumRoom } from '../../data/iraqMonuments';
import { assetUrl } from '../../utils/assetUrl';
import { spatialSound } from '../../utils/spatialSound';
import { ARCameraVideo, ARTogglePill, useLiveARCamera } from './LiveARBackdrop';

interface TourStop {
  id: string;
  titleAr: string;
  titleEn: string;
  subAr: string;
  subEn: string;
  textAr: string;
  textEn: string;
  image?: string;
  artifactId?: string;
}

interface GuidedTour {
  id: string;
  titleAr: string;
  titleEn: string;
  stops: TourStop[];
}

export interface ToursAndMapLabProps {
  lang?: 'ar' | 'en';
  onInspectInSliceAR?: (artifactId: string) => void;
}

export const ToursAndMapLab: React.FC<ToursAndMapLabProps> = ({ lang = 'ar', onInspectInSliceAR }) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const [tab, setTab] = useState<'tours' | 'floorplan' | 'insights'>('tours');

  // Build the exact 6 Guided Tours from Alqami iOS (Tours.swift)
  const tours = useMemo<GuidedTour[]>(() => {
    const pick = (prefixes: string[], limit = 8): TourStop[] =>
      prefixes
        .flatMap((p) => ALQAMI_ARTIFACTS.filter((a) => a.id.startsWith(p)))
        .slice(0, limit)
        .map((a: AlqamiArtifact) => ({
          id: a.id,
          titleAr: a.title.ar,
          titleEn: a.title.en,
          subAr: a.period.ar,
          subEn: a.period.en,
          textAr: a.description.ar,
          textEn: a.description.en,
          image: assetUrl(a.image),
          artifactId: a.id,
        }));

    return [
      { id: 'arms', titleAr: 'أسلحة متحف الكفيل', titleEn: 'Arms of Al-Kafeel', stops: pick(['KFL-SWD', 'KFL-ARM', 'KFL-GUN']) },
      { id: 'ane', titleAr: 'روائع الشرق الأدنى القديم', titleEn: 'Ancient Near East', stops: pick(['ANE-']) },
      {
        id: 'manuscripts',
        titleAr: 'المخطوطات والمصاحف',
        titleEn: 'Manuscripts & Qurans',
        stops: ALQAMI_ARTIFACTS.filter((a) => a.category === 'manuscripts' || a.id.startsWith('KFL-MSS'))
          .slice(0, 8)
          .map((a) => ({
            id: a.id,
            titleAr: a.title.ar,
            titleEn: a.title.en,
            subAr: a.period.ar,
            subEn: a.period.en,
            textAr: a.description.ar,
            textEn: a.description.en,
            image: assetUrl(a.image),
            artifactId: a.id,
          })),
      },
      { id: 'shrine', titleAr: 'نفائس العتبة العباسية', titleEn: 'Treasures of the Shrine', stops: pick(['KFL-SHR', 'KFL-FIN', 'KFL-ZYR', 'KFL-TXT', 'KFL-CND']) },
      {
        id: 'unesco',
        titleAr: 'تراث العراق العالمي (اليونسكو)',
        titleEn: "Iraq's UNESCO Heritage",
        stops: IRAQ_MONUMENTS.filter((m) => m.isWorldHeritage).map((m) => ({
          id: m.id,
          titleAr: m.nameAr,
          titleEn: m.nameEn,
          subAr: m.height ? `الارتفاع ${m.height} م` : 'موقع تراث عالمي',
          subEn: m.height ? `${m.height}m tall` : 'World Heritage Site',
          textAr: m.summaryAr || m.nameAr,
          textEn: m.summaryEn || m.nameEn,
          image: m.imageURL,
        })),
      },
      {
        id: 'tallest',
        titleAr: 'أعلى معالم العراق',
        titleEn: "Iraq's Tallest Monuments",
        stops: [...IRAQ_MONUMENTS]
          .sort((a, b) => (b.height || 0) - (a.height || 0))
          .slice(0, 8)
          .map((m) => ({
            id: m.id,
            titleAr: m.nameAr,
            titleEn: m.nameEn,
            subAr: `الارتفاع ${m.height || 20} م`,
            subEn: `${m.height || 20}m tall`,
            textAr: m.summaryAr || m.nameAr,
            textEn: m.summaryEn || m.nameEn,
            image: m.imageURL,
          })),
      },
    ].filter((tr) => tr.stops.length > 0);
  }, []);

  // Tour Player state
  const [activeTour, setActiveTour] = useState<GuidedTour>(tours[0]);
  const [stopIdx, setStopIdx] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [rate, setRate] = useState(1.0);
  const [audience, setAudience] = useState<'child' | 'visitor' | 'researcher'>('visitor');

  // Floor Plan & Real Live-Camera AR Wayfinding state
  const [floorIdx, setFloorIdx] = useState(0);
  const [selectedRoom, setSelectedRoom] = useState<MuseumRoom | null>(MUSEUM_FLOORPLAN[0]?.rooms[2] || null);
  const [heading, setHeading] = useState(0);
  const [wayfindingAR, setWayfindingAR] = useState(false);
  const { videoRef: wayVideoRef, arOn: wayArOn, busy: wayBusy, toggleAR: toggleWayCam } = useLiveARCamera(false, 'environment');

  // Collected Cards & Kiosk Insights state
  const [collected, setCollected] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('alqami9_collected_cards') || '[]');
    } catch {
      return [];
    }
  });
  const [rating, setRating] = useState<number>(() => Number(localStorage.getItem('alqami9_visit_rating') || '0'));

  useEffect(() => {
    const onOrient = (e: DeviceOrientationEvent) => {
      const wk = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof wk === 'number') setHeading(wk);
      else if (e.alpha != null) setHeading((360 - e.alpha) % 360);
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => {
      window.removeEventListener('deviceorientation', onOrient);
      window.speechSynthesis?.cancel();
    };
  }, []);

  const currentStop = activeTour.stops[stopIdx] || activeTour.stops[0];

  const speakStop = (stop: TourStop, autoNext = true) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const prefix =
      audience === 'child'
        ? isAr
          ? 'انظر معي إلى هذه القطعة المدهشة: '
          : 'Look closely at this amazing treasure: '
        : audience === 'researcher'
        ? isAr
          ? 'توثيق أثري: '
          : 'Archival record: '
        : '';
    const txt = `${prefix}${isAr ? stop.titleAr : stop.titleEn}. ${isAr ? stop.textAr : stop.textEn}`.slice(0, 500);
    const u = new SpeechSynthesisUtterance(txt);
    u.lang = isAr ? 'ar-SA' : 'en-US';
    u.rate = rate;
    u.onend = () => {
      setSpeaking(false);
      if (autoNext) {
        setStopIdx((i) => {
          const next = i + 1;
          if (next < activeTour.stops.length) {
            setTimeout(() => speakStop(activeTour.stops[next], true), 500);
            return next;
          }
          return i;
        });
      }
    };
    setSpeaking(true);
    window.speechSynthesis.speak(u);
    // Log view in local insights
    try {
      const nextSet = new Set([...collected, stop.id]);
      const arr = [...nextSet];
      setCollected(arr);
      localStorage.setItem('alqami9_collected_cards', JSON.stringify(arr));
    } catch { /* ignore */ }
  };

  const togglePlay = () => {
    if (speaking) {
      window.speechSynthesis?.cancel();
      setSpeaking(false);
    } else if (currentStop) {
      speakStop(currentStop, true);
    }
  };

  const floor = MUSEUM_FLOORPLAN[floorIdx] || MUSEUM_FLOORPLAN[0];
  const roomArtifacts = useMemo(() => {
    if (!selectedRoom?.prefixes?.length) return [];
    return ALQAMI_ARTIFACTS.filter((a) => selectedRoom.prefixes!.some((p) => a.id.startsWith(p))).slice(0, 12);
  }, [selectedRoom]);

  // Compute compass bearing from Entrance (30, 37) to Selected Room center
  const roomWayBearing = useMemo(() => {
    if (!selectedRoom) return 0;
    const dx = selectedRoom.x + selectedRoom.w * 0.5 - 30;
    const dy = 37 - (selectedRoom.y + selectedRoom.h * 0.5);
    return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  }, [selectedRoom]);

  const exportInsightsCsv = () => {
    const rows = ['artifact_id,title_en,title_ar,collected'];
    for (const id of collected) {
      const a = ALQAMI_ARTIFACTS.find((x) => x.id === id);
      rows.push(`"${id}","${a?.title.en || id}","${a?.title.ar || id}",true`);
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'alqami-gallery-insights.csv';
    a.click();
    URL.revokeObjectURL(url);
    spatialSound.playSnap();
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="relative w-full h-full flex flex-col bg-[#080b12] text-white overflow-hidden">
      <div className="shrink-0 z-20 flex items-center justify-center gap-1.5 px-3 py-2 bg-black/25 backdrop-blur-md">
        {[
          { id: 'tours' as const, ar: 'الجولات المروية (6)', en: 'Narrated Tours (6)', Icon: Headphones },
          { id: 'floorplan' as const, ar: 'خريطة المتحف AR', en: 'Floor Plan & AR', Icon: Map },
          { id: 'insights' as const, ar: 'بطاقاتي والإحصاءات', en: 'Cards & Insights', Icon: Award },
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
        {tab === 'tours' && (
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4">
            {/* 6 Guided Tours Selector */}
            <div className="alq-glass p-2.5 space-y-1.5 h-fit">
              {tours.map((tr) => (
                <button
                  key={tr.id}
                  onClick={() => {
                    window.speechSynthesis?.cancel();
                    setSpeaking(false);
                    setActiveTour(tr);
                    setStopIdx(0);
                    spatialSound.playFocusHover();
                  }}
                  className={`w-full p-2.5 rounded-xl text-start transition ${
                    tr.id === activeTour.id ? 'alq-glass-active' : 'hover:bg-white/15'
                  }`}
                >
                  <div className="text-[12.5px] font-bold">{isAr ? tr.titleAr : tr.titleEn}</div>
                  <div className="text-[10.5px] opacity-75">{tr.stops.length} {t('محطات', 'stops')}</div>
                </button>
              ))}
            </div>

            {/* Active Tour Player */}
            {currentStop && (
              <div className="alq-glass p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1">
                    {(['child', 'visitor', 'researcher'] as const).map((lvl) => (
                      <button
                        key={lvl}
                        onClick={() => setAudience(lvl)}
                        className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold ${
                          audience === lvl ? 'alq-glass-active' : 'bg-white/15'
                        }`}
                      >
                        {lvl === 'child' ? t('طفل', 'Child') : lvl === 'visitor' ? t('زائر', 'Visitor') : t('باحث', 'Researcher')}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => setRate((r) => (r >= 1.75 ? 0.75 : Number((r + 0.25).toFixed(2))))}
                    className="px-2.5 py-1 rounded-lg bg-white/20 font-mono text-[11px] font-bold"
                  >
                    {rate}×
                  </button>
                </div>

                {currentStop.image && (
                  <img
                    src={currentStop.image}
                    alt={currentStop.titleEn}
                    className="w-full h-56 sm:h-64 rounded-2xl object-cover bg-black/40"
                  />
                )}

                <div>
                  <div className="text-[16px] font-extrabold">{isAr ? currentStop.titleAr : currentStop.titleEn}</div>
                  <div className="text-[11.5px] opacity-75">{isAr ? currentStop.subAr : currentStop.subEn}</div>
                  <p className="text-[12.5px] opacity-90 mt-2 leading-relaxed line-clamp-4">
                    {isAr ? currentStop.textAr : currentStop.textEn}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setStopIdx((i) => Math.max(0, i - 1))}
                      className="h-10 w-10 alq-glass-pill flex items-center justify-center"
                    >
                      <SkipBack className="w-4 h-4" />
                    </button>
                    <button onClick={togglePlay} className="h-10 px-5 alq-glass-active text-[12.5px] font-extrabold flex items-center gap-1.5">
                      {speaking ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                      <span>{speaking ? t('إيقاف', 'Pause') : t('استمع للجولة', 'Narrate')}</span>
                    </button>
                    <button
                      onClick={() => setStopIdx((i) => Math.min(activeTour.stops.length - 1, i + 1))}
                      className="h-10 w-10 alq-glass-pill flex items-center justify-center"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11.5px] opacity-80">
                      {stopIdx + 1} / {activeTour.stops.length}
                    </span>
                    {onInspectInSliceAR && currentStop.artifactId && (
                      <button
                        onClick={() => onInspectInSliceAR(currentStop.artifactId!)}
                        className="h-9 px-3 alq-glass-pill text-[11.5px] font-bold flex items-center gap-1"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>3D</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'floorplan' && (
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4">
            <div className="alq-glass p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex gap-1.5">
                  {MUSEUM_FLOORPLAN.map((fl, i) => (
                    <button
                      key={fl.id}
                      onClick={() => {
                        setFloorIdx(i);
                        setSelectedRoom(fl.rooms[0] || null);
                      }}
                      className={`h-8 px-3 text-[11.5px] font-bold ${i === floorIdx ? 'alq-glass-active' : 'alq-glass-pill'}`}
                    >
                      {fl.name[lang]}
                    </button>
                  ))}
                </div>
                {selectedRoom && (
                  <div className="flex items-center gap-2 text-[11px] font-bold">
                    <button
                      onClick={() => {
                        const next = !wayfindingAR;
                        setWayfindingAR(next);
                        if (next && !wayArOn) void toggleWayCam();
                        if (!next && wayArOn) void toggleWayCam();
                      }}
                      className={`h-8 px-2.5 text-[11px] font-bold flex items-center gap-1.5 ${
                        wayfindingAR ? 'alq-glass-active' : 'alq-glass-pill'
                      }`}
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>{wayfindingAR ? t('خريطة 2D', '2D Map') : t('توجيه AR', 'AR Wayfind')}</span>
                    </button>
                  </div>
                )}
              </div>

              {wayfindingAR && selectedRoom ? (
                <div className="relative w-full h-[360px] rounded-2xl overflow-hidden bg-black">
                  <ARCameraVideo videoRef={wayVideoRef} arOn={wayArOn} />
                  <div className="relative z-10 w-full h-full flex flex-col items-center justify-between p-4">
                    <div className="w-full flex items-center justify-between">
                      <span className="alq-glass px-3 py-1 text-[12px] font-bold">{selectedRoom.name[lang]}</span>
                      <ARTogglePill arOn={wayArOn} busy={wayBusy} onClick={() => void toggleWayCam()} />
                    </div>
                    <div className="w-40 h-40 rounded-full border-2 border-white/75 bg-black/25 backdrop-blur-md flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.3)]">
                      <Navigation
                        className="w-20 h-20 fill-white text-white transition-transform duration-150"
                        style={{ transform: `rotate(${roomWayBearing - heading}deg)` }}
                      />
                    </div>
                    <div className="alq-glass px-4 py-1.5 text-[12px] font-mono font-bold">
                      {Math.round(Math.hypot(selectedRoom.x + selectedRoom.w * 0.5 - 30, 37 - (selectedRoom.y + selectedRoom.h * 0.5)))} m · {Math.round(roomWayBearing)}°
                    </div>
                  </div>
                </div>
              ) : (
              <svg viewBox={`0 0 ${floor.width} ${floor.height}`} className="w-full h-auto max-h-[420px] select-none">
                {floor.rooms.map((rm) => {
                  const isSel = selectedRoom?.id === rm.id;
                  return (
                    <g
                      key={rm.id}
                      onClick={() => {
                        setSelectedRoom(rm);
                        spatialSound.playFocusHover();
                      }}
                      className="cursor-pointer"
                    >
                      <rect
                        x={rm.x + 0.35}
                        y={rm.y + 0.35}
                        width={rm.w - 0.7}
                        height={rm.h - 0.7}
                        rx={1.2}
                        fill={isSel ? 'rgba(255,255,255,0.42)' : rm.kind === 'gallery' ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)'}
                        stroke={isSel ? '#ffffff' : 'rgba(255,255,255,0.45)'}
                        strokeWidth={isSel ? 0.55 : 0.25}
                      />
                      <foreignObject x={rm.x + 0.6} y={rm.y + 0.6} width={Math.max(1, rm.w - 1.2)} height={Math.max(1, rm.h - 1.2)}>
                        <div className="w-full h-full flex flex-col items-center justify-center text-center px-0.5 leading-tight overflow-hidden">
                          <span style={{ fontSize: rm.w < 9 ? '1.15px' : '1.45px' }} className="font-bold text-white break-words">
                            {rm.name[lang]}
                          </span>
                          {rm.sensory?.length ? (
                            <span style={{ fontSize: '0.95px' }} className="text-white/75 mt-0.5">
                              {rm.sensory.join(' · ')}
                            </span>
                          ) : null}
                        </div>
                      </foreignObject>
                    </g>
                  );
                })}
              </svg>
              )}
            </div>

            <div className="alq-glass p-3.5 flex flex-col gap-2.5 max-h-[460px] overflow-y-auto">
              <div className="text-[13px] font-extrabold">{selectedRoom?.name[lang] || t('اختر قاعة', 'Pick a gallery')}</div>
              {roomArtifacts.length > 0 ? (
                roomArtifacts.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => onInspectInSliceAR?.(a.id)}
                    className="p-2 rounded-xl bg-white/15 hover:bg-white/25 flex items-center gap-2.5 text-start transition"
                  >
                    <img src={assetUrl(a.image)} alt={a.title.en} className="w-10 h-10 rounded-lg object-cover shrink-0" />
                    <span className="text-[11.5px] font-bold truncate">{a.title[lang]}</span>
                  </button>
                ))
              ) : (
                <div className="text-[11.5px] opacity-75">
                  {t('مرفق خدمي في المتحف — اتبع سهم التوجيه للوصول إليه.', 'Museum facility — follow the compass arrow to navigate here.')}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'insights' && (
          <div className="max-w-3xl mx-auto space-y-4">
            <div className="alq-glass p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-extrabold">{t('بطاقاتي وإحصاءات الزيارة', 'My Collected Cards & Kiosk Insights')}</div>
                <div className="text-[11.5px] opacity-80">
                  {collected.length} {t('قطعة مُكتشفة ومحفوظة محلياً', 'artifacts discovered locally')}
                </div>
              </div>
              <button onClick={exportInsightsCsv} className="h-9 px-3.5 alq-glass-active text-[11.5px] font-bold flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5" />
                <span>{t('تصدير CSV', 'Export CSV')}</span>
              </button>
            </div>

            <div className="alq-glass p-4 flex items-center justify-between">
              <span className="text-[12.5px] font-bold">{t('قيّم زيارتك', 'Rate your visit')}</span>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    onClick={() => {
                      setRating(n);
                      try { localStorage.setItem('alqami9_visit_rating', String(n)); } catch { /* ignore */ }
                      spatialSound.playFocusHover();
                    }}
                    className={`w-9 h-9 rounded-xl flex items-center justify-center ${n <= rating ? 'alq-glass-active' : 'bg-white/15'}`}
                  >
                    <Star className={`w-4 h-4 ${n <= rating ? 'fill-white' : ''}`} />
                  </button>
                ))}
              </div>
            </div>

            {collected.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {collected.map((id) => {
                  const a = ALQAMI_ARTIFACTS.find((x) => x.id === id);
                  if (!a) return null;
                  return (
                    <button
                      key={id}
                      onClick={() => onInspectInSliceAR?.(id)}
                      className="alq-glass p-2 flex flex-col gap-1.5 text-start hover:scale-[1.01] transition"
                    >
                      <img src={assetUrl(a.image)} alt={a.title.en} className="w-full aspect-square rounded-xl object-cover" />
                      <span className="text-[11px] font-bold truncate">{a.title[lang]}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ToursAndMapLab;
