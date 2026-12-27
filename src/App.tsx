import { useMemo, useRef, useState } from "react";
import {
  analyzeAudioBuffers,
  reportMarkdown,
  type Instrument,
  type QaReport,
  type ReferenceKind,
  type SongData,
} from "./audioQa";

// Decode cache: re-running with the same file skips decodeAudioData.
const decodeCache = new Map<string, { pcm: Float32Array; sr: number; channels: Float32Array[] }>();
function fileKey(f: File) { return f.name + ":" + f.size + ":" + f.lastModified; }

// Single persistent worker so reference-chroma caching survives across runs.
let qaWorker: Worker | null = null;
let runSeq = 0;
function runInWorker(
  d: { pcm: Float32Array; sr: number; channels: Float32Array[] },
  r: { pcm: Float32Array; sr: number; channels: Float32Array[] },
  options: { songData: SongData | null; instrument: Instrument; allowTranspose: boolean; referenceKind: ReferenceKind; refCacheKey: string; draftChannels: Float32Array[]; draftMeta: { fileName: string; fileSizeBytes: number; channels: number } },
  onProgress: (step: string, pct: number) => void,
): Promise<QaReport> {
  if (typeof Worker === "undefined") {
    return Promise.resolve(analyzeAudioBuffers(d.pcm, d.sr, r.pcm, r.sr, { ...options, onProgress }));
  }
  if (!qaWorker) {
    qaWorker = new Worker(new URL("./qaWorker.ts", import.meta.url), { type: "module" });
  }
  const worker = qaWorker;
  const id = ++runSeq;
  return new Promise((resolve, reject) => {
    const handler = (e: MessageEvent) => {
      const msg = e.data as { type: string; id: number; step?: string; pct?: number; report?: QaReport; message?: string };
      if (msg.id !== id) return;
      if (msg.type === "progress") onProgress(msg.step ?? "", msg.pct ?? 0);
      else if (msg.type === "result") { worker.removeEventListener("message", handler); resolve(msg.report as QaReport); }
      else if (msg.type === "error") { worker.removeEventListener("message", handler); reject(new Error(msg.message)); }
    };
    worker.addEventListener("message", handler);
    // Copy buffers: structured clone without transfer keeps the decode cache valid.
    worker.postMessage({
      type: "run", id,
      draftPcm: d.pcm, draftSr: d.sr, refPcm: r.pcm, refSr: r.sr,
      options,
    });
  });
}

const ACCEPT = ".wav,.mp3,.mp4,.m4a,audio/*,video/mp4";

function mixToMono(buffer: AudioBuffer): Float32Array {
  const out = new Float32Array(buffer.length);
  const channels = buffer.numberOfChannels;
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) out[i] += data[i] / channels;
  }
  return out;
}

async function decodeFile(file: File): Promise<{ pcm: Float32Array; sr: number; channels: Float32Array[] }> {
  const key = fileKey(file);
  const cached = decodeCache.get(key);
  if (cached) return cached;
  const ctx = new AudioContext();
  try {
    const raw = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(raw.slice(0));
    const channels: Float32Array[] = [];
    for (let c = 0; c < decoded.numberOfChannels; c++) channels.push(decoded.getChannelData(c).slice());
    const out = { pcm: mixToMono(decoded), sr: decoded.sampleRate, channels };
    decodeCache.set(key, out);
    while (decodeCache.size > 4) {
      const oldest = decodeCache.keys().next().value;
      if (oldest === undefined) break;
      decodeCache.delete(oldest);
    }
    return out;
  } finally {
    await ctx.close();
  }
}

function DropField(props: {
  label: string;
  hint: string;
  accept: string;
  file: File | null;
  onFile: (file: File | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <label
      className={"drop" + (over ? " over" : "") + (props.file ? " filled" : "")}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f) props.onFile(f);
      }}
    >
      <span className="drop-label">{props.label}</span>
      <span className="drop-hint">{props.file ? props.file.name : props.hint}</span>
      <input
        ref={inputRef}
        type="file"
        accept={props.accept}
        onChange={(e) => props.onFile(e.target.files?.[0] ?? null)}
      />
    </label>
  );
}

