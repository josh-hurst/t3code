// oxlint-disable effecttsgo/node-builtin-import -- Effect has no incremental digest.
import * as NodeCrypto from "node:crypto";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type { HttpClientError } from "effect/http";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as HostProcess from "@t3tools/shared/HostProcess";

import { expandHomePath } from "./os-jank.ts";

export interface PinnedHuggingFaceFile {
  readonly id: string;
  readonly filename: string;
  readonly revision: string;
  readonly size: number;
  readonly sha256: string;
}

export class HuggingFaceFileDownloadError extends Schema.TaggedError<HuggingFaceFileDownloadError>()(
  "HuggingFaceFileDownloadError",
  {
    modelId: Schema.String,
    reason: Schema.Literals(["status", "range", "size", "verification"]),
    status: Schema.optional(Schema.Number),
  },
) {
  override get message(): string {
    return `Model download failed: ${this.reason}${this.status === undefined ? "" : ` ${this.status}`}.`;
  }
}

export interface HuggingFaceFileDownloadProgress {
  readonly onProgress?: (downloaded: number) => void;
  readonly onVerificationStart?: () => void;
}

export interface HuggingFaceModelStoreShape {
  /** Cheap size check for status polls; never hashes the file. */
  readonly isReady: (model: PinnedHuggingFaceFile) => Effect.Effect<boolean>;
  /** The installed file once its SHA-256 has been verified, hashing it on first use. */
  readonly installedPath: (model: PinnedHuggingFaceFile) => Effect.Effect<string | undefined>;
  /** Links a copy the Hugging Face cache or configured local paths already hold; fetches only without one. */
  readonly download: (
    model: PinnedHuggingFaceFile,
    progress?: HuggingFaceFileDownloadProgress,
  ) => Effect.Effect<
    string,
    HuggingFaceFileDownloadError | PlatformError | HttpClientError.HttpClientError
  >;
  /**
   * Installs catalog files already on this machine as symlinks, never copies.
   * `source` is a file or a folder to search; returns the ids it installed.
   */
  readonly link: (
    models: ReadonlyArray<PinnedHuggingFaceFile>,
    source: string,
  ) => Effect.Effect<ReadonlyArray<string>, PlatformError>;
  /** The outside file a linked model points at. */
  readonly linkedFrom: (model: PinnedHuggingFaceFile) => Effect.Effect<string | undefined>;
  /** Removes T3 Code's file or link; a linked file itself is left in place. */
  readonly remove: (model: PinnedHuggingFaceFile) => Effect.Effect<void, PlatformError>;
}

const DOWNLOAD_ATTEMPTS = 3;
const PARTIAL_FILENAME =
  /\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.part$/i;
const LINK_SEARCH_DEPTH = 5;
const LINK_SEARCH_ENTRIES = 5_000;

