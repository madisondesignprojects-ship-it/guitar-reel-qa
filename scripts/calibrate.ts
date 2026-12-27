import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeAudioBuffers, type QaReport } from "../src/audioQa.ts";

function decode(path: string): { pcm: Float32Array; sr: number } {
  const probe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate", "-of", "csv=p=0", path], { encoding: "utf8" });
  const sr = parseInt((probe.stdout || "44100").trim().split(",")[0], 10) || 44100;
  const raw = spawnSync("ffmpeg", ["-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", String(sr), "-f", "f32le", "-"], { maxBuffer: 1024 * 1024 * 512 });
  if (raw.status !== 0 || !raw.stdout?.length) throw new Error("decode failed " + path + " " + String(raw.stderr));
  const buf = raw.stdout as Buffer;
  const pcm = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  return { pcm: new Float32Array(pcm), sr };
}

function summarize(name: string, report: QaReport) {
  return {
    name,
    result: report.result,
    score: report.score,
    alignment: report.alignmentScore,
    keyShift: report.keyShiftSemitones,
    tempoRatio: report.tempoRatio,
    window: report.matchedWindow.label,
    failingBars: report.failingBars,
    failedGates: report.failedGates,
    bars: report.bars.map((b) => b.bar + ":" + b.score.toFixed(2) + (b.pass ? "" : "*")).join(" "),
    tone: report.gates.find((g) => g.id === "tone")?.metrics,
    fixes: report.fixes,
  };
}

const cases = [
  {
    name: "sweden_v9",
    draft: "/workspace/sweden_v2/sweden_v9_47s_acoustic.wav",
    ref: "/workspace/fgt_engine_v2/ref_cache/sweden_C418_aBkTkxKDduc.wav",
    instrument: "acoustic" as const,
  },
  {
    name: "sweden_v8",
    draft: "/workspace/sweden_v2/sweden_v8_full.mp3",
    ref: "/workspace/fgt_engine_v2/ref_cache/sweden_C418_aBkTkxKDduc.wav",
    instrument: "acoustic" as const,
  },
  {
    name: "diwk",
    draft: "/workspace/diwk_fix/diwk_audio_fixed_preview.wav",
    ref: "/workspace/fgt_engine_v2/ref_cache/q_rB6mXBWrPXY.wav",
    instrument: "electric" as const,
  },
];

const out = [];
for (const c of cases) {
  const t0 = Date.now();
  const d = decode(c.draft);
  const r = decode(c.ref);
  const report = analyzeAudioBuffers(d.pcm, d.sr, r.pcm, r.sr, { instrument: c.instrument });
  const row = { ...summarize(c.name, report), seconds: Math.round((Date.now() - t0) / 100) / 10, draftSr: d.sr, refSr: r.sr };
  out.push(row);
  console.log(JSON.stringify(row, null, 2));
}
writeFileSync("/tmp/guitar-reels-calibration.json", JSON.stringify(out, null, 2));
void readFileSync;
