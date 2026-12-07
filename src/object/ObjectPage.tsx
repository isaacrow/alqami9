import React, { useEffect, useMemo, useState } from 'react';
import { Heart } from 'lucide-react';
import { getInitialFavoritesMap, hydrateFavorites, saveFavoritesMap, subscribeFavorites } from '../utils/favoritesStore';
import { ALQAMI_ARTIFACTS, AlqamiArtifact } from '../data/alqamiArtifacts';
import { assetUrl } from '../utils/assetUrl';
import { loadModelViewer } from '../components/three/ModelOverlay';
import { HologramPin, pinsFor } from '../components/scan/HologramAR';
import { SpeakingPanel } from '../components/voice/SpeakingPanel';
import { factsFromArtifact } from '../voice/persona';
import { isMuseumMode, museumMode } from '../utils/museumMode';
import { scannerUrl } from './links';

/**
 * An object's own page, opened by its QR label in any phone camera: no app, no scanner, no camera permission.
 * The record comes first (title, maker, date, where it is kept, what it is made of), then the object in 3D with
 * "see it in your room" (AR Quick Look on iPhone, Scene Viewer on Android), its numbered parts (pins on the page for
 * a manuscript, on the model for a 3D object), the object telling its own story aloud, and a way into the scanner.
 */
type Lang = 'ar' | 'en';
const LANG_KEY = 'alqami.object.lang';

export const ObjectPage: React.FC = () => {
  const id = new URLSearchParams(location.search).get('artifact') ?? '';
  const artifact = useMemo(() => ALQAMI_ARTIFACTS.find((a) => a.id.toLowerCase() === id.toLowerCase()), [id]);
  const [lang, setLang] = useState<Lang>(() => {
    try {
      return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      /* private mode */
    }
  }, [lang]);
  useEffect(() => {
    if (artifact) document.title = `${artifact.title[lang]} · ALQAMI`;
  }, [artifact, lang]);

  if (!artifact) {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-[18px] font-semibold">لم نجد هذه القطعة · Object not found</p>
        <p className="text-white/60 text-[14px]" dir="ltr">
          {id || '—'}
        </p>
        <a href={isMuseumMode() ? scannerUrl() : assetUrl('/index.html')} className="px-5 h-11 inline-flex items-center rounded-full bg-white text-black font-semibold">
          علقمي · ALQAMI
        </a>
      </main>
    );
  }
  return <ObjectView a={artifact} lang={lang} setLang={setLang} />;
};

