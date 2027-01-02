/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { computeSha384Digest, type Sha384Digest } from "../app-adapter";
import {
  buildHelperEnv,
  checkHelperDigest,
  checkHelperHandshake,
  HELPER_ENV_ALLOW,
  planHelperLaunch,
  type HelperLaunchPlan,
  type HelperRefusal,
  type HelperSpec,
} from "../helper-launch";

const SECRET = "sk-test-0123456789abcdef";
const parentEnv: NodeJS.ProcessEnv = {
  SystemRoot: "C:\\Windows",
  Path: "C:\\Windows\\system32",
  TEMP: "C:\\Temp",
  HOME: "/home/person",
  USERPROFILE: "C:\\Users\\person",
  ANTHROPIC_API_KEY: SECRET,
  OPENAI_API_KEY: SECRET,
  GITHUB_TOKEN: SECRET,
  MUTINY_SIGNING_KEY: SECRET,
  LANG: "en_US.UTF-8",
};

const fakeBytes = new TextEncoder().encode("helper program bytes");
const fakeDigest = computeSha384Digest(fakeBytes);
const otherDigest = computeSha384Digest(new TextEncoder().encode("a swapped program"));

const spec = (overrides: Partial<HelperSpec> = {}): HelperSpec => ({
  name: "desktop-helper",
  version: "1.0.0",
  executable: "C:\\Tools\\helper.exe",
  binary: { kind: "pinned", sha384: fakeDigest },
  args: ["--json-lines"],
  cwd: "C:\\Temp\\run",
  ...overrides,
});
const deps = { env: parentEnv, platform: "win32" as const, readFile: () => fakeBytes };

function allowed(result: HelperLaunchPlan | HelperRefusal): HelperLaunchPlan {
  if (result.outcome === "refuse") throw new Error(`${result.reason}: ${result.detail}`);
  return result;
}
const reason = (result: { outcome: string; reason?: string }) => (result.outcome === "allow" ? "allowed" : result.reason);

describe("helper environment (#3510)", () => {
  it("passes only the allow-list and telemetry off, never a key or token", () => {
    const built = buildHelperEnv(parentEnv, "win32");
    expect(built.outcome).toBe("allow");
    if (built.outcome !== "allow") return;
    expect(built.env).toEqual({ SystemRoot: "C:\\Windows", PATH: "C:\\Windows\\system32", TEMP: "C:\\Temp", DO_NOT_TRACK: "1" });
    expect(JSON.stringify(built.env)).not.toContain(SECRET);
    expect(built.passed).toEqual(["DO_NOT_TRACK", "PATH", "SystemRoot", "TEMP"]);
  });

  it("leaves HOME and USERPROFILE out on purpose", () => {
    for (const platform of ["win32", "linux"] as const) {
      const built = buildHelperEnv({ ...parentEnv, PATH: "/usr/bin" }, platform);
      if (built.outcome !== "allow") throw new Error(built.detail);
      expect(Object.keys(built.env)).not.toContain("HOME");
      expect(Object.keys(built.env)).not.toContain("USERPROFILE");
    }
    expect(HELPER_ENV_ALLOW.win32).not.toContain("USERPROFILE");
    expect(HELPER_ENV_ALLOW.posix).not.toContain("HOME");
  });

  it("matches Windows names without regard to case, once, and POSIX names exactly", () => {
    const win = buildHelperEnv({ SYSTEMROOT: "C:\\Windows", systemroot: "D:\\Other", path: "C:\\bin" }, "win32");
    if (win.outcome !== "allow") throw new Error(win.detail);
    expect(win.env.SystemRoot).toBe("C:\\Windows");
    expect(win.env.PATH).toBe("C:\\bin");
    const posix = buildHelperEnv({ path: "/bin", PATH: "/usr/bin" }, "linux");
    if (posix.outcome !== "allow") throw new Error(posix.detail);
    expect(posix.env).toEqual({ PATH: "/usr/bin", DO_NOT_TRACK: "1" });
  });

  it("adds a helper's own telemetry-off variables", () => {
    const built = buildHelperEnv(parentEnv, "win32", { HELPER_TELEMETRY_OPTOUT: "1" });
    expect(built.outcome === "allow" && built.env.HELPER_TELEMETRY_OPTOUT).toBe("1");
  });

  it("accepts only supported opt-outs in their disabled state and never changes the supplied environment", () => {
    const off = { DOTNET_CLI_TELEMETRY_OPTOUT: "1", OTEL_SDK_DISABLED: "true" };
    const ok = buildHelperEnv(parentEnv, "linux", off);
    expect(ok).toMatchObject({ outcome: "allow", env: { DO_NOT_TRACK: "1", ...off } });
    for (const [name, value] of [
      ["HOME", "/example"], ["USERPROFILE", "example"], ["UNKNOWN", "1"], ["SYSTEMROOT", "1"],
      ["DO_NOT_TRACK", "0"], ["HELPER_TELEMETRY_OPTOUT", "0"], ["OTEL_SDK_DISABLED", "false"],
      ["HELPER_TELEMETRY_OPTOUT", SECRET],
    ] as const) {
      const attempt = { [name]: value };
      const built = buildHelperEnv(parentEnv, "linux", attempt);
      expect(reason(built)).toBe("helper_env_refused");
      expect(JSON.stringify(built)).not.toContain(SECRET);
      expect(reason(planHelperLaunch(spec({ telemetryOff: attempt }), deps))).toBe("helper_env_refused");
    }
    expect(reason(buildHelperEnv({ SystemRoot: "" }, "win32"))).toBe("helper_env_refused");
  });

  it("refuses to build, with no fallback to the parent's environment", () => {
    expect(reason(buildHelperEnv({ PATH: "C:\\bin" }, "win32"))).toBe("helper_env_refused");
    expect(reason(buildHelperEnv({ ...parentEnv, TEMP: "C:\\Temp\0x" }, "win32"))).toBe("helper_env_refused");
    expect(reason(buildHelperEnv(parentEnv, "win32", { HELPER_AUTH_TOKEN: "off" }))).toBe("helper_env_refused");
    expect(reason(buildHelperEnv(parentEnv, "win32", { Path: "C:\\evil" }))).toBe("helper_env_refused");
    expect(reason(buildHelperEnv(parentEnv, "win32", { PATHEXT: ".EXE" }))).toBe("helper_env_refused");
    expect(reason(buildHelperEnv(parentEnv, "win32", { HELPER_OFF: "x".repeat(65) }))).toBe("helper_env_refused");
    const throwing = new Proxy({}, { ownKeys: () => { throw new Error("cannot read"); } }) as NodeJS.ProcessEnv;
    expect(reason(buildHelperEnv(throwing, "win32"))).toBe("helper_env_refused");
  });
});

