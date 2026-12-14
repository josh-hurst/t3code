// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- The fork release CLI runs system tools and reports build progress.
// Stages signed macOS (Apple silicon and Intel) and unsigned Windows fork builds
// for testing before publication.
//   vp run release:fork [--install] [--arch x64]
//   vp run release:fork install <version> [--app /Applications/Example.app]
//   vp run release:fork publish <version>
//   vp run release:fork rollback [--app /Applications/Example.app]
//
// --arch x64 builds only an Intel Mac release, as a stopgap. It is published without becoming
// the latest release, because installed apps update from the latest one and it
// serves neither Apple silicon nor Windows.
//
// HEAD must be committed and pushed to the fork. Settings come from the shell
// or the gitignored .env:
//
//   T3CODE_DESKTOP_APP_ID        bundle ID registered to your Apple team (required;
//                                the official one belongs to T3 Tools)
//   T3CODE_DESKTOP_PRODUCT_NAME  app name, so it installs beside the official app
//                                (default: T3 Code)
//   T3CODE_FORK_REPOSITORY       owner/repo to publish to (default: the `fork`
//                                remote, else `origin`)
//   T3CODE_FORK_KEEP_LOCAL_RELEASES
//                                number of local release-fork/<version> directories
//                                to keep after build/publish (default: 2 after build,
//                                1 after publish; set to "all" to disable pruning)
//
// Signing uses a "Developer ID Application" certificate from the login
// keychain, or CSC_LINK + CSC_KEY_PASSWORD. Notarization needs either
// APPLE_API_KEY (path to the .p8) + APPLE_API_KEY_ID + APPLE_API_ISSUER, or
// APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID.
//
// The Windows build is cross-compiled. It needs the Rust target
// x86_64-pc-windows-msvc, cargo-xwin, Homebrew's llvm and lld (for clang-cl and
// lld-link), and Rosetta, because electron-builder's makensis is x86_64 only.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";

import { loadRepoEnv } from "./lib/public-config.ts";
import { prepareForkApplicationInstall } from "./install-fork-release.ts";
import {
  mergePlatformUpdateManifests,
  parsePlatformUpdateManifest,
  serializePlatformUpdateManifest,
} from "./merge-update-manifests.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const OFFICIAL_REPOSITORY = "pingdotgg/t3code";
const OFFICIAL_APP_ID = "com.t3tools.t3code";
const DEFAULT_FORK_PRODUCT_NAME = "T3 Code";
// Each base version leaves room for this many fork releases before the next
// official version, so fork versions always sort after the one they build on.
const RELEASES_PER_BASE_VERSION = 1000;
const DEFAULT_LOCAL_RELEASES_AFTER_BUILD = 2;
const DEFAULT_LOCAL_RELEASES_AFTER_PUBLISH = 1;

const ForkRelease = Schema.Struct({
  version: Schema.String,
  repository: Schema.String,
  commit: Schema.String,
  appId: Schema.String,
  productName: Schema.String,
  // Absent in candidates staged before Intel builds existed.
  macArch: Schema.optional(Schema.Literals(["arm64", "x64"])),
  assets: Schema.Record(Schema.String, Schema.String),
});
const decodeForkRelease = Schema.decodeUnknownSync(Schema.fromJsonString(ForkRelease));
const decodeDraft = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      isDraft: Schema.Boolean,
      tagName: Schema.String,
      targetCommitish: Schema.String,
      assets: Schema.Array(
        Schema.Struct({ name: Schema.String, digest: Schema.NullOr(Schema.String) }),
      ),
    }),
  ),
);

