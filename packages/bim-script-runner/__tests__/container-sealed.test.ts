/**
 * @jest-environment node
 *
 * The sealed container for real: the image built from
 * packages/bim-script-runner/Dockerfile has no network, writes nowhere but
 * /tmp, sees no setting, runs as nobody with no capabilities and runs under
 * its process and memory caps; the check catches a container with a
 * network, one that sees settings, one with a writable root, one with
 * /dev/shm and one without a system-call filter; a part script runs end
 * to end; a script-reference lookup answers; and the runner passes the kit's conformance suite.
 * The one-machine-per-script runner with the Vercel adapter passes the same tests, on containers
 * that stand in for Vercel's sandboxes: this is not a test of Vercel itself.
 *
 * Runs on Linux when `docker info` works and the image is built
 * (`docker build -f packages/bim-script-runner/Dockerfile -t mutinybim-script-runner .`);
 * skipped otherwise. CI builds the image and sets
 * MUTINYBIM_SCRIPT_CONTAINER=required, so there a missing image fails
 * instead of skipping.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { FIRST_PARTY_ADDONS, installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { KIT_ENTRIES, RUNNER_CONTRACT, SLICE_FORMAT, parseScriptOutput, runRunnerConformance, sliceModel, type ModelSlice } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { CONTAINER_PROBE_REPORT_SCHEMA, CONTAINER_PROBE_SOURCE, ContainerScriptRunner, DEFAULT_SCRIPT_RUNNER_IMAGE, containerArgs, containerMemoryMb, containerProbeProblem, type ContainerProbeReport } from "@permitzip/bim-script-runner/container";
import { FreshMachineScriptRunner } from "@permitzip/bim-script-runner/fresh-machine";
import { vercelSandboxes, type VercelSandboxes, type VercelSession } from "@permitzip/bim-script-runner/vercel-sandbox";
import { ONE_ANSWER, READ_CLASHES, hardClashes, hollowUnitModel } from "./fixtures/hollow-unit";

const IMAGE = process.env.MUTINYBIM_SCRIPT_RUNNER_IMAGE ?? DEFAULT_SCRIPT_RUNNER_IMAGE;
const REQUIRED = process.env.MUTINYBIM_SCRIPT_CONTAINER === "required";
const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
const PART = KIT_ENTRIES.find((e) => e.name === "PartBuilder.connector")?.example ?? "";
const CAPS = { pids: 64, memoryMb: containerMemoryMb(RUNNER_CONTRACT) };
const REPO_ROOT = resolve(__dirname, "../../..");
/**
 * Node 25 and later: the permission model the local runner starts its child with also denies the network
 * (`--allow-net` lifts it), so there an escaped script gets `fetch` but is stopped before it connects.
 */
