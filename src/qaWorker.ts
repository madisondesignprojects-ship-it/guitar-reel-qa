/* Web Worker wrapper: keeps the heavy DSP off the UI thread so progress
   updates actually paint and the tab stays responsive. Reference chroma is
   cached inside audioQa across runs in this worker. */
import { analyzeAudioBuffers, type AnalyzeOptions } from "./audioQa";

interface RunMessage {
  type: "run";
  id: number;
  draftPcm: Float32Array;
  draftSr: number;
  refPcm: Float32Array;
  refSr: number;
  options: Omit<AnalyzeOptions, "onProgress">;
}

self.onmessage = (e: MessageEvent<RunMessage>) => {
  const msg = e.data;
  if (msg.type !== "run") return;
  try {
    const report = analyzeAudioBuffers(msg.draftPcm, msg.draftSr, msg.refPcm, msg.refSr, {
      ...msg.options,
      onProgress: (step, pct) => self.postMessage({ type: "progress", id: msg.id, step, pct }),
    });
    self.postMessage({ type: "result", id: msg.id, report });
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, message: err instanceof Error ? err.message : "Analysis failed." });
  }
};
