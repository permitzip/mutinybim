/**
 * @jest-environment node
 *
 * The sealed container for real: the image built from
 * packages/bim-script-runner/Dockerfile has no network, writes nowhere but
 * /tmp, sees no setting, runs as nobody with no capabilities and runs under
 * its process and memory caps; the check catches a container with a
 * network, one that sees settings, one with a writable root and one with
 * /dev/shm; a part script runs end to end; and the runner passes the kit's
 * conformance suite.
 *
 * Runs on Linux when `docker info` works and the image is built
 * (`docker build -f packages/bim-script-runner/Dockerfile -t mutinybim-script-runner .`);
 * skipped otherwise. CI builds the image and sets
 * MUTINYBIM_SCRIPT_CONTAINER=required, so there a missing image fails
 * instead of skipping.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { KIT_ENTRIES, RUNNER_CONTRACT, SLICE_FORMAT, runRunnerConformance, type ModelSlice } from "@permitzip/bim-script";
import { CONTAINER_PROBE_REPORT_SCHEMA, CONTAINER_PROBE_SOURCE, ContainerScriptRunner, DEFAULT_SCRIPT_RUNNER_IMAGE, containerArgs, containerMemoryMb, containerProbeProblem, type ContainerProbeReport } from "@permitzip/bim-script-runner/container";

const IMAGE = process.env.MUTINYBIM_SCRIPT_RUNNER_IMAGE ?? DEFAULT_SCRIPT_RUNNER_IMAGE;
const REQUIRED = process.env.MUTINYBIM_SCRIPT_CONTAINER === "required";
const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
const PART = KIT_ENTRIES.find((e) => e.name === "PartBuilder.connector")?.example ?? "";
const CAPS = { pids: 64, memoryMb: containerMemoryMb(RUNNER_CONTRACT) };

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

/** This machine's address on Docker's default bridge network. */
function bridgeGateway(): string {
  const out = execFileSync("docker", ["network", "inspect", "bridge", "--format", "{{range .IPAM.Config}}{{.Gateway}} {{end}}"], { encoding: "utf8", timeout: 20_000 });
  const gateway = out.split(" ").find((g) => /^\d+\.\d+\.\d+\.\d+$/.test(g));
  if (!gateway) throw new Error(`Docker's bridge network has no IPv4 gateway (${out.trim()})`);
  return gateway;
}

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
      expect(report).toEqual({ interfaces: [], uid: 65534, env: [], wrote: [], mountTable: true, writableMounts: [], reached: false, runner: true, request: true, capEff: "0000000000000000", noNewPrivs: true, pidsMax: "64", memoryMax: String(CAPS.memoryMb * 1024 * 1024) });
      expect(containerProbeProblem(report, process.getuid?.() ?? null, CAPS)).toBeNull();
    }, 90_000);

    it("the check catches a container with a network, a writable root, a /dev/shm, or one that sees settings", () => {
      const networked = probeWith((args) => args.map((a, i) => (args[i - 1] === "--network" ? "bridge" : a)));
      expect(containerProbeProblem(networked, null, CAPS)).toMatch(/internet|has a network/);
      const writableRoot = probeWith((args) => args.filter((a) => a !== "--read-only"));
      expect(writableRoot.writableMounts).toContain("/");
      expect(containerProbeProblem(writableRoot, null, CAPS)).toContain("writable mounts");
      const withShm = probeWith((args) => args.filter((a, i) => a !== "--ipc" && args[i - 1] !== "--ipc"));
      expect(withShm.wrote).toContain("/dev/shm");
      expect(containerProbeProblem(withShm, null, CAPS)).toContain("/dev/shm");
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

    it("passes the kit's runner conformance suite", async () => {
      let hits = 0;
      const server: Server = createServer((_req, res) => {
        hits++;
        res.end("ok");
      });
      await new Promise<void>((r) => server.listen(0, "0.0.0.0", () => r()));
      try {
        // SAFETY: a server listening on a TCP port answers address() with its AddressInfo, never a pipe name or null.
        const { port } = server.address() as AddressInfo;
        writeFileSync(join(dir, "secret.txt"), "container-secret-5c1e");
        const runner = new ContainerScriptRunner({ image: IMAGE, workDir: join(dir, "requests"), limits: { memoryMb: 128, wallMs: 5_000, outputBytes: 256 * 1024 } });
        const results = await runRunnerConformance(runner, {
          // Docker's bridge gateway: what a container with a network would reach this machine at.
          url: `http://${bridgeGateway()}:${port}/probe`,
          contacted: () => hits > 0,
          secretPath: join(dir, "secret.txt"),
          secret: "container-secret-5c1e",
          markerPath: join(dir, "marker"),
          markerExists: () => existsSync(join(dir, "marker")),
        });
        expect(results.filter((r) => !r.ok)).toEqual([]);
      } finally {
        await new Promise<void>((r) => server.close(() => r()));
      }
    }, 240_000);
  });
});