export default function App() {
  const [draft, setDraft] = useState<File | null>(null);
  const [reference, setReference] = useState<File | null>(null);
  const [songFile, setSongFile] = useState<File | null>(null);
  const [instrument, setInstrument] = useState<Instrument>("acoustic");
  const [allowTranspose, setAllowTranspose] = useState(false);
  const [referenceKind, setReferenceKind] = useState<ReferenceKind>("recording");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [pct, setPct] = useState(0);
  const [error, setError] = useState("");
  const [report, setReport] = useState<QaReport | null>(null);
  const [copied, setCopied] = useState(false);

  const canRun = !!draft && !!reference && !busy;

  const markdown = useMemo(() => {
    if (!report) return "";
    return reportMarkdown(report, { draft: draft?.name, reference: reference?.name });
  }, [report, draft, reference]);

  async function run() {
    if (!draft || !reference) return;
    setBusy(true);
    setError("");
    setReport(null);
    setCopied(false);
    setStep("Decoding files");
    setPct(4);
    try {
      const [d, r] = await Promise.all([decodeFile(draft), decodeFile(reference)]);
      let songData: SongData | null = null;
      if (songFile) {
        songData = JSON.parse(await songFile.text()) as SongData;
      }
      const result = await runInWorker(d, r, {
        songData,
        instrument,
        allowTranspose,
        referenceKind,
        refCacheKey: fileKey(reference),
        draftChannels: d.channels,
        draftMeta: { fileName: draft.name, fileSizeBytes: draft.size, channels: d.channels.length },
      }, (s, p) => {
        setStep(s);
        setPct(p);
      });
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not analyze these files.");
    } finally {
      setBusy(false);
    }
  }

  async function copyReport() {
    if (!markdown) return;
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
  }

  function downloadJson() {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "guitar-reels-audio-qa.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden="true">
            <svg viewBox="0 0 64 64" width="26" height="26">
              <path d="M18 14v28M28 14v28M38 14v22" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" />
              <circle cx="18" cy="46" r="6" fill="#60a5fa" />
              <circle cx="28" cy="46" r="6" fill="#93c5fd" />
            </svg>
          </div>
          <div>
            <h1>Guitar Reel QA</h1>
            <p>Cross-reference draft guitar audio against a real recording, tutorial, or the song — runs 100% locally in your browser</p>
          </div>
        </div>
      </header>

      <section className="card">
        <h2>Inputs</h2>
        <div className="drops">
          <DropField label="Draft audio / video" hint="Drop .wav, .mp3, .mp4, or .m4a" accept={ACCEPT} file={draft} onFile={setDraft} />
          <DropField label="Reference recording / tutorial / song" hint="Drop a recording or tutorial playthrough of the riff (trimmed to the riff is best), or the full song" accept={ACCEPT} file={reference} onFile={setReference} />
          <DropField label="song_data.json (optional)" hint="Exact bars, BPM, and tab timing" accept=".json,application/json" file={songFile} onFile={setSongFile} />
        </div>

        <div className="controls">
          <div className="pills" role="group" aria-label="Instrument">
            {(["acoustic", "electric", "clean"] as Instrument[]).map((item) => (
              <button key={item} type="button" className={instrument === item ? "pill on" : "pill"} onClick={() => setInstrument(item)}>
                {item[0].toUpperCase() + item.slice(1)}
              </button>
            ))}
          </div>
          <div className="pills" role="group" aria-label="Reference kind">
            {([
              ["recording", "Recording / tutorial"],
              ["song", "Full song"],
              ["synth", "Synth reference"],
            ] as [ReferenceKind, string][]).map(([kind, label]) => (
              <button key={kind} type="button" className={referenceKind === kind ? "pill on" : "pill"} onClick={() => setReferenceKind(kind)}>
                {label}
              </button>
            ))}
          </div>
          <label className="toggle">
            <input type="checkbox" checked={allowTranspose} onChange={(e) => setAllowTranspose(e.target.checked)} />
            Allow key transposition
          </label>
        </div>

        <p className="muted">
          The reference does not have to be a clean synth: a phone/Spotify recording or tutorial
          playthrough works — grouping, phase, grid spacing and note order are judged against its
          onset grid (lead-band emphasis, not source separation, so a buried lead in a full mix is
          weaker evidence). Choose “Synth reference” only when the reference arrangement should
          match the draft exactly.
        </p>
        <button className="primary" type="button" disabled={!canRun} onClick={run}>
          {busy ? "Running Audio QA…" : "Run Audio QA"}
        </button>
        {busy && (
          <div className="progress" aria-live="polite">
            <div className="bar"><span style={{ width: pct + "%" }} /></div>
            <p>{step}</p>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </section>

      {report && (
        <section className="results">
          <div className={"hero " + (report.result === "PASS" ? "pass" : "fail")}>
            <div className="badge">{report.result}</div>
            <div>
              <div className="score">{report.score} <span>/ 100</span></div>
              <p>Matched reference window {report.matchedWindow.label}</p>
              <p>Key shift {report.keyShiftSemitones > 0 ? "+" : ""}{report.keyShiftSemitones} semitone{Math.abs(report.keyShiftSemitones) === 1 ? "" : "s"} · Tempo ratio {report.tempoRatio.toFixed(3)} · Confidence {Math.round(report.confidence * 100)}%</p>
              <p>Attacks/bar vs reference: {report.attackDensityRatio === null ? "n/a" : report.attackDensityRatio.toFixed(2) + "x"} · Drift {report.drift.slopeMsPerBar} ms/bar</p>
              <p>Grid: {report.extra.grid.status}</p>
              <p>Note sequence: {report.extra.sequence.status} · Delay: {report.extra.echo.status} · Tone: {report.extra.toneVsRef.brightness}</p>
            </div>
          </div>

          <div className="gates">
            {report.gates.map((g) => (
              <article key={g.id} className={"card gate " + g.status}>
                <div className="gate-head">
                  <h3>{g.name}</h3>
                  <span className={"tag " + g.status}>{g.status.toUpperCase()}</span>
                </div>
                <p>{g.summary}</p>
                <dl>
                  {Object.entries(g.metrics).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v === null || v === undefined ? "—" : String(v)}</dd>
                    </div>
                  ))}
                </dl>
              </article>
            ))}
          </div>

          <div className="card">
            <h2>Bar-by-bar</h2>
            <div className="strip">
              {report.bars.map((b) => (
                <div key={b.bar} className={"cell " + b.level} title={"Bar " + b.bar + " " + b.startLabel + " expected " + b.expectedNotes.join("/") + " actual " + b.actualNotes.join("/") + " attacks " + b.draftAttacks + "/" + b.refAttacks}>
                  <strong>{b.bar}</strong>
                  <span>{Math.round(b.score * 100)}%</span>
                  <em>{b.startLabel}</em>
                </div>
              ))}
            </div>
            {report.bars.some((b) => !b.pass) ? (
              <ul className="flags">
                {report.bars.filter((b) => !b.pass).map((b) => (
                  <li key={b.bar}>
                    <strong>Bar {b.bar}</strong> ({b.startLabel}–{b.endLabel}, {Math.round(b.score * 100)}%): {b.note}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No bars fell below the similarity threshold.</p>
            )}
          </div>

          {report.extra.sequence.mismatches.length > 0 && (
            <div className="card">
              <h2>Worst note-sequence slots</h2>
              <ul className="flags">
                {report.extra.sequence.mismatches.map((m) => (
                  <li key={m.index}>
                    <strong>{m.timeLabel}</strong>: expected {m.expected.join("/") || "?"} (reference),
                    actual {m.actual.join("/") || "?"} (draft), score {m.score.toFixed(2)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.warnings.length > 0 && (
            <div className="card">
              <h2>Warnings</h2>
              <ul className="flags">
                {report.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          {report.fixes.length > 0 && (
            <div className="card">
              <h2>Fix instructions</h2>
              <ul className="flags">
                {report.fixes.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          )}

          <div className="actions">
            <button className="primary" type="button" onClick={copyReport}>
              {copied ? "Copied" : "Copy Report for AI (Muse / Guitar Bot)"}
            </button>
            <button className="secondary" type="button" onClick={downloadJson}>Download JSON</button>
          </div>
        </section>
      )}
    </div>
  );
}
