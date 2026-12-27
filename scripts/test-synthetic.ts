/* Synthetic regression tests for Guitar Reel QA. Run: npm test */
import { analyzeAudioBuffers, type QaReport } from "../src/audioQa.ts";

const SR = 44100;
const NOTE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function freq(midi: number) { return 440 * 2 ** ((midi - 69) / 12); }

/** Render a chord-per-bar progression with harmonics + pick attack. */
function render(bars: number[][], opts: { barSec?: number; leadIn?: number; muffle?: boolean; repeats?: number; transpose?: number } = {}): Float32Array {
  const barSec = opts.barSec ?? 2.0;
  const leadIn = opts.leadIn ?? 3.0;
  const repeats = opts.repeats ?? 4;
  const total = leadIn + bars.length * barSec + 0.5;
  const y = new Float32Array(Math.ceil(total * SR));
  bars.forEach((chord, b) => {
    for (let r = 0; r < repeats; r++) {
      const t0 = leadIn + b * barSec + (r * barSec) / repeats;
      for (const pc of chord) {
        const midi = 48 + pc + (opts.transpose ?? 0);
        const f = freq(midi);
        const dur = barSec / repeats + 0.25;
        const start = Math.floor(t0 * SR);
        const n = Math.floor(dur * SR);
        for (let i = 0; i < n && start + i < y.length; i++) {
          const t = i / SR;
          const env = Math.exp(-t * 3.5) * Math.min(1, t * 200);
          let s = Math.sin(2 * Math.PI * f * t);
          if (!opts.muffle) {
            s += 0.6 * Math.sin(2 * Math.PI * f * 2 * t);
            s += 0.45 * Math.sin(2 * Math.PI * f * 3 * t);
            s += 0.35 * Math.sin(2 * Math.PI * f * 4 * t);
            s += 0.3 * Math.sin(2 * Math.PI * f * 6 * t);
            s += 0.25 * Math.sin(2 * Math.PI * f * 8 * t);
            s += 0.2 * Math.sin(2 * Math.PI * f * 12 * t);
            s += 0.18 * Math.sin(2 * Math.PI * f * 16 * t);
            s += 0.15 * Math.sin(2 * Math.PI * f * 24 * t);
            if (t < 0.02) s += (Math.random() * 2 - 1) * 0.5 * (1 - t / 0.02);
          }
          y[start + i] += (s * env * 0.16) / chord.length;
        }
      }
    }
  });
  // gentle normalize
  let peak = 0;
  for (const v of y) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.9) for (let i = 0; i < y.length; i++) y[i] *= 0.9 / peak;
  return y;
}

// C - F - G - Am progression, 4 bars, 120 BPM in 4/4 => 2s bars
const PROG = [
  [NOTE.C, NOTE.E, NOTE.G],
  [NOTE.F, NOTE.A, NOTE.C],
  [NOTE.G, NOTE.B, NOTE.D],
  [NOTE.A, NOTE.C, NOTE.E],
];
const songData = { bpm: 120, beats_per_bar: 4, notes: [] as { time: number }[] };
for (let b = 0; b < 4; b++) for (let r = 0; r < 4; r++) songData.notes.push({ time: 3 + b * 2 + r * 0.5 });

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (detail ? "  — " + detail : ""));
  if (!cond) failures++;
}
function run(name: string, draft: Float32Array, ref: Float32Array, extra: object = {}): QaReport {
  const t0 = Date.now();
  const rep = analyzeAudioBuffers(draft, SR, ref, SR, { songData, instrument: "electric", ...extra });
  console.log(`\n[${name}] ${rep.result} score=${rep.score} align=${rep.alignmentScore} tempo=${rep.tempoRatio} keyShift=${rep.keyShiftSemitones} failingBars=${rep.failingBars} gates=${rep.failedGates} (${Date.now() - t0}ms)`);
  console.log("  bars:", rep.bars.map((b) => `${b.bar}:${b.score.toFixed(2)}${b.pass ? "" : "*"} atk=${b.draftAttacks}/${b.refAttacks} off=${b.localOffsetMs}`).join(" "), "density=", rep.attackDensityRatio, "conf=", rep.confidence);
  console.log("  grid:", rep.extra.grid.status, "| seq:", rep.extra.sequence.status, "| echo:", rep.extra.echo.status, "| toneVsRef:", rep.extra.toneVsRef.brightness);
  if (rep.fixes.length) console.log("  fixes:", rep.fixes.join(" | ").slice(0, 400));
  return rep;
}

const ref = render(PROG, { leadIn: 1.0 });

// 1. Identical content (different lead-in) should PASS
const good = render(PROG);
const r1 = run("identical", good, ref);
check("identical passes", r1.result === "PASS", r1.failedGates.join(","));

