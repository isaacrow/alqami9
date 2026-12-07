import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RefreshCw,
  Shuffle,
  Volume2,
  VolumeX,
  ChevronLeft,
  ChevronRight,
  Box,
  ArrowLeft,
  Scissors,
} from 'lucide-react';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../../data/alqamiArtifacts';
import { assetUrl } from '../../utils/assetUrl';
import { spatialSound } from '../../utils/spatialSound';
import { speak, stopSpeaking } from '../../voice/speak';

type CrateStage = 'crate' | 'shuffling' | 'trio' | 'playing';

interface MoodPreset {
  id: string;
  ar: string;
  en: string;
  match: (a: AlqamiArtifact) => boolean;
}

const MOODS: MoodPreset[] = [
  { id: '9pm', ar: '9pm', en: '9pm', match: () => true },
  { id: 'iraq', ar: 'الرافدين', en: 'Iraq', match: (a) => a.id.startsWith('ANE-') },
  { id: 'arms', ar: 'سيوف', en: 'Arms', match: (a) => /سيف|خوذة|درع|Sword|Helmet/i.test(`${a.title.ar} ${a.title.en}`) },
  { id: 'books', ar: 'مخطوطات', en: 'Books', match: (a) => a.category === 'manuscripts' || /مخطوط|قرآن|لوح/i.test(a.title.ar) },
  { id: 'kafeel', ar: 'الكفيل', en: 'Vault', match: (a) => a.id.startsWith('KFL-') },
];

export interface AlqamiVinylCrateShowcaseProps {
  artifacts?: AlqamiArtifact[];
  lang?: 'ar' | 'en';
  onSelectArtifact?: (artifact: AlqamiArtifact) => void;
  onOpenSliceAR?: (artifact: AlqamiArtifact) => void;
}

