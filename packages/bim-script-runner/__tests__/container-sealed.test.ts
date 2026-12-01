/**
 * @jest-environment node
 *
 * The sealed container for real: the image built from
 * packages/bim-script-runner/Dockerfile has no network, writes nothing,
 * sees no setting and runs as nobody with no capabilities; the check catches
 * a container that has a network or sees settings; a part script runs end
 * to end; and the runner passes the kit's conformance suite.
 *
 * Runs on Linux when `docker info` works and the image is built
 * (`docker build -f packages/bim-script-runner/Dockerfile -t mutinybim-script-runner .`);
 * skipped otherwise. CI builds the image and sets
 * MUTINYBIM_SCRIPT_CONTAINER=required, so there a missing image fails
 * instead of skipping.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { KIT_ENTRIES, RUNNER_CONTRACT, SLICE_FORMAT, runRunnerConformance, type ModelSlice } from "@permitzip/bim-script";
import { CONTAINER_PROBE_SOURCE, ContainerScriptRunner, DEFAULT_SCRIPT_RUNNER_IMAGE, containerArgs, containerProbeProblem, isContainerProbeReport, type ContainerProbeReport } from "@permitzip/bim-script-runner/container";

const IMAGE = process.env.MUTINYBIM_SCRIPT_RUNNER_IMAGE ?? DEFAULT_SCRIPT_RUNNER_IMAGE;
const REQUIRED = process.env.MUTINYBIM_SCRIPT_CONTAINER === "required";
const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
const PART = KIT_ENTRIES.find((e) => e.name === "PartBuilder.connector")?.example ?? "";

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
      writeFileSync(requestFile, "{}", { mode: 0o644 });
      const args = edit(containerArgs({ image: IMAGE, requestFile, name: `mutinybim-script-test-${Math.random().toString(36).slice(2)}`, limits: RUNNER_CONTRACT }));
      const out = spawnSync("docker", [...args, "-e", CONTAINER_PROBE_SOURCE], { encoding: "utf8", timeout: 60_000 });
      const report: unknown = JSON.parse(out.stdout.split("\n")[0] ?? "");
      if (!isContainerProbeReport(report)) throw new Error(`the check printed ${out.stdout.slice(0, 300)} ${out.stderr.slice(0, 300)}`);
      return report;
    }

    it("has no network, writes nothing, sees no setting, and runs as nobody with no capabilities", () => {
      const report = probeWith((args) => args);
      expect(report).toEqual({ interfaces: [], uid: 65534, env: [], wrote: [], reached: false, runner: true, request: true, capEff: "0000000000000000", noNewPrivs: true });
      expect(containerProbeProblem(report, typeof process.getuid === "function" ? process.getuid() : null)).toBeNull();
    }, 90_000);

    it("the check catches a container with a network, or one that sees settings", () => {
      const networked = probeWith((args) => args.map((a, i) => (args[i - 1] === "--network" ? "bridge" : a)));
      expect(containerProbeProblem(networked, null)).toMatch(/internet|has a network/);
      // node as the entrypoint, without env -i: Docker's PATH, HOSTNAME and HOME come through.
      const withEnv = probeWith((args) => {
        const out = [...args];
        out[out.indexOf("--entrypoint") + 1] = "/usr/local/bin/node";
        return out.slice(0, -2);
      });
      expect(withEnv.env.length).toBeGreaterThan(0);
      expect(containerProbeProblem(withEnv, null)).toContain("sees settings");
    }, 90_000);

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
        const address = server.address();
        const port = typeof address === "object" && address ? address.port : 0;
        writeFileSync(join(dir, "secret.txt"), "container-secret-5c1e");
        const runner = new ContainerScriptRunner({ image: IMAGE, workDir: join(dir, "requests"), limits: { memoryMb: 128, wallMs: 5_000, outputBytes: 256 * 1024 } });
        const results = await runRunnerConformance(runner, {
          // Docker's bridge gateway: what a container with a network would reach this machine at.
          url: `http://172.17.0.1:${port}/probe`,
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
