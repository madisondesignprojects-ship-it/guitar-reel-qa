/* Entombed calibration: v3 (grouping rotation) and v4 (half-speed) must FAIL,
   v5 (measured grid) must PASS against Jacob's real recording reference.
   Measurement only — the recording is never copied or redistributed.
   Run: npm run test:entombed
   Paths overridable via ENTOMBED_DIR / ENTOMBED_REF env vars. */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { analyzeAudioBuffers, type QaReport, type SongData } from "../src/audioQa.ts";

const OUT = process.env.ENTOMBED_DIR ??
  join(homedir(), "workspace/notedrop-entombed-deftones/output");
const REF = process.env.ENTOMBED_REF ??
  join(homedir(), "workspace/user/media_library/video/69/6927262c1fa75212fc4dfbfe51ccfead29b950cc267bc25e6ec09c48c1a3e83e.mp4");

function decode(path: string): { pcm: Float32Array; sr: number } {
  // Average stereo to mono (pan), do NOT sum with -ac 1 (that adds ~+3 dB and
  // false-fails true peak).
  const raw = spawnSync("ffmpeg",
    ["-v", "error", "-i", path, "-vn", "-af", "pan=mono|c0=0.5*c0+0.5*c1",
     "-ar", "44100", "-f", "f32le", "-"],
    { maxBuffer: 1024 * 1024 * 512 });
  if (raw.status !== 0 || !raw.stdout?.length) {
    throw new Error("decode failed " + path + " " + String(raw.stderr));
  }
  const buf = raw.stdout as Buffer;
  const pcm = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  return { pcm: new Float32Array(pcm), sr: 44100 };
}

function summarize(name: string, rep: QaReport) {
  console.log(`\n[${name}] ${rep.result} score=${rep.score} align=${rep.alignmentScore} ` +
    `tempo=${rep.tempoRatio} window=${rep.matchedWindow.label} gates=${rep.failedGates.join(", ") || "none"}`);
  console.log("  grid:", rep.extra.grid.status);
  console.log("  seq:", rep.extra.sequence.status,
    "| rotated:", rep.extra.sequence.rotatedMatchRate, "by", rep.extra.sequence.rotatedBy);
  console.log("  echo:", rep.extra.echo.status,
    "| tone vs ref:", rep.extra.toneVsRef.brightness,
    "centroid", rep.extra.toneVsRef.draftCentroidHz, "vs", rep.extra.toneVsRef.refCentroidHz);
  console.log("  bars:", rep.bars.map((b) => b.score.toFixed(2)).join(","),
    "| density:", rep.attackDensityRatio,
    "| bass agreement:", rep.extra.bassAgreement,
    "| sour:", rep.extra.sourSegments + "/" + rep.extra.onsetSegments);
  if (rep.fixes.length) console.log("  fixes:", rep.fixes.join(" | ").slice(0, 600));
  if (rep.warnings.length) console.log("  warns:", rep.warnings.join(" | ").slice(0, 400));
}

const drafts = ["v3", "v4", "v5"].map((v) => ({
  v, path: join(OUT, `entombed-deftones_draft_${v}.wav`),
}));
if (!existsSync(REF) || drafts.some((d) => !existsSync(d.path))) {
  console.log("SKIP test-entombed: reference recording or draft wav not found " +
    `(ref=${REF}, dir=${OUT}). Set ENTOMBED_REF / ENTOMBED_DIR to run it.`);
  process.exit(0);
}

const ref = decode(REF);
// Minimal metadata, same for all three: the verdict must come from the audio
// vs the recording, not from per-version song_data.
const songData: SongData = { bpm: 65, beats_per_bar: 4, intro_seconds: 3 };
const expect: Record<string, "PASS" | "FAIL"> = { v3: "FAIL", v4: "FAIL", v5: "PASS" };
let failures = 0;
for (const { v, path } of drafts) {
  const t0 = Date.now();
  const d = decode(path);
  const rep = analyzeAudioBuffers(d.pcm, d.sr, ref.pcm, ref.sr, {
    instrument: "clean", songData, referenceKind: "recording",
  });
  summarize(`entombed-${v} vs recording (${Math.round((Date.now() - t0) / 100) / 10}s)`, rep);
  const ok = rep.result === expect[v];
  console.log((ok ? "PASS" : "FAIL") + `  entombed ${v} expected ${expect[v]}, got ${rep.result} score=${rep.score}`);
  if (!ok) failures++;
}

// Informational: v5 with full song_data (articulation/tab audit). Not gated —
// tab-note pitch checks against a full-mix recording are evidence, not verdict.
const songDataPath = join(homedir(), "workspace/notedrop-entombed-deftones/song_data.json");
if (existsSync(songDataPath)) {
  const full = JSON.parse(readFileSync(songDataPath, "utf8")) as SongData;
  const d = decode(drafts[2].path);
  const rep = analyzeAudioBuffers(d.pcm, d.sr, ref.pcm, ref.sr, {
    instrument: "clean", songData: full, referenceKind: "recording",
  });
  console.log(`\n[entombed-v5 + song_data, informational] ${rep.result} score=${rep.score} gates=${rep.failedGates.join(", ") || "none"}`);
  console.log("  articulation:", rep.extra.articulation?.status ?? "none");
  console.log("  tab notes:", JSON.stringify(rep.extra.tabNotes));
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL ENTOMBED TESTS PASS");
process.exit(failures ? 1 : 0);