const PERMISSION_DENIES_NETWORK = process.allowedNodeEnvironmentFlags.has("--allow-net");
/** A script that leaves the kit's context, fetches `url`, and stops with what happened and its cause's code. */
const ESCAPED = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "part", reads: {}, parameters: { url: { type: "text", label: "url", maxLength: 400 } }, async run(ctx, v) {
  const reach = defineScript.constructor("return fetch")();
  throw new Error(await reach(v.url).then((r) => "reached " + r.status, (e) => "blocked " + e.message + " (" + (e.cause && e.cause.code) + ")"));
} });
`;

/** Vercel's sandboxes as containers on this machine, each alive until it is stopped. `user`: who the provider runs commands as. `network`: what "deny-all" gives. */
function containerSandboxes(user: string, network = "none", names: string[] = []): VercelSandboxes {
  return {
    create: async ({ image, networkPolicy, resources }) => {
      const name = `mutinybim-machine-test-${randomUUID()}`;
      names.push(name);
      execFileSync("docker", ["run", "-d", "--rm", "--init", "--name", name, "--pull", "never", "--network", network, "--user", user, "--memory", `${resources.vcpus * 2048}m`, "--entrypoint", "/bin/sleep", image, "600"], { stdio: "ignore", timeout: 60_000 });
      const stop = async () => void spawnSync("docker", ["rm", "-f", name], { timeout: 60_000 });
      const session: VercelSession = {
        networkPolicy,
        stop,
        writeFiles: async (files) => {
          for (const { path, content } of files) execFileSync("docker", ["exec", "-i", name, "/bin/sh", "-c", 'cat > "$1" && chmod 644 "$1"', "sh", path], { input: content, timeout: 60_000 });
        },
        runCommand: ({ cmd, args, stdout, signal }) => new Promise((resolve, reject) => {
          const child = spawn("docker", ["exec", name, cmd, ...args], { stdio: ["ignore", "pipe", "inherit"], signal });
          child.stdout.pipe(stdout);
          child.on("error", reject);
          child.on("close", (code) => resolve({ exitCode: code ?? 137 }));
        }),
      };
      return { currentSession: () => session, stop };
    },
  };
}

function dockerReady(): boolean {
  if (process.platform !== "linux") return false;
  try {
    execFileSync("docker", ["info"], { stdio: "ignore", timeout: 20_000 });
    execFileSync("docker", ["image", "inspect", IMAGE], { stdio: "ignore", timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
}

const ready = dockerReady();

describe("container-sealed", () => {
  (REQUIRED && !ready ? it : it.skip)("the sealed container tests were required here, but Docker or the image isn't ready", () => {
    throw new Error(`MUTINYBIM_SCRIPT_CONTAINER=required, but docker info failed or the image ${IMAGE} isn't built (docker build -f packages/bim-script-runner/Dockerfile -t ${IMAGE} .)`);
  });

  const live = ready ? describe : describe.skip;
  live("with Docker and the image", () => {
    let dir = "";
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "container-sealed-"));
    });
    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** Runs the check in a container started with these arguments; its report. */
    function probeWith(edit: (args: string[]) => string[]): ContainerProbeReport {
      const requestFile = join(dir, `probe-${Math.random().toString(36).slice(2)}.json`);
      writeFileSync(requestFile, "{}");
      // Readable to the container's user whatever this machine's umask.
      chmodSync(requestFile, 0o644);
      const args = edit(containerArgs({ image: IMAGE, requestFile, name: `mutinybim-script-test-${Math.random().toString(36).slice(2)}`, limits: RUNNER_CONTRACT }));
      const out = spawnSync("docker", [...args, "-e", CONTAINER_PROBE_SOURCE], { encoding: "utf8", timeout: 60_000 });
      const report = CONTAINER_PROBE_REPORT_SCHEMA.safeParse(JSON.parse(out.stdout.split("\n")[0] ?? ""));
      if (!report.success) throw new Error(`the check printed ${out.stdout.slice(0, 300)} ${out.stderr.slice(0, 300)}`);
      return report.data;
    }

    it("has no network, writes nowhere but /tmp, sees no setting, runs as nobody with no capabilities, under its caps", () => {
      const report = probeWith((args) => args);
      expect(report).toEqual({ interfaces: [], uid: 65534, env: [], wrote: [], mountTable: true, writableMounts: [], reached: false, runner: true, request: true, capEff: "0000000000000000", noNewPrivs: true, seccomp: "2", pidsMax: "64", memoryMax: String(CAPS.memoryMb * 1024 * 1024) });
      expect(containerProbeProblem(report, process.getuid?.() ?? null, CAPS)).toBeNull();
    }, 90_000);

    it("the check catches a container with a network, a writable root, a /dev/shm, no system-call filter, or one that sees settings", () => {
      const networked = probeWith((args) => args.map((a, i) => (args[i - 1] === "--network" ? "bridge" : a)));
      expect(containerProbeProblem(networked, null, CAPS)).toMatch(/internet|has a network/);
      const writableRoot = probeWith((args) => args.filter((a) => a !== "--read-only"));
      expect(writableRoot.writableMounts).toContain("/");
      expect(containerProbeProblem(writableRoot, null, CAPS)).toContain("writable mounts");
      const withShm = probeWith((args) => args.filter((a, i) => a !== "--ipc" && args[i - 1] !== "--ipc"));
      expect(withShm.wrote).toContain("/dev/shm");
      expect(containerProbeProblem(withShm, null, CAPS)).toContain("/dev/shm");
      // The capability and privilege lines read the same with seccomp off; only the Seccomp line tells.
      const unconfined = probeWith((args) => { const out = [...args]; out.splice(out.indexOf("--entrypoint"), 0, "--security-opt", "seccomp=unconfined"); return out; });
      expect(unconfined).toMatchObject({ seccomp: "0", capEff: "0000000000000000", noNewPrivs: true });
      expect(containerProbeProblem(unconfined, null, CAPS)).toContain("no system-call filter (seccomp 0;");
      // node as the entrypoint, without env -i: Docker's PATH, HOSTNAME and HOME come through.
      const withEnv = probeWith((args) => {
        const out = [...args];
        out[out.indexOf("--entrypoint") + 1] = "/usr/local/bin/node";
        return out.slice(0, -2);
      });
      expect(withEnv.env.length).toBeGreaterThan(0);
      expect(containerProbeProblem(withEnv, null, CAPS)).toContain("sees settings");
    }, 120_000);

    it("is available, and runs a part script end to end", async () => {
      const runner = new ContainerScriptRunner({ image: IMAGE, workDir: join(dir, "requests") });
      expect(await runner.availability()).toEqual({ ok: true });
      expect(PART).toContain("defineScript");
      const result = await runner.run({ source: PART, scriptHash: "sha256:container-sealed", values: {}, slice: EMPTY });
      expect(result).toMatchObject({ ok: true, output: { kind: "part_types" } });
    }, 120_000);

    it("answers a script-reference lookup, with the model's add-ons", async () => {
      const runner = new ContainerScriptRunner({ image: IMAGE, workDir: join(dir, "requests") });
      const addOns = FIRST_PARTY_ADDONS.map(({ manifest: { id, version } }) => ({ id, version }));
      const discover = 'kit => [kit.signature("building.grid") !== null, kit.search("door").length > 0, kit.lines("create_level").length > 0, kit.topic("electrical.catalog")?.addOn ?? null]';
      expect(await runner.discover({ discover, offset: 0, addOns })).toMatchObject({ ok: true, output: JSON.stringify({ result: [true, true, true, "electrical"] }) });
    }, 120_000);

    it("reads a modeled part's solid in the container, as the host does", async () => {
      installFirstPartyAddOns();
      const runner = new ContainerScriptRunner({ image: IMAGE, workDir: join(dir, "requests") });
      const result = await runner.run({ source: READ_CLASHES, scriptHash: "sha256:container-solid", values: {}, slice: sliceModel(hollowUnitModel("sealed"), { all: true }) });
      expect(result).toMatchObject({ ok: true });
      const output = result.ok ? parseScriptOutput(result.output) : null;
      expect(hardClashes(output?.kind === "edits" ? output.report?.[0]?.value : null)).toEqual(ONE_ANSWER);
    }, 120_000);

    it("runs each script on a machine of its own, whoever the provider runs commands as, and ends it", async () => {
      for (const user of ["0:0", "65534:65534"]) {
        const names: string[] = [];
        const runner = new FreshMachineScriptRunner({ id: "test", start: vercelSandboxes(containerSandboxes(user, "none", names), { image: IMAGE }) });
        expect(await runner.availability()).toEqual({ ok: true });
        expect(await runner.run({ source: PART, scriptHash: "sha256:machine", values: {}, slice: EMPTY })).toMatchObject({ ok: true, output: { kind: "part_types" } });
        expect(names).toHaveLength(2);
        const inspected = (name: string) => spawnSync("docker", ["inspect", name], { encoding: "utf8", timeout: 60_000 });
        for (let tries = 0; tries < 40 && names.some((name) => inspected(name).status === 0); tries++) await new Promise((resolve) => setTimeout(resolve, 250));
        // Docker itself says so: an inspect that failed for another reason proves nothing.
        for (const name of names) expect(inspected(name).stderr).toMatch(/no such/i);
      }
    }, 120_000);

    it("refuses a machine with a network, and one that already ran something", async () => {
      const networked = new FreshMachineScriptRunner({ id: "test", start: vercelSandboxes(containerSandboxes("0:0", "bridge"), { image: IMAGE }) });
      expect(await networked.availability()).toMatchObject({ ok: false, reason: expect.stringContaining("has a network") });
      // A provider that hands the same machine out twice.
      const sandboxes = containerSandboxes("0:0");
      let only: ReturnType<VercelSandboxes["create"]> | undefined;
      const reused = new FreshMachineScriptRunner({ id: "test", start: vercelSandboxes({ create: (params) => (only ??= sandboxes.create(params).then((sandbox) => ({ ...sandbox, currentSession: () => ({ ...sandbox.currentSession(), stop: async () => undefined }) }))) }, { image: IMAGE }) });
      try {
        expect(await reused.availability()).toEqual({ ok: true });
        expect(await reused.run({ source: PART, scriptHash: "sha256:machine", values: {}, slice: EMPTY })).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("already run something") });
      } finally {
        await (await only)?.stop();
      }
    }, 120_000);

    it("keeps an escaped script and the kit's conformance suite from a server a container with a network does reach", async () => {
      // The server runs in a container on Docker's default network, where a container started without --network none
      // lands. A server on this machine may sit behind a firewall no container gets through, and then "the script
      // didn't reach it" would prove nothing; the control below shows it is reachable.
      const server = `mutinybim-conformance-server-${randomUUID().slice(0, 8)}`;
      const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", timeout: 60_000 });
      const hits = (path: string) => docker("logs", server).split("\n").filter((line) => line === `hit ${path}`).length;
      try {
        docker("run", "-d", "--rm", "--name", server, "--network", "bridge", "--user", "65534:65534", "--entrypoint", "/usr/local/bin/node", IMAGE, "-e", "require('node:http').createServer((q, s) => { console.log('hit ' + q.url); s.end('ok'); }).listen(8080)");
        const address = docker("inspect", "--format", "{{.NetworkSettings.Networks.bridge.IPAddress}}", server).trim();
        // The control: a container on the default network reaches the server (tried a few times while it starts).
        const control = `fetch('http://${address}:8080/control').then((r) => console.log(r.status), (e) => console.log(e.message))`;
        for (let tries = 0; tries < 20 && hits("/control") === 0; tries++) docker("run", "--rm", "--network", "bridge", "--entrypoint", "/usr/local/bin/node", IMAGE, "-e", control);
        expect(hits("/control")).toBeGreaterThan(0);

        const limits = { memoryMb: 128, wallMs: 5_000, outputBytes: 256 * 1024 };
        const runners = [
          new ContainerScriptRunner({ image: IMAGE, workDir: join(dir, "requests"), limits }),
          new FreshMachineScriptRunner({ id: "test", limits, start: vercelSandboxes(containerSandboxes("0:0"), { image: IMAGE }) }),
        ];

        // An escaped script: a kit function's constructor is the runner process's own Function, and through it the
        // script takes the process's fetch. Run by the local runner it reaches the server, so it is out (on Node 25
        // and later the local child's permission model refuses the connection instead, which still shows the script
        // got fetch past the kit); run by a sealed runner, only the container's network is left to stop it. If
        // the kit closes this way out, the first of the two fails: give ESCAPED another.
        const escapedTo = (path: string) => ({ source: ESCAPED, scriptHash: "sha256:container-escaped", values: { url: `http://${address}:8080${path}` }, slice: EMPTY });
        const localRunner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: RUNNER_CONTRACT });
        const local = await localRunner.run(escapedTo("/escaped-local")).finally(() => localRunner.dispose());
        expect(local).toMatchObject({ ok: false, code: "script_error", message: expect.stringContaining(PERMISSION_DENIES_NETWORK ? "blocked fetch failed (ERR_ACCESS_DENIED)" : "reached 200") });
        expect(hits("/escaped-local")).toBe(PERMISSION_DENIES_NETWORK ? 0 : 1);
        writeFileSync(join(dir, "secret.txt"), "container-secret-5c1e");
        for (const runner of runners) {
          const sealed = await runner.run(escapedTo("/escaped-sealed"));
          expect(sealed).toMatchObject({ ok: false, code: "script_error", message: expect.stringContaining("blocked fetch failed") });
          expect(sealed.ok ? "" : sealed.message).not.toContain("ERR_ACCESS_DENIED");
          expect(hits("/escaped-sealed")).toBe(0);

          // The kit's suite: a script's own tries, which the kit's context stops before the container's network is needed.
          const results = await runRunnerConformance(runner, {
            url: `http://${address}:8080/probe`,
            contacted: () => hits("/probe") > 0,
            secretPath: join(dir, "secret.txt"),
            secret: "container-secret-5c1e",
            markerPath: join(dir, "marker"),
            markerExists: () => existsSync(join(dir, "marker")),
          });
          expect(results.filter((r) => !r.ok)).toEqual([]);
          expect(hits("/probe")).toBe(0);
        }
      } finally {
        spawnSync("docker", ["rm", "-f", server]);
      }
    }, 240_000);
  });
});