// 2. Wrong chord in bar 3 (G -> Eb major) should flag bar 3
const wrongBar = render([PROG[0], PROG[1], [3, 7, 10], PROG[3]]);
const r2 = run("wrong-bar-3", wrongBar, ref);
check("wrong bar flagged", r2.failingBars.includes(3), "failing=" + r2.failingBars);
check("wrong-bar report names expected vs actual notes", /expected|reference/i.test(r2.fixes.join(" ")) && /draft|actual|played/i.test(r2.fixes.join(" ")), r2.fixes.join(" ").slice(0, 200));

// 3. Transposed +2 semitones should fail key gate
const transposed = render(PROG, { transpose: 2 });
const r3 = run("transposed+2", transposed, ref);
check("transposition detected", r3.keyShiftSemitones === 2 || r3.failedGates.some((g) => g.includes("key")), "shift=" + r3.keyShiftSemitones);

// 4. 12% faster tempo should fail tempo gate
const fast = render(PROG, { barSec: 2.0 / 1.12 });
const r4 = run("tempo+12%", fast, ref);
check("tempo error detected", Math.abs(r4.tempoRatio - 1.12) < 0.04 || r4.failedGates.some((g) => g.includes("tempo")), "ratio=" + r4.tempoRatio);

// 5. Muffled tone (fundamental only) should fail tone gate
const muffled = render(PROG, { muffle: true });
const r5 = run("muffled", muffled, ref);
check("muffled tone flagged", r5.failedGates.some((g) => g.includes("tone")), r5.failedGates.join(","));

// 6. Repeated-attack density: draft strums 8x/bar vs ref 4x/bar (Gate 0 spec check)
const dense = render(PROG, { repeats: 8 });
const r6 = run("attack-density-2x", dense, ref);
check("attack density mismatch flagged", /density|strums per|attacks per/i.test([...r6.fixes, ...r6.warnings].join(" ")), [...r6.fixes, ...r6.warnings].join(" ").slice(0, 200));

// 7. Confidence reporting present
check("confidence reported", typeof (r1 as unknown as { confidence?: number }).confidence === "number" && (r1 as unknown as { confidence: number }).confidence > 0.5,
  "confidence=" + (r1 as unknown as { confidence?: number }).confidence);

// 8. Long reference (3 min) efficiency: alignment should stay fast
const longRefBars: number[][] = [];
for (let i = 0; i < 90; i++) longRefBars.push(PROG[i % 4]);
const longRef = render(longRefBars, { leadIn: 0.5 });
const t0 = Date.now();
const r8 = analyzeAudioBuffers(good, SR, longRef, SR, { songData, instrument: "electric" });
const ms = Date.now() - t0;
console.log(`\n[long-ref 3min] ${r8.result} align=${r8.alignmentScore} window=${r8.matchedWindow.label} (${ms}ms)`);
check("long reference analyzed < 20s", ms < 20000, ms + "ms");

/** Render a single-note sequence (lead line) with harmonics + pick attack. */
function renderNotes(midis: number[], opts: { ioi?: number; leadIn?: number; echoDelay?: number; echoVel?: number } = {}): Float32Array {
  const ioi = opts.ioi ?? 0.25;
  const leadIn = opts.leadIn ?? 3.0;
  const total = leadIn + midis.length * ioi + 0.8;
  const y = new Float32Array(Math.ceil(total * SR));
  const addNote = (midi: number, t0: number, vel: number) => {
    const f = freq(midi);
    const dur = ioi + 0.35;
    const start = Math.floor(t0 * SR);
    const n = Math.floor(dur * SR);
    for (let i = 0; i < n && start + i < y.length; i++) {
      const t = i / SR;
      const env = Math.exp(-t * 4.0) * Math.min(1, t * 200);
      let s = Math.sin(2 * Math.PI * f * t)
        + 0.6 * Math.sin(2 * Math.PI * f * 2 * t)
        + 0.45 * Math.sin(2 * Math.PI * f * 3 * t)
        + 0.35 * Math.sin(2 * Math.PI * f * 4 * t)
        + 0.3 * Math.sin(2 * Math.PI * f * 6 * t)
        + 0.25 * Math.sin(2 * Math.PI * f * 8 * t)
        + 0.2 * Math.sin(2 * Math.PI * f * 12 * t)
        + 0.15 * Math.sin(2 * Math.PI * f * 16 * t);
      if (t < 0.015) s += (Math.random() * 2 - 1) * 0.4 * (1 - t / 0.015);
      y[start + i] += s * env * 0.22 * vel;
    }
  };
  midis.forEach((midi, i) => {
    addNote(midi, leadIn + i * ioi, 1);
    if (opts.echoDelay) addNote(midi, leadIn + i * ioi + opts.echoDelay, opts.echoVel ?? 0.35);
  });
  let peak = 0;
  for (const v of y) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.9) for (let i = 0; i < y.length; i++) y[i] *= 0.9 / peak;
  return y;
}

