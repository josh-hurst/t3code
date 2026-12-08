// Smoke test for t3-studio-stream against its own unfocused test window; children are stopped by PID.
// Flags: --latency (drawn -> decoded at 1280 wide @60 and @120), --studio (real Studio window only), --verbose.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const root = NodePath.resolve(here, "..");
const repo = NodePath.resolve(root, "../..");
const flags = new Set(process.argv.slice(2));
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone script; the helper is built for the host arch.
const helperPath = NodePath.join(root, "build", process.arch, "t3-studio-stream");
const toolDir = NodePath.join(here, "build");
const children = new Set();
const results = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => performance.now();

async function until(predicate, ms, what) {
  const deadline = now() + ms;
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (now() > deadline) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await sleep(5);
  }
}

function check(name, pass, detail = "") {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

function build() {
  NodeChildProcess.execFileSync(
    process.execPath,
    [NodePath.join(repo, "apps/desktop/scripts/build-studio-stream.mjs")],
    { stdio: "inherit" },
  );
  NodeFS.mkdirSync(toolDir, { recursive: true });
  for (const [name, source] of [
    ["test-window", "TestWindow.swift"],
    ["probe", "Probe.swift"],
  ]) {
    const output = NodePath.join(toolDir, name);
    const input = NodePath.join(here, source);
    const stale =
      !NodeFS.existsSync(output) ||
      NodeFS.statSync(output).mtimeMs < NodeFS.statSync(input).mtimeMs;
    if (stale)
      NodeChildProcess.execFileSync(
        "xcrun",
        ["swiftc", "-O", "-swift-version", "5", input, "-o", output],
        { stdio: ["ignore", "ignore", "inherit"] },
      );
  }
}

function launch(command, argv, label) {
  const child = NodeChildProcess.spawn(command, argv, { stdio: ["pipe", "pipe", "pipe"] });
  const proc = { child, label, out: [], err: [], exit: null };
  children.add(child);
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => proc.out.push(line));
  NodeReadline.createInterface({ input: child.stderr }).on("line", (line) => {
    proc.err.push(line);
    if (flags.has("--verbose")) console.error(`[${label}] ${line}`);
  });
  child.on("exit", (code, signal) => {
    proc.exit = { code, signal };
    children.delete(child);
  });
  return proc;
}

function stop(proc) {
  if (proc && !proc.exit) proc.child.kill("SIGTERM");
}

process.on("exit", () => {
  for (const child of children) child.kill("SIGTERM");
});
process.on("SIGINT", () => process.exit(130));

