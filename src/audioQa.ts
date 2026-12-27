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

export interface SongNote {
  time?: number;
  beat?: number;
  duration?: number;
  midi?: number;
  pitch?: string;
  fret?: number;
  string?: number;
  finger?: number;
  technique?: string;
  articulation?: string;
  tap?: boolean;
  slide?: boolean;
  bend?: boolean;
  vibrato?: boolean;
  hammer?: boolean;
  pull?: boolean;
}

export interface SongData {
  bpm?: number;
  beats_per_bar?: number;
  time_signature?: string;
  notes?: SongNote[];
  title?: string;
  key?: string;
  /** Open-string MIDI pitches, low-to-high or high-to-low; or a name like "drop d" / "eb standard". */
  tuning?: number[] | string;
  capo?: number;
  intro_mode?: string;
  intro_seconds?: number;
  intro_lead_sec?: number;
  drums?: boolean;
  ambient?: boolean;
}

export type ReferenceKind = "recording" | "tutorial" | "song" | "synth";

export interface AnalyzeOptions {
  songData?: SongData | null;
  instrument?: Instrument | null;
  allowTranspose?: boolean;
  /**
   * What the reference actually is. A phone/Spotify recording or a tutorial
   * playthrough is a valid reference: alignment, grouping, phase and note
   * order are judged against its onset grid, not just bar harmony. "song"
   * means a full commercial mix (lead may be buried; onset evidence weaker).
   */
  referenceKind?: ReferenceKind;
  /** Lead-band (300–5000 Hz) harmonic emphasis for onset/pitch sequence. Default true. */
  leadIsolation?: boolean;
  onProgress?: (step: string, pct: number) => void;
  /** Cache key for reference chroma (e.g. file name+size+mtime); enables reuse across runs in a worker. */
  refCacheKey?: string;
  /** Original draft channels (pre-mono-mix) for stereo width/phase/imbalance checks. */
  draftChannels?: Float32Array[];
  /** Draft file metadata for format/bitrate compliance (PCM alone cannot reveal these). */
  draftMeta?: { fileName?: string; fileSizeBytes?: number; channels?: number };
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
  /** Extended Gate 0 checks (note order, sour notes, bass, tuning, intro/grid, drums, mastering...). */
  extra: {
    subBarMean: number | null;
    subBarWorst: { bar: number; slot: number; score: number }[];
    sourSegments: number;
    onsetSegments: number;
    bassAgreement: number | null;
    bassBars: { bar: number; expected: string; actual: string; match: boolean }[];
    tuningCents: number | null;
    intro: { beat1Sec: number | null; expectedSec: number; countInHits: number; status: string };
    gridPhaseMs: number | null;
    tabNotes: { checked: number; pitchMatchFrac: number | null; missingFrac: number | null; extraFrac: number | null; signedMedianMs: number | null; wrong: string[] } | null;
    drums: { draftKick: number; refKick: number; draftHat: number; refHat: number; status: string };
    mastering: Record<string, string | number | null>;
    /** What the reference was treated as, and the honest limits of that. */
    reference: { kind: ReferenceKind; note: string };
    /** Onset-grid / grouping / phase comparison (draft vs reference). */
    grid: {
      draft: GridInfo;
      ref: GridInfo;
      /** ref IOI / draft IOI; 0.5 = draft at half speed, 2 = double speed. */
      ioiTempoRatio: number | null;
      groupingMatch: boolean | null;
      /** Best rotated vs bar-anchored sequence alignment scores (diagnosis). */
      alignment: { bestMean: number; barMean: number; offsetSlots: number; slotsPerBar: number; adoptedBarAnchored: boolean } | null;
      /** Accent/grouping rotation offset, ms (positive = draft accent late). */
      phaseOffsetMs: number | null;
      /** First-onset offset vs expected beat 1 (song_data), ms. */
      beat1OffsetMs: number | null;
      status: string;
    };
    /** Onset-level pitch sequence, anchored to the aligned grid (lag 0). */
    sequence: {
      matchRate: number | null;
      meanScore: number | null;
      compared: number;
      matches: number;
      /** Best match rate if the draft sequence is rotated by ±1/±2 onsets (diagnosis only). */
      rotatedMatchRate: number | null;
      rotatedBy: number | null;
      mismatches: SequenceMismatch[];
      leadIsolated: boolean;
      status: string;
    };
    echo: {
      draftDelayMs: number | null;
      refDelayMs: number | null;
      draftEchoOnsets: number;
      refEchoOnsets: number;
      status: string;
    };
    toneVsRef: {
      brightness: string;
      centroidDeltaPct: number | null;
      hfDeltaDb: number | null;
      draftCentroidHz: number | null;
      refCentroidHz: number | null;
      draftDelayMs: number | null;
      refDelayMs: number | null;
    };
    articulation: {
      expected: Record<string, number>;
      detectedGlides: number;
      legatoFrac: number | null;
      status: string;
    } | null;
  };
}

export interface GridInfo {
  /** Dominant inter-onset interval, ms. */
  ioiMs: number | null;
  /** Accent grouping period in onsets (3 = groups of 3 crossing barlines), if confident. */
  grouping: number | null;
  groupingLabel: string;
  /** Position of the accent within the group, counting from the first onset (0-based). */
  accentPhase: number | null;
  firstOnsetSec: number | null;
  onsetCount: number;
  echoCount: number;
  dotted: boolean;
  confidence: number;
  groupingConfidence: number;
  /** Best grouping candidate diagnostics (between-position profile distance / score). */
  groupingBetween: number;
  groupingScore: number;
  groupingCandidate: number | null;
}

export interface SequenceMismatch {
  index: number;
  time: number;
  timeLabel: string;
  expected: string[];
  actual: string[];
  score: number;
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
  if (max <= 0) return 0;
  // Sustained-energy start: count-in rimshots/clicks are loud but brief, with
  // silence between them. Anchoring beat 1 on a count-in hit shifts the whole
  // bar grid (and wrecks alignment tempo). Find the first *sustained* start
  // (energy stays up for ~0.6 s); accept it over an earlier transient only
  // when there are real silence gaps before it (count-in pattern), so a quiet
  // sustained intro is not skipped.
  let first = -1;
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] > max * 0.06) { first = i; break; }
  }
  if (first < 0) return 0;
  const sustainFrames = Math.max(4, Math.round((0.6 * SR) / hop));
  let strict = -1;
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] <= max * 0.06) continue;
    const end = Math.min(rms.length, i + sustainFrames);
    let above = 0;
    let sum = 0;
    for (let k = i; k < end; k++) {
      sum += rms[k];
      if (rms[k] > max * 0.1) above++;
    }
    const n = Math.max(1, end - i);
    if (above / n >= 0.85 && sum / n > max * 0.16) { strict = i; break; }
  }
  if (strict > first && ((strict - first) * hop) / SR > 0.5) {
    let quiet = 0;
    for (let k = first; k < strict; k++) if (rms[k] < max * 0.03) quiet++;
    if (quiet / Math.max(1, strict - first) > 0.25) return (strict * hop) / SR;
  }
  return (first * hop) / SR;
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


/* ---------- Extended Gate 0 checks (v3.2 §7/§9/§10) ---------- */

function pcProfile(C: Float64Array[], t0: number, t1: number): Float64Array {
  return segMean(C, t0, t1);
}

function normVec(v: Float64Array): Float64Array {
  let mx = 0;
  for (let i = 0; i < v.length; i++) if (v[i] > mx) mx = v[i];
  const out = new Float64Array(v.length);
  if (mx > 0) for (let i = 0; i < v.length; i++) out[i] = v[i] / mx;
  return out;
}

/** Dominant pitch-class profile restricted to the bass register (35–220 Hz). */
function bassProfiles(y: Float32Array, ranges: [number, number][]): (Float64Array | null)[] {
  const nFft = 4096;
  const hop = 1024;
  const spec = stft(y, nFft, hop);
  return ranges.map(([t0, t1]) => {
    const prof = new Float64Array(12);
    const f0 = Math.max(0, Math.floor((t0 * SR) / hop));
    const f1 = Math.min(spec.nFrames, Math.ceil((t1 * SR) / hop));
    let frames = 0;
    for (let t = f0; t < f1; t++) {
      let e = 0;
      for (let k = 0; k < spec.nBins; k++) e += spec.mag[t][k] ** 2;
      if (e <= 0) continue;
      frames++;
      for (let k = 1; k < spec.nBins; k++) {
        const f = (k * SR) / nFft;
        if (f < 35 || f > 220) continue;
        const midi = 69 + 12 * Math.log2(f / 440);
        const pc = ((Math.round(midi) % 12) + 12) % 12;
        // Weight by power, favour lower frequencies (root fundamental over chord tones above).
        prof[pc] += (spec.mag[t][k] ** 2) / Math.sqrt(f / 55);
      }
    }
    if (!frames) return null;
    let mx = 0;
    for (let c = 0; c < 12; c++) if (prof[c] > mx) mx = prof[c];
    return mx > 0 ? prof : null;
  });
}

function argmax12(v: Float64Array): number {
  let b = 0;
  for (let c = 1; c < 12; c++) if (v[c] > v[b]) b = c;
  return b;
}

/**
 * Global tuning deviation in cents: weighted histogram of spectral-peak
 * deviations from equal temperament (parabolic peak interpolation).
 * Catches sour sample banks / wrong concert pitch that chroma rounds away.
 */
function tuningCents(y: Float32Array, t0: number, t1: number): number | null {
  const seg = y.slice(Math.max(0, Math.floor(t0 * SR)), Math.min(y.length, Math.floor(t1 * SR)));
  if (seg.length < SR / 2) return null;
  const nFft = 8192;
  const hop = 4096;
  const spec = stft(seg, nFft, hop);
  const bins = new Float64Array(101); // -50..+50 cents
  let totalW = 0;
  for (let t = 0; t < spec.nFrames; t++) {
    const mag = spec.mag[t];
    let mx = 0;
    for (let k = 0; k < spec.nBins; k++) if (mag[k] > mx) mx = mag[k];
    if (mx <= 0) continue;
    for (let k = 2; k < spec.nBins - 2; k++) {
      const f = (k * SR) / nFft;
      if (f < 70 || f > 4000) continue;
      if (mag[k] < mx * 0.18 || mag[k] <= mag[k - 1] || mag[k] < mag[k + 1]) continue;
      const a = Math.log(mag[k - 1] + 1e-12), b = Math.log(mag[k] + 1e-12), c = Math.log(mag[k + 1] + 1e-12);
      const denom = a - 2 * b + c;
      const frac = denom !== 0 ? Math.max(-1, Math.min(1, (0.5 * (a - c)) / denom)) : 0;
      const fp = ((k + frac) * SR) / nFft;
      const midiFloat = 69 + 12 * Math.log2(fp / 440);
      const cents = (midiFloat - Math.round(midiFloat)) * 100;
      const w = mag[k] / mx;
      const idx = Math.max(0, Math.min(100, Math.round(cents) + 50));
      bins[idx] += w;
      totalW += w;
    }
  }
  if (totalW < 5) return null;
  // Circular-ish weighted median around the mode (smooth first).
  const smooth = new Float64Array(101);
  for (let i = 0; i < 101; i++) {
    let s = 0;
    for (let d = -3; d <= 3; d++) s += bins[Math.max(0, Math.min(100, i + d))] * (4 - Math.abs(d));
    smooth[i] = s;
  }
  let mode = 0;
  for (let i = 1; i < 101; i++) if (smooth[i] > smooth[mode]) mode = i;
  let wsum = 0, csum = 0;
  for (let i = Math.max(0, mode - 12); i <= Math.min(100, mode + 12); i++) {
    wsum += smooth[i];
    csum += smooth[i] * (i - 50);
  }
  return wsum > 0 ? Math.round((csum / wsum) * 10) / 10 : null;
}

/** Band-limited onset counts (kick / hat proxies) in a time range. */
function bandOnsetCounts(y: Float32Array, t0: number, t1: number): { kick: number; hat: number; snare: number } {
  const seg = y.slice(Math.max(0, Math.floor(t0 * SR)), Math.min(y.length, Math.floor(t1 * SR)));
  if (seg.length < SR / 4) return { kick: 0, hat: 0, snare: 0 };
  const nFft = 1024;
  const hop = 256;
  const spec = stft(seg, nFft, hop);
  const bands: Record<string, [number, number]> = { kick: [35, 150], snare: [150, 500], hat: [5500, 10500] };
  const out = { kick: 0, hat: 0, snare: 0 };
  for (const [name, [lo, hi]] of Object.entries(bands)) {
    const env = new Float64Array(spec.nFrames);
    for (let t = 1; t < spec.nFrames; t++) {
      let s = 0;
      for (let k = 0; k < spec.nBins; k++) {
        const f = (k * SR) / nFft;
        if (f < lo || f > hi) continue;
        const d = Math.log1p(spec.mag[t][k] * 20) - Math.log1p(spec.mag[t - 1][k] * 20);
        if (d > 0) s += d;
      }
      env[t] = s;
    }
    let mx = 0;
    for (let i = 0; i < env.length; i++) if (env[i] > mx) mx = env[i];
    if (mx <= 0) continue;
    const wait = Math.round(0.12 * SR / hop);
    let last = -wait;
    let count = 0;
    for (let i = 1; i < env.length - 1; i++) {
      const v = env[i] / mx;
      if (v > 0.22 && env[i] >= env[i - 1] && env[i] >= env[i + 1] && i - last >= wait) {
        count++;
        last = i;
      }
    }
    (out as Record<string, number>)[name] = count;
  }
  return out;
}