const gridSong = { bpm: 120, beats_per_bar: 4, intro_seconds: 3, notes: [] as { time: number }[] };
function runGrid(name: string, draft: Float32Array, ref: Float32Array): QaReport {
  const t0 = Date.now();
  const rep = analyzeAudioBuffers(draft, SR, ref, SR, { songData: gridSong, instrument: "clean", referenceKind: "recording" });
  console.log(`\n[${name}] ${rep.result} score=${rep.score} align=${rep.alignmentScore} tempo=${rep.tempoRatio} window=${rep.matchedWindow.label} gates=${rep.failedGates} (${Date.now() - t0}ms)`);
  console.log("  grid:", rep.extra.grid.status, "| seq:", rep.extra.sequence.status, "| echo:", rep.extra.echo.status);
  if (rep.fixes.length) console.log("  fixes:", rep.fixes.join(" | ").slice(0, 500));
  return rep;
}

// Pedal-pedal-tap groups of 3 crossing barlines (Entombed-style), 16ths-ish grid.
const TAPS = [65, 67, 69, 72, 74, 65, 67, 68];
const groupSeq: number[] = [];
const rotatedSeq: number[] = [];
for (let g = 0; g < 16; g++) {
  groupSeq.push(57, 58, TAPS[g % TAPS.length]);
  rotatedSeq.push(TAPS[g % TAPS.length], 57, 58);
}
const groupRef = renderNotes(groupSeq, { ioi: 0.25, leadIn: 1.0 });

// 9a. Correct grouping should PASS
const r9a = runGrid("grouping-correct", renderNotes(groupSeq, { ioi: 0.25 }), groupRef);
check("correct grouping passes", r9a.result === "PASS", r9a.failedGates.join(","));

// 9b. Grouping rotation (tap-first) should FAIL phase/grouping/sequence
const r9 = runGrid("grouping-rotation", renderNotes(rotatedSeq, { ioi: 0.25 }), groupRef);
check("grouping rotation fails", r9.result === "FAIL" &&
  r9.failedGates.some((g) => /phase|grouping|sequence/.test(g)), r9.failedGates.join(","));

// 10. Half-speed grid (same notes, double spacing) should FAIL
const r10 = runGrid("half-speed", renderNotes(groupSeq, { ioi: 0.5 }), groupRef);
check("half-speed fails", r10.result === "FAIL" &&
  r10.failedGates.some((g) => /grid tempo|tempo|sequence/.test(g)), r10.failedGates.join(","));

// 11. Phase shift: whole grid 160 ms late vs beat 1 should FAIL phase
const r11 = runGrid("phase-shift-160ms", renderNotes(groupSeq, { ioi: 0.25, leadIn: 3.16 }), groupRef);
check("phase shift fails", r11.result === "FAIL" &&
  r11.failedGates.some((g) => /phase/.test(g)), r11.failedGates.join(","));

// 12. Within-bar note order permuted should FAIL sequence/note-order
const orderRefNotes = [60, 64, 67, 71, 65, 69, 72, 76, 67, 71, 74, 79, 69, 72, 76, 81];
const orderDraftNotes = orderRefNotes.slice();
for (let b = 0; b < 4; b++) {
  const tmp = orderDraftNotes[b * 4 + 1];
  orderDraftNotes[b * 4 + 1] = orderDraftNotes[b * 4 + 2];
  orderDraftNotes[b * 4 + 2] = tmp;
}
const r12 = runGrid("note-order-swap",
  renderNotes(orderDraftNotes, { ioi: 0.5 }),
  renderNotes(orderRefNotes, { ioi: 0.5, leadIn: 1.0 }));
check("note-order swap fails", r12.result === "FAIL" &&
  r12.failedGates.some((g) => /sequence|note order/.test(g)), r12.failedGates.join(","));

// 13. Dotted delay echoes (weaker, off-grid) should be excluded and PASS
const echoNotes = [60, 64, 67, 71, 65, 69, 72, 76, 67, 71, 74, 79, 69, 72, 76, 81];
const r13 = runGrid("delay-echo",
  renderNotes(echoNotes, { ioi: 0.5, echoDelay: 0.375, echoVel: 0.35 }),
  renderNotes(echoNotes, { ioi: 0.5, leadIn: 1.0 }));
check("delay echoes excluded and pass", r13.result === "PASS" && r13.extra.echo.draftEchoOnsets >= 3,
  r13.failedGates.join(",") + " echoOnsets=" + r13.extra.echo.draftEchoOnsets + " delay=" + r13.extra.echo.draftDelayMs);

console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL TESTS PASS");
process.exit(failures ? 1 : 0);
