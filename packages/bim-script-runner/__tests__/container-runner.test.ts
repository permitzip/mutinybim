/**
 * @jest-environment node
 *
 * The sealed container runner without Docker: every flag that seals the
 * container (no network, read-only, nobody, no capabilities, an empty
 * environment, the caps), the check that refuses a container that isn't
 * sealed, and how a run's answer becomes a result, through a stand-in for
 * the docker command. The real container runs in container-sealed.test.ts.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { RUNNER_CONTRACT, SLICE_FORMAT, type ModelSlice } from "@permitzip/bim-script";
import { ContainerScriptRunner, containerArgs, containerMemoryMb, containerProbeProblem, containerStartWords, isContainerProbeReport, type ContainerProbeReport } from "@permitzip/bim-script-runner/container";

const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
const SEALED: ContainerProbeReport = { interfaces: [], uid: 65534, env: [], wrote: [], reached: false, runner: true, request: true, capEff: "0000000000000000", noNewPrivs: true };
const REQUEST = { source: "", scriptHash: "sha256:container-test", values: {}, slice: EMPTY };

/** The value after each occurrence of a flag. */
const after = (args: readonly string[], flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));

describe("container-runner", () => {
  it("seals the container: no network, read-only, nobody, no capabilities, an empty environment, the caps", () => {
    const args = containerArgs({ image: "mutinybim-script-runner", requestFile: "/work/run-1.json", name: "mutinybim-script-1", limits: RUNNER_CONTRACT });
    expect(args.slice(0, 2)).toEqual(["run", "--rm"]);
    expect(after(args, "--network")).toEqual(["none"]);
    expect(args).toContain("--read-only");
    expect(after(args, "--cap-drop")).toEqual(["ALL"]);
    expect(args).not.toContain("--cap-add");
    expect(after(args, "--security-opt")).toEqual(["no-new-privileges"]);
    expect(after(args, "--user")).toEqual(["65534:65534"]);
    expect(args).not.toContain("--privileged");
    // Only this machine's build runs, never one pulled from a registry.
    expect(after(args, "--pull")).toEqual(["never"]);
    // One writable place, in memory, small and not executable.
    expect(after(args, "--tmpfs")).toEqual(["/tmp:rw,noexec,nosuid,nodev,size=16m"]);
    // The one mount: the request, read-only.
    expect(after(args, "-v")).toEqual(["/work/run-1.json:/request.json:ro"]);
    expect(args).not.toContain("--volume");
    expect(args).not.toContain("--mount");
    // Nothing of the host's environment: no -e, no --env-file, and node starts under env -i.
    expect(args.filter((a) => a === "-e" || a.startsWith("--env"))).toEqual([]);
    expect(after(args, "--entrypoint")).toEqual(["/usr/bin/env"]);
    expect(args.slice(-3)).toEqual(["mutinybim-script-runner", "-i", "/usr/local/bin/node"]);
    // The caps: memory for the whole container (no swap), processes, CPU seconds, open files, no core dumps.
    expect(after(args, "--memory")).toEqual(["1536m"]);
    expect(after(args, "--memory-swap")).toEqual(["1536m"]);
    expect(after(args, "--pids-limit")).toEqual(["64"]);
    expect(after(args, "--ulimit")).toEqual(["cpu=45:45", "nofile=256:256", "core=0:0"]);
    expect(after(args, "--name")).toEqual(["mutinybim-script-1"]);
  });

  it("sizes the container to the run's own limits", () => {
    const limits = { memoryMb: 256, wallMs: 5_000, outputBytes: 64 * 1024 };
    expect(containerMemoryMb(limits)).toBe(768);
    const args = containerArgs({ image: "img", requestFile: "/r.json", name: "n", limits, pidsLimit: 32 });
    expect(after(args, "--memory")).toEqual(["768m"]);
    expect(after(args, "--pids-limit")).toEqual(["32"]);
    expect(after(args, "--ulimit")[0]).toBe("cpu=20:20");
  });

  it("refuses a container that isn't sealed, and says why in words", () => {
    expect(containerProbeProblem(SEALED, 1000)).toBeNull();
    expect(containerProbeProblem({ ...SEALED, reached: true }, 1000)).toBe("the script container reached the internet");
    expect(containerProbeProblem({ ...SEALED, interfaces: ["eth0"] }, 1000)).toBe("the script container has a network (eth0)");
    expect(containerProbeProblem({ ...SEALED, wrote: ["/usr"] }, 1000)).toBe("the script container could write to /usr");
    expect(containerProbeProblem({ ...SEALED, env: ["PATH", "HOSTNAME"] }, 1000)).toBe("the script container sees settings (PATH, HOSTNAME)");
    expect(containerProbeProblem({ ...SEALED, uid: 0 }, 1000)).toBe("the script container runs as a real user (uid 0)");
    expect(containerProbeProblem({ ...SEALED, uid: 1000 }, 1000)).toBe("the script container runs as a real user (uid 1000)");
    expect(containerProbeProblem({ ...SEALED, capEff: "00000000a80425fb" }, 1000)).toContain("keeps Linux capabilities");
    expect(containerProbeProblem({ ...SEALED, noNewPrivs: false }, 1000)).toContain("no-new-privileges");
    expect(containerProbeProblem({ ...SEALED, runner: false }, 1000)).toContain("can't see the runner");
    expect(containerProbeProblem({ ...SEALED, request: false }, 1000)).toContain("can't read its request file");
    expect(isContainerProbeReport(SEALED)).toBe(true);
    expect(isContainerProbeReport({ ...SEALED, wrote: false })).toBe(false);
    expect(isContainerProbeReport(null)).toBe(false);
  });

  it("says what to do when the container can't start", () => {
    expect(containerStartWords("docker", "img", "spawn docker ENOENT")).toContain("docker isn't installed");
    expect(containerStartWords("docker", "img", "the script container exited 125: Unable to find image 'img:latest' locally")).toContain("docker build -f packages/bim-script-runner/Dockerfile -t img .");
    expect(containerStartWords("docker", "img", "the script container exited 1: permission denied while trying to connect to the docker API at unix:///var/run/docker.sock")).toContain("can't reach its daemon");
    expect(containerStartWords("podman", "img", "the script container exited 3: something else")).toBe("the script container didn't start (the script container exited 3: something else)");
  });

  (process.platform === "win32" ? describe.skip : describe)("through a stand-in for docker", () => {
    let dir = "";
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "container-runner-"));
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** A docker command that answers the check with `probe` and a run with `run` (shell). Every call is logged. */
    function fakeCli(run: string, probe = JSON.stringify(SEALED)): string {
      const file = join(dir, "docker");
      const log = join(dir, "calls.log");
      writeFileSync(file, [
        "#!/bin/sh",
        `echo "$1" >> '${log}'`,
        'if [ "$1" = kill ]; then exit 0; fi',
        `for a in "$@"; do if [ "$a" = -e ]; then printf '%s\\n' '${probe}'; exit 0; fi; done`,
        run,
        "",
      ].join("\n"));
      chmodSync(file, 0o755);
      return file;
    }
    const calls = () => (existsSync(join(dir, "calls.log")) ? readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n") : []);

    it("a container the kernel killed for memory is the memory cap", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 137"), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "cap_memory", message: "the script used more memory than this container allows" });
    });

    it("a script process the kernel killed inside the container is the memory cap", async () => {
      const line = JSON.stringify({ ok: false, code: "runner_error", message: "the script process exited SIGKILL before answering", ms: 40 });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`printf '%s\\n' '${line}'`), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toEqual({ ok: false, code: "cap_memory", message: "the script used more memory than this container allows", ms: 40 });
    });

    it("passes a script's own error through, and the request file is gone after the run", async () => {
      const line = JSON.stringify({ ok: false, code: "script_error", message: "Line 3: the duct has no size", ms: 12 });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`cat "$(echo "$@" | sed -n 's/.* -v \\([^:]*\\):.*/\\1/p')" > '${join(dir, "seen.json")}'; printf '%s\\n' '${line}'`), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toEqual({ ok: false, code: "script_error", message: "Line 3: the duct has no size", ms: 12 });
      const seen = JSON.parse(readFileSync(join(dir, "seen.json"), "utf8")) as { v: number; limits: unknown; run: { scriptHash: string } };
      expect(seen).toMatchObject({ v: 1, limits: RUNNER_CONTRACT, run: { scriptHash: "sha256:container-test" } });
      expect(readFileSync(join(dir, "calls.log"), "utf8")).not.toContain("kill");
      expect(readdirSync(join(dir, "work"))).toEqual([]);
    });

    it("an answer that isn't a run result is the runner's error", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("echo hello"), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: "the script container's answer isn't a run result" });
    });

    it("an answer past the output cap is cut off and the container stopped", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("head -c 200000 /dev/zero | tr '\\0' x; sleep 5"), workDir: join(dir, "work"), limits: { memoryMb: 256, wallMs: 5_000, outputBytes: 1024 } });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: "the answer was too large" });
      // The container is stopped by name, a moment after the answer.
      for (let i = 0; i < 40 && !calls().includes("kill"); i++) await new Promise((r) => setTimeout(r, 50));
      expect(calls()).toContain("kill");
    });

    it("refuses every run when the container isn't sealed, and checks once", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 0", JSON.stringify({ ...SEALED, env: ["PATH"] })), workDir: join(dir, "work") });
      expect(await runner.availability()).toEqual({ ok: false, reason: "the script container sees settings (PATH)" });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: "the script container sees settings (PATH)" });
      expect(calls()).toEqual(["run"]);
    });

    it("checks again a few minutes after a failed check", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 0", "not json"), workDir: join(dir, "work") });
      const now = Date.now();
      const clock = jest.spyOn(Date, "now").mockReturnValue(now);
      expect(await runner.availability()).toEqual({ ok: false, reason: "the script container's check printed something unexpected" });
      clock.mockReturnValue(now + 60_000);
      await runner.availability();
      expect(calls()).toHaveLength(1);
      clock.mockReturnValue(now + 6 * 60_000);
      await runner.availability();
      expect(calls()).toHaveLength(2);
    });

    it("an image that isn't built says how to build it", async () => {
      const cli = join(dir, "docker");
      writeFileSync(cli, "#!/bin/sh\necho \"Unable to find image 'mutinybim-script-runner:latest' locally\" >&2\nexit 125\n");
      chmodSync(cli, 0o755);
      const runner = new ContainerScriptRunner({ cliPath: cli, workDir: join(dir, "work") });
      expect(await runner.availability()).toEqual({ ok: false, reason: expect.stringContaining("docker build -f packages/bim-script-runner/Dockerfile -t mutinybim-script-runner .") });
    });

    it("no docker command says so", async () => {
      const runner = new ContainerScriptRunner({ cliPath: join(dir, "no-such-docker"), workDir: join(dir, "work") });
      expect(await runner.availability()).toEqual({ ok: false, reason: expect.stringContaining("isn't installed") });
    });
  });
});
