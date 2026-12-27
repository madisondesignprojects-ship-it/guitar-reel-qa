/* Guitar Reels audio QA. Client-side port of fgt_engine_v2/audio_qa.py. */

export const SR = 22050;
export const HOP = 512;
export const FPS = SR / HOP;

export const TH = {
  align_min: 0.62,
  transpose_margin: 0.08,
  bar_min: 0.69,
  tempo_tol: 0.06,
  sync_median_ms: 120.0,
  sync_frac: 0.6,
  above3k_db: -36.0,
  hf_attack_min: 0.055,
  clip_frac: 0.0005,
  gap_sec: 1.5,
  lufs_lo: -24.0,
  lufs_hi: -8.0,
};

export type Instrument = "acoustic" | "electric" | "clean";

export interface SongData {
  bpm?: number;
  beats_per_bar?: number;
  time_signature?: string;
  notes?: { time?: number; midi?: number; pitch?: string; fret?: number; string?: number }[];
  title?: string;
  key?: string;
}

export interface AnalyzeOptions {
  songData?: SongData | null;
  instrument?: Instrument | null;
  allowTranspose?: boolean;
  onProgress?: (step: string, pct: number) => void;
  /** Cache key for reference chroma (e.g. file name+size+mtime); enables reuse across runs in a worker. */
  refCacheKey?: string;
}

export interface BarResult {
  bar: number;
  start: number;
  end: number;
  startLabel: string;
  endLabel: string;
  score: number;
  bestShift: number;
  pass: boolean;
  level: "green" | "amber" | "red";
  note: string;
  /** Dominant pitch classes in the reference bar (expected) vs draft bar (actual). */
  expectedNotes: string[];
  actualNotes: string[];
  /** Local timing offset of best-matching reference window, ms (positive = draft late). */
  localOffsetMs: number;
  /** Onset (attack) counts in this bar, draft vs reference. */
  draftAttacks: number;
  refAttacks: number;
  attackRatio: number | null;
  confidence: number;
}

export interface GateResult {
  id: string;
  name: string;
  status: "pass" | "fail" | "warn";
  summary: string;
  metrics: Record<string, string | number | null>;
}

export interface QaReport {
  result: "PASS" | "FAIL";
  score: number;
  instrument: Instrument | null;
  allowTranspose: boolean;
  barSeconds: number;
  matchedWindow: { start: number; end: number; label: string };
  keyShiftSemitones: number;
  tempoRatio: number;
  alignmentScore: number;
  gates: GateResult[];
  bars: BarResult[];
  failingBars: number[];
  failedGates: string[];
  warnings: string[];
  fixes: string[];
  thresholds: typeof TH;
  /** 0..1 confidence in the alignment/verdict (score margin, bar agreement, onset evidence). */
  confidence: number;
  /** Median per-bar local offset and drift slope, ms and ms/bar. */
  drift: { medianOffsetMs: number; slopeMsPerBar: number };
  /** Median draft/reference attacks-per-bar ratio (repeated-attack density). */
  attackDensityRatio: number | null;
}

function progress(opts: AnalyzeOptions | undefined, step: string, pct: number) {
  opts?.onProgress?.(step, pct);
}

export function fmtTime(t: number): string {
  t = Math.max(0, t);
  const m = Math.floor(t / 60);
  const s = t % 60;
  return m + ":" + s.toFixed(1).padStart(4, "0");
}

function fft(re: Float64Array, im: Float64Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nWRe;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

function hannPeriodic(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

function hannSymmetric(n: number): Float64Array {
  const w = new Float64Array(n);
  if (n === 1) { w[0] = 1; return w; }
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

function reflectIndex(i: number, n: number): number {
  if (n <= 1) return 0;
  const period = 2 * (n - 1);
  let m = i % period;
  if (m < 0) m += period;
  if (m >= n) m = period - m;
  return m;
}

function medianOf(buf: Float64Array, k: number): number {
  // Quickselect for the median: O(k) average instead of O(k^2) insertion sort.
  // HPSS calls this per spectrogram pixel, so this dominates long-reference cost.
  const target = k >> 1;
  let lo = 0;
  let hi = k - 1;
  while (lo < hi) {
    const pivot = buf[(lo + hi) >> 1];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (buf[i] < pivot) i++;
      while (buf[j] > pivot) j--;
      if (i <= j) {
        const tmp = buf[i]; buf[i] = buf[j]; buf[j] = tmp;
        i++; j--;
      }
    }
    if (target <= j) hi = j;
    else if (target >= i) lo = i;
    else break;
  }
  return buf[target];
}

export function resample(input: Float32Array, fromSr: number, toSr: number): Float32Array {
  if (Math.abs(fromSr - toSr) < 1e-6) return input;
  if (Math.abs(fromSr / toSr - 2) < 1e-9) {
    // Exact 2:1 (44.1 kHz -> 22.05 kHz): FIR decimation, ~10x faster than sinc.
    return Float32Array.from(down2(Float64Array.from(input)));
  }
  const ratio = fromSr / toSr;
  const outLen = Math.max(1, Math.round(input.length * toSr / fromSr));
  const out = new Float32Array(outLen);
  const cutoff = Math.min(1, toSr / fromSr) * 0.92;
  const radius = 24;
  for (let i = 0; i < outLen; i++) {
    const center = i * ratio;
    const left = Math.floor(center) - radius;
    const right = Math.floor(center) + radius;
    let sum = 0;
    let wsum = 0;
    for (let j = left; j <= right; j++) {
      if (j < 0 || j >= input.length) continue;
      const dist = (j - center) / radius;
      if (Math.abs(dist) > 1) continue;
      const x = (j - center) * cutoff;
      const sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const win = 0.5 + 0.5 * Math.cos(Math.PI * dist);
      const w = sinc * win * cutoff;
      sum += input[j] * w;
      wsum += w;
    }
    out[i] = wsum !== 0 ? sum / wsum : 0;
  }
  return out;
}

function rmsFrames(y: Float32Array, frame: number, hop: number): Float64Array {
  const pad = Math.floor(frame / 2);
  const padded = new Float32Array(y.length + 2 * pad);
  padded.set(y, pad);
  const frames = 1 + Math.floor(Math.max(0, padded.length - frame) / hop);
  const out = new Float64Array(Math.max(frames, 1));
  for (let i = 0; i < out.length; i++) {
    const start = i * hop;
    let s = 0;
    for (let k = 0; k < frame; k++) {
      const v = start + k < padded.length ? padded[start + k] : 0;
      s += v * v;
    }
    out[i] = Math.sqrt(s / frame);
  }
  return out;
}

function musicStart(y: Float32Array): number {
  const hop = 256;
  const rms = rmsFrames(y, 2048, hop);
  let max = 0;
  for (let i = 0; i < rms.length; i++) if (rms[i] > max) max = rms[i];
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] > max * 0.06) return (i * hop) / SR;
  }
  return 0;
}

function musicEnd(y: Float32Array): number {
  const hop = 256;
  const rms = rmsFrames(y, 2048, hop);
  let max = 0;
  for (let i = 0; i < rms.length; i++) if (rms[i] > max) max = rms[i];
  for (let i = rms.length - 1; i >= 0; i--) {
    if (rms[i] > max * 0.03) return (i * hop) / SR;
  }
  return y.length / SR;
}

interface Stft {
  re: Float64Array[];
  im: Float64Array[];
  mag: Float64Array[];
  nFrames: number;
  nBins: number;
}

