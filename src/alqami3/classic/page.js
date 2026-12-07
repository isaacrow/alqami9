// Exact ALQAMI3 AR Scan Mode (from github.com/isaacrow/ALQAMI3) integrated into ALQAMI8.
import './styles.css';
import '../shell.css';
import { GLTFLoader } from 'three150/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three150/examples/jsm/loaders/DRACOLoader.js';
import { AREngine } from './ar-engine.js';
import { ARCardManager } from './ar-card.js';
import { RDFManuscriptParser } from './rdf-parser.js';
import { ManuscriptSpeechEngine } from './speech.js';
import { RDFGraphVisualizer } from '../graph-visualizer.js';
import { publishedRecords } from '../../moon/moonObjects';
import { coverGuess, opacUrl } from '../../moon/moonApi';
import { readRecord } from '../../moon/readRecord';

const BASE = import.meta.env.BASE_URL || './';
const HERE = `${BASE}alqami3/classic/`;

const TARGETS = [
  { ttl: 'model.ttl', image: 'manuscript.jpg', name: 'مخطوط القبسات · Al-Qabasat' },
  { ttl: 'quran.ttl', image: 'quran.jpg', name: 'القرآن الكريم · The Qur’an' },
  { ttl: 'kufic.ttl', image: 'kufic.jpg', name: 'رق كوفي · Kufic folio' },
  { ttl: 'hand.ttl', image: 'hand.jpg', name: 'اليد ← الخوذة · Hand → helmet', hidden: true },
  { ttl: 'alqami.ttl', image: 'alqami_artifact.jpg', name: 'قطعة علقمي · ALQAMI artefact', hidden: true },
];

const $ = (id) => document.getElementById(id);

const parser = new RDFManuscriptParser();
const speech = new ManuscriptSpeechEngine();
const graphCanvas = $('graph-canvas');
const graphVisualizer = graphCanvas ? new RDFGraphVisualizer(graphCanvas) : null;

let engine = null;
let cardManagers = [];
let activeTargetIndex = 0;
let rawInitialTtl = '';
let activeHotspot = null;

function setTrackingState(isFound, message) {
  const pill = $('tracking-status');
  const text = $('tracking-text');
  const floatPill = $('floating-tracking-status');
  const floatText = $('floating-tracking-text');
  const hud = $('scanning-hud');

  const msg = message || (isFound ? 'Target Tracked' : 'Scanning for manuscript');

  if (pill) pill.classList.toggle('found', isFound);
  if (text) text.textContent = msg;
  if (floatPill) floatPill.classList.toggle('found', isFound);
  if (floatText) floatText.textContent = msg;
  if (hud) hud.style.display = isFound ? 'none' : 'flex';
}

function showMainPanel(show) {
  const panel = $('main-panel-container');
  const floatPill = $('floating-tracking-status');
  if (panel) {
    panel.style.display = show ? 'flex' : 'none';
    if (show) panel.classList.remove('hidden');
  }
  if (floatPill) {
    floatPill.style.display = show ? 'none' : 'flex';
  }
}

function updateUIWithMetadata(meta) {
  if (!meta) return;
  const titleText = meta.titleArabic || meta.title || '—';
  if ($('top-title')) $('top-title').textContent = titleText;
  if ($('meta-title')) $('meta-title').textContent = titleText;
  if ($('meta-creator')) $('meta-creator').textContent = meta.creator || '—';
  if ($('meta-date')) $('meta-date').textContent = meta.date || '—';
  if ($('meta-extent')) $('meta-extent').textContent = meta.dimensions || meta.extent || '—';
  if ($('meta-material')) $('meta-material').textContent = meta.material || '—';
  if ($('meta-notes')) $('meta-notes').textContent = meta.transcriptionArabic || meta.description || '—';
}

function buildTurtleFromMeta(meta) {
  const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
  return `@prefix dc: <http://purl.org/dc/elements/1.1/> .
@prefix schema: <http://schema.org/> .
@prefix bf: <http://id.loc.gov/ontologies/bibframe/> .

<${meta.uri || 'https://alqami.org/artifact/item'}>
  dc:title "${esc(meta.titleArabic || meta.title || 'Artifact')}"@ar ;
  dc:creator "${esc(meta.creator || '—')}" ;
  dc:date "${esc(meta.date || '—')}" ;
  schema:material "${esc(meta.material || '—')}" ;
  bf:extent "${esc(meta.dimensions || meta.extent || '—')}" ;
  dc:publisher "${esc(meta.publisher || 'ALQAMI')}" ;
  dc:description "${esc(meta.transcriptionArabic || meta.description || '—')}"@ar .
`;
}

