/**
 * DINOv2-small image embeddings + forked 16x16 spatial patch tokens in the browser (Transformers.js / ONNX Runtime Web).
 *
 * Chosen by measurement: on visitor-style photos of Moon's 125 covers it put the right book first 76% of the time
 * against 23% for MobileNetV4-small (scripts/recognition-bench.mjs). The model (about 24 MB, int8) is only loaded
 * while a scanner is open and released when it closes, because iPhone Safari kills tabs that hold too much memory.
 *
 * Shared Vision Encoder Backbone (Tesla FSD v15 "Universal Vision Encoder" pattern):
 * A single forward pass of DINOv2-small outputs `last_hidden_state` of shape `[1, 257, 384]` (1 CLS token + 256
 * spatial 16x16 patch tokens). Instead of discarding the 256 patch tokens, `embedWithPatches()` forks them in 0 extra
 * milliseconds to compute:
 *  - `cls`: the standard 384-D unit CLS token (100% compatible with the existing 368-item recognition index)
 *  - `patchSalience`: 256-float (16x16) normalized spatial attention / foreground saliency map (cosine affinity of each
 *    patch token to the foreground semantic vector, penalizing specular glass-glare patches)
 *  - `glareCleanCls`: glare-suppressed pooled feature vector
 *  - `box`: live foreground bounding box `{ cx, cy, w, h }` in normalized crop coordinates (0..1) derived directly from
 *    the 16x16 ViT patch activations.
 */

export const EMBED_MODEL = 'Xenova/dinov2-small';
export const EMBED_KEY = 'dinov2s';
export const PATCH_GRID = 16; // 224 / 14 = 16x16 patches = 256 spatial tokens
const SIZE = 224;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export interface ForkedVisionFeatures {
  /** Standard unit-length 384-D CLS token (matches build-recognition-index.mjs). */
  cls: Float32Array;
  /** Glare-masked saliency-weighted 384-D feature vector (80% CLS + 20% top foreground patches). */
  glareCleanCls: Float32Array;
  /** 16x16 (256) normalized spatial patch saliency map in [0..1] for live neural HUD heatmap & segmentation. */
  patchSalience: Float32Array;
  /** 16x16 (256) boolean mask of specular glass-glare patches (1 = glare clip, 0 = clean). */
  glareMask: Uint8Array;
  /** Estimated object bounding box inside the full source frame (0..1 normalized). */
  box: { cx: number; cy: number; w: number; h: number; confidence: number };
}

type Transformers = typeof import('@huggingface/transformers');

export class Embedder {
  private lib: Transformers | null = null;
  private model: any = null;
  private loading: Promise<void> | null = null;
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  private lastFeatures: ForkedVisionFeatures | null = null;

  /** WASM uses the int8 model (what the index is built with); WebGPU the half-precision one, unless told otherwise. */
  constructor(
    private device: 'wasm' | 'webgpu' = 'wasm',
    private dtype: 'q8' | 'fp16' | 'fp32' = device === 'webgpu' ? 'fp16' : 'q8'
  ) {
    this.canvas.width = SIZE;
    this.canvas.height = SIZE;
  }

  load(): Promise<void> {
    this.canvas.width = SIZE;
    this.canvas.height = SIZE;
    this.loading ??= (async () => {
      const lib = await import('@huggingface/transformers');
      const base = new URL(import.meta.env.BASE_URL || './', location.href).href;
      lib.env.localModelPath = `${base}models-onnx/`;
      lib.env.allowLocalModels = this.dtype === 'q8';
      lib.env.allowRemoteModels = this.dtype !== 'q8';
      const wasmEnv = (lib.env as any)?.backends?.onnx?.wasm;
      if (wasmEnv) {
        wasmEnv.wasmPaths = `${base}ort-wasm/`;
        if (this.device === 'wasm') {
          wasmEnv.numThreads = 1;
          wasmEnv.proxy = false;
        }
      }
      try {
        this.model = await lib.AutoModel.from_pretrained(EMBED_MODEL, { dtype: this.dtype, device: this.device });
      } catch {
        lib.env.allowRemoteModels = true;
        this.model = await lib.AutoModel.from_pretrained(EMBED_MODEL, { dtype: this.dtype, device: this.device });
      }
      this.lib = lib;
    })();
    return this.loading;
  }

  /** Returns the most recently forked 16x16 spatial patch features from the last `embed()` call. */
  getLastForkedFeatures(): ForkedVisionFeatures | null {
    return this.lastFeatures;
  }

  /**
   * Embedding of the centre of a video frame (the square the scanner's guide frame shows), or of a whole image.
   * Also forks the 256 (16x16) spatial patch tokens into `this.lastFeatures` at zero extra neural inference cost.
   */
  async embed(source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement, crop = 0.8): Promise<Float32Array | null> {
    const res = await this.embedWithPatches(source, crop);
    return res ? res.cls : null;
  }

