import { Decider, Decision, IndexEntry, rank } from './decide';
import { Embedder, ForkedVisionFeatures } from './embedder';
import { encodeView, loadRecognitionIndex } from './recognitionIndex';
import { forceWasmBackend, sightBackend, WASM_BACKEND } from './backend';

export type SightTarget = { kind: 'moon'; recordId: string } | { kind: 'artifact'; id: string };

export type SightResult =
  | { kind: 'match'; target: SightTarget; score: number; angle: number | null }
  | { kind: 'unsure'; candidates: Array<{ target: SightTarget; score: number }> }
  | { kind: 'none' };

export function targetOf(key: string): SightTarget {
  if (key.startsWith('artifact:')) return { kind: 'artifact', id: key.slice(9) };
  if (key.startsWith('alkafeel:')) return { kind: 'artifact', id: key };
  return { kind: 'moon', recordId: key.replace(/^moon:/, '') };
}

/**
 * Recognition by sight: one camera frame at a time, through DINOv2 and the nightly recognition index, decided by
 * the gap-to-runner-up rule over steady frames (see decide.ts). Create it when a scanner opens; dispose it after.
 *
 * Also exposes `lastForkedFeatures` (16x16 spatial patch saliency grid, vitrine glare mask, and tight foreground object
 * bounding box) forked from the same ViT forward pass at zero extra latency.
 */
export class SightRecognizer {
  private embedder: Embedder | null = null;
  private decider: Decider | null = null;
  private ready: Promise<void> | null = null;
  private entries: IndexEntry[] = [];
  private thresholds = new Map<string, number>();

  /** The model this phone uses (WebGPU after a self-test, else WASM): see backend.ts. */
  backend = '';

  getLastForkedFeatures(): ForkedVisionFeatures | null {
    return this.embedder?.getLastForkedFeatures() ?? null;
  }

  /** Loads the index and the model. Automatically falls back from WebGPU to WASM on OOM or GPU failure. */
  prepare(): Promise<void> {
    this.ready ??= (async () => {
      let b = await sightBackend();
      let embedder = new Embedder(b.device, b.dtype);
      try {
        await embedder.load();
      } catch (err) {
        await embedder.dispose().catch(() => {});
        if (b.device === 'webgpu') {
          console.warn('WebGPU failed (likely OOM), falling back to WASM int8:', err);
          forceWasmBackend();
          b = WASM_BACKEND;
          embedder = new Embedder(b.device, b.dtype);
          await embedder.load();
        } else {
          throw err;
        }
      }
      this.embedder = embedder;
      this.backend = `${b.device} ${b.dtype}`;
      // Objects taught under the other model are re-learnt from their photos with this one.
      const reembed = async (photos: Blob[]) => {
        const out: string[] = [];
        for (const p of photos) {
          const bmp = await createImageBitmap(p);
          const c = document.createElement('canvas');
          c.width = bmp.width;
          c.height = bmp.height;
          c.getContext('2d')!.drawImage(bmp, 0, 0);
          const v = await embedder.embed(c);
          if (v) out.push(encodeView(v));
        }
        return out;
      };
      const { entries } = await loadRecognitionIndex(b.key, reembed);
      this.entries = entries;
      this.thresholds.clear();
      for (const e of entries) this.thresholds.set(e.key, e.threshold);
      this.decider = new Decider(entries);
    })();
    return this.ready;
  }

  async step(video: HTMLVideoElement | HTMLCanvasElement): Promise<SightResult> {
    await this.prepare();
    const query = await this.embedder!.embed(video);
    if (!query || !this.decider) return { kind: 'none' };
    const d: Decision = this.decider.next(query);
    if (d.kind === 'match') return { kind: 'match', target: targetOf(d.key), score: d.score, angle: d.angle };
    if (d.kind === 'unsure') return { kind: 'unsure', candidates: d.candidates.map((c) => ({ target: targetOf(c.key), score: c.score })) };
    return { kind: 'none' };
  }

  /**
   * One look at a source, without the steady-frames rule: the best entries with their scores, the score each needs,
   * and the matched view's angle. Uses both raw CLS and glare-masked patch-pooled CLS (taking the best match when
   * vitrine glass glare is present).
   */
  async look(source: HTMLVideoElement | HTMLCanvasElement, crop = 0.8) {
    await this.prepare();
    const forked = await this.embedder!.embedWithPatches(source, crop);
    if (!forked) return [];
    const rankedCls = rank(forked.cls, this.entries);
    const hasGlare = forked.glareMask.some((g) => g === 1);
    const rankedClean = hasGlare ? rank(forked.glareCleanCls, this.entries) : rankedCls;
    const merged = new Map<string, { key: string; score: number; angle?: number | null }>();
    for (const c of [...rankedCls.slice(0, 8), ...rankedClean.slice(0, 8)]) {
      const prev = merged.get(c.key);
      if (!prev || c.score > prev.score) merged.set(c.key, c);
    }
    return [...merged.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((c) => ({
        target: targetOf(c.key),
        key: c.key,
        score: c.score,
        angle: c.angle ?? null,
        threshold: this.thresholds.get(c.key) ?? 0.76,
      }));
  }

  reset() {
    this.decider?.reset();
  }

  async dispose() {
    this.decider = null;
    this.ready = null;
    await this.embedder?.dispose();
    this.embedder = null;
  }
}