describe("planning a launch", () => {
  it("plans a pinned helper with no shell, the clean environment and a trace of names only", () => {
    const plan = allowed(planHelperLaunch(spec({ handshake: { protocol: 1, rules: ["one-op"] } }), deps));
    expect(plan.command).toBe("C:\\Tools\\helper.exe");
    expect(plan.args).toEqual(["--json-lines"]);
    expect(plan.options).toMatchObject({ shell: false, windowsHide: true, windowsVerbatimArguments: false, stdio: ["pipe", "pipe", "ignore"] });
    expect(JSON.stringify(plan)).not.toContain(SECRET);
    expect(plan.trace).toEqual({ name: "desktop-helper", version: "1.0.0", binary: "pinned", sha384: fakeDigest, passed: ["DO_NOT_TRACK", "PATH", "SystemRoot", "TEMP"] });
  });

  it("plans the system browser unpinned, with its streams ignored", () => {
    const plan = allowed(planHelperLaunch(spec({ name: "browser", version: "system", executable: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", binary: { kind: "system-browser" }, args: ["--headless=new"] }), { ...deps, readFile: () => { throw new Error("must not read"); } }));
    expect(plan.trace).toMatchObject({ binary: "system-browser", sha384: null });
    expect(plan.options.stdio).toBe("ignore");
  });

  it("allows only known system browser locations without a pin", () => {
    const browser = spec({ binary: { kind: "system-browser" }, executable: "/usr/bin/chromium", cwd: "/tmp/review" });
    const linux = { platform: "linux" as const, env: {} };
    expect(reason(planHelperLaunch(browser, linux))).toBe("allowed");
    for (const executable of ["/tmp/review/chromium", "/usr/bin/other", "/usr/bin/chromium\0"]) {
      expect(reason(planHelperLaunch({ ...browser, executable }, linux))).toBe("helper_launch_refused");
    }
    expect(reason(planHelperLaunch(spec({ binary: browser.binary }), deps))).toBe("helper_launch_refused");
  });

  it("rejects incomplete plans, invalid paths, handshake schemas and binary kinds before reading a file", () => {
    const readFile = jest.fn(() => fakeBytes);
    for (const patch of [
      { args: null }, { args: "missing array" }, { executable: "\\Tools\\helper.exe" }, { cwd: "relative" },
      { cwd: "C:\\Temp\\x\0" }, { cwd: "C:\\Temp\\..\\Other" }, { executable: "C:\\Tools\\bad.cmd " },
      { binary: null }, { binary: { kind: "unknown" } }, { binary: { kind: "pinned" } },
      { binary: { kind: "system-browser", sha384: fakeDigest } }, { version: "" },
      { handshake: { protocol: -1, rules: [] } }, { handshake: { protocol: 1, rules: ["a", "a"] } },
    ]) {
      expect(reason(planHelperLaunch({ ...spec(), ...patch } as HelperSpec, { ...deps, readFile }))).toBe("helper_launch_refused");
    }
    expect(readFile).not.toHaveBeenCalled();
  });

  it("keeps a verified protocol independent of later edits to a request", () => {
    const rules = ["one-op"];
    const plan = allowed(planHelperLaunch(spec({ handshake: { protocol: 1, rules } }), deps));
    rules.push("later");
    expect(plan.handshake?.rules).toEqual(["one-op"]);
    expect(Object.isFrozen(plan.handshake?.rules)).toBe(true);
  });

  it("refuses a digest mismatch before anything could start, and says how to fix it", () => {
    const refused = planHelperLaunch(spec({ binary: { kind: "pinned", sha384: otherDigest } }), deps);
    expect(reason(refused)).toBe("digest_mismatch");
    expect(refused.outcome === "refuse" && refused.detail).toContain("update the committed digest");
    expect(reason(checkHelperDigest("C:\\Tools\\gone.exe", fakeDigest, () => { throw new Error("ENOENT"); }))).toBe("digest_mismatch");
  });

  it("refuses a digest that is not sha384, a shell, a batch file and a relative path", () => {
    expect(reason(planHelperLaunch(spec({ binary: { kind: "pinned", sha384: "sha256:00" as Sha384Digest } }), deps))).toBe("helper_launch_refused");
    expect(reason(planHelperLaunch(spec({ executable: "C:\\Windows\\System32\\cmd.exe" }), deps))).toBe("helper_launch_refused");
    expect(reason(planHelperLaunch(spec({ executable: "C:\\Tools\\helper.cmd", binary: { kind: "system-browser" } }), deps))).toBe("helper_launch_refused");
    expect(reason(planHelperLaunch(spec({ executable: "helper.exe" }), deps))).toBe("helper_launch_refused");
    expect(reason(planHelperLaunch(spec({ args: ["a\0b"] }), deps))).toBe("helper_launch_refused");
    expect(reason(planHelperLaunch(spec({ args: ["--out", "x; rm -rf /"] }), deps))).toBe("helper_launch_refused");
  });

  it("refuses when the environment cannot be built", () => {
    expect(reason(planHelperLaunch(spec(), { ...deps, env: { PATH: "C:\\bin" } }))).toBe("helper_env_refused");
  });
});

describe("the handshake", () => {
  const expected = { protocol: 2, rules: ["one-op-per-process", "no-console", "utf8-json-lines"] };

  it("passes an exact match, in any order, with extra fields a newer helper adds", () => {
    const line = JSON.stringify({ protocol: 2, rules: ["utf8-json-lines", "no-console", "one-op-per-process"], build: "x" });
    expect(checkHelperHandshake(line, expected).outcome).toBe("allow");
  });

  it("counts UTF-8 bytes and requires a single line of distinct rules", () => {
    for (const message of [
      JSON.stringify({ ...expected, extra: "€".repeat(22000) }),
      JSON.stringify({ ...expected, rules: [...expected.rules, "no-console"] }),
      JSON.stringify(expected, null, 2),
    ]) {
      expect(reason(checkHelperHandshake(message, expected))).toBe("helper_protocol_mismatch");
    }
    expect(checkHelperHandshake(JSON.stringify(expected) + "\r\n", expected).outcome).toBe("allow");
  });

  it("refuses a protocol mismatch, a missing or extra rule, and a line that is not a handshake", () => {
    expect(reason(checkHelperHandshake(JSON.stringify({ protocol: 1, rules: expected.rules }), expected))).toBe("helper_protocol_mismatch");
    const missing = checkHelperHandshake(JSON.stringify({ protocol: 2, rules: ["no-console"] }), expected);
    expect(missing.outcome === "refuse" && missing.detail).toContain("missing one-op-per-process");
    const extra = checkHelperHandshake(JSON.stringify({ protocol: 2, rules: [...expected.rules, "pipes"] }), expected);
    expect(extra.outcome === "refuse" && extra.detail).toContain("unexpected pipes");
    for (const line of ["", "not json", "{}", JSON.stringify({ protocol: "2", rules: [] }), undefined, "x".repeat(70_000)]) {
      expect(reason(checkHelperHandshake(line, expected))).toBe("helper_protocol_mismatch");
    }
  });
});

describe("a real child started from the plan", () => {
  it("never sees a secret in the parent's environment", () => {
    const node = process.execPath;
    const plan = allowed(
      planHelperLaunch(
        {
          name: "node-probe",
          version: process.version,
          executable: node,
          binary: { kind: "pinned", sha384: computeSha384Digest(new Uint8Array(readFileSync(node))) },
          args: ["-e", "console.log(JSON.stringify(process.env))"],
          cwd: tmpdir(),
        },
        { env: { ...parentEnv, MUTINY_TEST_SECRET_KEY: SECRET } },
      ),
    );
    const ran = spawnSync(plan.command, [...plan.args], { ...plan.options, env: { ...plan.options.env }, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" });
    expect(ran.status).toBe(0);
    const childEnv = JSON.parse(ran.stdout) as Record<string, string>;
    expect(childEnv.DO_NOT_TRACK).toBe("1");
    expect(ran.stdout).not.toContain(SECRET);
    expect(Object.keys(childEnv).some((name) => /KEY|TOKEN|SECRET/i.test(name))).toBe(false);
  }, 30_000);
});