function stft(y: Float32Array, nFft: number, hop: number): Stft {
  const win = hannPeriodic(nFft);
  const pad = nFft / 2;
  const padded = new Float64Array(y.length + 2 * pad);
  for (let i = 0; i < y.length; i++) padded[i + pad] = y[i];
  const nFrames = 1 + Math.floor(y.length / hop);
  const nBins = nFft / 2 + 1;
  const reF: Float64Array[] = [];
  const imF: Float64Array[] = [];
  const mag: Float64Array[] = [];
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  for (let t = 0; t < nFrames; t++) {
    const start = t * hop;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < nFft; i++) {
      const idx = start + i;
      re[i] = (idx < padded.length ? padded[idx] : 0) * win[i];
    }
    fft(re, im, false);
    const rr = new Float64Array(nBins);
    const ii = new Float64Array(nBins);
    const mm = new Float64Array(nBins);
    for (let k = 0; k < nBins; k++) {
      rr[k] = re[k];
      ii[k] = im[k];
      mm[k] = Math.hypot(re[k], im[k]);
    }
    reF.push(rr);
    imF.push(ii);
    mag.push(mm);
  }
  return { re: reF, im: imF, mag, nFrames, nBins };
}

function istft(spec: Stft, nFft: number, hop: number, length: number): Float32Array {
  const win = hannPeriodic(nFft);
  const pad = nFft / 2;
  const outLen = length + 2 * pad;
  const out = new Float64Array(outLen);
  const wsum = new Float64Array(outLen);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  for (let t = 0; t < spec.nFrames; t++) {
    re.fill(0);
    im.fill(0);
    for (let k = 0; k < spec.nBins; k++) {
      re[k] = spec.re[t][k];
      im[k] = spec.im[t][k];
    }
    for (let k = 1; k < spec.nBins - 1; k++) {
      re[nFft - k] = spec.re[t][k];
      im[nFft - k] = -spec.im[t][k];
    }
    fft(re, im, true);
    const start = t * hop;
    for (let i = 0; i < nFft; i++) {
      const idx = start + i;
      if (idx >= outLen) break;
      out[idx] += re[i] * win[i];
      wsum[idx] += win[i] * win[i];
    }
  }
  const y = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const idx = i + pad;
    const d = wsum[idx] > 1e-12 ? wsum[idx] : 1;
    y[i] = out[idx] / d;
  }
  return y;
}

/** Sliding-window median with a maintained sorted window (native memmove). */
function medianFilter1D(input: Float64Array, kernel: number, out: Float64Array, outOffset: number, outStride: number) {
  const n = input.length;
  const rad = (kernel - 1) >> 1;
  const sorted = new Float64Array(kernel);
  for (let k = 0; k < kernel; k++) sorted[k] = input[reflectIndex(k - rad, n)];
  sorted.sort();
  const removeAdd = (removeVal: number, addVal: number) => {
    // remove one instance of removeVal
    let lo = 0, hi = kernel - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < removeVal) lo = mid + 1; else hi = mid; }
    let idx = lo;
    while (idx < kernel - 1 && sorted[idx] !== removeVal) idx++;
    sorted.copyWithin(idx, idx + 1);
    // insert addVal into sorted[0..kernel-2]
    lo = 0; hi = kernel - 2;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < addVal) lo = mid + 1; else hi = mid - 1; }
    sorted.copyWithin(lo + 1, lo, kernel - 1);
    sorted[lo] = addVal;
  };
  for (let t = 0; t < n; t++) {
    out[outOffset + t * outStride] = sorted[rad];
    if (t + 1 < n) {
      removeAdd(input[reflectIndex(t - rad, n)], input[reflectIndex(t + rad + 1, n)]);
    }
  }
}

function harmonicSeparate(y: Float32Array): Float32Array {
  const nFft = 2048;
  const hop = 512;
  const spec = stft(y, nFft, hop);
  const nBins = spec.nBins;
  const nFrames = spec.nFrames;
  const kernel = 31;
  const rad = (kernel - 1) >> 1;
  const harm = new Float64Array(nBins * nFrames);
  const perc = new Float64Array(nBins * nFrames);
  // Harmonic: median along time per bin. Percussive: median along frequency per frame.
  const binRow = new Float64Array(nFrames);
  for (let b = 0; b < nBins; b++) {
    for (let t = 0; t < nFrames; t++) binRow[t] = spec.mag[t][b];
    medianFilter1D(binRow, kernel, harm, b * nFrames, 1);
  }
  for (let t = 0; t < nFrames; t++) {
    medianFilter1D(spec.mag[t], kernel, perc, t, nFrames);
  }
  const margin = 2.0;
  const power = 2.0;
  const out: Stft = { re: [], im: [], mag: [], nFrames, nBins };
  for (let t = 0; t < nFrames; t++) {
    const rr = new Float64Array(nBins);
    const ii = new Float64Array(nBins);
    for (let b = 0; b < nBins; b++) {
      const h = harm[b * nFrames + t];
      const p = perc[b * nFrames + t] * margin;
      const z = Math.max(h, p);
      let mask = 0;
      if (z >= 1e-12) {
        const mh = Math.pow(h / z, power);
        const mp = Math.pow(p / z, power);
        mask = mh / (mh + mp);
      }
      rr[b] = spec.re[t][b] * mask;
      ii[b] = spec.im[t][b] * mask;
    }
    out.re.push(rr);
    out.im.push(ii);
  }
  return istft(out, nFft, hop, y.length);
}

function down2(x: Float64Array): Float64Array {
  const N = 63;
  const h = new Float64Array(N);
  const mid = (N - 1) / 2;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const n = i - mid;
    const sinc = Math.abs(n) < 1e-12 ? 1 : Math.sin(Math.PI * 0.5 * n) / (Math.PI * 0.5 * n);
    const ham = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (N - 1));
    h[i] = sinc * ham;
    sum += h[i];
  }
  for (let i = 0; i < N; i++) h[i] /= sum;
  const rad = (N - 1) / 2;
  const out = new Float64Array(Math.ceil(x.length / 2));
  for (let i = 0; i < out.length; i++) {
    const center = i * 2;
    let s = 0;
    for (let k = 0; k < N; k++) {
      const j = center + k - rad;
      if (j >= 0 && j < x.length) s += x[j] * h[k];
    }
    out[i] = s;
  }
  return out;
}

function cqtChroma(y: Float32Array): Float64Array[] {
  const yh = harmonicSeparate(y);
  const nOctaves = 7;
  const bpo = 36;
  const nBins = nOctaves * bpo;
  const fmin = 32.70319566257483;
  const Q = 1 / (2 ** (1 / bpo) - 1);
  const nFrames = 1 + Math.floor(yh.length / HOP);
  const cqt = Array.from({ length: nBins }, () => new Float64Array(nFrames));
  let yOct: Float64Array = Float64Array.from(yh);
  let srOct = SR;
  let hopOct = HOP;
  for (let oct = 0; oct < nOctaves; oct++) {
    const hi = nBins - oct * bpo;
    const lo = hi - bpo;
    // Pad once per octave (max kernel half-length) instead of copying the
    // whole signal for every one of the 36 bins.
    const fLo = fmin * 2 ** (lo / bpo);
    const maxHalf = Math.ceil(Q * srOct / fLo / 2) + 2;
    const paddedOct = new Float64Array(yOct.length + 2 * maxHalf + 8);
    paddedOct.set(yOct, maxHalf);
    for (let k = lo; k < hi; k++) {
      const f = fmin * 2 ** (k / bpo);
      let N = Math.ceil(Q * srOct / f);
      N = Math.max(N, 8);
      if (N % 2 === 0) N += 1;
      const win = hannSymmetric(N);
      let wsum = 0;
      for (let i = 0; i < N; i++) wsum += win[i];
      const half = (N - 1) >> 1;
      const cosT = new Float64Array(N);
      const sinT = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const n = i - half;
        const ang = (-2 * Math.PI * f * n) / srOct;
        cosT[i] = (win[i] * Math.cos(ang)) / (wsum + 1e-12);
        sinT[i] = (win[i] * Math.sin(ang)) / (wsum + 1e-12);
      }
      const scale = Math.sqrt(Q * srOct / f);
      const padded = paddedOct;
      const padOff = maxHalf - half;
      for (let t = 0; t < nFrames; t++) {
        const start = t * hopOct + padOff;
        let re = 0;
        let im = 0;
        for (let i = 0; i < N; i++) {
          const idx = start + i;
          const v = idx < padded.length ? padded[idx] : 0;
          re += v * cosT[i];
          im += v * sinT[i];
        }
        cqt[k][t] = Math.hypot(re, im) * scale;
      }
    }
    if (oct < nOctaves - 1) {
      yOct = down2(yOct);
      srOct /= 2;
      hopOct = Math.floor(hopOct / 2);
    }
  }
  const chroma = Array.from({ length: 12 }, () => new Float64Array(nFrames));
  for (let k = 0; k < nBins; k++) {
    const pc = Math.floor((k + 1) / 3) % 12;
    for (let t = 0; t < nFrames; t++) chroma[pc][t] += cqt[k][t];
  }
  for (let t = 0; t < nFrames; t++) {
    let mx = 0;
    for (let c = 0; c < 12; c++) if (chroma[c][t] > mx) mx = chroma[c][t];
    let norm = 0;
    for (let c = 0; c < 12; c++) {
      chroma[c][t] /= mx + 1e-9;
      norm += chroma[c][t] * chroma[c][t];
    }
    norm = Math.sqrt(norm) + 1e-9;
    for (let c = 0; c < 12; c++) chroma[c][t] /= norm;
  }
  return chroma;
}

