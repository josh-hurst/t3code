import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

export type StudioPlayLuauName = "payload" | "simulator-start" | "simulator-restore";

export type StudioPlayLuauReader = (
  name: StudioPlayLuauName,
) => Effect.Effect<string, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path>;

// The server bundle ships only dist/, so its build replaces this module with one that has the
// files' text inlined (`t3code:studio-play-luau` in apps/server/vite.config.ts).
export const StudioPlayLuau = Context.Reference<StudioPlayLuauReader>("t3/studioPlay/Luau", {
  defaultValue: () => (name) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      return yield* fileSystem.readFileString(
        path.join(import.meta.dirname, "luau", `${name}.luau`),
      );
    }),
});