async function applyMetadataRecord(meta, ttlText) {
  if (ttlText) {
    rawInitialTtl = ttlText;
    if ($('ttl-code-editor')) $('ttl-code-editor').value = rawInitialTtl;
  } else {
    rawInitialTtl = buildTurtleFromMeta(meta);
    if ($('ttl-code-editor')) $('ttl-code-editor').value = rawInitialTtl;
    try {
      await parser.parseTurtle(rawInitialTtl);
    } catch {
      /* ignore */
    }
  }
  updateUIWithMetadata(meta);
  if (graphVisualizer) {
    try {
      graphVisualizer.setData(parser.getGraphData());
    } catch {
      /* ignore */
    }
  }
  showMainPanel(true);
}

function openHotspotModal(hs) {
  activeHotspot = hs;
  if ($('modal-title')) $('modal-title').textContent = hs.label || 'Feature Annotation';
  if ($('modal-body')) {
    $('modal-body').innerHTML = `
      <p style="margin-bottom: 8px;"><strong>Location:</strong> <span style="color: #0a84ff;">${hs.folio || 'Region'}</span></p>
      <p style="line-height: 1.6;">${hs.description || ''}</p>
    `;
  }
  $('hotspot-modal')?.classList.add('active');
}

function setupTabNavigation() {
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabPanes = document.querySelectorAll('.tab-pane');

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabBtns.forEach((b) => b.classList.remove('active'));
      tabPanes.forEach((p) => p.classList.remove('active'));

      btn.classList.add('active');
      const tabId = btn.getAttribute('data-tab');
      const pane = tabId ? document.getElementById(tabId) : null;
      if (pane) pane.classList.add('active');

      if (tabId === 'tab-graph' && graphVisualizer) {
        setTimeout(() => graphVisualizer.resize(), 50);
      }
    });
  });
}

function setupModalsAndControls() {
  $('btn-close-modal')?.addEventListener('click', () => {
    $('hotspot-modal')?.classList.remove('active');
  });

  $('btn-modal-action')?.addEventListener('click', () => {
    if (activeHotspot) {
      speech.speak(`${activeHotspot.label}. ${activeHotspot.description || ''}`);
    }
  });

  // Audio Guide
  $('btn-audio-guide')?.addEventListener('click', () => {
    const summary = $('meta-notes')?.textContent || 'No description available.';
    speech.toggle(summary, 'ar');
  });

  // Language Toggle
  $('btn-lang-toggle')?.addEventListener('click', () => {
    const btn = $('btn-lang-toggle');
    const iconEn = btn?.querySelector('.icon-en');
    const iconAr = btn?.querySelector('.icon-ar');
    if (iconEn && iconAr) {
      if (iconEn.style.display === 'none') {
        iconEn.style.display = 'block';
        iconAr.style.display = 'none';
      } else {
        iconEn.style.display = 'none';
        iconAr.style.display = 'block';
      }
    }
  });

  // Theme Toggle
  $('btn-theme-toggle')?.addEventListener('click', () => {
    const btn = $('btn-theme-toggle');
    const sunIcon = btn?.querySelector('.icon-sun');
    const moonIcon = btn?.querySelector('.icon-moon');
    document.body.classList.toggle('light-theme');
    document.body.classList.toggle('dark-theme');
    const isLight = document.body.classList.contains('light-theme');
    if (sunIcon) sunIcon.style.display = isLight ? 'block' : 'none';
    if (moonIcon) moonIcon.style.display = isLight ? 'none' : 'block';
  });

  // Snapshot
  $('btn-snapshot')?.addEventListener('click', () => {
    const flash = $('camera-flash');
    if (flash) {
      flash.classList.add('flash');
      setTimeout(() => flash.classList.remove('flash'), 200);
    }
    const targetCanvas = $('ar-container')?.querySelector('canvas');
    if (targetCanvas) {
      const link = document.createElement('a');
      link.download = `alqami-${Date.now()}.png`;
      link.href = targetCanvas.toDataURL('image/png');
      link.click();
    }
  });

  // RDF Live Editor: Apply
  $('btn-apply-rdf')?.addEventListener('click', async () => {
    try {
      const updatedTtl = $('ttl-code-editor')?.value || '';
      const data = await parser.parseTurtle(updatedTtl);
      updateUIWithMetadata(data.metadata);
      const mgr = cardManagers[activeTargetIndex] || cardManagers[0];
      if (mgr) {
        mgr.createHolographicCard(data.metadata);
        mgr.createHotspots(data.hotspots);
      }
      if (graphVisualizer) {
        graphVisualizer.setData(parser.getGraphData());
      }
      alert('AR Hologram and metadata updated successfully.');
    } catch (err) {
      alert(`RDF Syntax Error: ${err.message}`);
    }
  });

  // RDF Live Editor: Reset
  $('btn-reset-rdf')?.addEventListener('click', async () => {
    if (!rawInitialTtl) return;
    if ($('ttl-code-editor')) $('ttl-code-editor').value = rawInitialTtl;
    try {
      const data = await parser.parseTurtle(rawInitialTtl);
      updateUIWithMetadata(data.metadata);
      const mgr = cardManagers[activeTargetIndex] || cardManagers[0];
      if (mgr) {
        mgr.createHolographicCard(data.metadata);
        mgr.createHotspots(data.hotspots);
      }
      if (graphVisualizer) {
        graphVisualizer.setData(parser.getGraphData());
      }
    } catch {
      /* ignore */
    }
  });

  $('show-targets')?.addEventListener('click', () => {
    const el = $('targets');
    if (el) el.hidden = false;
  });
  $('close-targets')?.addEventListener('click', () => {
    const el = $('targets');
    if (el) el.hidden = true;
  });

  if ($('back')) $('back').href = `${BASE}index.html`;
  if ($('link-mode-360')) $('link-mode-360').href = `${BASE}alqami3-360.html`;
}