async function digest(file: string) {
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

const assetEnding = (assets: Readonly<Record<string, string>>, ending: string) =>
  Object.keys(assets).find((name) => name.endsWith(ending));

// Only a release that serves Apple silicon and Windows may become the update feed.
const isFullRelease = (release: typeof ForkRelease.Type) =>
  (release.macArch ?? "arm64") === "arm64";

export async function stageForkRelease(
  directory: string,
  candidate: Omit<typeof ForkRelease.Type, "assets">,
  execute: (args: ReadonlyArray<string>) => string,
) {
  const assets: Record<string, string> = {};
  for (const name of NodeFS.readdirSync(directory)) {
    if (/\.(dmg|zip|exe|blockmap)$/.test(name) || /^latest(-mac)?\.yml$/.test(name)) {
      assets[name] = await digest(NodePath.join(directory, name));
    }
  }
  const macArch = candidate.macArch ?? "arm64";
  const required =
    macArch === "arm64"
      ? ["latest-mac.yml", "latest.yml", "-arm64.zip", "-x64.zip", "-arm64.dmg", "-x64.dmg", ".exe"]
      : ["latest-mac.yml", `-${macArch}.zip`, ".dmg"];
  for (const name of required) {
    if (!assetEnding(assets, name)) {
      throw new Error(`The build did not produce a ${name} file in ${directory}.`);
    }
  }
  // Installed Macs pick their arch's file from latest-mac.yml; a missing one
  // fails with ERR_UPDATER_NO_FILES_PROVIDED (0.1.9022 on Intel).
  if (macArch === "arm64") {
    const feed = NodeFS.readFileSync(NodePath.join(directory, "latest-mac.yml"), "utf8");
    for (const ending of ["-arm64.zip", "-x64.zip"]) {
      if (!feed.includes(assetEnding(assets, ending)!)) {
        throw new Error(`latest-mac.yml does not list the ${ending.slice(1)} build.`);
      }
    }
  }
  const release = { ...candidate, macArch, assets };
  NodeFS.writeFileSync(
    NodePath.join(directory, "candidate.json"),
    JSON.stringify(release, null, 2),
  );
  execute([
    "release",
    "create",
    `v${release.version}`,
    "--repo",
    release.repository,
    "--target",
    release.commit,
    "--title",
    `${release.productName} ${release.version}`,
    "--notes",
    isFullRelease(release)
      ? `Built from ${release.commit.slice(0, 12)}. Windows: run ${assetEnding(assets, ".exe")}; it is not code-signed, so if Windows shows "Windows protected your PC", click More info, then Run anyway. macOS: open the arm64 DMG on Apple silicon or the x64 DMG on Intel, and drag ${release.productName} to Applications. Installed apps update themselves.`
      : `Built from ${release.commit.slice(0, 12)}. macOS (Intel) only: open the DMG and drag ${release.productName} to Applications.`,
    "--draft",
    ...Object.keys(assets).map((name) => NodePath.join(directory, name)),
  ]);
  return release;
}

export async function readForkRelease(directory: string) {
  const release = decodeForkRelease(
    NodeFS.readFileSync(NodePath.join(directory, "candidate.json"), "utf8"),
  );
  if (release.repository.toLowerCase() === OFFICIAL_REPOSITORY) {
    throw new Error(`Refusing to publish to ${OFFICIAL_REPOSITORY}.`);
  }
  for (const [name, expected] of Object.entries(release.assets)) {
    if (
      NodePath.basename(name) !== name ||
      (await digest(NodePath.join(directory, name))) !== expected
    ) {
      throw new Error(`Release artifact ${name} changed after staging; build a new candidate.`);
    }
  }
  return release;
}

export const forkReleaseMacArchive = (release: typeof ForkRelease.Type) =>
  assetEnding(release.assets, `-${release.macArch ?? "arm64"}.zip`)!;

export async function publishForkRelease(
  directory: string,
  execute: (args: ReadonlyArray<string>) => string,
) {
  const release = await readForkRelease(directory);
  const draft = decodeDraft(
    execute([
      "release",
      "view",
      `v${release.version}`,
      "--repo",
      release.repository,
      "--json",
      "isDraft,tagName,targetCommitish,assets",
    ]),
  );
  if (!draft.isDraft) throw new Error("This release is no longer a draft.");
  if (draft.tagName !== `v${release.version}` || draft.targetCommitish !== release.commit) {
    throw new Error("The draft no longer targets this candidate's commit.");
  }
  if (
    draft.assets.length !== Object.keys(release.assets).length ||
    draft.assets.some((asset) => asset.digest !== `sha256:${release.assets[asset.name]}`)
  ) {
    throw new Error("The draft's artifacts do not match the saved candidate; refusing to publish.");
  }
  execute([
    "release",
    "edit",
    `v${release.version}`,
    "--repo",
    release.repository,
    "--draft=false",
    isFullRelease(release) ? "--latest" : "--latest=false",
  ]);
}

const fail = (message: string): never => {
  console.error(`release:fork: ${message}`);
  process.exit(1);
};

const run = (command: string, args: ReadonlyArray<string>) =>
  NodeChildProcess.spawnSync(command, args, { cwd: root, encoding: "utf8" });

const output = (command: string, args: ReadonlyArray<string>) => {
  const result = run(command, args);
  if (result.status !== 0) fail(`${command} ${args.join(" ")} failed:\n${result.stderr.trim()}`);
  return result.stdout.trim();
};

export function repositoryFromRemoteUrl(url: string): string | undefined {
  return /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1];
}