function jsonLines(lines, from = 0) {
  return lines.slice(from).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

function cropLines(proc, from = 0) {
  return proc.err
    .slice(from)
    .filter((line) => line.includes("crop {"))
    .map((line) => JSON.parse(line.slice(line.indexOf("{"))));
}

function connect(url) {
  const client = {
    messages: [],
    frames: [],
    texts: [],
    open: false,
    closed: false,
    autoAck: true,
    received: 0,
  };
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  client.ws = ws;
  ws.onopen = () => (client.open = true);
  ws.onclose = () => (client.closed = true);
  ws.onerror = () => (client.error = true);
  ws.onmessage = (event) => {
    const t = now();
    if (typeof event.data === "string") {
      const message = { text: event.data, json: JSON.parse(event.data), t };
      client.messages.push(message);
      client.texts.push(message);
      return;
    }
    const bytes = new Uint8Array(event.data);
    const view = new DataView(event.data);
    const frame = {
      tag: bytes[0],
      seq: view.getUint32(1),
      age: view.getUint16(5),
      size: bytes.length - 7,
      t,
    };
    client.messages.push(frame);
    client.frames.push(frame);
    if (frame.tag !== 1) {
      client.received += 1;
      if (client.autoAck && client.received % 4 === 0) client.send({ t: "ack", seq: frame.seq });
    }
  };
  client.send = (message) =>
    ws.send(typeof message === "string" ? message : JSON.stringify(message));
  return client;
}

/** Fake Studio payload: answers calib by painting the test window magenta. */
function fakeStudio(base, testWindow) {
  const studio = connect(`${base}/studio?token=${token}`);
  studio.autoCalibrate = true;
  studio.calibrations = 0;
  const original = studio.ws.onmessage;
  studio.ws.onmessage = async (event) => {
    original(event);
    if (!studio.autoCalibrate || typeof event.data !== "string") return;
    const message = JSON.parse(event.data);
    if (message.t !== "calib") return;
    if (message.show) {
      const mark = testWindow.out.length;
      testWindow.child.stdin.write("magenta on\n");
      await until(
        () => jsonLines(testWindow.out, mark).some((m) => m.magenta === true),
        2000,
        "magenta on",
      );
      await sleep(100);
      studio.send({ t: "calib", shown: true });
    } else {
      studio.calibrations += 1;
      testWindow.child.stdin.write("magenta off\n");
    }
  };
  return studio;
}

async function startHelper(extra) {
  const helper = launch(
    helperPath,
    ["--token", token, "--port", "0", "--verbose", "--allow-locked", ...extra],
    "helper",
  );
  const ready = await until(
    () =>
      jsonLines(helper.out).find((m) => m.event === "ready" || m.event === "error") ??
      (helper.exit && { exit: helper.exit }),
    8000,
    "ready event",
  );
  if (ready.event !== "ready") throw new Error(`helper did not start: ${JSON.stringify(ready)}`);
  return { helper, port: ready.port, base: `ws://127.0.0.1:${ready.port}` };
}

async function stopHelper(helper) {
  helper.child.stdin.end();
  return until(() => helper.exit, 3000, "helper exit on stdin EOF").catch(() => null);
}

async function startTestWindow() {
  const testWindow = launch(NodePath.join(toolDir, "test-window"), [], "window");
  const info = await until(
    () => jsonLines(testWindow.out).find((m) => m.viewport),
    5000,
    "test window",
  );
  testWindow.info = info;
  return testWindow;
}

function cropMatches(crop, viewport) {
  const deltas = [
    crop.x - viewport.x,
    crop.y - viewport.y,
    crop.width - viewport.width,
    crop.height - viewport.height,
  ];
  return {
    ok: deltas.every((d) => Math.abs(d) <= 2),
    deltas: deltas.map((d) => Math.round(d * 100) / 100),
  };
}

async function smoke(testWindow) {
  const video = !flags.has("--no-video");
  const { helper, port, base } = await startHelper([
    "--pid",
    String(testWindow.info.pid),
    "--fps",
    "60",
  ]);
  check("ready event on stdout", true, `port ${port}`);

  const unauthorized = await fetch(`http://127.0.0.1:${port}/health?token=wrong`);
  const missing = await fetch(`http://127.0.0.1:${port}/health`);
  const health = await fetch(`http://127.0.0.1:${port}/health?token=${token}`);
  const healthBody = await health.text();
  const refused = connect(`${base}/viewer?token=wrong`);
  await until(() => refused.closed || refused.error, 2000, "refused socket");
  check(
    "token refusal (401 for bad/missing token, socket refused) and /health",
    unauthorized.status === 401 &&
      missing.status === 401 &&
      health.status === 200 &&
      healthBody === '{"ok":true}' &&
      !refused.open,
    `bad=${unauthorized.status} missing=${missing.status} good=${health.status} ${healthBody} socketOpened=${refused.open}`,
  );

  const viewer = connect(`${base}/viewer?token=${token}`);
  await until(() => viewer.open, 2000, "viewer open");
  await until(() => viewer.texts.length > 0, 2000, "state message");
  check("state message on connect", viewer.texts[0].json.t === "state", viewer.texts[0].text);
  await until(
    () => jsonLines(helper.out).some((m) => m.event === "viewers" && m.count === 1),
    2000,
    "viewers event",
  );
  check("viewers event", true);
  if (video) {
    const connectedAt = now();
    await until(() => viewer.frames.some((f) => f.tag === 2), 6000, "first key frame");
    // The state repeats when the crop is set, so only the binary messages have a fixed order.
    const binary = viewer.messages.filter((m) => m.tag !== undefined).slice(0, 2);
    const first = [viewer.messages[0], ...binary];
    check(
      "state, then config, then key frame after connect (no Studio payload: whole-window fallback)",
      first[0]?.json?.t === "state" &&
        first[1]?.tag === 1 &&
        first[1]?.seq === 0 &&
        first[2]?.tag === 2 &&
        first[2]?.seq === 1,
      `${first.map((m) => (m.json ? m.json.t : `tag${m.tag}/seq${m.seq}`)).join(", ")}; key after ${Math.round(first[2].t - connectedAt)} ms; crop ${JSON.stringify(cropLines(helper).at(-1))}`,
    );

    await sleep(500);
    const windowStart = now();
    const startIndex = viewer.frames.length;
    await sleep(3000);
    const window = viewer.frames.slice(startIndex).filter((f) => f.tag !== 1);
    const fps = window.length / ((now() - windowStart) / 1000);
    check("frames at the requested rate (60)", fps >= 51, `${fps.toFixed(1)} fps`);
    const seqs = viewer.frames.filter((f) => f.tag !== 1).map((f) => f.seq);
    const contiguous = seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1);
    const ages = window.map((f) => f.age).sort((a, b) => a - b);
    const medianAge = ages[Math.floor(ages.length / 2)];
    check(
      "seq increases by one per frame; ageMs sane",
      contiguous && seqs[0] === 1 && medianAge >= 0 && medianAge < 50 && ages.at(-1) < 500,
      `seq 1..${seqs.at(-1)}, ageMs median ${medianAge} max ${ages.at(-1)}`,
    );
  }
  const studio = fakeStudio(base, testWindow);
  await until(() => studio.open, 2000, "studio open");
  await until(
    () => jsonLines(helper.out).some((m) => m.event === "studio" && m.connected),
    2000,
    "studio event",
  );
  await until(
    () => viewer.texts.some((m) => m.json.t === "state" && m.json.studio === true),
    2000,
    "state studio:true",
  );
  check("studio connected event and state studio:true to viewer", true);

  if (video) {
    const cropMark = helper.err.length;
    const frameMark = viewer.messages.length;
    studio.send({ t: "hello", screen: { w: 960, h: 443 } });
    await until(() => studio.calibrations >= 1, 6000, "calibration to finish");
    const crop = await until(
      () => cropLines(helper, cropMark).find((c) => c.source === "calibration"),
      2000,
      "calibrated crop",
    );
    const match = cropMatches(crop, testWindow.info.viewport);
    check(
      "calibration: calib show:true -> shown -> show:false, crop matches the magenta rect within 2 px",
      match.ok && studio.texts.some((m) => m.json.t === "calib" && m.json.show === true),
      `crop ${crop.x},${crop.y} ${crop.width}x${crop.height} vs viewport ${JSON.stringify(testWindow.info.viewport)}; deltas ${match.deltas}`,
    );
    await until(
      () => viewer.messages.slice(frameMark).some((m) => m.tag === 2),
      3000,
      "key frame after calibration",
    );
    const after = viewer.messages.slice(frameMark);
    const state = after.find((m) => m.json?.t === "state" && m.json.width === 1280);
    const configIndex = after.findIndex((m) => m.tag === 1);
    const keyIndex = after.findIndex((m) => m.tag === 2);
    const deltaBefore = after
      .slice(0, configIndex)
      .some((m) => m.tag === 3 && m.t > (state?.t ?? Infinity));
    check(
      "after calibration: state 1280x590, then new config before key frame",
      state?.json.height === 590 && configIndex >= 0 && configIndex < keyIndex && !deltaBefore,
      `state ${state?.text}`,
    );
  }
  const touch = '{"t":"t","i":3,"a":"d","x":0.25,"y":0.75}';
  const key = '{"t":"k","c":"W","d":true}';
  const studioMark = studio.texts.length;
  viewer.send(touch);
  viewer.send(key);
  viewer.send({ t: "ping", id: 42 });
  await until(() => studio.texts.length >= studioMark + 2, 2000, "forwarded input");
  await until(
    () => viewer.texts.some((m) => m.json.t === "pong" && m.json.id === 42),
    2000,
    "pong",
  );
  const forwarded = studio.texts.slice(studioMark).map((m) => m.text);
  check(
    "t and k forwarded verbatim to Studio; ping -> pong",
    forwarded[0] === touch && forwarded[1] === key,
    forwarded.join(" "),
  );

  if (video) {
    viewer.autoAck = false;
    const stopMark = viewer.frames.length;
    const errMark = helper.err.length;
    await sleep(1200);
    const sinceStop = viewer.frames.slice(stopMark);
    const quietFor = now() - (viewer.frames.at(-1)?.t ?? 0);
    check(
      "skip rule: a viewer that stops acking stops receiving",
      sinceStop.length <= 20 &&
        quietFor >= 500 &&
        helper.err.slice(errMark).some((l) => l.includes("bitrate lowered")),
      `${sinceStop.length} frames after the last ack, then quiet for ${Math.round(quietFor)} ms; ${helper.err.slice(errMark).find((l) => l.includes("bitrate")) ?? "no bitrate log"}`,
    );
    const resumeMark = viewer.frames.length;
    const lastSeq = viewer.frames.at(-1).seq;
    viewer.autoAck = true;
    viewer.send({ t: "ack", seq: lastSeq });
    const resumed = await until(() => viewer.frames[resumeMark], 1000, "frame after ack").catch(
      () => null,
    );
    await sleep(300);
    check(
      "skip rule: after it acks it gets a key frame, then deltas",
      resumed?.tag === 2 && resumed.seq === lastSeq + 1 && viewer.frames.length - resumeMark > 5,
      resumed
        ? `tag ${resumed.tag} seq ${resumed.seq} ${Math.round(resumed.t - viewer.frames[resumeMark - 1].t)} ms after the ack window`
        : "nothing",
    );

    const resizeMark = helper.err.length;
    const calibrationsBefore = studio.calibrations;
    const infoMark = testWindow.out.length;
    testWindow.child.stdin.write("resize 1100 560\n");
    const resizedInfo = await until(
      () => jsonLines(testWindow.out, infoMark).find((m) => m.viewport),
      2000,
      "resized window",
    );
    await until(() => studio.calibrations > calibrationsBefore, 8000, "recalibration after resize");
    const resizedCrop = await until(
      () => cropLines(helper, resizeMark).find((c) => c.source === "calibration"),
      2000,
      "new crop",
    );
    const resizedMatch = cropMatches(resizedCrop, resizedInfo.viewport);
    check(
      "window resize triggers recalibration; new crop matches",
      resizedMatch.ok,
      `crop ${resizedCrop.x},${resizedCrop.y} vs viewport ${resizedInfo.viewport.x},${resizedInfo.viewport.y}; deltas ${resizedMatch.deltas}`,
    );
    testWindow.child.stdin.write("resize 1000 503\n");
  }
  const replacement = connect(`${base}/studio?token=${token}`);
  await until(() => replacement.open && studio.closed, 2000, "old studio socket closed");
  check("a new Studio connection replaces the old one", true);
  replacement.ws.close();
  await until(
    () => jsonLines(helper.out).some((m) => m.event === "studio" && m.connected === false),
    2000,
    "studio disconnected event",
  );
  await until(
    () => viewer.texts.some((m) => m.json.t === "state" && m.json.studio === false),
    2000,
    "state studio:false",
  );
  check("studio disconnected event and state studio:false", true);

  viewer.ws.close();
  await until(
    () => jsonLines(helper.out).some((m) => m.event === "viewers" && m.count === 0),
    2000,
    "viewers 0",
  );
  check("viewers count returns to 0 when the viewer leaves", true);

  const exit = await stopHelper(helper);
  check("exits on stdin EOF", exit?.code === 0, JSON.stringify(exit));

  const second = await startHelper(["--pid", String(testWindow.info.pid)]);
  second.helper.child.kill("SIGTERM");
  const termExit = await until(() => second.helper.exit, 3000, "exit on SIGTERM").catch(() => null);
  check("exits on SIGTERM", termExit?.code === 0, JSON.stringify(termExit));
}

