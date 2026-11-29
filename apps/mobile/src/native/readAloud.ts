import {
  createReadAloud,
  pickReadAloudVoice,
  type ReadAloudState,
} from "@t3tools/client-runtime/read-aloud";
import { requireOptionalNativeModule } from "expo";
import { useSyncExternalStore } from "react";

import {
  acquireAudioSession,
  activateAudioSession,
  releaseAudioSession,
} from "../lib/audioSession";

type Speech = typeof import("expo-speech");

/** False in a build that predates read aloud. */
export const readAloudSupported = requireOptionalNativeModule("ExpoSpeech") !== null;

let loaded: Speech | null = null;
let speechLoad: Promise<{ readonly voice?: string; readonly language?: string }> | null = null;

function loadSpeech() {
  speechLoad ??= import("expo-speech").then(async (speech) => {
    loaded = speech;
    const voices = await speech.getAvailableVoicesAsync().catch(() => []);
    const voice = pickReadAloudVoice(
      voices.map((candidate) => ({
        // Enhanced Android voices carry no marker in their name.
        name:
          candidate.quality === speech.VoiceQuality.Enhanced
            ? `${candidate.name} (Enhanced)`
            : candidate.name,
        voiceURI: candidate.identifier,
        lang: candidate.language,
        default: false,
      })),
      [Intl.DateTimeFormat().resolvedOptions().locale],
    );
    return voice ? { voice: voice.voiceURI, language: voice.lang } : {};
  });
  return speechLoad;
}

let current: { readonly token: ReturnType<typeof acquireAudioSession> } | null = null;

export const readAloud = createReadAloud({
  speak: (chunks, onEnd) => {
    // Dictation or another player taking the session stops reading.
    const token = acquireAudioSession("playback", () => readAloud.stop());
    const run = { token };
    current = run;
    const end = () => {
      if (current !== run) return;
      current = null;
      void releaseAudioSession(token).catch(() => {});
      onEnd();
    };
    void Promise.all([loadSpeech(), activateAudioSession(token)]).then(([options, active]) => {
      if (current !== run) return;
      if (!active || !loaded) return end();
      for (const [index, chunk] of chunks.entries())
        loaded.speak(chunk, {
          ...options,
          onError: end,
          ...(index === chunks.length - 1 ? { onDone: end } : {}),
        });
    }, end);
  },
  stop: () => {
    const run = current;
    current = null;
    loaded?.stop();
    if (run) void releaseAudioSession(run.token).catch(() => {});
  },
});

export function useReadAloudState(id: string): ReadAloudState {
  return useSyncExternalStore(readAloud.subscribe, () => readAloud.state(id));
}