// Fork version for release `index` (1-based) on top of official `baseVersion`:
// 0.1.2 -> 0.1.2001, 0.1.2002, ... A plain x.y.z keeps electron-updater on its
// stable path, which prerelease suffixes would leave.
export function forkReleaseVersion(baseVersion: string, index: number): string | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(baseVersion);
  if (!match || index < 1 || index >= RELEASES_PER_BASE_VERSION) return undefined;
  const patch = Number(match[3]) * RELEASES_PER_BASE_VERSION + index;
  return `${match[1]}.${match[2]}.${patch}`;
}

export function nextForkReleaseIndex(baseVersion: string, tags: ReadonlyArray<string>): number {
  let latest = 0;
  for (let index = 1; index < RELEASES_PER_BASE_VERSION; index += 1) {
    if (tags.includes(`v${forkReleaseVersion(baseVersion, index)}`)) latest = index;
  }
  return latest + 1;
}

function parseSemverTuple(name: string): readonly [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(name);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemverDesc(a: string, b: string): number {
  const ta = parseSemverTuple(a)!;
  const tb = parseSemverTuple(b)!;
  return tb[0] - ta[0] || tb[1] - ta[1] || tb[2] - ta[2];
}

export function parseKeepLocalReleases(
  raw: string | undefined,
  fallback: number,
): number | undefined {
  const trimmed = raw?.trim().toLowerCase();
  if (!trimmed) return fallback;
  if (trimmed === "all" || trimmed === "infinity") return undefined;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid T3CODE_FORK_KEEP_LOCAL_RELEASES value "${raw}"; use a positive integer or "all".`,
    );
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(
      `Invalid T3CODE_FORK_KEEP_LOCAL_RELEASES value "${raw}"; use a positive integer or "all".`,
    );
  }
  return parsed;
}

export function pruneLocalForkReleases(
  releaseRoot: string,
  options: {
    readonly keepCount?: number | undefined;
    readonly keepVersions?: ReadonlyArray<string>;
  },
): ReadonlyArray<string> {
  if (options.keepCount === undefined || !NodeFS.existsSync(releaseRoot)) return [];
  const versions = NodeFS.readdirSync(releaseRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && parseSemverTuple(entry.name) !== undefined)
    .map((entry) => entry.name)
    .sort(compareSemverDesc);
  const keep = new Set<string>(versions.slice(0, Math.max(1, options.keepCount)));
  for (const version of options.keepVersions ?? []) keep.add(version);
  const removed: Array<string> = [];
  for (const version of versions) {
    if (keep.has(version)) continue;
    NodeFS.rmSync(NodePath.join(releaseRoot, version), { recursive: true, force: true });
    removed.push(version);
  }
  return removed;
}

async function main() {
  const { positionals, values } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: {
      install: { type: "boolean" },
      app: { type: "string" },
      arch: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(
      "Usage: vp run release:fork [--install] [--arch arm64|x64]\n       vp run release:fork install <version> [--app <path>]\n       vp run release:fork publish <version>\n       vp run release:fork rollback [--app <path>]",
    );
    return;
  }
  const [action = "build", versionArg] = positionals;
  if (
    !["build", "install", "publish", "rollback"].includes(action) ||
    positionals.length > 2 ||
    (action === "install" || action === "publish"
      ? !versionArg || !/^\d+\.\d+\.\d+$/.test(versionArg)
      : versionArg !== undefined) ||
    (values.install && action !== "build") ||
    (values.arch !== undefined &&
      (action !== "build" || !["arm64", "x64"].includes(values.arch))) ||
    (values.arch === "x64" && values.install) ||
    (values.app && (action === "publish" || (action === "build" && !values.install)))
  ) {
    fail("Use --help for the build, install, publish, and rollback commands.");
  }
  const gh = (args: ReadonlyArray<string>) => output("gh", args);
  const env = loadRepoEnv();
  if (action === "publish") {
    const releaseRoot = NodePath.join(root, "release-fork");
    await publishForkRelease(NodePath.join(releaseRoot, versionArg!), gh);
    console.log(`release:fork: published ${versionArg}`);
    const pruned = pruneLocalForkReleases(releaseRoot, {
      keepCount: parseKeepLocalReleases(
        env.T3CODE_FORK_KEEP_LOCAL_RELEASES,
        DEFAULT_LOCAL_RELEASES_AFTER_PUBLISH,
      ),
      keepVersions: [versionArg!],
    });
    if (pruned.length > 0) {
      console.log(`release:fork: pruned old local builds: ${pruned.join(", ")}`);
    }
    return;
  }
  const officialProductName = (
    JSON.parse(NodeFS.readFileSync(NodePath.join(root, "apps/desktop/package.json"), "utf8")) as {
      productName: string;
    }
  ).productName;
  const productName = env.T3CODE_DESKTOP_PRODUCT_NAME?.trim() || DEFAULT_FORK_PRODUCT_NAME;
  if (productName === officialProductName) {
    fail(`Set T3CODE_DESKTOP_PRODUCT_NAME to a name other than ${officialProductName}.`);
  }
  if (action === "install" || action === "rollback") {
    const release =
      action === "install"
        ? await readForkRelease(NodePath.join(root, "release-fork", versionArg!))
        : undefined;
    const appId =
      (release?.appId ?? env.T3CODE_DESKTOP_APP_ID?.trim()) ||
      fail("Set T3CODE_DESKTOP_APP_ID to your fork's bundle ID.");
    if (appId === OFFICIAL_APP_ID) fail("Set T3CODE_DESKTOP_APP_ID to your fork's bundle ID.");
    prepareForkApplicationInstall({
      appId,
      destination: NodePath.resolve(
        values.app ?? NodePath.join("/Applications", `${release?.productName ?? productName}.app`),
      ),
      ...(release
        ? {
            archive: NodePath.join(
              root,
              "release-fork",
              versionArg!,
              forkReleaseMacArchive(release),
            ),
            version: release.version,
          }
        : {}),
    });
    return;
  }

  const repository =
    env.T3CODE_FORK_REPOSITORY?.trim() ||
    ["fork", "origin"]
      .map((remote) => run("git", ["remote", "get-url", remote]))
      .filter((result) => result.status === 0)
      .map((result) => repositoryFromRemoteUrl(result.stdout))
      .find((value) => value !== undefined);
  if (!repository) fail("Set T3CODE_FORK_REPOSITORY to the fork's owner/repo.");
  if (repository!.toLowerCase() === OFFICIAL_REPOSITORY) {
    fail(`Refusing to publish to ${OFFICIAL_REPOSITORY}. Set T3CODE_FORK_REPOSITORY.`);
  }

  const appId =
    env.T3CODE_DESKTOP_APP_ID?.trim() ||
    fail("Set T3CODE_DESKTOP_APP_ID to your fork's bundle ID.");
  if (appId === OFFICIAL_APP_ID) {
    fail(
      "Set T3CODE_DESKTOP_APP_ID to a bundle ID registered to your Apple team, e.g. com.yourname.t3code.",
    );
  }

  // Without these the app builds fine but silently hides T3 Connect sign-in (0.1.9022).
  const missingConnectConfig = [
    "VITE_CLERK_PUBLISHABLE_KEY",
    "VITE_CLERK_JWT_TEMPLATE",
    "VITE_T3CODE_RELAY_URL",
  ].filter((key) => !env[key]?.trim());
  if (missingConnectConfig.length > 0) {
    fail(
      `T3 Connect config is missing (${missingConnectConfig.join(", ")}). Set T3CODE_CLERK_PUBLISHABLE_KEY, T3CODE_CLERK_JWT_TEMPLATE and T3CODE_RELAY_URL in .env or .env.local.`,
    );
  }

  const notarizes =
    (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) ||
    (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID);
  if (!notarizes) {
    fail(
      "Notarization credentials are missing. Set APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER, or APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID.",
    );
  }
  if (
    !env.CSC_LINK &&
    !output("security", ["find-identity", "-v", "-p", "codesigning"]).includes(
      "Developer ID Application",
    )
  ) {
    fail('No "Developer ID Application" certificate in the keychain, and CSC_LINK is not set.');
  }

  const crossToolPath = [
    "/opt/homebrew/opt/llvm/bin",
    "/opt/homebrew/opt/lld/bin",
    env.PATH ?? process.env.PATH ?? "",
  ].join(":");
  const windowsToolchain = [
    ["cargo", ["xwin", "--version"]],
    ["lld-link", ["--version"]],
    ["clang-cl", ["--version"]],
    ["arch", ["-x86_64", "/usr/bin/true"]],
  ] as const;
  for (const [command, args] of values.arch === "x64" ? [] : windowsToolchain) {
    const probe = NodeChildProcess.spawnSync(command, args, {
      env: { ...env, PATH: crossToolPath },
      stdio: "ignore",
    });
    if (probe.status !== 0) {
      fail(
        `${command} is missing for the Windows build. Install: rustup target add x86_64-pc-windows-msvc, cargo install --locked cargo-xwin, brew install llvm lld, softwareupdate --install-rosetta.`,
      );
    }
  }

  // `vp run dev` rebuilds apps/desktop/dist-electron while the release copies
  // it, which shipped apps without main.cjs (0.1.2002).
  const desktopDir = NodePath.join(root, "apps/desktop");
  const desktopWatchers = run("lsof", ["-a", "-d", "cwd", "-c", "node", "-Fn"])
    .stdout.split("\n")
    .filter((line) => line === `n${desktopDir}`);
  if (desktopWatchers.length > 0) {
    fail("Stop the desktop dev server (vp run dev) in this checkout first; it rewrites the build.");
  }

  if (output("git", ["status", "--porcelain"]) !== "") {
    fail("Commit or stash your changes first; a release is built from HEAD.");
  }
  const commit = output("git", ["rev-parse", "HEAD"]);
  if (run("gh", ["api", `repos/${repository}/commits/${commit}`, "--silent"]).status !== 0) {
    fail(`Push ${commit.slice(0, 12)} to ${repository} first.`);
  }

  const baseVersion = (
    JSON.parse(NodeFS.readFileSync(NodePath.join(root, "apps/server/package.json"), "utf8")) as {
      version: string;
    }
  ).version;
  const tags = output("gh", [
    "release",
    "list",
    "--repo",
    repository!,
    "--limit",
    "1000",
    "--json",
    "tagName",
    "--jq",
    ".[].tagName",
  ]).split("\n");
  const releaseRoot = NodePath.join(root, "release-fork");
  if (NodeFS.existsSync(releaseRoot)) {
    tags.push(...NodeFS.readdirSync(releaseRoot).map((name) => `v${name}`));
  }
  const version =
    forkReleaseVersion(baseVersion, nextForkReleaseIndex(baseVersion, tags)) ??
    fail(`Cannot derive a fork version from ${baseVersion}.`);

  const outputDir = NodePath.join(root, "release-fork", version);
  NodeFS.mkdirSync(releaseRoot, { recursive: true });
  NodeFS.mkdirSync(outputDir);
  console.log(`release:fork: building ${version} for ${repository}`);
  const buildEnv = {
    ...env,
    T3CODE_DESKTOP_APP_ID: appId,
    T3CODE_DESKTOP_PRODUCT_NAME: productName,
    T3CODE_DESKTOP_UPDATE_REPOSITORY: repository,
  };
  const buildDesktop = (
    args: ReadonlyArray<string>,
    extraEnv: Record<string, string> = {},
    directory = outputDir,
  ) => {
    const build = NodeChildProcess.spawnSync(
      "node",
      [
        "scripts/build-desktop-artifact.ts",
        ...args,
        "--build-version",
        version,
        "--output-dir",
        directory,
      ],
      { cwd: root, stdio: "inherit", env: { ...buildEnv, ...extraEnv } },
    );
    if (build.status !== 0) fail(`The desktop build (${args.join(" ")}) failed.`);
  };

  const macArch = values.arch === "x64" ? "x64" : "arm64";
  buildDesktop(["--platform", "mac", "--target", "dmg", "--arch", macArch, "--signed"]);

  if (macArch === "arm64") {
    // Both Mac builds write latest-mac.yml, so Intel builds aside and its
    // feed is merged in, arm64 first, as the official release does.
    const intelDir = NodePath.join(outputDir, "x64");
    buildDesktop(
      ["--platform", "mac", "--target", "dmg", "--arch", "x64", "--signed"],
      {},
      intelDir,
    );
    const feedPath = NodePath.join(outputDir, "latest-mac.yml");
    const intelFeedPath = NodePath.join(intelDir, "latest-mac.yml");
    NodeFS.writeFileSync(
      feedPath,
      serializePlatformUpdateManifest(
        "mac",
        mergePlatformUpdateManifests(
          "mac",
          parsePlatformUpdateManifest("mac", NodeFS.readFileSync(feedPath, "utf8"), feedPath),
          parsePlatformUpdateManifest(
            "mac",
            NodeFS.readFileSync(intelFeedPath, "utf8"),
            intelFeedPath,
          ),
        ),
      ),
    );
    for (const name of NodeFS.readdirSync(intelDir)) {
      if (/-x64\.(dmg|zip)(\.blockmap)?$/.test(name)) {
        NodeFS.renameSync(NodePath.join(intelDir, name), NodePath.join(outputDir, name));
      }
    }
    NodeFS.rmSync(intelDir, { recursive: true });

    // The build script's own cargo call cannot link MSVC binaries off Windows,
    // so the resource monitor is built with cargo-xwin first, as CI does.
    const monitor = NodeChildProcess.spawnSync(
      "cargo",
      [
        "xwin",
        "build",
        "--locked",
        "--release",
        "--manifest-path",
        "native/resource-monitor/Cargo.toml",
        "--target",
        "x86_64-pc-windows-msvc",
      ],
      { cwd: root, stdio: "inherit", env: { ...env, PATH: crossToolPath } },
    );
    if (monitor.status !== 0) fail("Building the Windows resource monitor failed.");
    buildDesktop(["--platform", "win", "--target", "nsis", "--arch", "x64"], {
      T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR: "1",
    });
  }

  const release = await stageForkRelease(
    outputDir,
    { version, repository: repository!, commit, appId, productName, macArch },
    gh,
  );
  console.log(
    `release:fork: staged ${version}; users will keep receiving the previous release.\nTest locally: vp run release:fork install ${version}\nPublish after testing: vp run release:fork publish ${version}`,
  );
  if (values.install) {
    prepareForkApplicationInstall({
      appId,
      destination: NodePath.resolve(
        values.app ?? NodePath.join("/Applications", `${productName}.app`),
      ),
      archive: NodePath.join(outputDir, forkReleaseMacArchive(release)),
      version,
    });
  }
  const pruned = pruneLocalForkReleases(releaseRoot, {
    keepCount: parseKeepLocalReleases(
      env.T3CODE_FORK_KEEP_LOCAL_RELEASES,
      DEFAULT_LOCAL_RELEASES_AFTER_BUILD,
    ),
    keepVersions: [version],
  });
  if (pruned.length > 0) {
    console.log(`release:fork: pruned old local builds: ${pruned.join(", ")}`);
  }
}

if (import.meta.main)
  main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
