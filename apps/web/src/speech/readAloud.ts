import {
  createReadAloud,
  pickReadAloudVoice,
  type ReadAloudState,
} from "@t3tools/client-runtime/read-aloud";
import { useSyncExternalStore } from "react";

export const readAloudSupported =
  typeof window !== "undefined" &&
  "speechSynthesis" in window &&
  typeof SpeechSynthesisUtterance !== "undefined";

// Chrome loads its voice list on first request; ask early so the first click gets a good voice.
if (readAloudSupported) window.speechSynthesis.getVoices();

export const readAloud = createReadAloud({
  speak: (chunks, onEnd) => {
    const synth = window.speechSynthesis;
    const voice = pickReadAloudVoice(
      synth.getVoices(),
      navigator.languages ?? [navigator.language],
    );
    chunks.forEach((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
      utterance.onerror = onEnd;
      if (index === chunks.length - 1) utterance.onend = onEnd;
      synth.speak(utterance);
    });
  },
  stop: () => window.speechSynthesis.cancel(),
});

export function useReadAloudState(id: string): ReadAloudState {
  return useSyncExternalStore(
    readAloud.subscribe,
    () => readAloud.state(id),
    () => "idle",
  );
}
