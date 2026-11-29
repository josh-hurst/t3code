export interface ReadAloudVoiceInfo {
  readonly name: string;
  readonly voiceURI: string;
  readonly lang: string;
  readonly default: boolean;
}

// Apple platforms ship Eloquence and novelty voices that sound robotic or comic.
const ROBOTIC_VOICES = new Set([
  "albert",
  "bad news",
  "bahh",
  "bells",
  "boing",
  "bubbles",
  "cellos",
  "eddy",
  "flo",
  "fred",
  "good news",
  "grandma",
  "grandpa",
  "jester",
  "junior",
  "kathy",
  "organ",
  "ralph",
  "reed",
  "rocko",
  "sandy",
  "shelley",
  "superstar",
  "trinoids",
  "whisper",
  "wobble",
  "zarvox",
]);

function voiceQuality({ name, voiceURI }: ReadAloudVoiceInfo) {
  const id = `${name} ${voiceURI}`.toLowerCase();
  const base = name.toLowerCase().replace(/\s*\(.*$/, "");
  if (ROBOTIC_VOICES.has(base) || /eloquence|speech\.synthesis\.voice/.test(id)) return -100;
  if (id.includes("premium")) return 40;
  if (/enhanced|natural|neural/.test(id)) return 30;
  if (base.startsWith("google")) return 20;
  return 0;
}

function languageMatch(voiceLang: string, preferred: readonly string[]) {
  const lang = voiceLang.toLowerCase().replace("_", "-");
  for (const [index, locale] of preferred.entries()) {
    const want = locale.toLowerCase();
    if (lang === want) return 200 - index * 10;
    if (lang.split("-")[0] === want.split("-")[0]) return 150 - index * 10;
  }
  return 0;
}

export function pickReadAloudVoice<Voice extends ReadAloudVoiceInfo>(
  voices: readonly Voice[],
  preferredLocales: readonly string[],
): Voice | null {
  let best: Voice | null = null;
  let bestScore = -Infinity;
  for (const voice of voices) {
    const score =
      languageMatch(voice.lang, preferredLocales) + voiceQuality(voice) + (voice.default ? 1 : 0);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}

/** Reduces reply markdown to what a listener wants to hear; code blocks are skipped. */
export function speakableText(markdown: string) {
  return markdown
    .replace(/^[^\S\n]*(`{3,}|~{3,})[\s\S]*?^[^\S\n]*\1[^\S\n]*$/gm, "\n")
    .replace(/<[^>\n]+>/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^[^\S\n]*\|?([^\S\n]*:?-{3,}:?[^\S\n]*\|?)+[^\S\n]*(\n|$)/gm, "")
    .replace(/[^\S\n]*\|[^\S\n]*/g, ", ")
    .replace(/^[^\S\n]{0,3}(#{1,6}[^\S\n]+|>[^\S\n]?|[-*+][^\S\n]+|\d+[.)][^\S\n]+)/gm, "")
    .replace(/^[^\S\n]*([-*_][^\S\n]*){3,}$/gm, "")
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2")
    .replace(/^,[^\S\n]*|,[^\S\n]*$/gm, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ $/gm, "")
    .replace(/\n{2,}/g, "\n\n")
    .trim();
}

// Chrome drops an utterance past about 15 seconds and Android caps input length, so queue sentences.
const MAX_CHUNK = 220;

export function speechChunks(text: string) {
  const chunks: string[] = [];
  for (const paragraph of text.split(/\n{2,}/)) {
    let chunk = "";
    for (const sentence of paragraph.match(/[^.!?\n]+(?:[.!?]+["')\]]*|\n|$)\s*/g) ?? []) {
      if (chunk && chunk.length + sentence.length > MAX_CHUNK) {
        chunks.push(chunk.trim());
        chunk = "";
      }
      chunk += sentence;
    }
    if (chunk.trim()) chunks.push(chunk.trim());
  }
  return chunks;
}

/** A platform's speech output. `speak` calls `onEnd` once, after the last chunk or a failure. */
export interface ReadAloudEngine {
  readonly speak: (chunks: readonly string[], onEnd: () => void) => void;
  readonly stop: () => void;
}

export type ReadAloudState = "idle" | "preparing" | "speaking";

/** Resolves to the text to speak, or null to read the reply itself. */
export type ReadAloudSummarizer = (markdown: string) => Promise<string | null>;

const SUMMARY_CACHE_SIZE = 20;

/** One reply reads at a time; a summary is kept per reply so replaying it costs no model call. */
export function createReadAloud(engine: ReadAloudEngine) {
  let active: { readonly id: string; state: ReadAloudState } | null = null;
  const summaries = new Map<string, string>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  const finish = (run: object) => {
    if (active !== run) return;
    active = null;
    notify();
  };

  const speak = (run: NonNullable<typeof active>, text: string) => {
    const chunks = speechChunks(speakableText(text));
    if (chunks.length === 0) return finish(run);
    run.state = "speaking";
    notify();
    engine.speak(chunks, () => finish(run));
  };

  const stop = () => {
    if (active === null) return;
    active = null;
    engine.stop();
    notify();
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    state: (id: string): ReadAloudState => (active?.id === id ? active.state : "idle"),
    stop,
    toggle: (id: string, markdown: string, summarize?: ReadAloudSummarizer) => {
      const wasActive = active?.id === id;
      stop();
      if (wasActive) return;
      const run = { id, state: "preparing" as ReadAloudState };
      active = run;
      const cached = summarize ? summaries.get(id) : undefined;
      if (!summarize || cached !== undefined) return speak(run, cached ?? markdown);
      notify();
      void summarize(markdown)
        .catch(() => null)
        .then((summary) => {
          if (summary?.trim()) {
            summaries.delete(id);
            summaries.set(id, summary);
            const oldest = summaries.keys().next();
            if (summaries.size > SUMMARY_CACHE_SIZE && !oldest.done) summaries.delete(oldest.value);
          }
          if (active === run) speak(run, summary?.trim() ? summary : markdown);
        });
    },
  };
}

export type ReadAloud = ReturnType<typeof createReadAloud>;
