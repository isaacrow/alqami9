// Exact ALQAMI3 360° Closed-Set Recognition & XR AR Mode (from github.com/isaacrow/ALQAMI3) integrated into ALQAMI8.
import './styles.css';
import '../shell.css';
import { XRArtifactDeployer } from './recognition/xr-artifact-deployer.js';
import { ClosedSetRecognitionEngine } from './recognition/recognition-engine.js';
import { TestInspectorHUD } from './admin/test-inspector-hud.js';
import { RDFManuscriptParser } from './rdf-parser.js';
import { ManuscriptSpeechEngine } from './speech.js';
import { RDFGraphVisualizer } from '../graph-visualizer.js';

const BASE = import.meta.env.BASE_URL || './';
const HERE = `${BASE}alqami3/sweep/`;
const $ = (id) => document.getElementById(id);

const parser = new RDFManuscriptParser();
const speech = new ManuscriptSpeechEngine();
const graphCanvas = $('graph-canvas');
const graphVisualizer = graphCanvas ? new RDFGraphVisualizer(graphCanvas) : null;

let activeDeployer = null;
let rawInitialTtl = '';
let activeHotspot = null;
let spoken = null;

function setTrackingState(isFound, message) {
  const pill = $('tracking-status');
  const text = $('tracking-text');
  const floatPill = $('floating-tracking-status');
  const floatText = $('floating-tracking-text');
  const hud = $('scanning-hud');

  const msg = message || (isFound ? 'Artifact Tracked' : 'Scanning for artifact');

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

function updateUIWithMetadata(meta, match) {
  const a = match?.artifact || {};
  const titleText = meta?.titleArabic || meta?.title || match?.title || '—';
  if ($('top-title')) $('top-title').textContent = titleText;
  if ($('meta-title')) $('meta-title').textContent = titleText;
  if ($('meta-creator')) $('meta-creator').textContent = meta?.creator || a.creator || '—';
  if ($('meta-date')) $('meta-date').textContent = meta?.date || a.date || '—';
  if ($('meta-extent')) $('meta-extent').textContent = meta?.dimensions || meta?.extent || a.dimensions || '—';
  if ($('meta-material')) {
    $('meta-material').textContent = meta?.material || (a.materials || []).filter(Boolean).join('، ') || '—';
  }
  if ($('meta-notes')) {
    $('meta-notes').textContent = meta?.transcriptionArabic || meta?.description || a.description || '—';
  }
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

async function applyMetadataRecord(meta, match, ttlText) {
  if (ttlText) {
    rawInitialTtl = ttlText;
    if ($('ttl-code-editor')) $('ttl-code-editor').value = rawInitialTtl;
  } else {
    rawInitialTtl = buildTurtleFromMeta(meta || {});
    if ($('ttl-code-editor')) $('ttl-code-editor').value = rawInitialTtl;
    try {
      await parser.parseTurtle(rawInitialTtl);
    } catch {
      /* ignore */
    }
  }
  updateUIWithMetadata(meta, match);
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

  $('btn-audio-guide')?.addEventListener('click', () => {
    const summary = $('meta-notes')?.textContent || 'No description available.';
    speech.toggle(summary, 'ar');
  });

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

  $('btn-snapshot')?.addEventListener('click', () => {
    const flash = $('camera-flash');
    if (flash) {
      flash.classList.add('flash');
      setTimeout(() => flash.classList.remove('flash'), 200);
    }
    const targetCanvas = $('closedset-xr-overlay')?.querySelector('canvas') || $('closedset-canvas');
    if (targetCanvas) {
      const link = document.createElement('a');
      link.download = `alqami-360-${Date.now()}.png`;
      link.href = targetCanvas.toDataURL('image/png');
      link.click();
    }
  });

  $('btn-apply-rdf')?.addEventListener('click', async () => {
    try {
      const updatedTtl = $('ttl-code-editor')?.value || '';
      const data = await parser.parseTurtle(updatedTtl);
      updateUIWithMetadata(data.metadata);
      if (activeDeployer?.cardManager) {
        activeDeployer.cardManager.createHolographicCard(data.metadata);
        activeDeployer.cardManager.createHotspots(data.hotspots);
      }
      if (graphVisualizer) {
        graphVisualizer.setData(parser.getGraphData());
      }
      alert('AR Hologram and metadata updated successfully.');
    } catch (err) {
      alert(`RDF Syntax Error: ${err.message}`);
    }
  });

  $('btn-reset-rdf')?.addEventListener('click', async () => {
    if (!rawInitialTtl) return;
    if ($('ttl-code-editor')) $('ttl-code-editor').value = rawInitialTtl;
    try {
      const data = await parser.parseTurtle(rawInitialTtl);
      updateUIWithMetadata(data.metadata);
      if (activeDeployer?.cardManager) {
        activeDeployer.cardManager.createHolographicCard(data.metadata);
        activeDeployer.cardManager.createHotspots(data.hotspots);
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
  if ($('link-mode-scan')) $('link-mode-scan').href = `${BASE}alqami3-scan.html`;
}

async function start() {
  if ($('start')) $('start').hidden = true;
  setTrackingState(false, 'التعرف المغلق: جاري فحص البيئة ونشر بيانات XR AR...');
  try {
    const deployer = new XRArtifactDeployer($('closedset-xr-overlay'));
    await deployer.init();
    deployer.start();
    activeDeployer = deployer;

    if (deployer.renderer && deployer.camera) {
      deployer.renderer.domElement.addEventListener('click', (e) => {
        if (!deployer.cardManager) return;
        const clientX = e.changedTouches ? e.changedTouches[0].clientX : e.clientX;
        const clientY = e.changedTouches ? e.changedTouches[0].clientY : e.clientY;
        const hit = deployer.cardManager.checkRaycast(
          deployer.camera,
          clientX,
          clientY,
          deployer.renderer.domElement.clientWidth,
          deployer.renderer.domElement.clientHeight
        );
        if (hit) openHotspotModal(hit);
      });
    }

    const btnArAnim = $('btn-ar-anim-action');
    deployer.onAnimationStateChange = (state) => {
      if (!btnArAnim) return;
      if (state.hasAnimation) {
        btnArAnim.style.display = 'inline-flex';
        if (state.isOpen) {
          btnArAnim.classList.add('is-active');
          btnArAnim.querySelector('.anim-btn-text').textContent = 'إغلاق المخطوط في الواقع المعزز (Close in AR)';
          btnArAnim.querySelector('.anim-btn-icon').textContent = '📕';
        } else {
          btnArAnim.classList.remove('is-active');
          btnArAnim.querySelector('.anim-btn-text').textContent = 'فتح المخطوط في الواقع المعزز (Open in AR)';
          btnArAnim.querySelector('.anim-btn-icon').textContent = '📖';
        }
      } else {
        btnArAnim.style.display = 'none';
      }
    };
    btnArAnim?.addEventListener('click', () => {
      const isOpen = deployer.toggleBookAnimation();
      speech.speak(isOpen ? 'تم فتح مخطوط نهج البلاغة في الواقع المعزز.' : 'تم إغلاق المخطوط.', 'ar');
    });

    const engine = new ClosedSetRecognitionEngine($('closedset-video'), $('closedset-canvas'));
    engine.init().catch((e) => console.warn('Engine init:', e));

    const hud = new TestInspectorHUD(
      $('closedset-hud-container'),
      (t) => engine.setThreshold(t),
      (id, title, angle) => engine.captureLiveAngle(id, title, angle),
      (id, title, onProgress) => engine.startAutoSweep360(id, title, onProgress)
    );

    engine.onEvaluation = (report) => {
      hud.update(report);
      if (deployer.isConfirmed && report.roi) {
        deployer._compute3DPositionFromROI(report.roi);
        if (report.bestCandidate?.matchedView) deployer.syncDetectedAngle(report.bestCandidate.matchedView);
      }
    };

    engine.onArtifactConfirmed = async (match) => {
      const similarityPct = Math.round(match.similarity * 100);
      setTrackingState(true, `✓ تم التعرف: ${match.id} — ${match.title} (${similarityPct}%)`);
      let meta = null;
      let ttlText = null;
      try {
        const cacheBust = `?v=${Date.now()}`;
        const data = await parser.loadFromUrl(`${HERE}${match.artifact.bibframe?.ttlPath || 'alqabasat.ttl'}${cacheBust}`);
        meta = data.metadata;
        ttlText = parser.rawTurtle;
      } catch (e) {
        console.warn('Record:', e);
      }
      await applyMetadataRecord(meta, match, ttlText);
      deployer.deployArtifactXR(match.artifact, meta, match.roi, match.matchedView, similarityPct);
      if (spoken !== match.id) {
        spoken = match.id;
        speech.speak(`تم التعرف على القطعة: ${match.title}، ونشر بيانات الواقع المعزز ثلاثية الأبعاد عليها.`, 'ar');
      }
    };

    engine.onArtifactLost = () => {
      setTrackingState(false, 'وجّه الكاميرا إلى قطعة · Point at an object');
      deployer.collapseArtifactXR();
      showMainPanel(false);
      if (btnArAnim) btnArAnim.style.display = 'none';
      spoken = null;
    };

    await engine.start();
    setTrackingState(false, 'وجّه الكاميرا إلى قطعة · Point at an object');
  } catch (e) {
    console.error(e);
    setTrackingState(false, 'اضغط «ابدأ المسح» لتشغيل الكاميرا · Tap Start Scan');
    if ($('scanning-hud')) $('scanning-hud').style.display = 'none';
    if ($('start')) $('start').hidden = false;
  }
}

// Populate Artifacts modal with Al-Kafeel Museum 3D treasures (Astronaut & Prague box removed)
function populateTargets() {
  const list = $('targets-list');
  if (!list) return;

  fetch(`${BASE}data/alkafeel-catalogue.json`)
    .then((r) => (r.ok ? r.json() : []))
    .then((items) => {
      const deployItem = async (item) => {
        if ($('targets')) $('targets').hidden = true;
        if (!activeDeployer) {
          activeDeployer = new XRArtifactDeployer($('closedset-xr-overlay'));
          await activeDeployer.init();
          activeDeployer.start();
        }
        const glbUrl = `${BASE}${item.model.glb.replace(/^\.?\//, '')}`;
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
        const match = {
          id: item.id,
          title: item.title.ar,
          similarity: 0.98,
          matchedView: 'front-3d',
          artifact: {
            id: item.id,
            title: item.title.ar,
            date: item.period?.ar,
            materials: [item.details?.material?.ar],
            dimensions: item.details?.dimensions,
            institution: item.institution?.ar,
            model3d: { glbPath: glbUrl, scale: 1.1 },
          },
        };
        setTrackingState(true, `✓ ${item.title.ar}`);
        await applyMetadataRecord(meta, match, null);
        activeDeployer.deployArtifactXR(match.artifact, meta, { x: 0.5, y: 0.5, width: 0.3, height: 0.3 }, 'front', 98);
        speech.speak(`تم التعرف على القطعة من متحف الكفيل: ${item.title.ar}`, 'ar');
      };

      for (const item of items) {
        const fig = document.createElement('figure');
        fig.style.cursor = 'pointer';
        const imgUrl = `${BASE}${item.image.replace(/^\.?\//, '')}`;
        fig.innerHTML = `<img src="${imgUrl}" loading="lazy" alt=""><figcaption></figcaption>`;
        fig.querySelector('figcaption').textContent = `${item.title.ar} · 3D`;
        fig.addEventListener('click', () => deployItem(item));
        list.append(fig);
      }
    })
    .catch(() => {});
}

setupTabNavigation();
setupModalsAndControls();
populateTargets();
$('start')?.addEventListener('click', start);
// Auto-start camera immediately like ALQAMI3 (falls back to Start button only if browser blocks it)
start();