async function preloadInitialRdf() {
  try {
    const cacheBust = `?v=${Date.now()}`;
    const data = await parser.loadFromUrl(`${HERE}data/manuscript.ttl${cacheBust}`);
    rawInitialTtl = parser.rawTurtle;
    if ($('ttl-code-editor')) $('ttl-code-editor').value = rawInitialTtl;
    updateUIWithMetadata(data.metadata);
    if (graphVisualizer) {
      graphVisualizer.setData(parser.getGraphData());
    }
  } catch {
    /* optional initial ttl */
  }
}

async function start() {
  if ($('start')) $('start').hidden = true;
  setTrackingState(false, 'Scanning for manuscript · وجّه الكاميرا إلى إحدى الصور');
  try {
    // ALQAMI3's styles.css hides #ar-container by default; MindAR measures the container to size the camera video,
    // so it must be visible (and laid out) BEFORE init, or the camera renders at 0x0 (black screen).
    const arContainer = $('ar-container');
    arContainer.style.display = 'block';
    void arContainer.offsetHeight;
    const cacheBust = `?v=${Date.now()}`;
    engine = new AREngine(arContainer, `${HERE}targets/manuscript.mind${cacheBust}`);
    const { camera, renderer, anchors } = await engine.init();
    cardManagers = anchors.map((a) => new ARCardManager(a.group));

    let helmet = null;
    if (anchors[3]) {
      const draco = new DRACOLoader();
      draco.setDecoderPath(`${BASE}draco/`);
      new GLTFLoader().setDRACOLoader(draco).load(`${BASE}models/Old_Islamic_Helmet.glb`, (gltf) => {
        helmet = gltf.scene;
        helmet.scale.set(3.5, 3.5, 3.5);
        helmet.position.set(0, 0, 0.2);
        anchors[3].group.add(helmet);
      });
    }

    engine.onTargetFound = async (i) => {
      if (TARGETS[i]?.hidden) return;
      activeTargetIndex = i;
      setTrackingState(true, `${TARGETS[i]?.name ?? `Target ${i}`} · Tracked`);
      try {
        const data = await parser.loadFromUrl(`${HERE}${TARGETS[i]?.ttl ?? TARGETS[0].ttl}${cacheBust}`);
        await applyMetadataRecord(data.metadata, parser.rawTurtle);
        cardManagers[i]?.createHolographicCard(data.metadata);
        cardManagers[i]?.createHotspots(data.hotspots);
      } catch (e) {
        console.warn('Record for target', i, e);
      }
    };

    engine.onTargetLost = () => {
      setTrackingState(false, 'Scanning for manuscript · وجّه الكاميرا إلى إحدى الصور');
      showMainPanel(false);
    };

    engine.onError = () => {
      setTrackingState(false, 'اضغط «ابدأ المسح» لتشغيل الكاميرا · Tap Start Scan');
      if ($('scanning-hud')) $('scanning-hud').style.display = 'none';
      if ($('start')) $('start').hidden = false;
    };

    let last = performance.now();
    await engine.start(() => {
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      cardManagers.forEach((c) => c.update(dt));
      if (helmet) {
        helmet.rotation.y += dt * 0.5;
        helmet.rotation.x = Math.sin(now * 0.001) * 0.1;
      }
    });

    renderer.domElement.addEventListener('click', (e) => {
      const clientX = e.changedTouches ? e.changedTouches[0].clientX : e.clientX;
      const clientY = e.changedTouches ? e.changedTouches[0].clientY : e.clientY;
      for (const c of cardManagers) {
        const hit = c.checkRaycast(camera, clientX, clientY, renderer.domElement.clientWidth, renderer.domElement.clientHeight);
        if (hit) return openHotspotModal(hit);
      }
    });
  } catch (e) {
    console.error(e);
    setTrackingState(false, 'اضغط «ابدأ المسح» لتشغيل الكاميرا · Tap Start Scan');
    if ($('scanning-hud')) $('scanning-hud').style.display = 'none';
    if ($('start')) $('start').hidden = false;
  }
}