export const makeHuggingFaceModelStore = Effect.fn("HuggingFaceModelStore.make")(function* (input: {
  readonly directory: string;
  readonly spanPrefix: string;
  readonly extraKnownCopies?: (
    model: PinnedHuggingFaceFile,
    context: { readonly home: string; readonly platform: string; readonly path: Path.Path },
  ) => ReadonlyArray<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;
  const http = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;
  const { directory, spanPrefix } = input;

  // The server already owns this state directory; no download can be active before the store opens.
  for (const name of yield* fs
    .readDirectory(directory, { recursive: true })
    .pipe(Effect.orElseSucceed(() => []))) {
    if (PARTIAL_FILENAME.test(name)) {
      yield* fs.remove(path.join(directory, name), { force: true }).pipe(Effect.ignore);
    }
  }

  const modelPath = (model: PinnedHuggingFaceFile) =>
    path.join(directory, ...model.filename.split("/"));

  const knownCopies = (model: PinnedHuggingFaceFile) => [
    path.join(
      home,
      ".cache",
      "huggingface",
      "hub",
      `models--${model.id.replace("/", "--")}`,
      "snapshots",
      model.revision,
      ...model.filename.split("/"),
    ),
    ...(input.extraKnownCopies?.(model, { home, platform, path }) ?? []),
  ];

  // Files whose digest failed, by identity, so status polls stop calling them ready.
  const corrupt = new Map<string, string>();

  const identity = (model: PinnedHuggingFaceFile, info: FileSystem.File.Info) =>
    [
      model.sha256,
      info.size,
      Option.getOrUndefined(info.mtime)?.getTime(),
      info.dev,
      Option.getOrUndefined(info.ino),
    ].join(":");

  const statFile = (file: string) => fs.stat(file).pipe(Effect.orElseSucceed(() => undefined));

  const expectedFile = (model: PinnedHuggingFaceFile, file: string) =>
    statFile(file).pipe(
      Effect.map((info) =>
        info?.type === "File" && Number(info.size) === model.size ? info : undefined,
      ),
    );

  const digestMatches = Effect.fn(`${spanPrefix}.digest`)(
    function* (model: PinnedHuggingFaceFile, file: string) {
      const hash = NodeCrypto.createHash("sha256");
      yield* fs
        .stream(file)
        .pipe(Stream.runForEach((chunk) => Effect.sync(() => void hash.update(chunk))));
      return hash.digest("hex") === model.sha256;
    },
    Effect.orElseSucceed(() => false),
  );

  // A verified file is trusted while its size, mtime, device and inode are unchanged.
  const verifiedPath = Effect.fn(`${spanPrefix}.verifiedPath`)(function* (
    model: PinnedHuggingFaceFile,
    file: string,
    onVerificationStart?: () => void,
  ) {
    const info = yield* expectedFile(model, file);
    if (!info) return undefined;
    const marker = identity(model, info);
    if (corrupt.get(file) === marker) return undefined;
    const recorded = yield* fs
      .readFileString(`${file}.verified`)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (recorded === marker) return file;
    onVerificationStart?.();
    const valid = yield* digestMatches(model, file);
    if (!valid) corrupt.set(file, marker);
    const current = yield* expectedFile(model, file);
    if (!valid || !current || identity(model, current) !== marker) return undefined;
    yield* fs.writeFileString(`${file}.verified`, marker, { mode: 0o600 }).pipe(Effect.ignore);
    return file;
  });

  const fetchInto = Effect.fn(`${spanPrefix}.fetch`)(function* (
    model: PinnedHuggingFaceFile,
    url: string,
    partialPath: string,
    offset: number,
    onProgress?: (downloaded: number) => void,
  ) {
    const request = HttpClientRequest.get(url).pipe(
      offset > 0 ? HttpClientRequest.setHeader("Range", `bytes=${offset}-`) : (r) => r,
    );
    const response = yield* http.execute(request);
    const resumed = offset > 0 && response.status === 206;
    if (!resumed && response.status !== 200)
      return yield* new HuggingFaceFileDownloadError({
        modelId: model.id,
        reason: "status",
        status: response.status,
      });
    if (resumed) {
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers["content-range"] ?? "");
      if (
        !range ||
        Number(range[1]) !== offset ||
        Number(range[2]) !== model.size - 1 ||
        Number(range[3]) !== model.size
      )
        return yield* new HuggingFaceFileDownloadError({ modelId: model.id, reason: "range" });
    }
    const start = resumed ? offset : 0;
    const contentLength = response.headers["content-length"];
    if (
      contentLength !== undefined &&
      Number.isFinite(Number(contentLength)) &&
      Number(contentLength) !== model.size - start
    )
      return yield* new HuggingFaceFileDownloadError({ modelId: model.id, reason: "size" });
    let downloaded = start;
    onProgress?.(downloaded);
    yield* response.stream.pipe(
      Stream.tap((chunk) => {
        downloaded += chunk.byteLength;
        if (downloaded > model.size)
          return Effect.fail(
            new HuggingFaceFileDownloadError({ modelId: model.id, reason: "size" }),
          );
        onProgress?.(downloaded);
        return Effect.void;
      }),
      Stream.run(fs.sink(partialPath, { flag: resumed ? "a" : "w", mode: 0o600 })),
    );
    return downloaded;
  });

  const filesUnder = Effect.fn(`${spanPrefix}.filesUnder`)(function* (source: string) {
    const files: Array<{ readonly file: string; readonly size: number }> = [];
    const pending = [{ entry: source, depth: LINK_SEARCH_DEPTH }];
    for (let visited = 0; pending.length > 0 && visited < LINK_SEARCH_ENTRIES; visited += 1) {
      const { entry, depth } = pending.pop()!;
      const info = yield* statFile(entry);
      if (info?.type === "File") files.push({ file: entry, size: Number(info.size) });
      if (info?.type !== "Directory" || depth === 0) continue;
      for (const name of yield* fs.readDirectory(entry).pipe(Effect.orElseSucceed(() => [])))
        pending.push({ entry: path.join(entry, name), depth: depth - 1 });
    }
    return files;
  });

  const realPath = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => undefined));

  const link: HuggingFaceModelStoreShape["link"] = Effect.fn(`${spanPrefix}.link`)(
    function* (models, source) {
      const resolve = (input: string) =>
        expandHomePath(input).pipe(
          Effect.map((expanded) => path.resolve(expanded)),
          Effect.provideService(Path.Path, path),
          Effect.provideService(HostProcess.HomeDirectory, home),
        );
      const literal = yield* resolve(source);
      // A pasted path often carries stray edge whitespace; a name that really has it wins.
      const root =
        (yield* statFile(literal)) || source.trim() === source
          ? literal
          : yield* resolve(source.trim());
      yield* fs.makeDirectory(directory, { recursive: true });
      const linked: string[] = [];
      for (const { file, size } of yield* filesUnder(root)) {
        for (const model of models) {
          if (model.size !== size || linked.includes(model.id)) continue;
          const finalPath = modelPath(model);
          yield* fs.makeDirectory(path.dirname(finalPath), { recursive: true });
          // Pointing at T3 Code's own model folder must not replace a file with a link to itself.
          if ((yield* realPath(file)) === (yield* realPath(finalPath))) continue;
          if (yield* verifiedPath(model, finalPath)) continue;
          const hashed = yield* expectedFile(model, file);
          if (!hashed || !(yield* digestMatches(model, file))) continue;
          // Staged then renamed, so a failed link never removes the file already installed.
          const staged = `${finalPath}.${yield* random.uuidV4()}.part`;
          // Windows grants symlinks only to privileged accounts; a hard link also shares the bytes.
          const hardLinked = yield* fs.symlink(file, staged).pipe(
            Effect.as(false),
            Effect.catch(() => fs.link(file, staged).pipe(Effect.as(true))),
          );
          const current = yield* expectedFile(model, staged);
          const marker = identity(model, hashed);
          if (!current || identity(model, current) !== marker) {
            yield* fs.remove(staged, { force: true });
            continue;
          }
          yield* fs.rename(staged, finalPath);
          // A hard link cannot be read back, so its origin is recorded beside it.
          yield* (
            hardLinked
              ? fs.writeFileString(`${finalPath}.source`, file, { mode: 0o600 })
              : fs.remove(`${finalPath}.source`, { force: true })
          ).pipe(Effect.ignore);
          yield* fs
            .writeFileString(`${finalPath}.verified`, marker, { mode: 0o600 })
            .pipe(Effect.ignore);
          linked.push(model.id);
        }
      }
      return linked;
    },
  );

  const download: HuggingFaceModelStoreShape["download"] = Effect.fn(`${spanPrefix}.download`)(
    function* (model, progress = {}) {
      yield* Effect.annotateCurrentSpan({ modelId: model.id });
      const finalPath = modelPath(model);
      yield* fs.makeDirectory(path.dirname(finalPath), { recursive: true });
      if (yield* verifiedPath(model, finalPath, progress.onVerificationStart)) return finalPath;
      for (const copy of knownCopies(model)) {
        const linked = yield* link([model], copy).pipe(Effect.orElseSucceed(() => []));
        if (linked.length > 0) return finalPath;
      }
      // A fixed name lets a later download, or one after a restart, resume the bytes received.
      const partialPath = `${finalPath}.part`;
      const url = `https://huggingface.co/${model.id}/resolve/${model.revision}/${model.filename}`;
      return yield* Effect.gen(function* () {
        // Transport and disk failures resume from the partial file; a bad response does not.
        // Only attempts that receive nothing count against the budget.
        for (let failures = 0; ;) {
          const offset = Number((yield* statFile(partialPath))?.size ?? 0);
          if (offset === model.size) break;
          const downloaded = yield* fetchInto(
            model,
            url,
            partialPath,
            offset,
            progress.onProgress,
          ).pipe(
            Effect.catchIf(
              (error) => error._tag !== "HuggingFaceFileDownloadError",
              (error) => Effect.succeed(error),
            ),
          );
          if (downloaded === model.size) break;
          const received = Number((yield* statFile(partialPath))?.size ?? 0);
          failures = received > offset ? 0 : failures + 1;
          if (failures < DOWNLOAD_ATTEMPTS) continue;
          if (typeof downloaded === "number") break;
          return yield* downloaded;
        }
        progress.onVerificationStart?.();
        const complete = yield* expectedFile(model, partialPath);
        if (!complete || !(yield* digestMatches(model, partialPath)))
          return yield* new HuggingFaceFileDownloadError({
            modelId: model.id,
            reason: "verification",
          });
        yield* fs.rename(partialPath, finalPath);
        yield* fs.remove(`${finalPath}.source`, { force: true }).pipe(Effect.ignore);
        // Rename changes file metadata, so record the verified file's final identity.
        const info = yield* fs.stat(finalPath);
        yield* fs
          .writeFileString(`${finalPath}.verified`, identity(model, info), { mode: 0o600 })
          .pipe(Effect.ignore);
        return finalPath;
      }).pipe(
        // Bytes that do not match the catalog are discarded; an error status keeps them.
        Effect.tapError((error) =>
          error._tag === "HuggingFaceFileDownloadError" && error.reason !== "status"
            ? fs.remove(partialPath, { force: true }).pipe(Effect.ignore)
            : Effect.void,
        ),
      );
    },
  );

  return {
    link,
    linkedFrom: Effect.fn(`${spanPrefix}.linkedFrom`)((model) =>
      fs.readLink(modelPath(model)).pipe(
        Effect.catch(() => fs.readFileString(`${modelPath(model)}.source`)),
        Effect.orElseSucceed(() => undefined),
      ),
    ),
    isReady: Effect.fn(`${spanPrefix}.isReady`)((model) =>
      expectedFile(model, modelPath(model)).pipe(
        Effect.map(
          (info) => info !== undefined && corrupt.get(modelPath(model)) !== identity(model, info),
        ),
      ),
    ),
    installedPath: Effect.fn(`${spanPrefix}.installedPath`)((model) =>
      verifiedPath(model, modelPath(model)),
    ),
    download,
    remove: Effect.fn(`${spanPrefix}.remove`)(function* (model) {
      const file = modelPath(model);
      yield* fs.remove(file, { force: true });
      yield* fs.remove(`${file}.verified`, { force: true });
      yield* fs.remove(`${file}.source`, { force: true });
      yield* fs.remove(`${file}.part`, { force: true });
    }),
  } satisfies HuggingFaceModelStoreShape;
});