const ObjectView: React.FC<{ a: AlqamiArtifact; lang: Lang; setLang: (l: Lang) => void }> = ({ a, lang, setLang }) => {
  const t = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const [pins3d, setPins3d] = useState<HologramPin[]>([]);
  const [openPin, setOpenPin] = useState<number | null>(null);
  const hasPage = Boolean(a.pagePins?.length);
  const has3d = !a.model.flat;
  const [view, setView] = useState<'page' | '3d'>(hasPage ? 'page' : '3d');
  const [favMap, setFavMap] = useState<Record<string, boolean>>(() => getInitialFavoritesMap());
  useEffect(() => {
    let active = true;
    hydrateFavorites().then((synced) => {
      if (active) setFavMap(synced);
    });
    const unsub = subscribeFavorites((next) => {
      if (active) setFavMap(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);
  const isFavorited = Boolean(favMap[a.id]);
  const toggleFav = () => {
    setFavMap((prev) => {
      const next = { ...prev };
      if (next[a.id]) delete next[a.id];
      else next[a.id] = true;
      saveFavoritesMap(next);
      return next;
    });
  };
  const flat = view === 'page';
  const [modelLayerView, setModelLayerView] = useState<'original' | 'multilayer'>('multilayer');
  const effectiveGlb =
    modelLayerView === 'multilayer' && a.model.glb.includes('/models/alkafeel/')
      ? a.model.glb.replace('/models/alkafeel/', '/models/alkafeel-pro/').split('?')[0] + '?v=ml4'
      : a.model.glb;
  useEffect(() => {
    if (!flat) {
      void loadModelViewer().catch(() => undefined);
      void pinsFor(a.id).then(setPins3d);
    }
  }, [a.id, flat]);
  useEffect(() => setOpenPin(null), [view]);

  const pins = flat
    ? (a.pagePins ?? []).map((p) => ({ title: p.title, text: p.text }))
    : pins3d.map((p) => ({ title: p.title, text: p.text }));
  const d = a.details;
  // A museum record (facts from the holding museum) is shown as the museum wrote it, field by field.
  const facts: Array<[string, string | undefined]> = a.facts?.length
    ? [
        ...a.facts.map(({ label, value }): [string, string] => [(lang === 'en' && label.en) || label.ar, value]),
        [t('مكان الحفظ', 'Held at'), a.institution[lang]],
      ]
    : [
    [t('الفترة', 'Period'), a.period[lang]],
    [t('المؤلف أو الصانع', 'Maker'), a.creator[lang]],
    [t('مكان الحفظ', 'Held at'), a.institution[lang]],
    [t('الحجم', 'Extent'), d.dimensions],
    [t('المادة', 'Material'), d.material?.[lang]],
    [t('الحالة', 'Condition'), d.condition?.[lang]],
    [t('التجليد', 'Binding'), d.binding?.[lang]],
    [t('الزخرفة', 'Decoration'), d.decoration?.[lang]],
    [t('الأختام والتملكات', 'Seals and ownership'), d.seals?.[lang]],
    [t('المعرّف الموحد (URI)', 'Canonical URI'), a.uri || `https://alqami.net/artifact/${a.slug}`],
  ];
  // No English description yet: show the museum's Arabic text, marked as such, rather than an invented one.
  const descriptionLang: Lang = a.description[lang] ? lang : 'ar';
  const aiModel = a.modelKind === 'ai-from-photo';

  return (
    <main className="min-h-screen pb-[calc(env(safe-area-inset-bottom)+96px)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 px-4 pt-[calc(env(safe-area-inset-top)+10px)] pb-2 bg-[#0c0a09]/85 backdrop-blur-md">
        <a href={isMuseumMode() ? scannerUrl() : assetUrl('/index.html')} className="text-[15px] font-semibold tracking-wide">
          علقمي <span className="text-white/50 font-normal">ALQAMI</span>
        </a>
        <span className="flex-1" />
        <button
          onClick={toggleFav}
          className={`h-9 px-3 rounded-full text-[13px] font-semibold flex items-center gap-1.5 border transition ${
            isFavorited
              ? 'bg-rose-500/25 border-rose-400/60 text-rose-200'
              : 'bg-white/10 border-white/15 text-white/85 hover:bg-white/20'
          }`}
          aria-pressed={isFavorited}
          aria-label={t('المفضلة', 'Favorite')}
        >
          <Heart className={`w-4 h-4 ${isFavorited ? 'fill-rose-400 text-rose-400' : ''}`} />
          <span>{isFavorited ? t('في المفضلة', 'Favorited') : t('حفظ بالمفضلة', 'Favorite')}</span>
        </button>
        <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} className="h-9 px-3 rounded-full bg-white/10 text-[13px]" aria-label="Language">
          {lang === 'ar' ? 'EN' : 'عربي'}
        </button>
      </header>

      {hasPage && has3d && (
        <div className="mx-auto max-w-3xl flex gap-2 px-4 pt-2" role="tablist">
          {([['page', t('الصفحة', 'The page')], ['3d', t('ثلاثي الأبعاد', 'In 3D')]] as const).map(([v, label]) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`h-9 px-4 rounded-full text-[13px] font-semibold ${view === v ? 'bg-white text-black' : 'bg-white/10'}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      <section className="relative mx-auto max-w-3xl">
        {flat ? (
          <PageWithPins a={a} lang={lang} open={openPin} onOpen={setOpenPin} />
        ) : (
          <div className="relative h-[52vh] min-h-[320px] bg-gradient-to-b from-[#1b1714] to-[#0c0a09]">
            {a.model.glb.includes('/models/alkafeel/') && (
              <div className="absolute top-3 left-3 z-20 flex items-center gap-1 p-1 rounded-full bg-black/65 backdrop-blur-md border border-white/20 text-[11px] font-semibold">
                <button
                  onClick={() => setModelLayerView('original')}
                  className={`px-2.5 py-1 rounded-full transition ${
                    modelLayerView === 'original' ? 'bg-white text-black font-bold' : 'text-white/80'
                  }`}
                >
                  {t('العرض الأصلي', 'Original')}
                </button>
                <button
                  onClick={() => setModelLayerView('multilayer')}
                  className={`px-2.5 py-1 rounded-full transition ${
                    modelLayerView === 'multilayer' ? 'bg-[#FFD60A] text-black font-bold' : 'text-white/80'
                  }`}
                >
                  {t('متعدد الطبقات PBR', 'Multi-Layer PBR')}
                </button>
              </div>
            )}
            {React.createElement(
              'model-viewer',
              {
                src: assetUrl(effectiveGlb),
                poster: assetUrl(a.image),
                alt: a.title[lang],
                'camera-controls': true,
                'auto-rotate': true,
                'touch-action': 'pan-y',
                ar: true,
                'ar-modes': 'webxr scene-viewer quick-look',
                'shadow-intensity': '0.8',
                exposure: '1.05',
                style: { width: '100%', height: '100%', background: 'transparent' },
              },
              ...pins3d.map((p, i) =>
                React.createElement(
                  'button',
                  {
                    key: i,
                    slot: `hotspot-${i}`,
                    'data-position': p.position.join(' '),
                    onClick: () => setOpenPin(openPin === i ? null : i),
                    'aria-label': p.title[lang],
                    className: `w-8 h-8 rounded-full border-2 text-[12px] font-bold ${openPin === i ? 'bg-[#FFD60A] text-black border-white' : 'bg-black/60 text-white border-[#FFD60A]'}`,
                  },
                  String(i + 1)
                )
              ),
              React.createElement(
                'button',
                { slot: 'ar-button', key: 'ar', className: 'absolute bottom-4 left-1/2 -translate-x-1/2 h-11 px-5 rounded-full bg-white text-black text-[14px] font-semibold shadow-lg' },
                t('شاهدها في مكانك', 'See it in your room')
              )
            )}
            {aiModel && (
              <p className="absolute bottom-[68px] inset-x-3 z-10 text-center text-[11.5px] leading-snug text-white/80 pointer-events-none">
                <span className="inline-block rounded-full bg-black/60 backdrop-blur px-3 py-1">
                  {t(
                    'مجسّم تقريبي صنعه الذكاء الاصطناعي من صورة واحدة: الجوانب والظهر تخمين، وليس مسحاً للقطعة',
                    'An AI guess from one photo: the sides and back are invented, not a scan of the object'
                  )}
                </span>
              </p>
            )}
          </div>
        )}
      </section>

      <article className="mx-auto max-w-3xl px-5 pt-5 space-y-5">
        <div>
          <p className="text-[12px] text-[#FFD60A] tracking-wide">{a.categoryLabel[lang]}</p>
          <h1 className="text-[24px] leading-snug font-bold mt-1">{a.title[lang]}</h1>
          {a.subtitle && <p className="text-[15px] text-white/70 mt-1">{a.subtitle[lang]}</p>}
        </div>

        {a.description[descriptionLang] && (
          <div>
            <p className="text-[15.5px] leading-[1.9] text-white/90" dir={descriptionLang === 'ar' ? 'rtl' : 'ltr'} lang={descriptionLang}>
              {a.description[descriptionLang]}
            </p>
            {descriptionLang !== lang && (
              <p className="text-[12px] text-white/50 mt-1">The museum's description, in Arabic. No checked English translation yet.</p>
            )}
          </div>
        )}

        {openPin != null && pins[openPin] && (
          <div className="rounded-2xl bg-white/8 border border-[#FFD60A]/40 p-4">
            <p className="font-semibold">
              {openPin + 1}. {pins[openPin].title[lang]}
            </p>
            {pins[openPin].text && <p className="text-[14px] text-white/80 mt-1 leading-relaxed">{pins[openPin].text![lang]}</p>}
          </div>
        )}

        <dl className="grid grid-cols-1 gap-3 rounded-2xl bg-white/5 border border-white/10 p-4">
          {facts
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt className="text-[12px] text-white/50">{k}</dt>
                <dd className="text-[15px] leading-relaxed">
                  <bdi>{v}</bdi>
                </dd>
              </div>
            ))}
        </dl>

        {pins.length > 0 && (
          <section aria-label={t('أجزاء القطعة', 'Parts of the object')}>
            <h2 className="text-[16px] font-semibold mb-2">{t('أجزاء القطعة', 'Parts of the object')}</h2>
            <ol className="space-y-1.5">
              {pins.map((p, i) => (
                <li key={i}>
                  <button onClick={() => setOpenPin(openPin === i ? null : i)} className="w-full text-start flex gap-3 items-start rounded-xl px-3 py-2 bg-white/5 hover:bg-white/10">
                    <span className="w-7 h-7 shrink-0 rounded-full bg-[#FFD60A] text-black text-[13px] font-bold flex items-center justify-center">{i + 1}</span>
                    <span className="text-[14.5px] pt-0.5">{p.title[lang]}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        )}

        <SpeakingPanel facts={factsFromArtifact(a, lang)} lang={lang} model={a.model.glb} />

        {has3d && (
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <a
              href={assetUrl(`/experiences.html?mode=slice-ar&artifact=${encodeURIComponent(a.id)}`)}
              className="rounded-2xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/45 px-4 py-3 flex items-center justify-between gap-2 transition"
            >
              <div>
                <p className="text-[13.5px] font-bold text-sky-200">{t('قطع وقياس SLICE-AR 2.0', 'Slice & Measure (SLICE-AR 2.0)')}</p>
                <p className="text-[11px] text-white/60">{t('مقطع عرضي ثلاثي الأبعاد وقياس بالمليمتر', 'Volumetric cross-section & 3D mm ruler')}</p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-sky-400 text-black text-[11px] font-extrabold shrink-0">3D</span>
            </a>
            <a
              href={assetUrl(`/experiences.html?mode=telemetry&artifact=${encodeURIComponent(a.id)}`)}
              className="rounded-2xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-400/45 px-4 py-3 flex items-center justify-between gap-2 transition"
            >
              <div>
                <p className="text-[13.5px] font-bold text-orange-200">{t('هولوغرام اليدين والسحابة النقطية', '2-Hand Hologram & Telemetry')}</p>
                <p className="text-[11px] text-white/60">{t('فصل الطبقات والتحكم بحركة اليدين', 'Point-cloud shell split & hand gestures')}</p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-orange-400 text-black text-[11px] font-extrabold shrink-0">LAB</span>
            </a>
          </section>
        )}

        <section className="pt-4 border-t border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-semibold">
              {t('نفائس متحف الكفيل ثلاثية الأبعاد (360° 3D)', 'More Al-Kafeel 360° 3D Treasures')}
            </h2>
            {museumMode() !== 'kiosk' && (
              <a href={assetUrl('/labels.html')} className="text-[12.5px] text-[#FFD60A] hover:underline">
                {t('كل الملصقات (QR) ←', 'All QR Labels →')}
              </a>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {ALQAMI_ARTIFACTS.filter((x) => x.id.startsWith('KFL-') && x.id !== a.id)
              // Same hall and section first, so "more" means more of what the visitor is standing at.
              .sort((x, y) => Number(y.categoryLabel.ar === a.categoryLabel.ar) - Number(x.categoryLabel.ar === a.categoryLabel.ar))
              .slice(0, 9)
              .map((item) => (
                <a
                  key={item.id}
                  href={`?artifact=${encodeURIComponent(item.id)}`}
                  className="group rounded-2xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 p-2.5 flex items-center gap-2.5 transition"
                >
                  <img
                    src={assetUrl(item.image)}
                    alt={item.title[lang]}
                    className="w-12 h-12 rounded-xl object-cover bg-black/40 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-white truncate group-hover:text-[#FFD60A]">
                      {item.title[lang]}
                    </p>
                    <p className="text-[11px] text-white/55 truncate">{item.categoryLabel?.[lang] || item.id}</p>
                  </div>
                </a>
              ))}
          </div>
        </section>

        {a.source && (
          <p className="text-[12.5px] text-white/60 leading-relaxed">
            {t('النص والصورة من ', 'Text and photo from ')}
            {museumMode() === 'kiosk' ? (
              <span className="text-[#FFD60A]">{a.source.name[lang]}</span>
            ) : (
              <a href={a.source.url} className="text-[#FFD60A] hover:underline" target="_blank" rel="noopener noreferrer">
                {a.source.name[lang]}
              </a>
            )}
            {t('. حقوقهما محفوظة للمتحف.', '. All rights reserved by the museum.')}
          </p>
        )}

        <p className="text-[12px] text-white/45" dir="ltr">
          {a.id} · {a.itemCode}
        </p>
      </article>

      <div className="fixed bottom-0 inset-x-0 z-20 p-3 pb-[calc(env(safe-area-inset-bottom)+12px)] bg-gradient-to-t from-[#0c0a09] to-transparent">
        <a href={scannerUrl()} className="mx-auto max-w-md h-12 rounded-full bg-[#FFD60A] text-black font-semibold text-[15px] flex items-center justify-center gap-2 shadow-xl">
          {t('امسح القطع بالكاميرا', 'Scan objects with the camera')}
        </a>
      </div>
    </main>
  );
};

/** A manuscript page (its scan) with its numbered pins on it. */
const PageWithPins: React.FC<{ a: AlqamiArtifact; lang: Lang; open: number | null; onOpen: (i: number | null) => void }> = ({ a, lang, open, onOpen }) => {
  const scan = assetUrl(a.pageImage ?? a.image);
  return (
    <div className="relative bg-[#1b1714] px-3 pt-3">
      <div className="relative">
        <img src={scan} alt={a.title[lang]} className="w-full h-auto rounded-lg" />
        {(a.pagePins ?? []).map((p, i) => (
          <button
            key={i}
            onClick={() => onOpen(open === i ? null : i)}
            aria-label={p.title[lang]}
            className={`absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border-2 text-[12px] font-bold shadow-[0_0_10px_rgba(0,0,0,0.6)] ${
              open === i ? 'bg-[#FFD60A] text-black border-white' : 'bg-black/60 text-white border-[#FFD60A]'
            }`}
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
          >
            {i + 1}
          </button>
        ))}
      </div>
    </div>
  );
};
