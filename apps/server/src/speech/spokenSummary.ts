import {
  TextGenerationError,
  type SpokenSummaryInput,
  type SpokenSummaryResult,
} from "@t3tools/contracts";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { buildSpokenSummaryPrompt } from "../textGeneration/SpokenSummary.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

export class SpokenSummary extends Context.Service<
  SpokenSummary,
  {
    readonly summarize: (
      input: SpokenSummaryInput,
    ) => Effect.Effect<SpokenSummaryResult, TextGenerationError>;
  }
>()("t3/speech/spokenSummary") {}

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const failure = (detail: string, cause?: unknown) =>
    new TextGenerationError({ operation: "spokenSummary", detail, cause });
  return SpokenSummary.of({
    summarize: Effect.fn("SpokenSummary.summarize")(function* (input) {
      if (input.text.trim().length === 0) return { text: "" };
      const settings = yield* settingsService.getSettings.pipe(
        Effect.mapError((cause) => failure("Could not read model settings.", cause)),
      );
      const providers = yield* providerRegistry.getProviders;
      // Providers run in a working directory; a summary must not read a checkout.
      const cwd = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "t3-spoken-summary-" })
        .pipe(Effect.mapError((cause) => failure("Could not prepare the summary.", cause)));
      const generated = yield* textGeneration.generateTranscriptionPostProcessing({
        cwd,
        prompt: buildSpokenSummaryPrompt(input.text),
        modelSelection: resolveSpeechPostProcessingModelSelection(settings, providers),
      });
      return { text: generated.transcription.trim() };
    }, Effect.scoped),
  });
});

export const layer = Layer.effect(SpokenSummary, make);