// Populate Pictures modal with ALQAMI3 targets + Al-Kafeel 3D + mooon.site items
function populateTargets() {
  const list = $('targets-list');
  if (!list) return;

  for (const t of TARGETS) {
    if (t.hidden) continue;
    const fig = document.createElement('figure');
    fig.innerHTML = `<img src="${HERE}${t.image}" alt=""><figcaption></figcaption>`;
    fig.querySelector('figcaption').textContent = t.name;
    list.append(fig);
  }

  fetch(`${BASE}data/alkafeel-catalogue.json`)
    .then((r) => (r.ok ? r.json() : []))
    .then((items) => {
      const activateItem = async (item) => {
        if ($('targets')) $('targets').hidden = true;
        const meta = {
          titleArabic: item.title.ar,
          title: item.title.en,
          creator: item.creator?.ar,
          date: item.period?.ar,
          material: item.details?.material?.ar,
          dimensions: item.details?.dimensions,
          publisher: item.institution?.ar,
          uri: item.uri,
          transcriptionArabic: item.description?.ar || item.title.ar,
        };
        setTrackingState(true, `${item.title.ar} · متحف الكفيل 3D`);
        await applyMetadataRecord(meta, null);
        speech.speak(item.description?.ar || item.title.ar, 'ar');
      };

      for (const item of items) {
        const fig = document.createElement('figure');
        fig.style.cursor = 'pointer';
        const imgUrl = `${BASE}${item.image.replace(/^\.?\//, '')}`;
        fig.innerHTML = `<img src="${imgUrl}" loading="lazy" alt=""><figcaption></figcaption>`;
        fig.querySelector('figcaption').textContent = `${item.title.ar} · 3D`;
        fig.addEventListener('click', () => activateItem(item));
        list.append(fig);
      }

      publishedRecords()
        .then((records) => {
          for (const r of records) {
            const ar = readRecord(r, 'ar');
            const en = readRecord(r, 'en');
            const img = en.coverUrl || coverGuess(r.id);
            const fig = document.createElement('figure');
            fig.style.cursor = 'pointer';
            fig.innerHTML = `<img src="${img}" loading="lazy" alt=""><figcaption></figcaption>`;
            fig.querySelector('figcaption').textContent = `${ar.title || en.title || r.id} · mooon.site`;
            fig.addEventListener('click', () =>
              activateItem({
                title: { ar: ar.title || en.title || r.id, en: en.title || ar.title || r.id },
                creator: { ar: ar.responsibility || ar.contributors[0]?.label },
                period: { ar: ar.date || en.date },
                details: { dimensions: en.dimensions },
                institution: { ar: ar.holder || 'mooon.site' },
                uri: opacUrl(r.id),
                description: { ar: ar.summary || ar.title },
              })
            );
            list.append(fig);
          }
        })
        .catch(() => {});
    })
    .catch(() => {});
}

setupTabNavigation();
setupModalsAndControls();
populateTargets();
preloadInitialRdf();
$('start')?.addEventListener('click', start);
// Auto-start camera immediately like ALQAMI3 (falls back to Start button only if browser blocks it)
start();