function bandEnergiesDb(y: Float32Array, sr: number): Record<string, number> {
  const nFft = 4096;
  const spec = stft(y, nFft, 1024);
  const bands: Record<string, [number, number]> = {
    sub: [20, 100], mud: [100, 300], lowMid: [300, 800], mid: [800, 2000], presence: [2000, 5000], air: [5000, sr / 2],
  };
  const sums: Record<string, number> = {};
  let total = 0;
  for (const name of Object.keys(bands)) sums[name] = 0;
  for (let t = 0; t < spec.nFrames; t++) {
    for (let k = 1; k < spec.nBins; k++) {
      const f = (k * sr) / nFft;
      const p = spec.mag[t][k] ** 2;
      total += p;
      for (const [name, [lo, hi]] of Object.entries(bands)) if (f >= lo && f < hi) sums[name] += p;
    }
  }
  const out: Record<string, number> = {};
  for (const name of Object.keys(bands)) out[name] = Math.round(10 * Math.log10(sums[name] / (total + 1e-12) + 1e-12) * 10) / 10;
  return out;
}

function parsePitchName(p: string): number | null {
  const m = /^([A-Ga-g])([#b]?)(-?\d+)?$/.exec(p.trim());
  if (!m) return null;
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pc = base[m[1].toUpperCase()];
  if (m[2] === "#") pc += 1;
  if (m[2] === "b") pc -= 1;
  const oct = m[3] !== undefined ? parseInt(m[3], 10) : 4;
  return (oct + 1) * 12 + pc;
}

function tuningOpenMidis(tuning: SongData["tuning"]): number[] {
  // Returns open-string MIDI low->high (6 strings).
  if (Array.isArray(tuning) && tuning.length >= 4) {
    const arr = tuning.slice();
    // Heuristic: high-to-low arrays descend; normalize to low->high.
    if (arr[0] > arr[arr.length - 1]) arr.reverse();
    return arr;
  }
  const name = typeof tuning === "string" ? tuning.toLowerCase() : "";
  const std = [40, 45, 50, 55, 59, 64];
  if (name.includes("drop d") || name.includes("drop-d")) return [38, 45, 50, 55, 59, 64];
  if (name.includes("eb") || name.includes("half step down") || name.includes("e♭")) return std.map((v) => v - 1);
  if (name.includes("d standard") || name.includes("whole step down")) return std.map((v) => v - 2);
  if (name.includes("open g")) return [38, 43, 50, 55, 59, 62];
  if (name.includes("dadgad")) return [38, 45, 50, 55, 57, 62];
  return std;
}


/* ---------- Lead-band onset grid, grouping/phase, note sequence, echoes ----------
   Browser-local "stem" approximation: harmonic-percussive chroma (above) plus
   a 300-5000 Hz lead-band emphasis for onsets/pitch. This is NOT source
   separation (no Demucs in browser): in a full mix the lead can still be
   masked by vocals/drums, so onset counts in the reference are treated as
   evidence with occupancy/confidence, never as exact note counts. */

interface LeadFrames {
  hopSec: number;
  nFrames: number;
  flux: Float64Array;
  /** Lead-band energy per frame (for the energy-rise onset gate). */
  energy: Float64Array;
  /** Pitch-class profile per frame, 12 rows. */
  pc: Float64Array[];
  /** Harmonic pitch salience per frame, midi 36..84 flattened [frame*49+i]. */
  sal: Float64Array;
}

const SAL_LO = 36;
const SAL_N = 49;

function leadFrames(y: Float32Array): LeadFrames {
  const nFft = 1024;
  const hop = 256;
  const spec = stft(y, nFft, hop);
  const flux = new Float64Array(spec.nFrames);
  const energy = new Float64Array(spec.nFrames);
  const pc = Array.from({ length: 12 }, () => new Float64Array(spec.nFrames));
  const sal = new Float64Array(spec.nFrames * SAL_N);
  const binHz = SR / nFft;
  const loBin = Math.max(1, Math.floor(300 / binHz));
  const hiBin = Math.min(spec.nBins - 1, Math.ceil(5000 / binHz));
  // Precompute bin -> pitch class / weight for the lead band.
  const binPc = new Int8Array(spec.nBins).fill(-1);
  const binW = new Float64Array(spec.nBins);
  for (let k = loBin; k <= hiBin; k++) {
    const f = k * binHz;
    const midi = 69 + 12 * Math.log2(f / 440);
    binPc[k] = ((Math.round(midi) % 12) + 12) % 12;
    binW[k] = 1 / Math.sqrt(f / 300);
  }
  const harmBins: number[][] = [];
  for (let m = SAL_LO; m < SAL_LO + SAL_N; m++) {
    const f = 440 * 2 ** ((m - 69) / 12);
    const bins: number[] = [];
    for (let h = 1; h <= 4; h++) {
      const b = Math.round((f * h) / binHz);
      bins.push(b < spec.nBins ? b : -1);
    }
    harmBins.push(bins);
  }
  let prevLog: Float64Array | null = null;
  for (let t = 0; t < spec.nFrames; t++) {
    const mag = spec.mag[t];
    const logMag = new Float64Array(hiBin - loBin + 1);
    let fl = 0;
    for (let k = loBin; k <= hiBin; k++) {
      const lm = Math.log1p(mag[k] * 20);
      logMag[k - loBin] = lm;
      if (prevLog) {
        const d = lm - prevLog[k - loBin];
        if (d > 0) fl += d;
      }
      pc[binPc[k]][t] += mag[k] * binW[k];
      energy[t] += mag[k] * mag[k];
    }
    flux[t] = fl;
    prevLog = logMag;
    for (let mi = 0; mi < SAL_N; mi++) {
      const bins = harmBins[mi];
      let s = 0;
      for (let h = 0; h < 4; h++) {
        const b = bins[h];
        if (b >= 0) s += mag[b] / (h + 1);
      }
      sal[t * SAL_N + mi] = s;
    }
  }
  return { hopSec: hop / SR, nFrames: spec.nFrames, flux, energy, pc, sal };
}

function leadProfileAt(fr: LeadFrames, t: number, windowSec = 0.18): Float64Array {
  const a = Math.max(0, Math.floor((t + 0.015) / fr.hopSec));
  const b = Math.min(fr.nFrames, Math.max(a + 1, Math.ceil((t + 0.015 + windowSec) / fr.hopSec)));
  const out = new Float64Array(12);
  for (let c = 0; c < 12; c++) {
    let s = 0;
    for (let i = a; i < b; i++) s += fr.pc[c][i];
    out[c] = s / (b - a);
  }
  return out;
}

function leadMidiAt(fr: LeadFrames, t: number, windowSec = 0.18): number {
  const a = Math.max(0, Math.floor((t + 0.015) / fr.hopSec));
  const b = Math.min(fr.nFrames, Math.max(a + 1, Math.ceil((t + 0.015 + windowSec) / fr.hopSec)));
  let best = SAL_LO;
  let bestV = -1;
  for (let mi = 0; mi < SAL_N; mi++) {
    let s = 0;
    for (let i = a; i < b; i++) s += fr.sal[i * SAL_N + mi];
    if (s > bestV) { bestV = s; best = SAL_LO + mi; }
  }
  return best;
}

interface LeadOnset {
  t: number;
  /** Flux strength relative to the median onset in range (1 = typical). */
  strength: number;
  pc: Float64Array;
  /** Harmonic pitch salience, midi 36..84. */
  sal: Float64Array;
  midi: number;
  echo: boolean;
}

function leadSalAt(fr: LeadFrames, t: number, windowSec = 0.18): Float64Array {
  const a = Math.max(0, Math.floor((t + 0.015) / fr.hopSec));
  const b = Math.min(fr.nFrames, Math.max(a + 1, Math.ceil((t + 0.015 + windowSec) / fr.hopSec)));
  const out = new Float64Array(SAL_N);
  for (let i = a; i < b; i++) {
    for (let mi = 0; mi < SAL_N; mi++) out[mi] += fr.sal[i * SAL_N + mi];
  }
  for (let mi = 0; mi < SAL_N; mi++) out[mi] /= Math.max(1, b - a);
  return out;
}

function leadOnsets(fr: LeadFrames, t0: number, t1: number): LeadOnset[] {
  const a = Math.max(1, Math.floor(t0 / fr.hopSec));
  const b = Math.min(fr.nFrames - 1, Math.ceil(t1 / fr.hopSec));
  if (b <= a + 2) return [];
  const vals: number[] = [];
  for (let i = a; i < b; i++) vals.push(fr.flux[i]);
  vals.sort((x, y) => x - y);
  const p95 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.95))] || 0;
  if (p95 <= 0) return [];
  const win = Math.max(4, Math.round(0.4 / fr.hopSec));
  const refractory = Math.max(2, Math.round(0.12 / fr.hopSec));
  const peaks: { i: number; v: number }[] = [];
  const sortedWin: number[] = [];
  for (let i = a; i < b; i++) {
    const v = fr.flux[i];
    if (v <= fr.flux[i - 1] || v < fr.flux[i + 1] || v < p95 * 0.07) continue;
    sortedWin.length = 0;
    for (let k = Math.max(a, i - win); k <= Math.min(b - 1, i + win); k++) sortedWin.push(fr.flux[k]);
    sortedWin.sort((x, y) => x - y);
    const med = sortedWin[sortedWin.length >> 1];
    if (v < med * 2.4 + p95 * 0.03) continue;
    // Energy-rise gate: chord beating / decay flutter makes flux peaks with
    // no loudness jump; a real pick/tap attack gets louder within ~25 ms.
    const eBefore = fr.energy[Math.max(0, i - 2)];
    const eAfter = fr.energy[Math.min(fr.nFrames - 1, i + 2)];
    if (!(eAfter > eBefore * 1.12 || v > p95 * 0.4)) continue;
    const last = peaks[peaks.length - 1];
    if (last && i - last.i < refractory) {
      if (v > last.v) peaks[peaks.length - 1] = { i, v };
      continue;
    }
    peaks.push({ i, v });
  }
  const strengths = peaks.map((p) => p.v);
  const medStrength = median(strengths) || 1;
  return peaks.map((p) => {
    // Backtrack from flux peak to where the rise began (soft tap attacks in a
    // recording peak ~50-80 ms after the note actually starts; anchoring the
    // grid on the peak phase-shifts every slot).
    let startI = p.i;
    const backLimit = Math.max(a, p.i - Math.round(0.12 / fr.hopSec));
    while (startI > backLimit && fr.flux[startI - 1] > p.v * 0.22 && fr.flux[startI - 1] < fr.flux[startI]) startI--;
    const t = startI * fr.hopSec;
    return {
      t,
      strength: p.v / medStrength,
      pc: leadProfileAt(fr, t),
      sal: leadSalAt(fr, t),
      midi: leadMidiAt(fr, t),
      echo: false,
    };
  });
}

/**
 * Delay-echo classification: weaker onsets at a consistent lag after a
 * stronger onset of the same pitch are echoes, not played notes. They are
 * excluded from density/sequence so a dotted-eighth delay does not read as
 * extra attacks. Echoes landing exactly on grid notes cannot be separated
 * this way; those are handled by excusing the echoed pitch in the sour scan.
 */
function detectEchoes(onsets: LeadOnset[], ioiSec: number | null = null): { delayMs: number | null; echoCount: number } {
  const votes = new Map<number, number>();
  const weakIdx: number[] = [];
  onsets.forEach((o, i) => { if (o.strength < 0.85) weakIdx.push(i); });
  if (weakIdx.length < 3) return { delayMs: null, echoCount: 0 };
  for (const i of weakIdx) {
    const o = onsets[i];
    for (let j = i - 1; j >= 0; j--) {
      const dt = o.t - onsets[j].t;
      if (dt > 1.2) break;
      if (dt < 0.08) continue;
      if (onsets[j].strength < o.strength * 1.25) continue;
      if (o.midi !== onsets[j].midi && cosine(normVec(o.pc), normVec(onsets[j].pc)) < 0.72) continue;
      // A lag that is a whole number of grid IOIs is a played note on the
      // grid (or an on-grid echo that cannot be separated), not an echo onset.
      if (ioiSec && Math.abs(dt / ioiSec - Math.round(dt / ioiSec)) < 0.09) continue;
      const key = Math.round(dt * 100) * 10;
      votes.set(key, (votes.get(key) ?? 0) + 1);
    }
  }
  let bestDelay: number | null = null;
  let bestVotes = 0;
  for (const [delay, v] of votes) if (v > bestVotes) { bestVotes = v; bestDelay = delay; }
  if (bestDelay === null || bestVotes < 3 || bestVotes < weakIdx.length * 0.3) {
    return { delayMs: null, echoCount: 0 };
  }
  let echoCount = 0;
  for (const i of weakIdx) {
    const o = onsets[i];
    const hasSource = onsets.some((s) =>
      Math.abs(o.t - s.t - bestDelay! / 1000) <= 0.045 &&
      s.strength >= o.strength * 1.25 &&
      (o.midi === s.midi || cosine(normVec(o.pc), normVec(s.pc)) >= 0.72));
    if (hasSource) { o.echo = true; echoCount++; }
  }
  return { delayMs: echoCount >= 3 ? bestDelay : null, echoCount };
}