async function latency(testWindow, fps) {
  const { helper, base } = await startHelper([
    "--pid",
    String(testWindow.info.pid),
    "--fps",
    String(fps),
  ]);
  const studio = fakeStudio(base, testWindow);
  await until(() => studio.open, 2000, "studio open");
  studio.send({ t: "hello", screen: { w: 960, h: 443 } });
  await until(() => studio.calibrations >= 1, 8000, "calibration");
  const probe = launch(
    NodePath.join(toolDir, "probe"),
    [
      "--url",
      `${base}/viewer?token=${token}`,
      "--frames",
      "600",
      "--warmup",
      "60",
      "--timeout",
      "40",
    ],
    "probe",
  );
  await until(() => probe.exit, 45_000, "probe");
  const result = jsonLines(probe.out).at(-1);
  const stats = helper.err
    .filter((l) => l.includes("stats {"))
    .map((l) => JSON.parse(l.slice(l.indexOf("{"))));
  studio.ws.close();
  await stopHelper(helper);
  return { fps, result, encodeMs: stats.map((s) => s.encodeMs) };
}

async function studioCapture() {
  const { helper, base } = await startHelper(["--fps", "60"]);
  await sleep(500);
  const errors = jsonLines(helper.out).filter((m) => m.event === "error");
  if (errors.length) console.log("helper error events:", JSON.stringify(errors));
  const probe = launch(
    NodePath.join(toolDir, "probe"),
    [
      "--url",
      `${base}/viewer?token=${token}`,
      "--no-ts",
      "--frames",
      "600",
      "--warmup",
      "30",
      "--timeout",
      "30",
    ],
    "probe",
  );
  await until(() => probe.exit, 35_000, "probe");
  const result = jsonLines(probe.out).at(-1);
  const window = helper.err.find((l) => l.includes(" window "));
  const crop = cropLines(helper).at(-1);
  const stats = helper.err
    .filter((l) => l.includes("stats {"))
    .map((l) => JSON.parse(l.slice(l.indexOf("{"))));
  const exit = await stopHelper(helper);
  console.log(JSON.stringify({ window, crop, probe: result, helperStats: stats, exit }, null, 2));
}

const token = NodeCrypto.randomBytes(16).toString("hex");
build();
try {
  if (flags.has("--studio")) {
    await studioCapture();
  } else {
    const testWindow = await startTestWindow();
    try {
      await smoke(testWindow);
      if (flags.has("--latency")) {
        for (const fps of [60, 120]) {
          const { result, encodeMs } = await latency(testWindow, fps);
          console.log(`LATENCY 1280 wide @${fps}: ${JSON.stringify(result)}`);
          console.log(`  helper encode ms per 5 s window: ${JSON.stringify(encodeMs)}`);
        }
      }
    } finally {
      stop(testWindow);
    }
    const failed = results.filter((r) => !r.pass);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
    process.exitCode = failed.length ? 1 : 0;
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
for (const child of children) child.kill("SIGTERM");
process.exit();