export const AlqamiVinylCrateShowcase: React.FC<AlqamiVinylCrateShowcaseProps> = ({
  artifacts,
  lang = 'ar',
  onSelectArtifact,
  onOpenSliceAR,
}) => {
  const isAr = lang === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const pool = useMemo(() => (artifacts && artifacts.length > 0 ? artifacts : ALQAMI_ARTIFACTS).filter((a) => Boolean(a.image)).slice(0, 48), [artifacts]);

  const [activeMoodId, setActiveMoodId] = useState<string>('9pm');
  const [stage, setStage] = useState<CrateStage>('crate');

  const filteredPool = useMemo(() => {
    const preset = MOODS.find((m) => m.id === activeMoodId) ?? MOODS[0];
    const matched = pool.filter(preset.match);
    return matched.length >= 6 ? matched : pool;
  }, [pool, activeMoodId]);

  const [focusIdx, setFocusIdx] = useState<number>(Math.min(6, Math.max(0, Math.floor(filteredPool.length / 2))));
  const [trio, setTrio] = useState<AlqamiArtifact[]>([]);
  const [swappingSlot, setSwappingSlot] = useState<number | null>(null);
  const [swapPreview, setSwapPreview] = useState<AlqamiArtifact | null>(null);
  const [activeTrackIdx, setActiveTrackIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speechEnabled, setSpeechEnabled] = useState<boolean>(true);
  const [spinProgress, setSpinProgress] = useState<number>(0);

  const dragRef = useRef({ active: false, startX: 0, startIdx: 0 });
  const lastSoundIdxRef = useRef(focusIdx);

  useEffect(() => { setFocusIdx((prev) => Math.max(0, Math.min(filteredPool.length - 1, prev))); }, [filteredPool.length]);
  useEffect(() => {
    if (lastSoundIdxRef.current !== focusIdx) { lastSoundIdxRef.current = focusIdx; spatialSound.playFocusHover(); }
  }, [focusIdx]);
  useEffect(() => () => stopSpeaking(), []);

  const focusedArtifact = filteredPool[focusIdx] ?? filteredPool[0];

  const pickDistinctThree = useCallback((source: AlqamiArtifact[]) => {
    const copy = [...source];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, Math.min(3, copy.length));
  }, []);

  const triggerMoodShuffle = useCallback(
    (moodId?: string) => {
      stopSpeaking();
      setIsPlaying(false);
      const nextMoodId = moodId ?? activeMoodId;
      if (moodId) setActiveMoodId(moodId);
      setStage('shuffling');
      spatialSound.playAlqamiChime();

      const preset = MOODS.find((m) => m.id === nextMoodId) ?? MOODS[0];
      const matched = pool.filter(preset.match);
      const source = matched.length >= 6 ? matched : pool;

      let step = 0;
      let delay = 45;
      const tick = () => {
        step++;
        setFocusIdx((prev) => (prev + 1) % source.length);
        if (step < 16) { delay = Math.round(delay * 1.09); window.setTimeout(tick, delay); }
        else { setTrio(pickDistinctThree(source)); setStage('trio'); spatialSound.playSnap(); }
      };
      window.setTimeout(tick, delay);
    },
    [activeMoodId, pickDistinctThree, pool]
  );

  const swapTrioSlot = useCallback(
    (slotIndex: number) => {
      if (swappingSlot !== null || filteredPool.length < 4) return;
      setSwappingSlot(slotIndex);
      spatialSound.playPinchTap();
      const existing = new Set(trio.map((x) => x.id));
      const candidates = filteredPool.filter((x) => !existing.has(x.id));
      const finalPool = candidates.length > 0 ? candidates : filteredPool;
      let ticks = 0;
      const run = () => {
        ticks++;
        const preview = finalPool[Math.floor(Math.random() * finalPool.length)];
        setSwapPreview(preview);
        spatialSound.playFocusHover();
        if (ticks < 9) window.setTimeout(run, 55 + ticks * 12);
        else {
          setTrio((prev) => { const next = [...prev]; next[slotIndex] = preview; return next; });
          setSwappingSlot(null); setSwapPreview(null); spatialSound.playSnap();
        }
      };
      run();
    },
    [filteredPool, swappingSlot, trio]
  );

  const playTrackAt = useCallback(
    (index: number, shouldSpeak = speechEnabled) => {
      const item = trio[index];
      if (!item) return;
      stopSpeaking();
      setActiveTrackIdx(index);
      setIsPlaying(true);
      setSpinProgress(0);
      spatialSound.playAlqamiChime();
      if (shouldSpeak) {
        const lines = isAr
          ? [item.title.ar, item.description?.ar || ''].filter(Boolean)
          : [item.title.en, item.description?.en || item.description?.ar || ''].filter(Boolean);
        if (lines.length) {
          speak(lines, lang, { onSentence: () => {}, onEnd: () => { setIsPlaying(false); setSpinProgress(100); } });
        }
      }
    },
    [isAr, lang, speechEnabled, trio]
  );

  useEffect(() => {
    if (stage !== 'playing' || !isPlaying) return;
    const id = window.setInterval(() => setSpinProgress((p) => (p >= 100 ? 0 : Math.min(100, p + 1.4))), 250);
    return () => window.clearInterval(id);
  }, [stage, isPlaying]);

  useEffect(() => {
    if (stage !== 'crate') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setFocusIdx((i) => Math.min(filteredPool.length - 1, i + 1));
      else if (e.key === 'ArrowLeft') setFocusIdx((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, filteredPool.length]);

  const visibleIndices = useMemo(() => {
    const out: number[] = [];
    for (let offset = -7; offset <= 7; offset++) {
      const idx = focusIdx + offset;
      if (idx >= 0 && idx < filteredPool.length) out.push(idx);
    }
    return out;
  }, [focusIdx, filteredPool.length]);

  const activeTrack = trio[activeTrackIdx] ?? trio[0];

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative w-full h-full min-h-[480px] flex flex-col justify-between overflow-hidden rounded-[22px] bg-[#0a0c12] text-white select-none"
      style={{ backgroundImage: 'radial-gradient(circle at 50% 42%, rgba(255,255,255,0.12) 0%, #090b10 68%)' }}
    >
      {/* Top Minimal Mood Pills */}
      <div className="relative z-20 flex items-center justify-between gap-2 px-4 pt-3.5">
        <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {stage !== 'crate' && (
            <button onClick={() => { stopSpeaking(); setIsPlaying(false); setStage('crate'); }} className="h-9 w-9 alq-glass-pill flex items-center justify-center shrink-0">
              <ArrowLeft className={`w-4 h-4 ${isAr ? 'rotate-180' : ''}`} />
            </button>
          )}
          {MOODS.map((m) => (
            <button
              key={m.id}
              onClick={() => triggerMoodShuffle(m.id)}
              className={`h-9 px-3.5 text-[12px] font-bold shrink-0 ${m.id === activeMoodId ? 'alq-glass-active' : 'alq-glass-pill'}`}
            >
              {isAr ? m.ar : m.en}
            </button>
          ))}
        </div>

        <button onClick={() => triggerMoodShuffle()} disabled={stage === 'shuffling'} className="h-9 px-3.5 alq-glass-active text-[12px] font-bold flex items-center gap-1.5 shrink-0">
          <Shuffle className="w-3.5 h-3.5" />
          <span>{t('خلط', 'Mix')}</span>
        </button>
      </div>

      {/* STAGE 1 & 2: 3D CRATE */}
      {(stage === 'crate' || stage === 'shuffling') && (
        <div
          onPointerDown={(e) => { if (stage === 'crate') dragRef.current = { active: true, startX: e.clientX, startIdx: focusIdx }; }}
          onPointerMove={(e) => {
            if (!dragRef.current.active || stage !== 'crate') return;
            const next = Math.max(0, Math.min(filteredPool.length - 1, dragRef.current.startIdx + Math.round(-(e.clientX - dragRef.current.startX) / 44)));
            if (next !== focusIdx) setFocusIdx(next);
          }}
          onPointerUp={() => { dragRef.current.active = false; }}
          onPointerCancel={() => { dragRef.current.active = false; }}
          onWheel={(e) => {
            if (stage !== 'crate') return;
            const dir = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            if (Math.abs(dir) < 8) return;
            setFocusIdx((i) => Math.max(0, Math.min(filteredPool.length - 1, i + (dir > 0 ? 1 : -1))));
          }}
          className="relative flex-1 flex flex-col items-center justify-center px-3 cursor-grab active:cursor-grabbing overflow-hidden"
          style={{ perspective: '1200px' }}
        >
          <div className="relative w-full h-[270px] sm:h-[310px] flex items-center justify-center" style={{ transformStyle: 'preserve-3d' }}>
            {visibleIndices.map((idx) => {
              const item = filteredPool[idx];
              const offset = idx - focusIdx;
              const abs = Math.abs(offset);
              const isCenter = offset === 0;
              const tx = isCenter ? 0 : (offset < 0 ? -1 : 1) * (112 + (abs - 1) * 44);
              const tz = isCenter ? 72 : -abs * 34;
              const ry = isCenter ? 0 : offset < 0 ? 54 : -54;
              const sc = isCenter ? 1.08 : Math.max(0.74, 0.94 - abs * 0.04);

              return (
                <div
                  key={item.id}
                  onClick={() => (isCenter ? onSelectArtifact?.(item) : setFocusIdx(idx))}
                  style={{
                    transform: `translate3d(${tx}px, ${isCenter ? -8 : 0}px, ${tz}px) rotateY(${ry}deg) scale(${sc})`,
                    zIndex: 50 - abs,
                    opacity: Math.max(0.2, 1 - abs * 0.12),
                    transition: stage === 'shuffling' ? 'transform 70ms linear' : 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 260ms ease',
                  }}
                  className="absolute w-[176px] h-[176px] sm:w-[218px] sm:h-[218px] cursor-pointer"
                >
                  {isCenter && (
                    <div
                      className="absolute -right-8 top-1/2 -translate-y-1/2 w-[156px] h-[156px] sm:w-[190px] sm:h-[190px] rounded-full pointer-events-none"
                      style={{ background: 'repeating-radial-gradient(circle at center, #111 0px, #111 3px, #23252d 4px, #111 6px)', boxShadow: '0 10px 32px rgba(0,0,0,0.8)' }}
                    >
                      <div className="absolute inset-[34%] rounded-full bg-gradient-to-br from-[#FFD60A] to-[#b45309] border-2 border-black/60 flex items-center justify-center">
                        <div className="w-2.5 h-2.5 rounded-full bg-black" />
                      </div>
                    </div>
                  )}
                  <div className="relative w-full h-full rounded-[16px] overflow-hidden border border-white/40 bg-[#141418] shadow-[0_24px_55px_rgba(0,0,0,0.85)]">
                    <img src={assetUrl(item.image)} alt={item.title[lang]} draggable={false} className="w-full h-full object-cover" />
                  </div>
                </div>
              );
            })}
          </div>

          <button onClick={() => setFocusIdx((i) => Math.max(0, i - 1))} className="absolute left-3 top-1/2 -translate-y-1/2 z-30 w-10 h-10 alq-glass-pill flex items-center justify-center">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button onClick={() => setFocusIdx((i) => Math.min(filteredPool.length - 1, i + 1))} className="absolute right-3 top-1/2 -translate-y-1/2 z-30 w-10 h-10 alq-glass-pill flex items-center justify-center">
            <ChevronRight className="w-5 h-5" />
          </button>

          {focusedArtifact && (
            <div className="relative z-30 mb-4 flex items-center gap-2 px-4">
              <div className="px-4 py-2 alq-glass text-[13px] font-bold max-w-[300px] truncate">{focusedArtifact.title[lang]}</div>
              {onOpenSliceAR && (
                <button onClick={() => onOpenSliceAR(focusedArtifact)} className="h-9 px-3 alq-glass-cyan text-[11.5px] font-bold flex items-center gap-1">
                  <Scissors className="w-3.5 h-3.5" />
                  <span>3D</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* STAGE 3: TRIO DECK */}
      {stage === 'trio' && (
        <div className="relative flex-1 flex flex-col items-center justify-center px-4 sm:px-8 gap-5">
          <div className="grid grid-cols-3 gap-3 sm:gap-6 w-full max-w-[700px]">
            {trio.map((item, idx) => {
              const isSwapping = swappingSlot === idx;
              const shown = isSwapping && swapPreview ? swapPreview : item;
              return (
                <div key={`${item.id}-${idx}`} className="flex flex-col items-center gap-2">
                  <div className={`relative w-full aspect-square rounded-[16px] overflow-hidden border border-white/50 shadow-2xl ${isSwapping ? 'animate-pulse scale-95' : ''}`}>
                    <img src={assetUrl(shown.image)} alt={shown.title[lang]} className="w-full h-full object-cover" />
                  </div>
                  <p className="text-[12px] font-bold truncate w-full text-center">{shown.title[lang]}</p>
                  <button onClick={() => swapTrioSlot(idx)} disabled={swappingSlot !== null} className="h-8 px-3 alq-glass-pill text-[11px] font-bold flex items-center gap-1">
                    <RefreshCw className={`w-3 h-3 ${isSwapping ? 'animate-spin' : ''}`} />
                    <span>{t('تبديل', 'Change')}</span>
                  </button>
                </div>
              );
            })}
          </div>

          <button onClick={() => { setStage('playing'); playTrackAt(0, speechEnabled); }} className="h-12 px-8 alq-glass-active text-[14px] font-extrabold flex items-center gap-2">
            <Play className="w-4 h-4 fill-current" />
            <span>{t('تشغيل', 'Play the Set')}</span>
          </button>
        </div>
      )}

      {/* STAGE 4: PLAYING STACKED DECK + QUEUE */}
      {stage === 'playing' && activeTrack && (
        <div className="relative flex-1 flex items-center justify-center px-4 sm:px-8 py-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center w-full max-w-[780px]">
            <div className="relative h-[230px] flex items-center justify-center">
              {trio.map((item, idx) => {
                const rel = (idx - activeTrackIdx + trio.length) % trio.length;
                const isFront = rel === 0;
                return (
                  <div
                    key={item.id}
                    onClick={() => playTrackAt(idx)}
                    style={{
                      transform: isFront ? 'translateX(-16px) rotate(-1.5deg)' : rel === 1 ? 'translateX(26px) translateY(8px) rotate(4deg) scale(0.92)' : 'translateX(54px) translateY(14px) rotate(8deg) scale(0.84)',
                      zIndex: 30 - rel * 5,
                      opacity: isFront ? 1 : 0.7 - rel * 0.14,
                    }}
                    className="absolute w-[184px] h-[184px] sm:w-[210px] sm:h-[210px] transition-all duration-500 cursor-pointer"
                  >
                    {isFront && (
                      <div
                        className={`absolute -right-12 top-1/2 -translate-y-1/2 w-[166px] h-[166px] sm:w-[190px] sm:h-[190px] rounded-full ${isPlaying ? 'animate-[spin_7s_linear_infinite]' : ''}`}
                        style={{ background: 'repeating-radial-gradient(circle at center, #0e0e11 0px, #0e0e11 3px, #20222a 4px, #0e0e11 6px)' }}
                      >
                        <div className="absolute inset-[34%] rounded-full bg-gradient-to-br from-[#FFD60A] to-[#d97706] border-2 border-black flex items-center justify-center">
                          <div className="w-3 h-3 rounded-full bg-black" />
                        </div>
                      </div>
                    )}
                    <div className="relative w-full h-full rounded-[16px] overflow-hidden border border-white/50 shadow-2xl">
                      <img src={assetUrl(item.image)} alt={item.title[lang]} className="w-full h-full object-cover" />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col gap-2">
              {trio.map((item, idx) => {
                const active = idx === activeTrackIdx;
                return (
                  <button
                    key={item.id}
                    onClick={() => playTrackAt(idx)}
                    className={`w-full text-start p-2 flex items-center gap-2.5 transition ${active ? 'alq-glass-active' : 'alq-glass-pill'}`}
                  >
                    <img src={assetUrl(item.image)} alt={item.title[lang]} className="w-11 h-11 rounded-xl object-cover shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-[12.5px] font-bold truncate">{item.title[lang]}</p>
                      {active && (
                        <div className="mt-1 h-1 rounded-full bg-black/20 overflow-hidden">
                          <div className="h-full bg-black transition-all duration-300" style={{ width: `${spinProgress}%` }} />
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}

              <div className="mt-1 flex items-center gap-2">
                <button onClick={() => { if (isPlaying) { stopSpeaking(); setIsPlaying(false); } else playTrackAt(activeTrackIdx, speechEnabled); }} className="h-10 px-4 alq-glass-active text-[12px] font-bold flex items-center gap-1.5">
                  {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                  <span>{isPlaying ? t('إيقاف', 'Pause') : t('تشغيل', 'Play')}</span>
                </button>
                <button onClick={() => { const n = !speechEnabled; setSpeechEnabled(n); if (!n) stopSpeaking(); }} className="h-10 w-10 alq-glass-pill flex items-center justify-center">
                  {speechEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
                {onSelectArtifact && (
                  <button onClick={() => onSelectArtifact(activeTrack)} className="h-10 px-3 alq-glass-pill text-[12px] font-bold flex items-center gap-1">
                    <Box className="w-3.5 h-3.5" />
                    <span>3D</span>
                  </button>
                )}
                {onOpenSliceAR && (
                  <button onClick={() => onOpenSliceAR(activeTrack)} className="h-10 px-3 alq-glass-cyan text-[12px] font-bold flex items-center gap-1">
                    <Scissors className="w-3.5 h-3.5" />
                    <span>SLICE</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AlqamiVinylCrateShowcase;