function rollChroma(C: Float64Array[], shift: number): Float64Array[] {
  const out = Array.from({ length: 12 }, () => new Float64Array(C[0].length));
  for (let c = 0; c < 12; c++) {
    const src = ((c - shift) % 12 + 12) % 12;
    out[c].set(C[src]);
  }
  return out;
}

function sliceChroma(C: Float64Array[], start: number): Float64Array[] {
  return C.map((row) => row.slice(start));
}

function resampleChromaRate(D: Float64Array[], rate: number): Float64Array[] {
  const n = D[0].length;
  const m = Math.floor(n / rate);
  const out = Array.from({ length: 12 }, () => new Float64Array(Math.max(m, 0)));
  for (let i = 0; i < m; i++) {
    const idx = Math.min(n - 1, Math.max(0, Math.floor(i * rate)));
    for (let c = 0; c < 12; c++) out[c][i] = D[c][idx];
  }
  return out;
}

function slideScores(D: Float64Array[], Cr: Float64Array[]): Float64Array | null {
  const m = D[0].length;
  if (m < 4 || m >= Cr[0].length) return null;
  const sims = new Float64Array(Cr[0].length - m + 1);
  for (let c = 0; c < 12; c++) {
    const ref = Cr[c];
    const d = D[c];
    for (let k = 0; k < sims.length; k++) {
      let s = 0;
      for (let i = 0; i < m; i++) s += ref[k + i] * d[i];
      sims[k] += s;
    }
  }
  for (let k = 0; k < sims.length; k++) sims[k] /= m;
  return sims;
}

interface AlignHit { score: number; shift: number; rate: number; k: number }

function downsampleChroma(C: Float64Array[], factor: number): Float64Array[] {
  const n = Math.floor(C[0].length / factor);
  const out = Array.from({ length: 12 }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 12; c++) {
      let sum = 0;
      for (let j = 0; j < factor; j++) sum += C[c][i * factor + j];
      out[c][i] = sum / factor;
    }
  }
  // Renormalize frames to unit length so scores stay comparable to full-res.
  for (let i = 0; i < n; i++) {
    let norm = 0;
    for (let c = 0; c < 12; c++) norm += out[c][i] * out[c][i];
    norm = Math.sqrt(norm) + 1e-9;
    for (let c = 0; c < 12; c++) out[c][i] /= norm;
  }
  return out;
}

function slideScoreAt(D: Float64Array[], Cr: Float64Array[], k: number): number {
  const m = D[0].length;
  let s = 0;
  for (let c = 0; c < 12; c++) {
    const ref = Cr[c];
    const d = D[c];
    for (let i = 0; i < m; i++) s += ref[k + i] * d[i];
  }
  return s / m;
}

/**
 * Coarse-to-fine alignment. The original exhaustive search (12 shifts x 53 rates
 * x full slide over the reference) took ~80 s on a 3-minute reference. Stage 1
 * searches all shifts/rates on 8x-downsampled chroma; stage 2 refines the best
 * hypotheses (plus the best unshifted one, needed for the transposition margin)
 * at full resolution over a local window and rate neighborhood.
 */
function align(Cd: Float64Array[], Cr: Float64Array[], rates: number[]): Map<number, AlignHit> {
  const factor = Cr[0].length > 4000 ? 8 : Cr[0].length > 1600 ? 4 : 1;
  const hypotheses: AlignHit[] = [];
  if (factor === 1) {
    for (let s = 0; s < 12; s++) {
      const D0 = rollChroma(Cd, s);
      for (const rate of rates) {
        const sims = slideScores(resampleChromaRate(D0, rate), Cr);
        if (!sims) continue;
        let k = 0;
        for (let i = 1; i < sims.length; i++) if (sims[i] > sims[k]) k = i;
        hypotheses.push({ score: sims[k], shift: s, rate, k });
      }
    }
  } else {
    const CdC = downsampleChroma(Cd, factor);
    const CrC = downsampleChroma(Cr, factor);
    const coarseRates = rates.filter((r) => Math.abs(r * 100 - Math.round(r * 25) * 4) < 1e-9);
    for (let s = 0; s < 12; s++) {
      const D0 = rollChroma(CdC, s);
      for (const rate of coarseRates.length ? coarseRates : rates) {
        const sims = slideScores(resampleChromaRate(D0, rate), CrC);
        if (!sims) continue;
        let k = 0;
        for (let i = 1; i < sims.length; i++) if (sims[i] > sims[k]) k = i;
        hypotheses.push({ score: sims[k], shift: s, rate, k: k * factor });
      }
    }
  }
  hypotheses.sort((a, b) => b.score - a.score);
  // Keep top hypotheses with distinct (shift, coarse position), always including best shift-0.
  const picked: AlignHit[] = [];
  const seen = new Set<string>();
  for (const h of hypotheses) {
    const key = h.shift + ":" + Math.round(h.k / (FPS * 2));
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(h);
    if (picked.length >= 8) break;
  }
  const bestShift0 = hypotheses.find((h) => h.shift === 0);
  if (bestShift0 && !picked.includes(bestShift0)) picked.push(bestShift0);

  const best = new Map<number, AlignHit>();
  for (const h of picked) {
    const D0 = rollChroma(Cd, h.shift);
    const rateLo = Math.max(rates[0], h.rate - 0.03);
    const rateHi = Math.min(rates[rates.length - 1], h.rate + 0.03);
    for (let rate = rateLo; rate <= rateHi + 1e-9; rate += 0.01) {
      const r = Math.round(rate * 100) / 100;
      const D = resampleChromaRate(D0, r);
      const maxK = Cr[0].length - D[0].length;
      if (maxK < 0) continue;
      const kLo = Math.max(0, Math.min(maxK, factor === 1 ? h.k : h.k - factor * 2));
      const kHi = Math.max(kLo, Math.min(maxK, factor === 1 ? h.k : h.k + factor * 2));
      for (let k = kLo; k <= kHi; k++) {
        const sc = slideScoreAt(D, Cr, k);
        const prev = best.get(h.shift);
        if (!prev || sc > prev.score) best.set(h.shift, { score: sc, shift: h.shift, rate: r, k });
      }
    }
  }
  return best;
}