function fluxAutocorr(fr: LeadFrames, t0: number, t1: number): { r: (lagSec: number) => number; peaks: { lag: number; r: number }[] } {
  const a = Math.max(0, Math.floor(t0 / fr.hopSec));
  const b = Math.min(fr.nFrames, Math.ceil(t1 / fr.hopSec));
  const n = Math.max(0, b - a);
  const env = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) { env[i] = fr.flux[a + i]; mean += env[i]; }
  mean = n ? mean / n : 0;
  for (let i = 0; i < n; i++) env[i] -= mean;
  const maxLag = Math.min(n - 1, Math.ceil(1.6 / fr.hopSec));
  const ac = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += env[i] * env[i + lag];
    ac[lag] = s;
  }
  const r0 = ac[0] || 1;
  const r = (lagSec: number) => {
    const lag = Math.round(lagSec / fr.hopSec);
    if (lag < 0 || lag > maxLag) return 0;
    return ac[lag] / r0;
  };
  const peaks: { lag: number; r: number }[] = [];
  const minLag = Math.max(2, Math.round(0.08 / fr.hopSec));
  for (let lag = minLag; lag < maxLag; lag++) {
    if (ac[lag] > ac[lag - 1] && ac[lag] >= ac[lag + 1] && ac[lag] / r0 > 0.08) {
      peaks.push({ lag: lag * fr.hopSec, r: ac[lag] / r0 });
    }
  }
  peaks.sort((x, y) => y.r - x.r);
  return { r, peaks: peaks.slice(0, 10) };
}

interface GridAnalysis extends GridInfo { ioiSec: number | null }

function analyzeGrid(fr: LeadFrames, onsetsIn: LeadOnset[], t0: number, t1: number, anchorT: number | null): GridAnalysis {
  const onsets = onsetsIn.filter((o) => !o.echo && o.t >= t0 - 0.05 && o.t <= t1 + 0.05);
  const first = onsets.length ? onsets[0].t : null;
  const anchor = anchorT ?? first ?? t0;
  const base: GridAnalysis = {
    ioiMs: null, ioiSec: null, grouping: null, groupingLabel: "no confident grouping",
    accentPhase: null, firstOnsetSec: first === null ? null : Math.round(first * 1000) / 1000,
    onsetCount: onsets.length, echoCount: onsetsIn.filter((o) => o.echo).length,
    dotted: false, confidence: 0, groupingConfidence: 0,
    groupingBetween: 0, groupingScore: 0, groupingCandidate: null,
  };
  if (onsets.length < 6 || t1 - t0 < 1.5) return base;
  const ac = fluxAutocorr(fr, t0, t1);
  const diffs: number[] = [];
  for (let i = 1; i < onsets.length; i++) {
    const d = onsets[i].t - onsets[i - 1].t;
    if (d > 0.08 && d < 2.0) diffs.push(d);
  }
  // Dotted pattern: two IOI clusters in ~3:1 ratio (dotted eighth + sixteenth).
  {
    const clusters = new Map<number, number>();
    for (const d of diffs) {
      const key = Math.round(d / 0.02) * 0.02;
      clusters.set(key, (clusters.get(key) ?? 0) + 1);
    }
    const entries = [...clusters.entries()].filter(([, c]) => c >= Math.max(3, diffs.length * 0.12));
    for (const [a] of entries) for (const [b] of entries) {
      if (b > a && b / a >= 2.55 && b / a <= 3.45) base.dotted = true;
    }
  }
  const candidates = new Set<number>();
  for (const p of ac.peaks) {
    candidates.add(p.lag);
    if (p.lag / 2 >= 0.09) candidates.add(p.lag / 2);
    if (p.lag * 2 <= 1.2) candidates.add(p.lag * 2);
  }
  for (const d of diffs) if (d >= 0.09 && d <= 1.2) candidates.add(Math.round(d * 200) / 200);
  let best: { ioi: number; score: number } | null = null;
  const scored: { ioi: number; score: number }[] = [];
  for (const ioi of candidates) {
    if (ioi < 0.09 || ioi > 1.2) continue;
    let fit = 0;
    for (const o of onsets) {
      const pos = (o.t - anchor) / ioi;
      const resid = Math.abs(pos - Math.round(pos)) * ioi;
      if (resid <= Math.max(0.04, ioi * 0.2)) fit++;
    }
    const fitFrac = fit / onsets.length;
    const slots = Math.max(1, (t1 - t0) / ioi);
    const occupancy = onsets.length / slots;
    let score = 0.5 * fitFrac + 0.5 * Math.max(0, ac.r(ioi));
    if (occupancy < 0.3) score -= 0.18 * ((0.3 - occupancy) / 0.3);
    if (occupancy > 1.15) score -= 0.1;
    scored.push({ ioi, score });
  }
  if (!scored.length) return base;
  scored.sort((x, y) => y.score - x.score);
  best = scored[0];
  // Prefer the smaller subdivision when it scores nearly as well (the true
  // grid in a full mix, where half the onsets may be masked).
  for (const s of scored) {
    if (s.ioi < best.ioi * 0.75 && s.score >= best.score - 0.03) { best = s; break; }
  }
  const ioi = best.ioi;
  base.ioiSec = ioi;
  base.ioiMs = Math.round(ioi * 1000);
  base.confidence = Math.round(Math.max(0, Math.min(1, best.score)) * 100) / 100;
  // Grouping: pitch-profile pattern by position in a g-slot cycle, counting
  // grid slots from the anchor (first onset). Slot profiles (not detected
  // onsets) are used so a full-mix reference with masked onsets still shows
  // its pattern: pedal-pedal-tap slots have distinct profiles, and the tap
  // position is the most distinct one. A 3-group crossing 4/4 barlines shows
  // up here even though bar harmony looks fine.
  const slotCount = Math.min(320, Math.max(0, Math.floor((t1 - anchor) / ioi) + 1));
  const slotProfiles: Float64Array[] = [];
  for (let k = 0; k < slotCount; k++) {
    // Combined pc + pitch-salience (midi>=50, bass excluded) slot profile:
    // register distinguishes tap/accent slots that pc alone smears together.
    const win = Math.min(0.2, Math.max(0.09, ioi * 0.85));
    const pcP = leadProfileAt(fr, anchor + k * ioi, win);
    const salP = leadSalAt(fr, anchor + k * ioi, win);
    const p = new Float64Array(12 + SAL_N);
    let pcNorm = 0, salNorm = 0;
    for (let c = 0; c < 12; c++) pcNorm += pcP[c] * pcP[c];
    for (let mi = 0; mi < SAL_N; mi++) {
      if (SAL_LO + mi < 50) salP[mi] = 0;
      salNorm += salP[mi] * salP[mi];
    }
    pcNorm = Math.sqrt(pcNorm) + 1e-9;
    salNorm = Math.sqrt(salNorm) + 1e-9;
    for (let c = 0; c < 12; c++) p[c] = pcP[c] / pcNorm;
    for (let mi = 0; mi < SAL_N; mi++) p[12 + mi] = (salP[mi] / salNorm) * 0.8;
    slotProfiles.push(p);
  }
  let bestGroup: { g: number; phase: number; between: number; score: number } | null = null;
  for (let g = 2; g <= 8; g++) {
    if (slotProfiles.length < Math.max(18, 3 * g)) continue;
    const dim = slotProfiles[0]?.length ?? 12;
    const means: Float64Array[] = Array.from({ length: g }, () => new Float64Array(dim));
    const counts = new Float64Array(g);
    slotProfiles.forEach((p, k) => {
      const pos = k % g;
      counts[pos]++;
      for (let c = 0; c < dim; c++) means[pos][c] += p[c];
    });
    if (counts.some((c) => c < 3)) continue;
    for (let pos = 0; pos < g; pos++) {
      let norm = 0;
      for (let c = 0; c < dim; c++) { means[pos][c] /= counts[pos]; norm += means[pos][c] ** 2; }
      norm = Math.sqrt(norm) + 1e-9;
      for (let c = 0; c < dim; c++) means[pos][c] /= norm;
    }
    let between = 0, pairs = 0;
    const distinct = new Float64Array(g);
    for (let a = 0; a < g; a++) for (let b = 0; b < g; b++) {
      if (a === b) continue;
      const d = 1 - cosine(means[a], means[b]);
      distinct[a] += d / (g - 1);
      if (b > a) { between += d; pairs++; }
    }
    between = pairs ? between / pairs : 0;
    let within = 0;
    slotProfiles.forEach((p, k) => { within += 1 - cosine(p, means[k % g]); });
    within /= slotProfiles.length;
    let phase = 0;
    for (let p = 1; p < g; p++) if (distinct[p] > distinct[phase]) phase = p;
    const score = between / (within + 0.04) - 0.04 * (g - 2);
    if (!bestGroup || score > bestGroup.score) bestGroup = { g, phase, between, score };
  }
  if (bestGroup) {
    base.groupingBetween = Math.round(bestGroup.between * 1000) / 1000;
    base.groupingScore = Math.round(bestGroup.score * 100) / 100;
    base.groupingCandidate = bestGroup.g;
  }
  if (bestGroup && bestGroup.between >= 0.1 && bestGroup.score >= 1.15) {
    base.grouping = bestGroup.g;
    base.accentPhase = bestGroup.phase;
    base.groupingConfidence = Math.round(Math.max(0, Math.min(1, bestGroup.score / 2.6)) * 100) / 100;
    base.groupingLabel = "groups of " + bestGroup.g + " onsets, accent on position " + (bestGroup.phase + 1) +
      (base.dotted ? ", dotted (3:1) spacing" : "");
  } else if (base.dotted) {
    base.groupingLabel = "dotted (3:1) spacing, no confident accent grouping";
  }
  return base;
}

interface SequenceEval {
  mean: number;
  matchRate: number;
  compared: number;
  matches: number;
  mismatches: SequenceMismatch[];
}