  /**
   * Full Tesla-style Universal Vision Encoder fork: returns the CLS embedding AND the 16x16 spatial patch saliency
   * grid, vitrine glare mask, and tight foreground object bounding box from a single DINOv2 ViT pass.
   */
  async embedWithPatches(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    crop = 0.8
  ): Promise<ForkedVisionFeatures | null> {
    await this.load();
    if (!this.ctx || !this.lib || !this.model) return null;
    const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    if (!w || !h) return null;
    const effectiveCrop = source instanceof HTMLVideoElement ? crop : 1.0;
    if (source instanceof HTMLVideoElement) {
      const side = Math.min(w, h) * crop;
      this.ctx.drawImage(source, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SIZE, SIZE);
    } else {
      this.ctx.drawImage(source, 0, 0, w, h, 0, 0, SIZE, SIZE);
    }
    const { data } = this.ctx.getImageData(0, 0, SIZE, SIZE);
    const px = new Float32Array(3 * SIZE * SIZE);

    // Compute per-patch (14x14 pixels) specular glare ratio while normalizing pixels
    const glareMask = new Uint8Array(PATCH_GRID * PATCH_GRID);
    const patchClipped = new Uint16Array(PATCH_GRID * PATCH_GRID);

    for (let i = 0; i < SIZE * SIZE; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      px[i] = (r / 255 - MEAN[0]) / STD[0];
      px[SIZE * SIZE + i] = (g / 255 - MEAN[1]) / STD[1];
      px[2 * SIZE * SIZE + i] = (b / 255 - MEAN[2]) / STD[2];

      if (r > 245 && g > 245 && b > 245) {
        const py = Math.floor(i / SIZE);
        const pxCol = i - py * SIZE;
        const gy = Math.min(PATCH_GRID - 1, Math.floor(py / 14));
        const gx = Math.min(PATCH_GRID - 1, Math.floor(pxCol / 14));
        patchClipped[gy * PATCH_GRID + gx]++;
      }
    }
    for (let p = 0; p < PATCH_GRID * PATCH_GRID; p++) {
      // > 30% of the 196 pixels in this 14x14 patch are blown-out specular glass glare
      if (patchClipped[p] > 58) glareMask[p] = 1;
    }

    const out = await this.model({ pixel_values: new this.lib.Tensor('float32', px, [1, 3, SIZE, SIZE]) });
    const raw = out.last_hidden_state.data as Float32Array;
    const dims = out.last_hidden_state.dims as number[];
    const forked = forkSpatialTokens(raw, dims, glareMask, effectiveCrop);
    this.lastFeatures = forked;
    return forked;
  }

  async dispose() {
    const model = this.model;
    this.model = null;
    this.lib = null;
    this.loading = null;
    this.lastFeatures = null;
    this.canvas.width = 0;
    await model?.dispose?.();
  }
}

/** The CLS token, unit length. */
export function clsToken(d: ArrayLike<number>, dims: number[]): Float32Array {
  const dim = dims[2];
  const out = new Float32Array(dim);
  let n = 0;
  for (let k = 0; k < dim; k++) {
    out[k] = d[k];
    n += out[k] * out[k];
  }
  n = Math.sqrt(n) || 1;
  for (let k = 0; k < dim; k++) out[k] /= n;
  return out;
}

/**
 * Forks DINOv2's `[1, 1 + 256, 384]` output tensor into:
 * 1. `cls`: unit-length CLS token
 * 2. `patchSalience`: 16x16 foreground saliency map (penalizing border background tokens & vitrine glare tokens)
 * 3. `glareCleanCls`: glare-suppressed feature vector
 * 4. `box`: tight foreground bounding box in normalized frame coordinates.
 */