function segMean(C: Float64Array[], t0: number, t1: number): Float64Array {
  const a = Math.max(Math.round(t0 * FPS), 0);
  const b = Math.min(Math.round(t1 * FPS), C[0].length);
  const out = new Float64Array(12);
  if (b <= a) return out;
  for (let c = 0; c < 12; c++) {
    let s = 0;
    for (let i = a; i < b; i++) s += C[c][i];
    out[c] = s / (b - a);
  }
  return out;
}

function cosine(u: Float64Array, v: Float64Array): number {
  let dot = 0, nu = 0, nv = 0;
  for (let i = 0; i < u.length; i++) {
    dot += u[i] * v[i];
    nu += u[i] * u[i];
    nv += v[i] * v[i];
  }
  return dot / (Math.sqrt(nu) * Math.sqrt(nv) + 1e-9);
}

function rollVec(v: Float64Array, q: number): Float64Array {
  const out = new Float64Array(12);
  for (let c = 0; c < 12; c++) out[c] = v[((c - q) % 12 + 12) % 12];
  return out;
}

function refineOffset(Cd: Float64Array[], Cr: Float64Array[], lead: number, refStart: number, bar: number, shift: number): number {
  const D = rollChroma(Cd, shift);
  const span = Math.min(4 * bar, Cd[0].length / FPS - lead);
  let bestScore = -1;
  let bestOff = 0;
  for (let off = -0.4; off <= 0.401; off += 0.025) {
    const vals: number[] = [];
    let t = lead;
    while (t + bar <= lead + span + 1e-6) {
      const dv = segMean(D, t, t + bar);
      const rv = segMean(Cr, refStart + (t - lead) + off, refStart + (t - lead) + off + bar);
      vals.push(cosine(dv, rv));
      t += bar;
    }
    if (vals.length) {
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      if (mean > bestScore) {
        bestScore = mean;
        bestOff = off;
      }
    }
  }
  return bestOff;
}

function onsetEnvelope(y: Float32Array, hop: number): { env: Float64Array; energy: Float64Array } {
  // 1024-pt window (~46 ms at 22.05 kHz): the old 2048 window smeared each
  // attack into a second flux peak ~100 ms later, double-counting onsets.
  const nFft = 1024;
  const spec = stft(y, nFft, hop);
  const env = new Float64Array(spec.nFrames);
  const energy = new Float64Array(spec.nFrames);
  for (let t = 0; t < spec.nFrames; t++) {
    let e = 0;
    for (let k = 0; k < spec.nBins; k++) e += spec.mag[t][k] * spec.mag[t][k];
    energy[t] = Math.sqrt(e);
  }
  for (let t = 1; t < spec.nFrames; t++) {
    let s = 0;
    for (let k = 0; k < spec.nBins; k++) {
      // Log-magnitude flux: linear flux is dominated by low-frequency energy
      // (bass/kick), which masks guitar pick attacks in a full mix.
      const d = Math.log1p(spec.mag[t][k] * 20) - Math.log1p(spec.mag[t - 1][k] * 20);
      if (d > 0) s += d;
    }
    env[t] = s;
  }
  return { env, energy };
}

export function detectOnsets(y: Float32Array, sr: number, hop: number): number[] {
  const { env, energy } = onsetEnvelope(y, hop);
  let mx = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > mx) mx = env[i];
  if (mx <= 0) return [];
  const norm = Array.from(env, (v) => v / mx);
  const onsets: number[] = [];
  // 130 ms refractory: spectral flux echoes ~100 ms after a sharp attack;
  // shorter waits double-count every strum (verified on synthetic audio).
  const wait = Math.max(1, Math.round(0.13 * sr / hop));
  let last = -wait;
  // Adaptive threshold: local median + margin over a ~0.5 s window, so quiet
  // passages and loud choruses use the same relative bar.
  const win = Math.max(4, Math.round(0.25 * sr / hop));
  const sortedWin: number[] = [];
  for (let i = 1; i < norm.length - 1; i++) {
    if (norm[i] <= norm[i - 1] || norm[i] < norm[i + 1] || norm[i] <= 0.04 || i - last < wait) continue;
    sortedWin.length = 0;
    for (let k = Math.max(0, i - win); k <= Math.min(norm.length - 1, i + win); k++) sortedWin.push(norm[k]);
    sortedWin.sort((a, b) => a - b);
    const med = sortedWin[sortedWin.length >> 1];
    // Energy-rise gate: chord beating / decay flutter creates flux peaks with
    // no actual loudness jump; a real pick attack gets louder within ~25 ms.
    const eBefore = energy[Math.max(0, i - 2)];
    const eAfter = energy[Math.min(energy.length - 1, i + 2)];
    const energyRise = eAfter > eBefore * 1.12;
    if (norm[i] > med * 1.8 + 0.02 && (energyRise || norm[i] > 0.4)) {
      // Parabolic interpolation for sub-frame onset timing.
      const a = norm[i - 1], b = norm[i], c = norm[i + 1];
      const denom = a - 2 * b + c;
      const frac = denom !== 0 ? Math.max(-1, Math.min(1, (0.5 * (a - c)) / denom)) : 0;
      onsets.push(((i + frac) * hop) / sr);
      last = i;
    }
  }
  return onsets;
}