function evalSequence(
  draftOnsets: LeadOnset[],
  refFr: LeadFrames,
  refStart: number,
  lead: number,
  tempoRatio: number,
  shift: number,
  lagOnsets: number,
  ioiSec: number,
  maxOnsets: number,
): SequenceEval {
  const usable = draftOnsets.filter((o) => !o.echo);
  const stride = Math.max(1, Math.floor(usable.length / maxOnsets));
  let compared = 0;
  let matches = 0;
  let sum = 0;
  const scored: SequenceMismatch[] = [];
  for (let i = 0; i < usable.length; i += stride) {
    const o = usable[i];
    const expectedT = refStart + (o.t - lead) * tempoRatio + lagOnsets * ioiSec * tempoRatio;
    const expected = leadProfileAt(refFr, expectedT, Math.min(0.2, Math.max(0.09, ioiSec * 0.85)));
    const actual = rollVec(o.pc, shift);
    // Lead-band reliability: a muffled draft has almost no 300-5000 Hz energy,
    // so its lead pitch profile is noise. Skip rather than claim wrong notes
    // (the tone gate already fails that draft on brightness).
    let actMax = 0, expMax = 0;
    for (let c = 0; c < 12; c++) { actMax = Math.max(actMax, actual[c]); expMax = Math.max(expMax, expected[c]); }
    if (expMax > 0 && actMax < expMax * 0.1) continue;
    // Discriminative pitch score: pc-profile cosine alone is too lenient when
    // a pedal tone rings through every slot (all profiles look alike). Use
    // harmonic pitch salience: is the draft's dominant pitch present in the
    // reference spectrum at that slot, and vice versa?
    const winSec = Math.min(0.2, Math.max(0.09, ioiSec * 0.85));
    const expSal = leadSalAt(refFr, expectedT, winSec);
    const actSal = new Float64Array(SAL_N);
    for (let mi = 0; mi < SAL_N; mi++) {
      const src = mi - shift;
      actSal[mi] = src >= 0 && src < SAL_N ? o.sal[src] : 0;
    }
    let expMidi = SAL_LO, actMidi = SAL_LO, expSalMax = 0, actSalMax = 0;
    for (let mi = 0; mi < SAL_N; mi++) {
      if (expSal[mi] > expSalMax) { expSalMax = expSal[mi]; expMidi = SAL_LO + mi; }
      if (actSal[mi] > actSalMax) { actSalMax = actSal[mi]; actMidi = SAL_LO + mi; }
    }
    const salAt = (sal: Float64Array, midi: number) =>
      midi - SAL_LO >= 0 && midi - SAL_LO < SAL_N ? sal[midi - SAL_LO] : 0;
    const r1 = expSalMax > 0 ? salAt(expSal, actMidi) / expSalMax : 0;
    const r2 = actSalMax > 0 ? salAt(actSal, expMidi) / actSalMax : 0;
    const salScore = Math.sqrt(Math.max(0, r1) * Math.max(0, r2));
    const score = 0.6 * salScore + 0.4 * cosine(actual, expected);
    const topPcsOfSal = (sal: Float64Array) => {
      const idx = Array.from({ length: SAL_N }, (_, mi) => mi)
        .sort((a, b) => sal[b] - sal[a]).slice(0, 6);
      const pcs: string[] = [];
      for (const mi of idx) {
        const name = PC_NAMES[((SAL_LO + mi) % 12 + 12) % 12];
        if (!pcs.includes(name)) pcs.push(name);
        if (pcs.length >= 3) break;
      }
      return pcs;
    };
    const expTop = topPcsOfSal(expSal);
    const actTop = topPcsOfSal(actSal);
    const match = score >= 0.58 || (score >= 0.48 && actTop.length > 0 && expTop.slice(0, 2).includes(actTop[0]));
    compared++;
    sum += score;
    if (match) matches++;
    scored.push({
      index: compared, time: Math.round(o.t * 100) / 100, timeLabel: fmtTime(o.t),
      expected: expTop, actual: actTop, score: Math.round(score * 1000) / 1000,
    });
  }
  scored.sort((a, b) => a.score - b.score);
  return {
    mean: compared ? sum / compared : 0,
    matchRate: compared ? matches / compared : 0,
    compared,
    matches,
    mismatches: scored.filter((s) => s.score < 0.58).slice(0, 8),
  };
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
  let tempoRatioEff = rate ? 1 / rate : 1;

  /* Lead-band grid / grouping / phase / sequence vs the reference recording.
     Bar chroma alone passes rotated groupings (tap-first vs pedal-first),
     half-speed grids that stretch-align, and permuted notes inside a bar.
     The onset grid anchored at each side's first onset catches those. */
  progress(options, "Checking onset grid and note sequence", 66);
  const end = musicEnd(yd);
  const riffSec = Math.max(0.5, end - lead);
  const leadDraftFr = leadFrames(yd);
  const leadRefFr = leadFrames(yr);
  const refMusicStart = musicStart(yr);
  const draftLeadOnsets = leadOnsets(leadDraftFr, Math.max(0, lead - 0.05), end + 0.05);
  const refLeadOnsetsAll = leadOnsets(leadRefFr, Math.max(0, refMusicStart - 0.05), yr.length / SR);
  const refGridEnd = Math.min(yr.length / SR, refMusicStart + Math.min(40, riffSec + 8));
  const refAnchor = refLeadOnsetsAll[0]?.t ?? refMusicStart;
  // Grid first (IOI), then echo classification (needs IOI to avoid excluding
  // on-grid notes), then final grids with echoes excluded.
  const draftGrid0 = analyzeGrid(leadDraftFr, draftLeadOnsets, lead, end, draftLeadOnsets[0]?.t ?? lead);
  const refGrid0 = analyzeGrid(leadRefFr, refLeadOnsetsAll, refMusicStart, refGridEnd, refAnchor);
  const draftEcho = detectEchoes(draftLeadOnsets, draftGrid0.ioiSec);
  const refEcho = detectEchoes(refLeadOnsetsAll, refGrid0.ioiSec);
  const draftGrid = analyzeGrid(leadDraftFr, draftLeadOnsets, lead, end,
    draftLeadOnsets.find((o) => !o.echo)?.t ?? lead);
  const refGrid = analyzeGrid(leadRefFr, refLeadOnsetsAll, refMusicStart, refGridEnd, refAnchor);
  const ioiTempoRatio = draftGrid.ioiSec && refGrid.ioiSec
    ? Math.round((refGrid.ioiSec / draftGrid.ioiSec) * 1000) / 1000 : null;
  const gridIoiSec = draftGrid.ioiSec ?? refGrid.ioiSec ?? 0.25;
  const pcMaxOf = (o: LeadOnset) => { let m = 0; for (let c = 0; c < 12; c++) m = Math.max(m, o.pc[c]); return m; };
  const draftPcMaxMed = median(draftLeadOnsets.filter((o) => !o.echo).map(pcMaxOf)) ?? 0;
  const refPcMaxMed = median(refLeadOnsetsAll.filter((o) => !o.echo).map(pcMaxOf)) ?? 0;
  const leadEnergyRatio = refPcMaxMed > 0 ? draftPcMaxMed / refPcMaxMed : 1;
  const refWindowOnsets = refLeadOnsetsAll.filter((o) => !o.echo && o.t >= refStart && o.t <= refStart + riffSec * tempoRatioEff);
  const refOccupancy = refGrid.ioiSec
    ? Math.min(1.5, refWindowOnsets.length / Math.max(1, (riffSec * tempoRatioEff) / refGrid.ioiSec)) : null;

  // Sequence-anchored alignment refinement: if a grid-anchored window (step =
  // one reference IOI from the reference's first onset, tempo from the IOI
  // ratio) matches the draft pitch sequence clearly better than the chroma
  // window, adopt it. Chroma stretch-alignment on a full-mix recording can
  // otherwise invent a tempo error that is not in the draft.
  let sequenceEval = evalSequence(draftLeadOnsets, leadRefFr, refStart, lead, tempoRatioEff, shift, 0, gridIoiSec, 96);
  let adoptedGridAlignment = false;
  // Rotation evidence: best grid alignment vs best bar-anchored alignment.
  let rotationInfo: { offsetSlots: number; bestMean: number; barMean: number; slotsPerBar: number } | null = null;
  if (refGrid.ioiSec && draftLeadOnsets.length >= 8 && score >= 0.3) {
    const tempoCands = [tempoRatioEff];
    if (ioiTempoRatio !== null && ioiTempoRatio >= 0.8 && ioiTempoRatio <= 1.25 &&
        Math.abs(ioiTempoRatio - tempoRatioEff) > 0.03) tempoCands.push(ioiTempoRatio);
    const slotsPerBarRaw = draftGrid.ioiSec ? bar / draftGrid.ioiSec : null;
    const slotsPerBar = slotsPerBarRaw !== null && Math.abs(slotsPerBarRaw - Math.round(slotsPerBarRaw)) < 0.12
      ? Math.round(slotsPerBarRaw) : null;
    type Cand = { refStart: number; tempo: number; mean: number; k: number };
    let bestCand: Cand | null = null;
    let bestBarCand: Cand | null = null;
    let bestBarIoiCand: Cand | null = null;
    for (const tempo of tempoCands) {
      for (let k = 0; ; k++) {
        const candStart = refAnchor + k * refGrid.ioiSec;
        if (candStart + riffSec * tempo > yr.length / SR + refGrid.ioiSec) break;
        if (k > 4000) break;
        const ev = evalSequence(draftLeadOnsets, leadRefFr, candStart, lead, tempo, shift, 0, gridIoiSec, 48);
        if (!bestCand || ev.mean > bestCand.mean) bestCand = { refStart: candStart, tempo, mean: ev.mean, k };
        if (slotsPerBar === null || k % slotsPerBar === 0) {
          if (!bestBarCand || ev.mean > bestBarCand.mean) {
            bestBarCand = { refStart: candStart, tempo, mean: ev.mean, k };
          }
          if (ioiTempoRatio !== null && Math.abs(tempo - ioiTempoRatio) < 0.03 &&
              (!bestBarIoiCand || ev.mean > bestBarIoiCand.mean)) {
            bestBarIoiCand = { refStart: candStart, tempo, mean: ev.mean, k };
          }
        }
      }
    }
    // Prefer the IOI-tempo bar-anchored candidate when it is competitive:
    // chroma stretch-alignment on a recording invents tempo errors, while the
    // onset-grid spacing is measured directly on both sides.
    if (bestBarIoiCand && bestBarCand && bestBarIoiCand.mean >= bestBarCand.mean - 0.02) {
      bestBarCand = bestBarIoiCand;
    }
    if (bestCand && bestBarCand && slotsPerBar !== null) {
      rotationInfo = {
        offsetSlots: bestCand.k % slotsPerBar,
        bestMean: bestCand.mean, barMean: bestBarCand.mean, slotsPerBar,
      };
    }
    // Prefer the bar-anchored window: it is the musical alignment (draft beat
    // 1 against a reference barline). Adopt it when it is competitive with the
    // chroma window, especially at the IOI-implied tempo.
    if (bestBarIoiCand && bestBarIoiCand.mean >= 0.5 &&
        bestBarIoiCand.mean >= sequenceEval.mean - 0.08) {
      bestBarCand = bestBarIoiCand;
    }
    const adopt = bestBarCand && bestBarCand.mean >= 0.5 &&
      (bestBarCand.mean > sequenceEval.mean + 0.005 ||
        (ioiTempoRatio !== null && Math.abs(bestBarCand.tempo - ioiTempoRatio) < 0.03 &&
          bestBarCand.mean >= sequenceEval.mean - 0.08));
    if (adopt && bestBarCand) {
      refStart = Math.round(bestBarCand.refStart * 1000) / 1000;
      tempoRatioEff = Math.round(bestBarCand.tempo * 1000) / 1000;
      adoptedGridAlignment = true;
      // Fine phase refinement: soft attacks in a recording peak late, so the
      // first-onset anchor can sit tens of ms after the true slot start.
      let bestFine = { delta: 0, mean: bestBarCand.mean };
      for (const delta of [-0.09, -0.06, -0.045, -0.03, -0.015, 0.015, 0.03]) {
        const ev = evalSequence(draftLeadOnsets, leadRefFr, refStart + delta, lead, tempoRatioEff, shift, 0, gridIoiSec, 64);
        if (ev.mean > bestFine.mean + 0.005) bestFine = { delta, mean: ev.mean };
      }
      refStart = Math.round((refStart + bestFine.delta) * 1000) / 1000;
      sequenceEval = evalSequence(draftLeadOnsets, leadRefFr, refStart, lead, tempoRatioEff, shift, 0, gridIoiSec, 96);
    } else if (bestCand && bestCand.mean >= 0.5 && bestCand.mean > sequenceEval.mean + 0.04 &&
        (slotsPerBar === null || bestCand.k % slotsPerBar === 0)) {
      refStart = Math.round(bestCand.refStart * 1000) / 1000;
      tempoRatioEff = Math.round(bestCand.tempo * 1000) / 1000;
      adoptedGridAlignment = true;
      sequenceEval = evalSequence(draftLeadOnsets, leadRefFr, refStart, lead, tempoRatioEff, shift, 0, gridIoiSec, 96);
    }
  }
  // Rotation diagnosis: does the sequence match if shifted by whole onsets?
  let rotatedMatchRate: number | null = null;
  let rotatedBy: number | null = null;
  if (sequenceEval.compared >= 8) {
    for (const lag of [-2, -1, 1, 2]) {
      const ev = evalSequence(draftLeadOnsets, leadRefFr, refStart, lead, tempoRatioEff, shift, lag, gridIoiSec, 96);
      if (rotatedMatchRate === null || ev.matchRate > rotatedMatchRate) {
        rotatedMatchRate = Math.round(ev.matchRate * 100) / 100;
        rotatedBy = lag;
      }
    }
  }

  // Grouping / phase gates.
  let phaseOffsetMs: number | null = null;
  let groupingMatch: boolean | null = null;
  if (draftGrid.grouping !== null && refGrid.grouping !== null) {
    groupingMatch = draftGrid.grouping === refGrid.grouping;
    // A near-perfect anchored sequence match overrides a grouping-profile
    // disagreement (profile grouping is the noisier signal).
    const groupingGateOk = sequenceEval.compared < 8 || sequenceEval.matchRate < 0.85;
    if (!groupingMatch && groupingGateOk && draftGrid.groupingConfidence >= 0.55 && refGrid.groupingConfidence >= 0.55) {
      fails.push("Gate 7 grouping");
      fixes.push("Grouping: draft accents fall in " + draftGrid.groupingLabel + ", but the reference is " +
        refGrid.groupingLabel + ". The note grouping (e.g. 3-against-4 crossing barlines) does not match the recording, even if bar harmony does.");
    } else if (groupingMatch && draftGrid.accentPhase !== null && refGrid.accentPhase !== null) {
      const g = draftGrid.grouping;
      let diff = ((draftGrid.accentPhase - refGrid.accentPhase) % g + g) % g;
      if (diff > g / 2) diff -= g;
      if (groupingGateOk) phaseOffsetMs = Math.round(diff * (draftGrid.ioiMs ?? gridIoiSec * 1000));
      if (diff !== 0 && phaseOffsetMs !== null && Math.abs(phaseOffsetMs) > 80) {
        fails.push("Gate 7 phase (grouping rotation)");
        fixes.push("Phase/grouping rotation: draft accent is on position " + (draftGrid.accentPhase + 1) +
          " of each " + g + "-note group, reference accent is on position " + (refGrid.accentPhase + 1) +
          " — the pattern is rotated by " + Math.abs(diff) + " onset" + (Math.abs(diff) === 1 ? "" : "s") +
          " (" + Math.abs(phaseOffsetMs) + " ms). Start the group on the same note as the recording (e.g. pedal-pedal-tap, not tap-pedal-pedal)." +
          (rotatedMatchRate !== null && rotatedBy !== null && rotatedMatchRate > sequenceEval.matchRate + 0.15
            ? " The pitch sequence matches much better rotated by " + rotatedBy + " onset(s) (" +
              Math.round(rotatedMatchRate * 100) + "% vs " + Math.round(sequenceEval.matchRate * 100) + "%), confirming the rotation."
            : ""));
      }
    }
  }
  // Rotation gate: the draft sequence only matches when aligned rotated by a
  // non-bar number of onsets against the reference's first onset/barlines.
  // That is a grouping rotation (e.g. tap-first instead of pedal-pedal-tap),
  // even when bar harmony and a rotated alignment look fine. Skipped for a
  // full-song reference where the excerpt may legitimately start mid-pattern.
  if (rotationInfo && rotationInfo.offsetSlots !== 0 &&
      rotationInfo.bestMean >= 0.55 && rotationInfo.bestMean > rotationInfo.barMean + 0.05 &&
      (options.referenceKind ?? "recording") !== "song" &&
      !fails.some((f) => f.includes("grouping rotation"))) {
    const g = draftGrid.grouping ?? refGrid.grouping;
    let diff = rotationInfo.offsetSlots;
    if (g && g >= 2) {
      diff = ((rotationInfo.offsetSlots % g) + g) % g;
      if (diff > g / 2) diff -= g;
    }
    if (phaseOffsetMs === null) phaseOffsetMs = Math.round(-diff * gridIoiSec * 1000);
    fails.push("Gate 7 phase (grouping rotation)");
    fixes.push("Phase/grouping rotation: the draft note sequence matches the reference only when rotated by " +
      rotationInfo.offsetSlots + " onset(s) against the reference barline/first onset (sequence score " +
      rotationInfo.bestMean.toFixed(2) + " rotated vs " + rotationInfo.barMean.toFixed(2) +
      " bar-anchored). The pattern starts on the wrong note of the group — start on the same note as the recording" +
      (g ? " (groups of " + g + ")" : "") + ", do not just shift the audio.");
  }
  // Half/double-speed grid: IOI ratio far off AND chroma tempo off the same way
  // (a pure subdivision change, e.g. extra strums, keeps chroma tempo at 1 and
  // is judged by attack density instead).
  if (ioiTempoRatio !== null && draftGrid.confidence >= 0.35 && refGrid.confidence >= 0.35 &&
      (ioiTempoRatio < 0.68 || ioiTempoRatio > 1.47) &&
      ((Math.sign(Math.log(ioiTempoRatio)) === Math.sign(Math.log(tempoRatioEff)) &&
        Math.abs(tempoRatioEff - 1) > TH.tempo_tol) || score < TH.align_min)) {
    fails.push("Gate 7 grid tempo");
    fixes.push("Grid tempo: draft notes are spaced " + draftGrid.ioiMs + " ms apart vs " + refGrid.ioiMs +
      " ms in the reference — the draft grid is at about " + ioiTempoRatio.toFixed(2) + "x speed (" +
      (ioiTempoRatio < 1 ? "half-speed/too slow" : "double-speed/too fast") +
      "). Re-grid the notes at the recording's spacing; bar harmony aligning at a stretched rate does not make the rhythm right.");
  }
  // Beat-1 phase vs song_data spec (only when a spec exists and a buffer was attempted).
  let beat1OffsetMs: number | null = null;
  const firstDraftOnset = draftLeadOnsets.find((o) => !o.echo)?.t ?? null;
  if (options.songData && firstDraftOnset !== null) {
    const expectedBeat1 = options.songData.intro_seconds ?? options.songData.intro_lead_sec ??
      (options.songData.intro_mode === "social_fast_1_5s" ? 1.5 : 3.0);
    beat1OffsetMs = Math.round((firstDraftOnset - expectedBeat1) * 1000);
    if (Math.abs(beat1OffsetMs) > 80 && Math.abs(beat1OffsetMs) <= 600 && lead > 0.6) {
      fails.push("Gate 7 phase (beat 1)");
      fixes.push("Phase: first note lands at " + firstDraftOnset.toFixed(3) + "s, " + Math.abs(beat1OffsetMs) +
        " ms " + (beat1OffsetMs > 0 ? "late" : "early") + " vs beat 1 at " + expectedBeat1.toFixed(3) +
        "s (limit 80 ms). The whole grid is phase-shifted against the tab/video; shift the audio, not the tempo.");
    }
  }
  // Note-sequence gate (anchored, lag 0 — rotation cannot align itself away).
  // Threshold calibrated on synthetic + real-recording cases: correct draft
  // vs full-mix recording ~62% (tap notes masked by pedal), note-order swap
  // ~53%, half-speed ~49%, grouping rotation ~25%.
  if (score >= 0.3 && sequenceEval.compared >= 8) {
    if (sequenceEval.matchRate < 0.58) {
      fails.push("Gate 7 note sequence");
      fixes.push("Note sequence: only " + sequenceEval.matches + "/" + sequenceEval.compared +
        " note attacks match the reference pitch at that grid position (" + Math.round(sequenceEval.matchRate * 100) +
        "%; worst: " + sequenceEval.mismatches.slice(0, 4).map((m) =>
          m.timeLabel + " expected " + (m.expected.join("/") || "?") + " actual " + (m.actual.join("/") || "?")).join("; ") +
        "). Notes are in the wrong order, rotated, or wrong notes sit inside otherwise-correct chords." +
        (rotatedMatchRate !== null && rotatedBy !== null && rotatedMatchRate > sequenceEval.matchRate + 0.15
          ? " Rotating by " + rotatedBy + " onset(s) matches " + Math.round(rotatedMatchRate * 100) + "% — likely a grouping rotation."
          : ""));
    } else if (sequenceEval.matchRate < 0.75) {
      warns.push("Note sequence is borderline (" + Math.round(sequenceEval.matchRate * 100) +
        "% of attacks match the reference pitch at that position); ear-check " +
        sequenceEval.mismatches.slice(0, 3).map((m) => m.timeLabel).join(", ") + ".");
    }
  }
  void adoptedGridAlignment;

  progress(options, "Scoring bars", 72);
  const D = rollChroma(CdFull, shift);
  const draftOnsets = detectOnsets(yd, SR, 256);
  const draftLeadTimes = draftLeadOnsets.filter((o) => !o.echo).map((o) => o.t);
  const refLeadTimes = refLeadOnsetsAll.filter((o) => !o.echo).map((o) => o.t);
  const countIn = (onsets: number[], a: number, b: number) => onsets.filter((o) => o >= a && o < b).length;
  // Bar-harmony threshold: against a recording/tutorial/full song the draft
  // arrangement (added bass/drums/pad) legitimately differs from the reference
  // mix, so bar chroma is a coarser check; grid/sequence gates carry the
  // note-level verdict. Against a synth reference the arrangement should match.
  const barMin = (options.referenceKind ?? "recording") === "synth" ? TH.bar_min : 0.6;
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
    const ok = s >= barMin;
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
    const draftAttacks = countIn(draftLeadTimes, t, t + bar);
    const refAttacks = countIn(refLeadTimes, r0, r0 + bar);
    const attackRatio = refAttacks > 0 ? Math.round((draftAttacks / refAttacks) * 100) / 100 : null;
    let note = "";
    if (!ok) {
      const names = "expected (reference) " + (expectedNotes.join("/") || "?") +
        ", actual (draft) " + (actualNotes.join("/") || "?");
      if (qSigned !== 0 && Math.max(...shifts) >= barMin) {
        note = "harmony matches the reference only when shifted " + (qSigned > 0 ? "+" : "") + qSigned +
          " semitones — wrong chord/notes (off by " + Math.abs(qSigned) + " semitone" + (Math.abs(qSigned) !== 1 ? "s" : "") +
          "); " + names + "; re-check this bar's frets against the tab";
      } else {
        note = "notes/chord in this bar do not match the reference; " + names + "; re-check frets and chord against the real song";
      }
    }
    const level: BarResult["level"] = !ok ? "red" : s < barMin + 0.05 ? "amber" : "green";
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

  // Repeated-attack density (Gate 0 spec): lead-band attacks per bar, delay
  // echoes excluded. In a full-mix reference many lead onsets are masked, so
  // a raw count ratio only gates when reference onset occupancy is decent or
  // the grid IOI ratio corroborates it; otherwise density is judged by IOI.
  const densityRatios = bars.map((x) => x.attackRatio).filter((r): r is number => r !== null);
  const attackDensityRatio = densityRatios.length >= 2 ? median(densityRatios) : null;
  if (attackDensityRatio !== null && (attackDensityRatio > 1.67 || attackDensityRatio < 0.6)) {
    const corroborated = leadEnergyRatio >= 0.12 && ((refOccupancy !== null && refOccupancy >= 0.45) ||
      (ioiTempoRatio !== null && (ioiTempoRatio < 0.75 || ioiTempoRatio > 1.33)));
    if (corroborated) {
      fails.push("Gate 3 attack density");
      fixes.push(
        "Attack density: draft has about " + attackDensityRatio.toFixed(1) + "x the attacks per bar of the reference (" +
        bars.map((x) => "bar " + x.bar + ": " + x.draftAttacks + " vs " + x.refAttacks).join(", ") +
        "). Check repeated strums/notes — the tab may be arpeggiating a held chord or missing repeated attacks.",
      );
    } else {
      warns.push("Attack counts read " + attackDensityRatio.toFixed(1) + "x the reference, but reference lead onsets are " +
        "under-detected in the mix (occupancy " + (refOccupancy === null ? "n/a" : Math.round(refOccupancy * 100) + "%") +
        ") and grid spacing matches (" + draftGrid.ioiMs + " ms vs " + refGrid.ioiMs + " ms), so density is judged by grid spacing, not raw counts.");
    }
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
  const tempoRatio = tempoRatioEff;
  // Onset-grid tempo (dominant IOI ratio). Not folded into [0.67,1.5]: a
  // half-speed grid must read 0.5, not be normalized away.
  let tempoOnset: number | null = ioiTempoRatio;
  if (tempoOnset === null) {
    const dTempo = onsetTempo(yd, lead);
    const rTempo = onsetTempo(yr, Math.max(refStart - 0.2, 0), refStart + (end - lead) + 0.2);
    if (dTempo.ioi && rTempo.ioi) tempoOnset = rTempo.ioi / dTempo.ioi;
  }
  const chromaOff = Math.abs(tempoRatio - 1) > TH.tempo_tol;
  const onsetOff = tempoOnset !== null && Math.abs(tempoOnset - 1) > TH.tempo_tol &&
    tempoOnset >= 0.67 && tempoOnset <= 1.5;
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
  // Tone vs reference on the music segment only (lead-in silence/count-in
  // would skew centroid/HF): brightness = centroid + above-3kHz energy delta.
  const draftSeg = yd.slice(Math.max(0, Math.floor(lead * SR)), Math.min(yd.length, Math.floor(end * SR)));
  const tmDraftSeg = draftSeg.length > SR ? toneMetrics(draftSeg, SR) : tm;
  const toneVsRefLocal = tmRef ? {
    centroidDeltaPct: tmRef.centroidHz > 0
      ? Math.round(((tmDraftSeg.centroidHz - tmRef.centroidHz) / tmRef.centroidHz) * 100) : null,
    hfDeltaDb: Math.round((tmDraftSeg.above3kDb - tmRef.above3kDb) * 10) / 10,
    draftCentroidHz: tmDraftSeg.centroidHz,
    refCentroidHz: tmRef.centroidHz,
  } : null;
  if (toneVsRefLocal && (toneVsRefLocal.hfDeltaDb < -12 ||
      (toneVsRefLocal.centroidDeltaPct !== null && toneVsRefLocal.centroidDeltaPct < -45))) {
    warns.push("Tone vs reference: draft is much darker than the reference (centroid " +
      toneVsRefLocal.draftCentroidHz + " Hz vs " + toneVsRefLocal.refCentroidHz + " Hz, above-3kHz " +
      toneVsRefLocal.hfDeltaDb + " dB). Brighten the guitar/presence or reduce low-pass filtering.");
  } else if (toneVsRefLocal && toneVsRefLocal.hfDeltaDb > 12) {
    warns.push("Tone vs reference: draft is much brighter/harsher than the reference above 3 kHz (+" +
      toneVsRefLocal.hfDeltaDb + " dB, centroid " + toneVsRefLocal.draftCentroidHz + " Hz vs " +
      toneVsRefLocal.refCentroidHz + " Hz).");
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

  /* ---- Extended Gate 0 checks ---- */
  progress(options, "Checking note order, bass, tuning", 94);
  const refMap = (draftT: number) => refStart + (draftT - lead) * tempoRatio;
  // Delay estimate fallback: when echoes land on grid notes there are no weak
  // echo onsets to vote with, but a dotted-eighth delay (3 IOIs) still shows
  // as a strong flux-autocorrelation lag. Reported as an estimate, not a gate.
  const delayEstimate = (fr: LeadFrames, t0: number, t1: number, ioiSec: number | null, voted: number | null) => {
    if (voted !== null) return voted;
    if (!ioiSec) return null;
    const ac = fluxAutocorr(fr, t0, t1);
    const lag = 3 * ioiSec;
    return ac.r(lag) >= 0.38 ? Math.round(lag * 1000) : null;
  };
  const draftDelayMs = delayEstimate(leadDraftFr, lead, end, draftGrid.ioiSec, draftEcho.delayMs);
  const refDelayMs = delayEstimate(leadRefFr, refMusicStart, refGridEnd, refGrid.ioiSec, refEcho.delayMs);
  const referenceKind: ReferenceKind = options.referenceKind ?? "recording";
  const extra: QaReport["extra"] = {
    subBarMean: null, subBarWorst: [], sourSegments: 0, onsetSegments: 0,
    bassAgreement: null, bassBars: [], tuningCents: null,
    intro: { beat1Sec: null, expectedSec: 3, countInHits: 0, status: "unknown" },
    gridPhaseMs: null, tabNotes: null,
    drums: { draftKick: 0, refKick: 0, draftHat: 0, refHat: 0, status: "unknown" },
    mastering: {},
    reference: {
      kind: referenceKind,
      note: referenceKind === "synth"
        ? "Synth reference: onset counts are exact; density judged on counts."
        : referenceKind === "song"
          ? "Full-song reference: lead may be masked in the mix; grouping/sequence use lead-band emphasis (not source separation), and density falls back to grid spacing when reference onsets are under-detected."
          : "Recording/tutorial reference: judged on its onset grid, grouping, phase and note sequence (lead-band emphasis, not source separation). Trim to the riff if possible; alignment searches from its first onset.",
    },
    grid: {
      draft: draftGrid, ref: refGrid, ioiTempoRatio, groupingMatch, phaseOffsetMs, beat1OffsetMs,
      alignment: rotationInfo ? {
        bestMean: Math.round(rotationInfo.bestMean * 1000) / 1000,
        barMean: Math.round(rotationInfo.barMean * 1000) / 1000,
        offsetSlots: rotationInfo.offsetSlots, slotsPerBar: rotationInfo.slotsPerBar,
        adoptedBarAnchored: adoptedGridAlignment,
      } : null,
      status: "draft " + draftGrid.ioiMs + " ms grid, " + draftGrid.groupingLabel +
        " · reference " + refGrid.ioiMs + " ms grid, " + refGrid.groupingLabel +
        (phaseOffsetMs !== null ? " · phase offset " + phaseOffsetMs + " ms" : "") +
        (beat1OffsetMs !== null ? " · beat-1 offset " + beat1OffsetMs + " ms" : ""),
    },
    sequence: {
      matchRate: sequenceEval.compared ? Math.round(sequenceEval.matchRate * 100) / 100 : null,
      meanScore: sequenceEval.compared ? Math.round(sequenceEval.mean * 1000) / 1000 : null,
      compared: sequenceEval.compared,
      matches: sequenceEval.matches,
      rotatedMatchRate, rotatedBy,
      mismatches: sequenceEval.mismatches,
      leadIsolated: options.leadIsolation !== false,
      status: sequenceEval.compared
        ? sequenceEval.matches + "/" + sequenceEval.compared + " attacks match reference pitch at that grid position (lead-band 300-5000 Hz, echoes excluded)"
        : "not enough lead onsets to judge note sequence",
    },
    echo: {
      draftDelayMs, refDelayMs,
      draftEchoOnsets: draftEcho.echoCount, refEchoOnsets: refEcho.echoCount,
      status: "delay draft " + (draftDelayMs === null ? "none detected" : draftDelayMs + " ms") +
        " (" + draftEcho.echoCount + " echo onsets excluded), reference " +
        (refDelayMs === null ? "none detected" : refDelayMs + " ms") +
        " (" + refEcho.echoCount + " excluded)",
    },
    toneVsRef: {
      brightness: !toneVsRefLocal ? "unknown"
        : (toneVsRefLocal.centroidDeltaPct !== null && toneVsRefLocal.centroidDeltaPct < -20) || toneVsRefLocal.hfDeltaDb < -6
          ? "darker than reference"
          : (toneVsRefLocal.centroidDeltaPct !== null && toneVsRefLocal.centroidDeltaPct > 20) || toneVsRefLocal.hfDeltaDb > 6
            ? "brighter than reference" : "similar brightness to reference",
      centroidDeltaPct: toneVsRefLocal?.centroidDeltaPct ?? null,
      hfDeltaDb: toneVsRefLocal?.hfDeltaDb ?? null,
      draftCentroidHz: toneVsRefLocal?.draftCentroidHz ?? null,
      refCentroidHz: toneVsRefLocal?.refCentroidHz ?? null,
      draftDelayMs, refDelayMs,
    },
    articulation: null,
  };

  // 1) Within-bar note order: eighth-note slot chroma sequence, draft vs reference.
  //    Bar-mean chroma passes even if chords/notes are permuted inside the bar.
  {
    const slotsPerBar = Math.max(2, Math.min(16, (timing?.beatsPerBar ?? 4) * 2));
    const slotSec = bar / slotsPerBar;
    const scores: { bar: number; slot: number; score: number }[] = [];
    for (const b of bars) {
      for (let sIdx = 0; sIdx < slotsPerBar; sIdx++) {
        const t0 = b.start + sIdx * slotSec;
        if (t0 + slotSec > end + 0.05) continue;
        const dv = pcProfile(D, t0, t0 + slotSec);
        const rv = pcProfile(Cr, refMap(t0), refMap(t0 + slotSec));
        scores.push({ bar: b.bar, slot: sIdx + 1, score: cosine(dv, rv) });
      }
    }
    if (scores.length >= 4) {
      const mean = scores.reduce((a, x) => a + x.score, 0) / scores.length;
      extra.subBarMean = Math.round(mean * 1000) / 1000;
      extra.subBarWorst = scores.slice().sort((a, b) => a.score - b.score).slice(0, 4)
        .map((x) => ({ bar: x.bar, slot: x.slot, score: Math.round(x.score * 1000) / 1000 }));
      const lowFrac = scores.filter((x) => x.score < 0.55).length / scores.length;
      if (mean < 0.68 || lowFrac > 0.3) {
        fails.push("Gate 5 note order");
        fixes.push("Note order within bars: eighth-note slot match is only " + mean.toFixed(2) +
          " (worst: " + extra.subBarWorst.map((x) => "bar " + x.bar + " slot " + x.slot + " " + x.score.toFixed(2)).join(", ") +
          "). Notes/chords may be in the wrong order or on the wrong beat inside the bar even where bar harmony matches.");
      } else if (mean < 0.78) {
        warns.push("Within-bar note order is borderline (slot match " + mean.toFixed(2) + "); ear-check worst slots: " +
          extra.subBarWorst.map((x) => "bar " + x.bar + " slot " + x.slot).join(", ") + ".");
      }
    }
  }

  // 2) Sour / wrong-note-in-chord: per-onset lead pitch-class sets, draft vs
  //    reference. Delay echoes of an earlier draft note are excused (intended
  //    effect), as are echo onsets themselves.
  {
    const musicOnsets = draftLeadOnsets.filter((o) => !o.echo);
    let sour = 0;
    const examples: string[] = [];
    let checked = 0;
    for (const onset of musicOnsets) {
      const o = onset.t;
      const ro = refMap(o);
      const dv = normVec(rollVec(onset.pc, shift));
      const rv = normVec(leadProfileAt(leadRefFr, ro, Math.min(0.2, Math.max(0.09, gridIoiSec * 0.85))));
      let dmx = 0, rmx = 0;
      for (let c = 0; c < 12; c++) { dmx = Math.max(dmx, dv[c]); rmx = Math.max(rmx, rv[c]); }
      if (dmx <= 0 || rmx <= 0 || leadEnergyRatio < 0.12) continue;
      checked++;
      // Pitch classes explainable as a delay echo of an earlier draft note.
      const echoPcs = new Set<number>();
      if (draftDelayMs !== null) {
        const srcT = o - draftDelayMs / 1000;
        const src = draftLeadOnsets.find((s) => Math.abs(s.t - srcT) <= 0.06);
        if (src) {
          const sv = normVec(rollVec(src.pc, shift));
          for (let c = 0; c < 12; c++) if (sv[c] > 0.55) echoPcs.add(c);
        }
      }
      const extraPcs: string[] = [];
      for (let c = 0; c < 12; c++) {
        // Strong in draft, essentially absent in reference at the same musical moment.
        if (dv[c] > 0.72 && rv[c] < 0.34 && !echoPcs.has(c)) extraPcs.push(PC_NAMES[c]);
      }
      if (extraPcs.length) {
        sour++;
        if (examples.length < 4) {
          examples.push(fmtTime(o) + " extra " + extraPcs.join("/") +
            " (expected " + (dominantPcs(rv).join("/") || "?") + ", actual " + (dominantPcs(dv).join("/") || "?") + ")");
        }
      }
    }
    extra.sourSegments = sour;
    extra.onsetSegments = checked;
    if (checked >= 6 && sour / checked > 0.35 && sour >= 3) {
      fails.push("Gate 5 sour notes");
      fixes.push("Sour/wrong notes: " + sour + " of " + checked + " note attacks contain a strong pitch class absent from the reference at that moment (" +
        examples.join("; ") + "). Check frets/sample tuning for those notes.");
    } else if (sour >= 2 && checked >= 6 && sour / checked > 0.18) {
      warns.push("Possible sour notes at " + examples.join("; ") + " (" + sour + "/" + checked + " attacks). Ear-check those moments.");
    }
  }

  // 3) Bass root per bar (35-220 Hz dominant pitch class).
  {
    const dRanges = bars.map((b) => [b.start, Math.min(b.end, end)] as [number, number]);
    const rRanges = bars.map((b) => [refMap(b.start), refMap(Math.min(b.end, end))] as [number, number]);
    const dBass = bassProfiles(yd, dRanges);
    const rBass = bassProfiles(yr, rRanges);
    let matches = 0, total = 0;
    bars.forEach((b, i) => {
      const dp = dBass[i], rp = rBass[i];
      if (!dp || !rp) return;
      // Draft chroma D is rolled by `shift`; bass profile is raw, so compare
      // reference pc against draft pc corrected by the same key shift.
      const expectedPc = argmax12(rp);
      const actualPc = ((argmax12(dp) + shift) % 12 + 12) % 12;
      const match = expectedPc === actualPc;
      total++;
      if (match) matches++;
      extra.bassBars.push({ bar: b.bar, expected: PC_NAMES[expectedPc], actual: PC_NAMES[actualPc], match });
    });
    if (total >= 2) {
      extra.bassAgreement = Math.round((matches / total) * 100) / 100;
      // Pedal-dominated reference: if the reference bass register sits on the
      // same 1-2 pitch classes every bar (pedal tone, not chord roots), the
      // bass-root comparison is measuring the pedal. Report, don't gate.
      const distinctExpected = new Set(extra.bassBars.map((x) => x.expected)).size;
      const pedalDominated = total >= 4 && distinctExpected <= 2;
      if (pedalDominated && matches / total < 0.5) {
        warns.push("Bass register in the reference is pedal-dominated (" +
          [...new Set(extra.bassBars.map((x) => x.expected))].join("/") +
          " every bar), so bass-root agreement (" + Math.round((matches / total) * 100) +
          "%) is reported but not gated. Ear-check the draft bass against the pedal.");
      } else if (total >= 3 && matches / total < 0.5) {
        fails.push("Gate 5 bass root");
        fixes.push("Bass root: draft bass note disagrees with the reference in " + (total - matches) + " of " + total + " bars (" +
          extra.bassBars.filter((x) => !x.match).map((x) => "bar " + x.bar + " expected " + x.expected + " actual " + x.actual).join(", ") +
          "). Check bass line / lowest chord tone per bar.");
      } else if (matches < total) {
        warns.push("Bass root differs in " + extra.bassBars.filter((x) => !x.match).map((x) => "bar " + x.bar + " (expected " + x.expected + ", actual " + x.actual + ")").join(", ") + ".");
      }
    }
  }

  // 4) Tuning deviation (cents) draft vs reference.
  {
    const dCents = tuningCents(yd, lead, end);
    const rCents = tuningCents(yr, refStart, refMap(end));
    if (dCents !== null) {
      const rel = rCents !== null ? Math.round((dCents - rCents) * 10) / 10 : dCents;
      // Wrap to [-50,50]: +48 cents vs reference is -52 the other way, still sour either way.
      extra.tuningCents = rel;
      if (Math.abs(rel) > 32) {
        fails.push("Gate 5 tuning");
        fixes.push("Tuning: draft sits about " + Math.abs(rel).toFixed(0) + " cents " + (rel > 0 ? "sharp" : "flat") +
          " of the reference concert pitch. Check sample-bank tuning / pitch-shift settings (a half-semitone error reads as sour everywhere).");
      } else if (Math.abs(rel) > 18) {
        warns.push("Tuning is about " + Math.abs(rel).toFixed(0) + " cents " + (rel > 0 ? "sharp" : "flat") + " of the reference; ear-check sustained notes.");
      }
    }
  }

  // 5) Intro buffer / beat 1 / count-in + grid phase (half-beat phase errors).
  {
    const expected = options.songData?.intro_seconds ?? options.songData?.intro_lead_sec ??
      (options.songData?.intro_mode === "social_fast_1_5s" ? 1.5 : 3.0);
    extra.intro.expectedSec = expected;
    const firstNote = timing?.noteTimes.length ? timing.noteTimes[0] : null;
    const beat1 = firstNote !== null && Math.abs(firstNote - expected) < 0.6 ? firstNote : lead;
    extra.intro.beat1Sec = Math.round(beat1 * 1000) / 1000;
    const countHits = draftOnsets.filter((o) => o > 0.05 && o < beat1 - 0.18).length;
    extra.intro.countInHits = countHits;
    const devMs = Math.round((beat1 - expected) * 1000);
    if (Math.abs(devMs) <= 90) extra.intro.status = "beat 1 at " + beat1.toFixed(3) + "s (spec " + expected.toFixed(3) + "s)";
    else if (beat1 < 0.6) {
      extra.intro.status = "no intro buffer (music starts at " + beat1.toFixed(2) + "s)";
      warns.push("Intro buffer: music starts at " + beat1.toFixed(2) + "s, not the spec beat 1 at " + expected.toFixed(3) +
        "s. Fine for a raw audio draft; the rendered video needs the get-ready buffer + count-in/swell.");
    } else {
      extra.intro.status = "beat 1 off spec by " + devMs + " ms";
      if (Math.abs(devMs) > 220) {
        fails.push("Gate 5 intro timing");
        fixes.push("Intro timing: beat 1 lands at " + beat1.toFixed(3) + "s instead of " + expected.toFixed(3) +
          "s (" + devMs + " ms). Tab/video sync will be off by that much; fix the lead-in pad.");
      } else {
        warns.push("Beat 1 at " + beat1.toFixed(3) + "s vs spec " + expected.toFixed(3) + "s (" + devMs + " ms).");
      }
    }
    if (options.songData?.drums && beat1 > 1.2 && countHits === 0 && !options.songData?.ambient) {
      warns.push("Count-in: no stick/rimshot hits detected in the intro buffer, but song_data says drums. Spec: 4-beat count-in (or ambient swell for drumless songs).");
    }
    if (timing?.bpm) {
      const beatSec = 60 / timing.bpm;
      const phases = draftOnsets.filter((o) => o >= beat1 - 0.05 && o <= end)
        .map((o) => {
          let p = ((o - beat1) % beatSec + beatSec) % beatSec;
          if (p > beatSec / 2) p -= beatSec;
          return p * 1000;
        });
      // Only meaningful if most onsets cluster on a grid position (not syncopated throughout).
      if (phases.length >= 6) {
        const med = median(phases) ?? 0;
        const clustered = phases.filter((p) => Math.abs(p - med) < 70).length / phases.length;
        extra.gridPhaseMs = Math.round(med);
        if (clustered > 0.55 && Math.abs(med) > 110 && Math.abs(med) < beatSec * 500 - 40) {
          fails.push("Gate 5 grid phase");
          fixes.push("Grid phase: attacks sit a consistent " + Math.round(Math.abs(med)) + " ms " + (med > 0 ? "after" : "before") +
            " the beat grid (beat 1 = " + beat1.toFixed(3) + "s at " + timing.bpm + " BPM) — classic half-beat/phase offset. Shift the audio or the grid, not the tempo.");
        }
      }
    }
  }

  // 6) Tab-note audit from song_data: pitch per note, missing/extra attacks,
  //    string/fret/tuning consistency, fingering ergonomics, articulations.
  if (options.songData?.notes?.length) {
    const notes = options.songData.notes.filter((n) => typeof n.time === "number");
    const open = tuningOpenMidis(options.songData.tuning);
    const capo = options.songData.capo ?? 0;
    const wrong: string[] = [];
    let pitchChecked = 0, pitchOk = 0;
    const dataIssues: string[] = [];
    for (const n of notes) {
      const t = n.time as number;
      let expectedMidi = typeof n.midi === "number" ? n.midi : n.pitch ? parsePitchName(n.pitch) : null;
      if (typeof n.string === "number" && typeof n.fret === "number") {
        // string numbering: 1 = high e in tab convention; accept 0-5 low->high too via range check.
        const s = n.string;
        const idx = s >= 1 && s <= 6 ? 6 - s : s >= 0 && s <= 5 ? s : -1;
        if (idx >= 0 && open[idx] !== undefined) {
          const fromFret = open[idx] + capo + n.fret;
          if (expectedMidi !== null && Math.abs(fromFret - expectedMidi) > 0) {
            dataIssues.push(fmtTime(t) + " string " + s + " fret " + n.fret + " = MIDI " + fromFret + " but note says " + expectedMidi);
          }
          if (expectedMidi === null) expectedMidi = fromFret;
        }
        if (n.fret < 0 || n.fret > 24) dataIssues.push(fmtTime(t) + " fret " + n.fret + " outside 0-24");
      }
      if (expectedMidi !== null && t >= lead - 0.2 && t <= end + 0.2) {
        pitchChecked++;
        const prof = normVec(pcProfile(D, t + 0.03, t + 0.3));
        const pc = ((expectedMidi % 12) + 12) % 12;
        if (prof[pc] > 0.45) pitchOk++;
        else if (wrong.length < 6) {
          wrong.push(fmtTime(t) + " expected " + PC_NAMES[pc] + ", loudest " + PC_NAMES[argmax12(prof)]);
        }
      }
    }
    // Missing / extra attacks vs note groups (simultaneous notes = one attack).
    const groups: number[] = [];
    for (const n of notes.slice().sort((a, b) => (a.time as number) - (b.time as number))) {
      const t = n.time as number;
      if (!groups.length || t - groups[groups.length - 1] > 0.06) groups.push(t);
    }
    const musicOnsets = draftOnsets.filter((o) => o >= lead - 0.15 && o <= end + 0.15);
    const signed: number[] = [];
    let missing = 0;
    for (const g of groups) {
      let best: number | null = null;
      for (const o of musicOnsets) if (best === null || Math.abs(o - g) < Math.abs(best - g)) best = o;
      if (best === null || Math.abs(best - g) > 0.14) missing++;
      else signed.push((best - g) * 1000);
    }
    let extraAttacks = 0;
    for (const o of musicOnsets) {
      if (!groups.some((g) => Math.abs(g - o) <= 0.14)) extraAttacks++;
    }
    const missingFrac = groups.length ? missing / groups.length : null;
    const extraFrac = musicOnsets.length ? extraAttacks / musicOnsets.length : null;
    extra.tabNotes = {
      checked: pitchChecked,
      pitchMatchFrac: pitchChecked ? Math.round((pitchOk / pitchChecked) * 100) / 100 : null,
      missingFrac: missingFrac === null ? null : Math.round(missingFrac * 100) / 100,
      extraFrac: extraFrac === null ? null : Math.round(extraFrac * 100) / 100,
      signedMedianMs: signed.length ? Math.round(median(signed) ?? 0) : null,
      wrong,
    };
    if (pitchChecked >= 4 && pitchOk / pitchChecked < 0.7) {
      fails.push("Gate 5 tab notes");
      fixes.push("Tab notes: only " + pitchOk + "/" + pitchChecked + " song_data notes match the pitch actually sounding (" +
        wrong.join("; ") + "). Audio and tab disagree — fix whichever is wrong before rendering.");
    } else if (wrong.length && pitchChecked >= 4) {
      warns.push("Some tab notes don't match the audio: " + wrong.join("; ") + ".");
    }
    if (missingFrac !== null && groups.length >= 6 && missingFrac > 0.25) {
      fails.push("Gate 5 missing notes");
      fixes.push("Missing notes: " + missing + " of " + groups.length + " tab attacks have no audio onset within 140 ms. Notes may be dropped, muted, or too quiet.");
    }
    if (extraFrac !== null && musicOnsets.length >= 6 && extraFrac > 0.4) {
      fails.push("Gate 5 extra notes");
      fixes.push("Extra notes: " + extraAttacks + " of " + musicOnsets.length + " audio attacks have no tab note within 140 ms — arpeggiated chords, doubled strums, or tab missing notes.");
    }
    if (dataIssues.length) {
      warns.push("song_data consistency: " + dataIssues.slice(0, 4).join("; ") + (dataIssues.length > 4 ? " (+" + (dataIssues.length - 4) + " more)" : "") + ".");
    }
    // Fingering ergonomics (master script §10 pre-flight, data-only).
    const fingerIssues: string[] = [];
    const byTime = new Map<number, SongNote[]>();
    for (const n of notes) {
      const key = Math.round((n.time as number) * 20) / 20;
      if (!byTime.has(key)) byTime.set(key, []);
      byTime.get(key)!.push(n);
    }
    for (const [t, group] of byTime) {
      const fretted = group.filter((n) => typeof n.fret === "number" && n.fret > 0);
      if (fretted.length < 2) continue;
      const frets = fretted.map((n) => n.fret as number);
      const span = Math.max(...frets) - Math.min(...frets);
      if (span > 5) fingerIssues.push(fmtTime(t) + " chord span " + span + " frets (impossible stretch)");
      const seen = new Map<number, number>();
      for (const n of fretted) {
        if (typeof n.finger !== "number") continue;
        const prev = seen.get(n.finger);
        if (prev !== undefined && prev !== n.fret) {
          fingerIssues.push(fmtTime(t) + " finger " + n.finger + " on frets " + prev + " and " + n.fret + " at once");
        }
        seen.set(n.finger, n.fret as number);
      }
      const sorted = fretted.filter((n) => typeof n.finger === "number").sort((a, b) => (a.fret as number) - (b.fret as number));
      for (let i = 1; i < sorted.length; i++) {
        if ((sorted[i].finger as number) < (sorted[i - 1].finger as number)) {
          fingerIssues.push(fmtTime(t) + " finger-order inversion (higher finger on lower fret)");
          break;
        }
      }
    }
    if (fingerIssues.length) {
      fails.push("Gate 5 fingering");
      fixes.push("Fingering ergonomics (song_data): " + fingerIssues.slice(0, 4).join("; ") + ". Fix finger values before rendering the hand diagram.");
    }
    // Articulations: slide/bend should move pitch; vibrato should oscillate it.
    const artic = notes.filter((n) => {
      const tech = String(n.technique || n.articulation || "").toLowerCase();
      return n.slide || n.bend || n.vibrato || /slide|bend|vibrato/.test(tech);
    });
    if (artic.length) {
      let moved = 0;
      for (const n of artic) {
        const t = n.time as number;
        const dur = Math.max(0.25, Math.min(1.2, n.duration ?? 0.6));
        const early = normVec(pcProfile(D, t + 0.02, t + dur * 0.35));
        const late = normVec(pcProfile(D, t + dur * 0.65, t + dur));
        if (argmax12(early) !== argmax12(late) || cosine(early, late) < 0.75) moved++;
      }
      if (moved / artic.length < 0.5) {
        warns.push("Articulations: only " + moved + "/" + artic.length + " slide/bend/vibrato notes show pitch movement in the audio. Check glide/vibrato rendering.");
      }
    }
  }

  // 6b) Articulation presence vs song_data (report-first; only warns when
  //     glide-type articulations are claimed but nothing glides/legatos).
  if (options.songData?.notes?.length) {
    const expected: Record<string, number> = {};
    for (const n of options.songData.notes) {
      const tech = String(n.technique || n.articulation || "").toLowerCase();
      const kinds: [string, boolean][] = [
        ["tap", !!n.tap || /tap/.test(tech)],
        ["slide", !!n.slide || /slide/.test(tech)],
        ["hammer", !!n.hammer || /hammer/.test(tech)],
        ["pull", !!n.pull || /pull/.test(tech)],
        ["bend", !!n.bend || /bend/.test(tech)],
        ["vibrato", !!n.vibrato || /vibrato/.test(tech)],
      ];
      for (const [kind, on] of kinds) if (on) expected[kind] = (expected[kind] ?? 0) + 1;
    }
    if (Object.keys(expected).length) {
      const onsets = draftLeadOnsets.filter((o) => !o.echo);
      let glides = 0;
      for (let i = 1; i < onsets.length; i++) {
        // Pitch change with a weak attack = hammer/pull/slide/tap legato.
        if (Math.abs(onsets[i].midi - onsets[i - 1].midi) >= 2 && onsets[i].strength < 0.55) glides++;
      }
      const legatoFrac = onsets.length
        ? Math.round((onsets.filter((o) => o.strength < 0.55).length / onsets.length) * 100) / 100 : null;
      const glideExpected = (expected.slide ?? 0) + (expected.hammer ?? 0) + (expected.pull ?? 0) + (expected.bend ?? 0);
      extra.articulation = {
        expected, detectedGlides: glides, legatoFrac,
        status: "song_data articulations " +
          Object.entries(expected).map(([k, v]) => k + " x" + v).join(", ") +
          "; detected " + glides + " legato/glide pitch changes, legato attack fraction " +
          (legatoFrac === null ? "n/a" : legatoFrac),
      };
      if (glideExpected >= 4 && glides === 0 && (legatoFrac === null || legatoFrac < 0.05)) {
        warns.push("Articulations: song_data claims " + glideExpected +
          " slide/hammer/pull/bend notes but no legato/glide pitch changes were detected — every note sounds picked. Check articulation rendering.");
      }
    }
  }

  // 7) Drums presence/groove vs reference (spec: drums or metronome unless ambient).
  {
    const d = bandOnsetCounts(yd, lead, end);
    const r = bandOnsetCounts(yr, refStart, refMap(end));
    extra.drums = { draftKick: d.kick, refKick: r.kick, draftHat: d.hat, refHat: r.hat, status: "compared" };
    const refDrums = r.kick + r.hat;
    const draftDrums = d.kick + d.hat;
    const dur = Math.max(1, end - lead);
    if (options.songData?.ambient) extra.drums.status = "ambient/drumless (skipped)";
    else if (refDrums / dur > 1.2 && draftDrums < refDrums * 0.35) {
      fails.push("Gate 5 drums missing");
      fixes.push("Drums: reference has clear kick/hat activity (" + r.kick + " kick-band, " + r.hat + " hat-band hits) but the draft has almost none (" +
        d.kick + "/" + d.hat + "). Spec requires drums or metronome on every non-ambient video.");
      extra.drums.status = "missing vs reference";
    } else if (refDrums / dur > 1.2 && draftDrums < refDrums * 0.6) {
      warns.push("Drums sound sparse vs the reference (kick/hat hits " + d.kick + "/" + d.hat + " vs " + r.kick + "/" + r.hat + ").");
      extra.drums.status = "sparse vs reference";
    } else extra.drums.status = refDrums / dur <= 1.2 ? "reference has little drum activity" : "present";
  }

  // 8) Mastering / format / health (spec §7/§10: -11.5 LUFS, TP <= -1, 44.1 kHz stereo).
  {
    const durSec = ydNative.length / draftSr;
    const riffSec = Math.max(0, end - lead);
    let dc = 0, sq = 0, peak = 0;
    for (let i = 0; i < ydNative.length; i++) {
      dc += ydNative[i];
      sq += ydNative[i] * ydNative[i];
      peak = Math.max(peak, Math.abs(ydNative[i]));
    }
    dc = ydNative.length ? dc / ydNative.length : 0;
    const rmsAll = ydNative.length ? Math.sqrt(sq / ydNative.length) : 0;
    const crestDb = rmsAll > 0 && peak > 0 ? Math.round(20 * Math.log10(peak / rmsAll) * 10) / 10 : null;
    // Abrupt truncation: still loud in the last 80 ms of the file.
    const tailN = Math.min(ydNative.length, Math.round(draftSr * 0.08));
    let tailSq = 0;
    for (let i = ydNative.length - tailN; i < ydNative.length; i++) tailSq += ydNative[i] * ydNative[i];
    const tailRms = tailN ? Math.sqrt(tailSq / tailN) : 0;
    const tailDbRel = rmsAll > 0 && tailRms > 0 ? Math.round(20 * Math.log10(tailRms / rmsAll) * 10) / 10 : null;
    const tailAfterMusic = Math.round((durSec - end) * 100) / 100;
    // Clicks/discontinuities: sample-to-sample jumps far beyond musical slew.
    let clicks = 0;
    for (let i = 1; i < ydNative.length; i++) {
      if (Math.abs(ydNative[i] - ydNative[i - 1]) > 0.55) clicks++;
    }
    // Stereo (only when caller preserved channels; mono mix hides phase problems).
    let stereo: Record<string, string | number | null> = { channels: options.draftMeta?.channels ?? (options.draftChannels?.length ?? null) };
    if (options.draftChannels && options.draftChannels.length >= 2) {
      const [L, R] = options.draftChannels;
      const n = Math.min(L.length, R.length);
      let ll = 0, rr2 = 0, lr = 0, mid = 0, side = 0;
      for (let i = 0; i < n; i++) {
        ll += L[i] * L[i]; rr2 += R[i] * R[i]; lr += L[i] * R[i];
        const m = (L[i] + R[i]) / 2, s = (L[i] - R[i]) / 2;
        mid += m * m; side += s * s;
      }
      const corr = ll > 0 && rr2 > 0 ? Math.round((lr / Math.sqrt(ll * rr2)) * 1000) / 1000 : null;
      const widthDb = mid > 0 ? Math.round(10 * Math.log10(side / mid + 1e-12) * 10) / 10 : null;
      const balanceDb = ll > 0 && rr2 > 0 ? Math.round(10 * Math.log10(ll / rr2) * 10) / 10 : null;
      stereo = { channels: 2, correlation: corr, widthSideMidDb: widthDb, balanceDb };
      if (ll === 0 || rr2 === 0) {
        fails.push("Gate 6 stereo silent channel");
        fixes.push("Stereo: one channel is silent. Export true stereo (spec: 44.1 kHz stereo).");
      } else if (corr !== null && corr < 0) {
        fails.push("Gate 6 stereo phase");
        fixes.push("Stereo phase: L/R correlation is " + corr + " (out of phase) — the mix will collapse/cancel in mono. Check channel polarity.");
      } else if (balanceDb !== null && Math.abs(balanceDb) > 6) {
        warns.push("Stereo balance is off by " + Math.abs(balanceDb) + " dB (" + (balanceDb > 0 ? "left" : "right") + " heavy).");
      }
      if (widthDb !== null && widthDb < -28) warns.push("Stereo is effectively mono (side/mid " + widthDb + " dB). Spec expects a stereo mix.");
    }
    const meta = options.draftMeta;
    const bitrateKbps = meta?.fileSizeBytes && durSec > 0 ? Math.round((meta.fileSizeBytes * 8) / durSec / 1000) : null;
    const ext = meta?.fileName ? (meta.fileName.split(".").pop() || "").toLowerCase() : null;
    extra.mastering = {
      durationSec: Math.round(durSec * 100) / 100,
      riffSec: Math.round(riffSec * 100) / 100,
      sampleRate: draftSr,
      lufs: tm.approxLufs,
      truePeakDb: tm.peakDbfs,
      crestDb,
      dcOffset: Math.round(dc * 10000) / 10000,
      tailAfterMusicSec: tailAfterMusic,
      tailLevelDbRel: tailDbRel,
      clicks,
      bitrateKbps,
      format: ext,
      ...stereo,
    };
    if (tm.approxLufs !== null && (tm.approxLufs < -13 || tm.approxLufs > -10)) {
      warns.push("Mastering loudness " + tm.approxLufs + " LUFS vs spec -11.5 to -12.0 (target -11.5). Re-master before final render if this is the delivery mix.");
    }
    if (tm.peakDbfs !== null && tm.peakDbfs > -0.3) {
      fails.push("Gate 6 true peak");
      fixes.push("True peak " + tm.peakDbfs + " dBFS exceeds the spec ceiling -1.0 dBFS and will clip on encode. Lower the limiter ceiling.");
    } else if (tm.peakDbfs !== null && tm.peakDbfs > -1.0) {
      warns.push("True peak " + tm.peakDbfs + " dBFS is above the spec ceiling -1.0 dBFS.");
    }
    if (draftSr !== 44100) warns.push("Sample rate is " + draftSr + " Hz; spec delivery is 44.1 kHz stereo.");
    if (crestDb !== null && crestDb < 5) warns.push("Crest factor only " + crestDb + " dB — mix sounds over-compressed/limited; dynamics may be squashed.");
    if (Math.abs(dc) > 0.01) {
      fails.push("Gate 6 DC offset");
      fixes.push("DC offset " + dc.toFixed(4) + " shifts the waveform off center and wastes headroom. High-pass / DC-block the master.");
    } else if (Math.abs(dc) > 0.003) warns.push("DC offset " + dc.toFixed(4) + " is measurable; consider a DC blocker.");
    if (tailDbRel !== null && tailDbRel > -6 && tailAfterMusic < 0.35) {
      fails.push("Gate 6 truncation");
      fixes.push("Ring-out truncated: audio is still loud (" + tailDbRel + " dB rel. overall RMS) in the last 80 ms and the file ends " +
        tailAfterMusic + "s after the music. Let the last chord/reverb tail ring out or fade it.");
    }
    if (clicks > 0) warns.push(clicks + " sample discontinuity click(s) detected (jump > 0.55). Check edits/loop points.");
    if (riffSec > 0 && (riffSec < 10 || riffSec > 26)) {
      warns.push("Riff length " + riffSec.toFixed(1) + "s is outside the 15-22s sweet spot (plus intro buffer).");
    }
    if (ext && ["mp3", "m4a", "aac"].includes(ext) && bitrateKbps !== null && bitrateKbps < 160) {
      warns.push("Draft is " + ext.toUpperCase() + " at ~" + bitrateKbps + " kbps; lossy artifacts can dull pick attack. QA a WAV/192 kbps+ render for the final gate.");
    }
    // Band profile vs reference (mud / masking / presence).
    const dBands = bandEnergiesDb(yd.slice(Math.floor(lead * SR), Math.floor(end * SR)), SR);
    const rBands = bandEnergiesDb(refSeg, SR);
    extra.mastering.bandMudDb = dBands.mud;
    extra.mastering.bandPresenceDb = dBands.presence;
    if (dBands.mud > rBands.mud + 7) warns.push("Low-mid mud: 100-300 Hz energy is " + (dBands.mud - rBands.mud).toFixed(1) + " dB above the reference; guitar may mask bass/kick.");
    if (dBands.presence < rBands.presence - 9) warns.push("Presence dip: 2-5 kHz energy is " + (rBands.presence - dBands.presence).toFixed(1) + " dB below the reference; pick attack/clarity may be buried.");
    if (dBands.sub > rBands.sub + 9) warns.push("Sub energy (20-100 Hz) is " + (dBands.sub - rBands.sub).toFixed(1) + " dB above the reference; check rumble/DC/high-pass.");
  }
  const g5Fail = fails.some((f) => f.startsWith("Gate 5"));
  const g6Fail = fails.some((f) => f.startsWith("Gate 6"));
  const g7Fail = fails.some((f) => f.startsWith("Gate 7"));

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
        ? bad.length + " bar" + (bad.length === 1 ? "" : "s") + " fell below the " + barMin + " similarity threshold."
        : "Every checked bar matches the reference harmony.",
      metrics: {
        "Bars checked": bars.length,
        "Mean similarity": barMean === null ? null : Math.round(barMean * 1000) / 1000,
        "Failing bars": bad.length ? bad.map((x) => x.bar).join(", ") : "none",
        Threshold: barMin,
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
        "Grid spacing draft/ref (ms)": (draftGrid.ioiMs ?? "?") + " / " + (refGrid.ioiMs ?? "?"),
        "Ref lead-onset occupancy": refOccupancy === null ? null : Math.round(refOccupancy * 100) + "%",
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
        "Brightness vs ref": extra.toneVsRef.brightness +
          (extra.toneVsRef.centroidDeltaPct !== null ? " (centroid " + (extra.toneVsRef.centroidDeltaPct > 0 ? "+" : "") + extra.toneVsRef.centroidDeltaPct + "%, HF " + extra.toneVsRef.hfDeltaDb + " dB)" : ""),
        "Delay draft/ref (ms)": (extra.echo.draftDelayMs ?? "none") + " / " + (extra.echo.refDelayMs ?? "none"),
        "Echo onsets excluded": extra.echo.draftEchoOnsets + " draft, " + extra.echo.refEchoOnsets + " ref",
      },
    },
    {
      id: "grid-sequence",
      name: "Grouping, Phase & Note Sequence",
      status: g7Fail ? "fail" : "pass",
      summary: g7Fail
        ? "Grid/sequence checks failed: " + fails.filter((f) => f.startsWith("Gate 7")).join(", ")
        : "Onset grid, accent grouping, phase and per-note pitch sequence match the reference recording.",
      metrics: {
        "Reference kind": extra.reference.kind,
        "Draft grid": draftGrid.ioiMs === null ? null : draftGrid.ioiMs + " ms, " + draftGrid.groupingLabel,
        "Reference grid": refGrid.ioiMs === null ? null : refGrid.ioiMs + " ms, " + refGrid.groupingLabel,
        "Grid tempo ratio (IOI)": ioiTempoRatio,
        "Phase offset (ms)": phaseOffsetMs,
        "Beat-1 offset (ms)": beat1OffsetMs,
        "Note sequence match": extra.sequence.matchRate === null ? null
          : Math.round(extra.sequence.matchRate * 100) + "% (" + extra.sequence.matches + "/" + extra.sequence.compared + ")",
        "Rotated sequence match": rotatedMatchRate === null ? null
          : Math.round(rotatedMatchRate * 100) + "% at " + rotatedBy + " onset(s)",
        "Worst sequence slots": extra.sequence.mismatches.slice(0, 3).map((m) =>
          m.timeLabel + " exp " + (m.expected.join("/") || "?") + " act " + (m.actual.join("/") || "?")).join("; ") || null,
        "Articulations": extra.articulation?.status ?? null,
      },
    },
    {
      id: "notes",
      name: "Note Order, Bass & Tuning",
      status: g5Fail ? "fail" : "pass",
      summary: g5Fail
        ? "Note-level checks failed: " + fails.filter((f) => f.startsWith("Gate 5")).join(", ")
        : "Within-bar order, sour-note scan, bass roots, tuning, intro/grid and drums look consistent with the reference.",
      metrics: {
        "Sub-bar slot match": extra.subBarMean,
        "Worst slots": extra.subBarWorst.map((x) => "b" + x.bar + "s" + x.slot + " " + x.score.toFixed(2)).join(", ") || null,
        "Sour attacks": extra.onsetSegments ? extra.sourSegments + "/" + extra.onsetSegments : null,
        "Bass root agreement": extra.bassAgreement,
        "Tuning vs ref (cents)": extra.tuningCents,
        "Intro": extra.intro.status,
        "Count-in hits": extra.intro.countInHits,
        "Grid phase (ms)": extra.gridPhaseMs,
        "Tab pitch match": extra.tabNotes?.pitchMatchFrac ?? null,
        "Tab missing/extra": extra.tabNotes ? (extra.tabNotes.missingFrac ?? "?") + " / " + (extra.tabNotes.extraFrac ?? "?") : null,
        "Drums": extra.drums.status + " (kick " + extra.drums.draftKick + "/" + extra.drums.refKick + ", hat " + extra.drums.draftHat + "/" + extra.drums.refHat + ")",
      },
    },
    {
      id: "mastering",
      name: "Mastering, Format & Health",
      status: g6Fail ? "fail" : "pass",
      summary: g6Fail
        ? "Mastering/health failed: " + fails.filter((f) => f.startsWith("Gate 6")).join(", ")
        : "Loudness/peak/format/stereo/health measured against spec (-11.5 LUFS, TP <= -1 dBFS, 44.1 kHz stereo); see warnings for spec deviations.",
      metrics: {
        "LUFS (spec -11.5)": extra.mastering.lufs ?? null,
        "True peak dBFS (spec <= -1)": extra.mastering.truePeakDb ?? null,
        "Sample rate": extra.mastering.sampleRate ?? null,
        "Channels": extra.mastering.channels ?? null,
        "Stereo correlation": extra.mastering.correlation ?? null,
        "Crest (dB)": extra.mastering.crestDb ?? null,
        "DC offset": extra.mastering.dcOffset ?? null,
        "Riff length (s)": extra.mastering.riffSec ?? null,
        "Tail after music (s)": extra.mastering.tailAfterMusicSec ?? null,
        "Clicks": extra.mastering.clicks ?? null,
        "Bitrate kbps": extra.mastering.bitrateKbps ?? null,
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
    extra,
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
    "**Sub-bar note order:** " + (report.extra.subBarMean === null ? "n/a" : report.extra.subBarMean.toFixed(2)) +
      " · **Bass agreement:** " + (report.extra.bassAgreement === null ? "n/a" : Math.round(report.extra.bassAgreement * 100) + "%") +
      " · **Tuning vs ref:** " + (report.extra.tuningCents === null ? "n/a" : report.extra.tuningCents + " cents"),
    "**Intro:** " + report.extra.intro.status + " · **Drums:** " + report.extra.drums.status,
    "**Reference:** " + report.extra.reference.kind + " — " + report.extra.reference.note,
    "**Grid/grouping:** " + report.extra.grid.status,
    "**Note sequence:** " + report.extra.sequence.status +
      (report.extra.sequence.mismatches.length
        ? " · worst: " + report.extra.sequence.mismatches.slice(0, 4).map((m) =>
            m.timeLabel + " expected " + (m.expected.join("/") || "?") + " actual " + (m.actual.join("/") || "?")).join("; ")
        : ""),
    "**Delay/echo:** " + report.extra.echo.status,
    "**Tone vs reference:** " + report.extra.toneVsRef.brightness +
      (report.extra.toneVsRef.centroidDeltaPct !== null
        ? " (centroid " + report.extra.toneVsRef.draftCentroidHz + " Hz vs " + report.extra.toneVsRef.refCentroidHz +
          " Hz, " + (report.extra.toneVsRef.centroidDeltaPct > 0 ? "+" : "") + report.extra.toneVsRef.centroidDeltaPct +
          "%; above-3kHz " + report.extra.toneVsRef.hfDeltaDb + " dB)"
        : ""),
    report.extra.articulation ? "**Articulations:** " + report.extra.articulation.status : "",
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