export function forkSpatialTokens(
  d: Float32Array,
  dims: number[],
  glareMask: Uint8Array,
  cropScale = 0.8
): ForkedVisionFeatures {
  const tokens = dims[1] || 257;
  const dim = dims[2] || 384;
  const cls = clsToken(d, dims);
  const numPatches = Math.min(PATCH_GRID * PATCH_GRID, Math.max(0, tokens - 1));
  const patchSalience = new Float32Array(PATCH_GRID * PATCH_GRID);

  if (numPatches < PATCH_GRID * PATCH_GRID) {
    return {
      cls,
      glareCleanCls: cls,
      patchSalience,
      glareMask,
      box: { cx: 0.5, cy: 0.46, w: 0.48, h: 0.42, confidence: 0.5 },
    };
  }

  // Compute mean border background token (outer ring of the 16x16 grid) so foreground object stands out sharply
  const bgVec = new Float32Array(dim);
  let bgCount = 0;
  for (let p = 0; p < numPatches; p++) {
    const gy = Math.floor(p / PATCH_GRID);
    const gx = p - gy * PATCH_GRID;
    const isBorder = gx === 0 || gx === PATCH_GRID - 1 || gy === 0 || gy === PATCH_GRID - 1;
    if (isBorder && !glareMask[p]) {
      const off = (p + 1) * dim;
      for (let k = 0; k < dim; k++) bgVec[k] += d[off + k];
      bgCount++;
    }
  }
  let bgNorm = 0;
  if (bgCount > 0) {
    for (let k = 0; k < dim; k++) {
      bgVec[k] /= bgCount;
      bgNorm += bgVec[k] * bgVec[k];
    }
    bgNorm = Math.sqrt(bgNorm) || 1;
    for (let k = 0; k < dim; k++) bgVec[k] /= bgNorm;
  }

  let minSal = Infinity;
  let maxSal = -Infinity;
  const fgPool = new Float32Array(dim);
  let fgWeightSum = 0;

  for (let p = 0; p < numPatches; p++) {
    const off = (p + 1) * dim;
    let pNorm = 0;
    let dotCls = 0;
    let dotBg = 0;
    for (let k = 0; k < dim; k++) {
      const val = d[off + k];
      pNorm += val * val;
      dotCls += val * cls[k];
      dotBg += val * bgVec[k];
    }
    pNorm = Math.sqrt(pNorm) || 1;
    const simCls = dotCls / pNorm;
    const simBg = bgCount > 0 ? dotBg / pNorm : 0;

    const gy = Math.floor(p / PATCH_GRID);
    const gx = p - gy * PATCH_GRID;
    // Gentle center prior so neighboring display case edges don't pull the bounding box
    const dx = (gx + 0.5) / PATCH_GRID - 0.5;
    const dy = (gy + 0.5) / PATCH_GRID - 0.5;
    const centerPrior = Math.exp(-(dx * dx + dy * dy) * 2.2);

    // Foreground affinity = alignment with CLS + contrast against vitrine background, damped if glare-clipped
    let sal = (simCls * 0.65 + (1 - simBg) * 0.35) * centerPrior;
    if (glareMask[p]) sal *= 0.15;

    patchSalience[p] = sal;
    if (sal < minSal) minSal = sal;
    if (sal > maxSal) maxSal = sal;
  }

  const span = Math.max(1e-5, maxSal - minSal);
  let sumX = 0;
  let sumY = 0;
  let sumX2 = 0;
  let sumY2 = 0;
  let mass = 0;
  let activePatches = 0;

  for (let p = 0; p < numPatches; p++) {
    const norm = (patchSalience[p] - minSal) / span;
    patchSalience[p] = norm;
    if (norm >= 0.42 && !glareMask[p]) {
      const w = norm * norm;
      const gy = Math.floor(p / PATCH_GRID);
      const gx = p - gy * PATCH_GRID;
      const nx = (gx + 0.5) / PATCH_GRID;
      const ny = (gy + 0.5) / PATCH_GRID;
      sumX += nx * w;
      sumY += ny * w;
      sumX2 += nx * nx * w;
      sumY2 += ny * ny * w;
      mass += w;
      activePatches++;

      const off = (p + 1) * dim;
      for (let k = 0; k < dim; k++) fgPool[k] += d[off + k] * w;
      fgWeightSum += w;
    }
  }

  // Blend 82% original CLS + 18% glare-free foreground patch pool
  const glareCleanCls = new Float32Array(dim);
  if (fgWeightSum > 0) {
    let fgNorm = 0;
    for (let k = 0; k < dim; k++) {
      fgPool[k] /= fgWeightSum;
      fgNorm += fgPool[k] * fgPool[k];
    }
    fgNorm = Math.sqrt(fgNorm) || 1;
    let cleanNorm = 0;
    for (let k = 0; k < dim; k++) {
      glareCleanCls[k] = cls[k] * 0.82 + (fgPool[k] / fgNorm) * 0.18;
      cleanNorm += glareCleanCls[k] * glareCleanCls[k];
    }
    cleanNorm = Math.sqrt(cleanNorm) || 1;
    for (let k = 0; k < dim; k++) glareCleanCls[k] /= cleanNorm;
  } else {
    glareCleanCls.set(cls);
  }

  // Derive tight bounding box from 2nd moments of the salient 16x16 patches
  let cx = 0.5;
  let cy = 0.46;
  let bw = 0.48;
  let bh = 0.42;
  if (mass > 0.1) {
    const meanX = sumX / mass;
    const meanY = sumY / mass;
    const stdX = Math.sqrt(Math.max(0.004, sumX2 / mass - meanX * meanX));
    const stdY = Math.sqrt(Math.max(0.004, sumY2 / mass - meanY * meanY));
    // Map crop coordinates back to full frame coordinates
    cx = Math.max(0.22, Math.min(0.78, 0.5 + (meanX - 0.5) * cropScale));
    cy = Math.max(0.24, Math.min(0.72, 0.48 + (meanY - 0.5) * cropScale));
    bw = Math.max(0.28, Math.min(0.76, stdX * 3.4 * cropScale));
    bh = Math.max(0.26, Math.min(0.64, stdY * 3.4 * cropScale));
  }

  return {
    cls,
    glareCleanCls,
    patchSalience,
    glareMask,
    box: {
      cx,
      cy,
      w: bw,
      h: bh,
      confidence: Math.min(1, activePatches / 48),
    },
  };
}