function median(vals: number[]): number | null {
  if (!vals.length) return null;
  const a = vals.slice().sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

function onsetTempo(y: Float32Array, t0?: number, t1?: number): { ioi: number | null; onsets: number[] } {
  let seg = y;
  let offset = 0;
  if (t0 !== undefined) {
    const a = Math.max(0, Math.floor(t0 * SR));
    const b = t1 !== undefined ? Math.min(y.length, Math.floor(t1 * SR)) : y.length;
    seg = y.slice(a, b);
    offset = a / SR;
  }
  const on = detectOnsets(seg, SR, 256).map((t) => t + offset);
  const diffs: number[] = [];
  for (let i = 1; i < on.length; i++) {
    const d = on[i] - on[i - 1];
    if (d > 0.12 && d < 2.0) diffs.push(d);
  }
  return { ioi: median(diffs), onsets: on };
}

function songTiming(d: SongData) {
  const bpm = d.bpm && d.bpm > 0 ? d.bpm : null;
  let bpb = d.beats_per_bar;
  if (!bpb) {
    const ts = String(d.time_signature || "4/4");
    const n = parseInt(ts.split("/")[0], 10);
    bpb = Number.isFinite(n) && n > 0 ? n : 4;
  }
  const bar = bpm ? (bpb * 60) / bpm : 2.8;
  const notes = (d.notes || []).map((n) => n.time).filter((t): t is number => typeof t === "number").sort((a, b) => a - b);
  return { bar, bpm, beatsPerBar: bpb, noteTimes: notes };
}

function preemphasis(y: Float32Array): Float32Array {
  const out = new Float32Array(y.length);
  if (!y.length) return out;
  out[0] = y[0];
  for (let i = 1; i < y.length; i++) out[i] = y[i] - 0.97 * y[i - 1];
  return out;
}

/** Ungated K-weighted integrated loudness (BS.1770 pre-filter + RLB), mono. */
function kWeightedLufs(y: Float32Array, sr: number): number | null {
  if (!y.length) return null;
  // Stage 1: high shelf (pre-filter), Stage 2: high-pass (RLB). Coefficients
  // derived from the BS.1770 analog prototypes via bilinear transform.
  const shelf = (f0: number, G: number, Q: number) => {
    const K = Math.tan((Math.PI * f0) / sr);
    const Vh = Math.pow(10, G / 20);
    const Vb = Math.pow(Vh, 0.4996667741545416);
    const a0 = 1 + K / Q + K * K;
    return {
      b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0],
      a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
    };
  };
  const hp = (f0: number, Q: number) => {
    const K = Math.tan((Math.PI * f0) / sr);
    const a0 = 1 + K / Q + K * K;
    return { b: [1 / a0, -2 / a0, 1 / a0], a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  };
  const stages = [shelf(1681.974450955533, 3.999843853973347, 0.7071752369554196), hp(38.13547087602444, 0.5003270373238773)];
  let sig: Float64Array = Float64Array.from(y);
  for (const st of stages) {
    const out = new Float64Array(sig.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < sig.length; i++) {
      const x0 = sig[i];
      const y0 = st.b[0] * x0 + st.b[1] * x1 + st.b[2] * x2 - st.a[1] * y1 - st.a[2] * y2;
      out[i] = y0;
      x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    }
    sig = out;
  }
  let ms = 0;
  for (let i = 0; i < sig.length; i++) ms += sig[i] * sig[i];
  ms /= sig.length;
  if (ms <= 0) return null;
  return Math.round((-0.691 + 10 * Math.log10(ms)) * 10) / 10;
}

function toneMetrics(y: Float32Array, sr: number) {
  const nFft = 4096;
  const hop = 1024;
  const spec = stft(y, nFft, hop);
  const freqs = new Float64Array(spec.nBins);
  for (let k = 0; k < spec.nBins; k++) freqs[k] = (k * sr) / nFft;
  const energy = new Float64Array(spec.nFrames);
  for (let t = 0; t < spec.nFrames; t++) {
    let s = 0;
    for (let k = 0; k < spec.nBins; k++) s += spec.mag[t][k] ** 2;
    energy[t] = s;
  }
  let emax = 0;
  for (let t = 0; t < energy.length; t++) if (energy[t] > emax) emax = energy[t];
  const act = Array.from(energy, (e) => e > emax * 1e-3);

  const band = (a: number, b: number) => {
    let num = 0;
    let den = 0;
    for (let t = 0; t < spec.nFrames; t++) {
      if (!act[t]) continue;
      for (let k = 0; k < spec.nBins; k++) {
        const p = spec.mag[t][k] ** 2;
        den += p;
        if (freqs[k] >= a && freqs[k] < b) num += p;
      }
    }
    return 10 * Math.log10(num / (den + 1e-12) + 1e-12);
  };

  const centroids: number[] = [];
  const rolloffs: number[] = [];
  for (let t = 0; t < spec.nFrames; t++) {
    if (!act[t]) continue;
    let num = 0;
    let den = 0;
    let total = 0;
    for (let k = 0; k < spec.nBins; k++) {
      const m = spec.mag[t][k];
      num += freqs[k] * m;
      den += m;
      total += m;
    }
    centroids.push(den > 0 ? num / den : 0);
    let cum = 0;
    let roll = freqs[spec.nBins - 1];
    for (let k = 0; k < spec.nBins; k++) {
      cum += spec.mag[t][k];
      if (cum >= 0.85 * total) { roll = freqs[k]; break; }
    }
    rolloffs.push(roll);
  }

  const h = Math.max(1, Math.round(sr * 0.001));
  const E = rmsFrames(y, 256, h);
  const Eh = rmsFrames(preemphasis(y), 256, h);
  const ons = detectOnsets(y, sr, h);
  const hf: number[] = [];
  for (const ot of ons) {
    const o = Math.round((ot * sr) / h);
    const segLen = Math.round(0.25 * sr / h);
    const seg = E.subarray(o, Math.min(E.length, o + segLen));
    if (seg.length < 20) continue;
    let arg = 0;
    for (let i = 1; i < seg.length; i++) if (seg[i] > seg[arg]) arg = i;
    if (arg < 2) continue;
    const segh = Eh.subarray(o, Math.min(Eh.length, o + seg.length));
    const aN = Math.max(1, Math.round(0.03 * sr / h));
    const bN = Math.max(1, Math.round(0.15 * sr / h));
    let mxh = 0;
    for (let i = 0; i < Math.min(aN, segh.length); i++) if (segh[i] > mxh) mxh = segh[i];
    let mx = 0;
    for (let i = 0; i < Math.min(bN, seg.length); i++) if (seg[i] > mx) mx = seg[i];
    hf.push(mxh / (mx + 1e-9));
  }

  let clip = 0;
  let peak = 0;
  let sq = 0;
  for (let i = 0; i < y.length; i++) {
    const a = Math.abs(y[i]);
    if (a >= 0.999) clip++;
    if (a > peak) peak = a;
    sq += y[i] * y[i];
  }
  const clipFrac = y.length ? clip / y.length : 0;
  // True-peak estimate: cubic interpolation between samples (inter-sample peaks
  // can exceed sample peak by >1 dB after lossy encoding / resampling).
  let truePeak = peak;
  for (let i = 1; i < y.length - 2; i++) {
    if (Math.abs(y[i]) < peak * 0.7) continue;
    const y0 = y[i - 1], y1 = y[i], y2 = y[i + 1], y3 = y[i + 2];
    for (const t of [0.25, 0.5, 0.75]) {
      const v = 0.5 * ((2 * y1) + (-y0 + y2) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t * t + (-y0 + 3 * y1 - 3 * y2 + y3) * t * t * t);
      if (Math.abs(v) > truePeak) truePeak = Math.abs(v);
    }
  }
  const peakDb = truePeak > 0 ? 20 * Math.log10(truePeak) : null;
  void sq;
  const approxLufs = kWeightedLufs(y, sr);

  const rms = rmsFrames(y, 2048, 512);
  let rmax = 0;
  for (let i = 0; i < rms.length; i++) if (rms[i] > rmax) rmax = rms[i];
  const active = Array.from(rms, (v) => v > rmax * 0.02);
  const gaps: [number, number][] = [];
  if (active.some(Boolean)) {
    const i0 = active.findIndex(Boolean);
    let i1 = active.length - 1;
    while (i1 > 0 && !active[i1]) i1--;
    let run: number | null = null;
    for (let i = i0; i <= i1; i++) {
      if (!active[i] && run === null) run = i;
      if (active[i] && run !== null) {
        const tA = (run * 512) / sr;
        const tB = (i * 512) / sr;
        if (tB - tA >= TH.gap_sec) gaps.push([Math.round(tA * 100) / 100, Math.round(tB * 100) / 100]);
        run = null;
      }
    }
  }

  return {
    above3kDb: Math.round(band(3000, sr / 2) * 10) / 10,
    above4kDb: Math.round(band(4000, sr / 2) * 10) / 10,
    band2k3kDb: Math.round(band(2000, 3000) * 10) / 10,
    centroidHz: Math.round(median(centroids) ?? 0),
    rolloffHz: Math.round(median(rolloffs) ?? 0),
    hfAttack: hf.length ? Math.round((median(hf) ?? 0) * 1000) / 1000 : null,
    clipFraction: Math.round(clipFrac * 1e6) / 1e6,
    peakDbfs: peakDb === null ? null : Math.round(peakDb * 10) / 10,
    approxLufs: approxLufs === null ? null : Math.round(approxLufs * 10) / 10,
    gaps,
  };
}

function overallScore(args: {
  align: number;
  barMean: number | null;
  tempoRatio: number;
  above3k: number;
  hfAttack: number | null;
  failed: boolean;
  failingBars: number;
  barCount: number;
}): number {
  const alignPart = Math.max(0, Math.min(1, args.align));
  const barPart = args.barMean === null ? 0 : Math.max(0, Math.min(1, args.barMean));
  const tempoPart = Math.max(0, 1 - Math.abs(args.tempoRatio - 1) / 0.2);
  const toneOk = args.above3k >= TH.above3k_db && (args.hfAttack === null || args.hfAttack >= TH.hf_attack_min);
  const tonePart = toneOk ? 1 : 0.35;
  let score = 100 * (0.2 * alignPart + 0.5 * barPart + 0.15 * tempoPart + 0.15 * tonePart);
  if (args.barCount > 0) score -= (args.failingBars / args.barCount) * 25;
  if (args.failed) score = Math.min(score, 69);
  return Math.max(0, Math.min(100, Math.round(score)));
}

const refChromaCache = new Map<string, Float64Array[]>();
function referenceChroma(yr: Float32Array, key?: string): Float64Array[] {
  if (!key) return cqtChroma(yr);
  const hit = refChromaCache.get(key);
  if (hit) return hit;
  const chroma = cqtChroma(yr);
  refChromaCache.set(key, chroma);
  while (refChromaCache.size > 2) {
    const oldest = refChromaCache.keys().next().value;
    if (oldest === undefined) break;
    refChromaCache.delete(oldest);
  }
  return chroma;
}

const PC_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
function dominantPcs(v: Float64Array): string[] {
  let mx = 0;
  for (let c = 0; c < 12; c++) if (v[c] > mx) mx = v[c];
  if (mx <= 0) return [];
  const idx = Array.from({ length: 12 }, (_, c) => c)
    .filter((c) => v[c] >= mx * 0.55)
    .sort((a, b) => v[b] - v[a])
    .slice(0, 4);
  return idx.map((c) => PC_NAMES[c]);
}

export function analyzeAudioBuffers(
  draftPcm: Float32Array,
  draftSr: number,
  refPcm: Float32Array,
  refSr: number,
  options: AnalyzeOptions = {},
): QaReport {
  progress(options, "Preparing audio", 8);
  const ydNative = draftPcm;
  const yd = resample(draftPcm, draftSr, SR);
  const yr = resample(refPcm, refSr, SR);
  const timing = options.songData ? songTiming(options.songData) : null;
  const bar = timing ? timing.bar : 2.8;

  const fails: string[] = [];
  const warns: string[] = [];
  let fixes: string[] = [];

  progress(options, "Aligning to reference", 25);
  const lead = musicStart(yd);
  const CdFull = cqtChroma(yd);
  progress(options, "Aligning to reference", 55);
  const Cr = referenceChroma(yr, options.refCacheKey);
  const leadFrame = Math.round(lead * FPS);
  const Cd = sliceChroma(CdFull, Math.min(leadFrame, Math.max(0, CdFull[0].length - 1)));

  const rates: number[] = [];
  for (let rr = 0.78; rr <= 1.3001; rr += 0.01) rates.push(Math.round(rr * 100) / 100);
  const bs = align(Cd, Cr, rates);
  let overall: AlignHit = { score: 0, shift: 0, rate: 1, k: 0 };
  for (const hit of bs.values()) if (hit.score > overall.score) overall = hit;
  const s0 = bs.get(0) ?? { score: 0, shift: 0, rate: 1, k: 0 };
  const bestShift = overall.shift;
  const semis = ((-bestShift % 12) + 12) % 12;
  const semisSigned = semis <= 6 ? semis : semis - 12;
  const transposed = bestShift !== 0 && overall.score - s0.score >= TH.transpose_margin;
  const use = transposed ? overall : s0;
  const score = use.score;
  const shift = use.shift;
  const rate = use.rate;
  let refStart = use.k / FPS;

  if (transposed && !options.allowTranspose) {
    fails.push("Gate 1 key");
    const d = semisSigned;
    fixes.push(
      "Key/transposition: draft is " + Math.abs(d) + " semitone" + (Math.abs(d) !== 1 ? "s" : "") +
      (d > 0 ? " sharp (higher)" : " flat (lower)") + " than the reference (" +
      (d > 0 ? "+" : "") + d + " semitone" + (Math.abs(d) !== 1 ? "s" : "") + " = " + Math.abs(d) +
      " fret" + (Math.abs(d) !== 1 ? "s" : "") + "). Transpose the tab/audio to the reference key, or enable Allow key transposition if the key change is intentional.",
    );
  } else if (transposed) {
    warns.push("Draft is transposed " + (semisSigned > 0 ? "+" : "") + semisSigned + " semitone(s) vs reference (allowed).");
  }
  if (score < TH.align_min) {
    fails.push("Gate 1 alignment");
    fixes.push("Alignment: draft does not match the reference song (score " + score.toFixed(2) + " < " + TH.align_min + "). Check the right reference/song was used and that the draft plays the intended riff.");
  }
  const off = score >= 0.3 ? refineOffset(CdFull, Cr, lead, refStart, bar, shift) : 0;
  refStart += off;

  progress(options, "Scoring bars", 72);
  const D = rollChroma(CdFull, shift);
  const end = musicEnd(yd);
  const draftOnsets = detectOnsets(yd, SR, 256);
  const refOnsets = detectOnsets(yr, SR, 256);
  const countIn = (onsets: number[], a: number, b: number) => onsets.filter((o) => o >= a && o < b).length;
  const bars: BarResult[] = [];
  let t = lead;
  let b = 0;
  while (t + 0.6 * bar <= end + 0.05 && t + 0.6 * bar <= yd.length / SR) {
    const r0 = refStart + (t - lead);
    const dv = segMean(D, t, t + bar);
    const rv = segMean(Cr, r0, r0 + bar);
    const s = cosine(dv, rv);
    const shifts: number[] = [];
    for (let q = 0; q < 12; q++) shifts.push(cosine(dv, rollVec(rv, q)));
    let q = 0;
    for (let i = 1; i < 12; i++) if (shifts[i] > shifts[q]) q = i;
    const qSigned = q <= 6 ? q : q - 12;
    const tEnd = Math.min(t + bar, yd.length / SR);
    const ok = s >= TH.bar_min;
    const expectedNotes = dominantPcs(rv);
    const actualNotes = dominantPcs(dv);
    // Local timing: best reference offset within +/-0.3 s of the aligned window.
    let localOffsetMs = 0;
    {
      let bestLocal = s;
      for (let off = -0.3; off <= 0.301; off += 0.05) {
        if (Math.abs(off) < 1e-9) continue;
        const cand = cosine(dv, segMean(Cr, r0 + off, r0 + off + bar));
        if (cand > bestLocal + 0.02) { bestLocal = cand; localOffsetMs = Math.round(off * 1000); }
      }
    }
    const draftAttacks = countIn(draftOnsets, t, t + bar);
    const refAttacks = countIn(refOnsets, r0, r0 + bar);
    const attackRatio = refAttacks > 0 ? Math.round((draftAttacks / refAttacks) * 100) / 100 : null;
    let note = "";
    if (!ok) {
      const names = "expected (reference) " + (expectedNotes.join("/") || "?") +
        ", actual (draft) " + (actualNotes.join("/") || "?");
      if (qSigned !== 0 && Math.max(...shifts) >= TH.bar_min) {
        note = "harmony matches the reference only when shifted " + (qSigned > 0 ? "+" : "") + qSigned +
          " semitones — wrong chord/notes (off by " + Math.abs(qSigned) + " semitone" + (Math.abs(qSigned) !== 1 ? "s" : "") +
          "); " + names + "; re-check this bar's frets against the tab";
      } else {
        note = "notes/chord in this bar do not match the reference; " + names + "; re-check frets and chord against the real song";
      }
    }
    const level: BarResult["level"] = !ok ? "red" : s < TH.bar_min + 0.05 ? "amber" : "green";
    bars.push({
      bar: b + 1,
      start: Math.round(t * 100) / 100,
      end: Math.round(tEnd * 100) / 100,
      startLabel: fmtTime(t),
      endLabel: fmtTime(tEnd),
      score: Math.round(s * 1000) / 1000,
      bestShift: qSigned,
      pass: ok,
      level,
      note,
      expectedNotes,
      actualNotes,
      localOffsetMs,
      draftAttacks,
      refAttacks,
      attackRatio,
      confidence: Math.round(Math.max(0, Math.min(1, (s - 0.4) / 0.6)) * 100) / 100,
    });
    t += bar;
    b++;
  }
  const bad = bars.filter((x) => !x.pass);
  if (bad.length) {
    fails.push("Gate 2 bars");
    for (const x of bad) {
      fixes.push("Bar " + x.bar + " (" + x.startLabel + "–" + x.endLabel + ", score " + x.score.toFixed(2) + "): " + x.note + ".");
    }
  }

  // Repeated-attack density (Gate 0 spec): strums/attacks per bar, draft vs reference.
  const densityRatios = bars.map((x) => x.attackRatio).filter((r): r is number => r !== null);
  const attackDensityRatio = densityRatios.length >= 2 ? median(densityRatios) : null;
  if (attackDensityRatio !== null && (attackDensityRatio > 1.67 || attackDensityRatio < 0.6)) {
    fails.push("Gate 3 attack density");
    fixes.push(
      "Attack density: draft has about " + attackDensityRatio.toFixed(1) + "x the attacks per bar of the reference (" +
      bars.map((x) => "bar " + x.bar + ": " + x.draftAttacks + " vs " + x.refAttacks).join(", ") +
      "). Check repeated strums/notes — the tab may be arpeggiating a held chord or missing repeated attacks.",
    );
  }
  // Drift: per-bar local offsets should stay near zero with no steady slope.
  const offsets = bars.map((x) => x.localOffsetMs);
  const medianOffsetMs = offsets.length ? (median(offsets) ?? 0) : 0;
  let slopeMsPerBar = 0;
  if (bars.length >= 3) {
    const n = bars.length;
    const mx = (n - 1) / 2;
    const my = offsets.reduce((a, v) => a + v, 0) / n;
    let num = 0, den = 0;
    offsets.forEach((v, i) => { num += (i - mx) * (v - my); den += (i - mx) * (i - mx); });
    slopeMsPerBar = den > 0 ? Math.round((num / den) * 10) / 10 : 0;
    if (Math.abs(slopeMsPerBar) > 40) {
      warns.push("Timing drift: bars slide about " + Math.abs(slopeMsPerBar).toFixed(0) + " ms/bar " +
        (slopeMsPerBar > 0 ? "later" : "earlier") + " against the reference — tempo may be slightly off even if the overall ratio passes.");
    }
  }

  progress(options, "Checking rhythm", 82);
  const tempoRatio = rate ? 1 / rate : 1;
  const dTempo = onsetTempo(yd, lead);
  const rTempo = onsetTempo(yr, Math.max(refStart - 0.2, 0), refStart + (end - lead) + 0.2);
  let tempoOnset: number | null = null;
  if (dTempo.ioi && rTempo.ioi) {
    tempoOnset = rTempo.ioi / dTempo.ioi;
    while (tempoOnset > 1.5) tempoOnset /= 2;
    while (tempoOnset < 0.67) tempoOnset *= 2;
  }
  const chromaOff = Math.abs(tempoRatio - 1) > TH.tempo_tol;
  const onsetOff = tempoOnset !== null && Math.abs(tempoOnset - 1) > TH.tempo_tol;
  if (chromaOff) {
    fails.push("Gate 3 tempo");
    const pct = (tempoRatio - 1) * 100;
    fixes.push(
      "Tempo: draft is about " + Math.abs(pct).toFixed(0) + "% " + (pct > 0 ? "faster" : "slower") +
      " than the reference (ratio " + tempoRatio.toFixed(3) + ", limit ±6%). Re-render at the song's tempo" +
      (timing?.bpm ? " (" + timing.bpm + " BPM in song_data)" : "") + ".",
    );
  } else if (onsetOff && tempoOnset !== null) {
    warns.push("Onset-spacing tempo estimate differs by " + ((tempoOnset - 1) * 100).toFixed(0) + "% (chroma tempo ratio " + tempoRatio.toFixed(3) + " is within ±6%).");
  }

  let tabSync: { medianMs: number; fraction: number; offset: number; notes: number } | null = null;
  if (timing && timing.noteTimes.length) {
    const onD = detectOnsets(yd, SR, 256);
    const nt = timing.noteTimes;
    const cands: { med: number; frac: number; base: number; cnt: number }[] = [];
    for (const base of [0, lead, lead - nt[0]]) {
      const mapped = nt.map((x) => x + base).filter((m) => m >= lead - 0.3 && m <= end + 0.3);
      if (!mapped.length || !onD.length) continue;
      const dist = mapped.map((m) => {
        let best = Infinity;
        for (const o of onD) best = Math.min(best, Math.abs(o - m));
        return best * 1000;
      });
      const med = median(dist) ?? 0;
      const frac = dist.filter((d) => d < 120).length / dist.length;
      cands.push({ med, frac, base, cnt: mapped.length });
    }
    if (cands.length) {
      cands.sort((a, b) => a.med - b.med);
      const c = cands[0];
      tabSync = { medianMs: Math.round(c.med * 10) / 10, fraction: Math.round(c.frac * 100) / 100, offset: Math.round(c.base * 100) / 100, notes: c.cnt };
      if (c.med > TH.sync_median_ms || c.frac < TH.sync_frac) {
        fails.push("Gate 3 tab sync");
        fixes.push("Tab sync: audio onsets are off from song_data note times (median " + c.med.toFixed(0) + " ms, " + (c.frac * 100).toFixed(0) + "% within 120 ms). Check the intro pad/lead-in and note timing.");
      }
    }
  }

  if (bad.length && chromaOff) {
    fixes = fixes.map((f) => {
      const hit = bad.find((x) => f.startsWith("Bar " + x.bar + " "));
      if (!hit) return f;
      return "Bar " + hit.bar + " (" + hit.startLabel + "–" + hit.endLabel + ", score " + hit.score.toFixed(2) + "): drifts out of alignment because the tempo is off (see tempo fix); re-check bars after fixing tempo.";
    });
  }

  progress(options, "Checking tone", 90);
  const tm = toneMetrics(ydNative, draftSr);
  const refSeg = yr.slice(Math.max(0, Math.floor(refStart * SR)), Math.min(yr.length, Math.floor((refStart + (end - lead)) * SR)));
  const tmRef = refSeg.length > SR ? toneMetrics(refSeg, SR) : null;
  if (tmRef && tm.above3kDb < tmRef.above3kDb - 12) {
    warns.push("Tone vs reference: draft is much darker than the reference above 3 kHz (" + tm.above3kDb + " dB vs " + tmRef.above3kDb + " dB).");
  }
  const toneBad: string[] = [];
  if (tm.above3kDb < TH.above3k_db) {
    toneBad.push("upper harmonics missing (energy above 3 kHz " + tm.above3kDb + " dB < " + TH.above3k_db + " dB)");
  }
  if (tm.hfAttack !== null && tm.hfAttack < TH.hf_attack_min) {
    toneBad.push("pick attack is dull/softened (attack high-frequency content " + tm.hfAttack + " < " + TH.hf_attack_min + ")");
  }
  if (toneBad.length) {
    fails.push("Gate 4 tone");
    fixes.push(
      "Tone: " + toneBad.join("; ") + ". The guitar sounds muffled/over-filtered (piano- or synth-like). Remove or relax low-pass/over-filtering in the master chain, restore string brightness and pick attack" +
      (options.instrument ? " for the " + options.instrument + " tone" : "") + ", then re-render audio.",
    );
  }
  if (tm.clipFraction > TH.clip_frac) {
    fails.push("Gate 4 clipping");
    fixes.push("Clipping: " + (tm.clipFraction * 100).toFixed(2) + "% of samples at full scale. Lower the master gain/limiter ceiling.");
  }
  if (tm.gaps.length) {
    fails.push("Gate 4 dead air");
    fixes.push("Dead air: silent gap(s) inside the music at " + tm.gaps.map(([a, c]) => fmtTime(a) + "–" + fmtTime(c)).join(", ") + ". Check missing notes/events.");
  }
  if (tm.approxLufs !== null && (tm.approxLufs < TH.lufs_lo || tm.approxLufs > TH.lufs_hi)) {
    warns.push("Approximate loudness " + tm.approxLufs + " dB is outside " + TH.lufs_lo + ".." + TH.lufs_hi + ".");
  }

  const passed = fails.length === 0;
  const barMean = bars.length ? bars.reduce((a, x) => a + x.score, 0) / bars.length : null;
  const refEnd = refStart + (end - lead);
  const g1Fail = fails.some((f) => f.startsWith("Gate 1"));
  const g2Fail = bad.length > 0;
  const g3Fail = fails.some((f) => f.startsWith("Gate 3"));
  const g4Fail = fails.some((f) => f.startsWith("Gate 4"));

  const gates: GateResult[] = [
    {
      id: "alignment",
      name: "Alignment & Key",
      status: g1Fail ? "fail" : transposed ? "warn" : "pass",
      summary: g1Fail
        ? "The draft does not line up with the reference in key or content."
        : transposed
          ? "Aligned, with an allowed key transposition."
          : "Draft matches the reference key and lines up with the song.",
      metrics: {
        "Alignment score": Math.round(score * 1000) / 1000,
        "Key shift (semitones)": transposed ? semisSigned : 0,
        "Draft music start": fmtTime(lead),
        "Reference start": fmtTime(refStart),
        "Chroma rate": Math.round(rate * 1000) / 1000,
      },
    },
    {
      id: "bars",
      name: "Bar-by-Bar Pitch",
      status: g2Fail ? "fail" : "pass",
      summary: g2Fail
        ? bad.length + " bar" + (bad.length === 1 ? "" : "s") + " fell below the " + TH.bar_min + " similarity threshold."
        : "Every checked bar matches the reference harmony.",
      metrics: {
        "Bars checked": bars.length,
        "Mean similarity": barMean === null ? null : Math.round(barMean * 1000) / 1000,
        "Failing bars": bad.length ? bad.map((x) => x.bar).join(", ") : "none",
        Threshold: TH.bar_min,
      },
    },
    {
      id: "rhythm",
      name: "Rhythm & Tempo",
      status: g3Fail ? "fail" : onsetOff ? "warn" : "pass",
      summary: g3Fail
        ? "Tempo or tab timing is outside the calibrated limit."
        : "Tempo is within ±6% of the reference.",
      metrics: {
        "Tempo ratio": Math.round(tempoRatio * 1000) / 1000,
        "Onset tempo ratio": tempoOnset === null ? null : Math.round(tempoOnset * 1000) / 1000,
        "Tab sync median (ms)": tabSync ? tabSync.medianMs : null,
        "Tab notes within 120 ms": tabSync ? tabSync.fraction : null,
        "Attacks/bar ratio (draft/ref)": attackDensityRatio === null ? null : Math.round(attackDensityRatio * 100) / 100,
        "Median bar offset (ms)": medianOffsetMs,
        "Drift (ms/bar)": slopeMsPerBar,
      },
    },
    {
      id: "tone",
      name: "Guitar Tone & Health",
      status: g4Fail ? "fail" : "pass",
      summary: g4Fail
        ? "Tone or audio health failed: " + (toneBad.join("; ") || fails.filter((f) => f.startsWith("Gate 4")).join(", "))
        : "Guitar brightness, pick attack, clipping, and silence look healthy.",
      metrics: {
        "Energy above 3 kHz (dB)": tm.above3kDb,
        "Pick-attack HF": tm.hfAttack,
        "Spectral centroid (Hz)": tm.centroidHz,
        "Rolloff 85% (Hz)": tm.rolloffHz,
        "Peak (dBFS)": tm.peakDbfs,
        "Approx. loudness": tm.approxLufs,
        "Clip fraction": tm.clipFraction,
        "Dead-air gaps": tm.gaps.length,
        "Reference above 3 kHz (dB)": tmRef ? tmRef.above3kDb : null,
        "Reference centroid (Hz)": tmRef ? tmRef.centroidHz : null,
      },
    },
  ];

  const confidence = Math.round(Math.max(0, Math.min(1,
    0.45 * Math.max(0, Math.min(1, (score - 0.4) / 0.6)) +
    0.35 * (barMean === null ? 0 : Math.max(0, Math.min(1, (barMean - 0.4) / 0.6))) +
    0.2 * Math.max(0, 1 - Math.abs(tempoRatio - 1) / 0.15),
  )) * 100) / 100;

  progress(options, "Done", 100);
  return {
    confidence,
    drift: { medianOffsetMs, slopeMsPerBar },
    attackDensityRatio: attackDensityRatio === null ? null : Math.round(attackDensityRatio * 100) / 100,
    result: passed ? "PASS" : "FAIL",
    score: overallScore({
      align: score,
      barMean,
      tempoRatio,
      above3k: tm.above3kDb,
      hfAttack: tm.hfAttack,
      failed: !passed,
      failingBars: bad.length,
      barCount: bars.length,
    }),
    instrument: options.instrument ?? null,
    allowTranspose: !!options.allowTranspose,
    barSeconds: Math.round(bar * 10000) / 10000,
    matchedWindow: { start: Math.round(refStart * 100) / 100, end: Math.round(refEnd * 100) / 100, label: fmtTime(refStart) + "–" + fmtTime(refEnd) },
    keyShiftSemitones: transposed ? semisSigned : 0,
    tempoRatio: Math.round(tempoRatio * 1000) / 1000,
    alignmentScore: Math.round(score * 1000) / 1000,
    gates,
    bars,
    failingBars: bad.map((x) => x.bar),
    failedGates: fails,
    warnings: warns,
    fixes,
    thresholds: TH,
  };
}

export function reportMarkdown(report: QaReport, names?: { draft?: string; reference?: string }): string {
  const lines = [
    "# Guitar Reels Audio QA",
    "",
    "**Result:** " + report.result,
    "**Score:** " + report.score + " / 100",
    names?.draft ? "**Draft:** " + names.draft : "",
    names?.reference ? "**Reference:** " + names.reference : "",
    "**Matched reference window:** " + report.matchedWindow.label,
    "**Key shift:** " + report.keyShiftSemitones + " semitone(s)",
    "**Tempo ratio:** " + report.tempoRatio.toFixed(3),
    "**Confidence:** " + Math.round(report.confidence * 100) + "%",
    "**Attack density (draft/ref):** " + (report.attackDensityRatio === null ? "n/a" : report.attackDensityRatio.toFixed(2) + "x"),
    "",
    "## Gates",
    ...report.gates.map((g) => "- **" + g.name + ":** " + g.status.toUpperCase() + " — " + g.summary),
    "",
    "## Bars",
    ...report.bars.map((b) => "- Bar " + b.bar + " " + b.startLabel + "–" + b.endLabel + " score " + b.score.toFixed(2) + " " + (b.pass ? "ok" : "FAIL") +
      " expected " + (b.expectedNotes.join("/") || "?") + " actual " + (b.actualNotes.join("/") || "?") +
      " attacks " + b.draftAttacks + "/" + b.refAttacks + " offset " + b.localOffsetMs + "ms"),
  ].filter((l) => l !== "");
  if (report.fixes.length) {
    lines.push("", "## Fix instructions", ...report.fixes.map((f) => "- " + f));
  }
  if (report.warnings.length) {
    lines.push("", "## Warnings", ...report.warnings.map((w) => "- " + w));
  }
  lines.push("", "## JSON", "```json", JSON.stringify(report, null, 2), "```");
  return lines.join("\n");
}
