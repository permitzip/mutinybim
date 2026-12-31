/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { execFile, fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readIfcFile } from "@permitzip/bim-ifc";
import { cutInput } from "../src/ifc-plan-input";
import { placement } from "../src/ifc-references";
import { linkedReaderLaunch, packageLinkedReader, packagePlanWorker } from "../src/ifc-plan-package";

test("the packaged plan worker cuts a rotated IFC without a TS loader, shared cache or host credentials", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ifc-worker-"));
  try {
    const worker = await packagePlanWorker(dir);
    await expect(packagePlanWorker(dir)).rejects.toMatchObject({ code: "EEXIST" });
    const file = fileURLToPath(new URL("../../../scripts/bim/studio.ifc", import.meta.url));
    const spec = {
      id: "studio", label: "Entry", discipline: "architecture",
      placement: [[0, -1, 0, 2], [1, 0, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]],
      cut: { kind: "plan", level: "Level 1", cutHeightMm: 1200 },
    };
    const run = (file: string) => promisify(execFile)(process.execPath,
      ["--max-old-space-size=1536", worker, file, JSON.stringify(spec)], {
        cwd: dir, env: { PATH: process.env.PATH, TMPDIR: dir }, timeout: 45_000, killSignal: "SIGKILL",
      });
    const { stdout } = await run(file);
    expect(JSON.parse(stdout).plan).toMatchObject({
      id: "studio", bounds: { min: { x: -5315, y: -2134 }, max: { x: -3182, y: -2007 } },
    });

    const fixture = await readFile(file, "utf8");
    const sample = join(dir, "sample.ifc");
    // A stray direction in the body emits a web-ifc diagnostic alongside the valid extrusion.
    await writeFile(sample, fixture.replace("(#46)", "(#46,#11)"));
    const noisy = await run(sample);
    expect(noisy.stderr).toContain("[WEB-IFC]");
    expect(JSON.parse(noisy.stdout).plan.layers).toEqual(JSON.parse(stdout).plan.layers);

    // Nothing in the file has a shape: there is nothing to misplace, so the plan is empty.
    await writeFile(sample, fixture.replace("#49,#48,", "#49,$,"));
    expect(JSON.parse((await run(sample)).stdout).plan).toMatchObject({ id: "studio", layers: [] });

    // Its storeys can be listed, but a body no mesh can be read from still draws nothing at all.
    await writeFile(sample, fixture.replace("(#46)", "(#90)").replace("ENDSEC;\nEND-ISO", "#90=IFCFACETEDBREP(#91);\n#91=IFCCLOSEDSHELL(());\nENDSEC;\nEND-ISO"));
    expect(JSON.parse((await run(sample)).stdout)).toEqual({ failure: "frame" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("the plan worker accepts host placements and rejects incomplete matrices", () => {
  const input = { id: "studio", label: "Entry", discipline: "architecture", cut: { kind: "plan", level: "Level 1", cutHeightMm: 1200 } };
  const matrix = placement({ x: 2, y: 0, z: 0, rotationDeg: 90 });
  expect(cutInput.parse({ ...input, placement: matrix }).placement).toEqual(matrix);
  expect(cutInput.parse({ ...input, placement: null }).placement).toBeNull();
  expect(cutInput.safeParse({ ...input, placement: matrix?.slice(1) }).success).toBe(false);
  expect(cutInput.safeParse({ ...input, placement: matrix?.map(row => row.slice(1)) }).success).toBe(false);
});

test("the image reads linked services in a fresh child without tsx and still checks the file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ifc-reader-"));
  try {
    expect(linkedReaderLaunch(dir)).toEqual({ worker: expect.stringMatching(/linked-read\.ts$/), loader: ["--import", "tsx"] });
    const file = await packageLinkedReader(dir);
    await expect(packageLinkedReader(dir)).rejects.toMatchObject({ code: "EEXIST" });
    const { worker, loader } = linkedReaderLaunch(dir);
    expect({ worker, loader }).toEqual({ worker: file, loader: [] });

    const ifcPath = fileURLToPath(new URL("../../../scripts/bim/services.ifc", import.meta.url));
    const bytes = await readFile(ifcPath);
    const read = { sourceId: "services", label: "Services", disciplines: ["mechanical", "plumbing"], collectObjectEvidence: true };
    const run = async (expectedSha256: string) => {
      const child = fork(worker, [], {
        cwd: dir, env: { PATH: process.env.PATH, TMPDIR: dir }, execArgv: loader,
        serialization: "advanced", timeout: 45_000, killSignal: "SIGKILL",
      });
      let answer: unknown;
      child.once("message", message => { answer = message; });
      child.send({ ifcPath, expectedSha256, read });
      expect(await once(child, "close")).toEqual([0, null]);
      return answer;
    };
    const source = readIfcFile(bytes.toString("utf8"), `sha384:${createHash("sha384").update(bytes).digest("hex")}`, read);
    expect(source.products.length).toBeGreaterThan(0);
    expect(await run(createHash("sha256").update(bytes).digest("hex"))).toEqual({ ok: true, source });
    expect(await run("0".repeat(64))).toEqual({ ok: false, message: expect.stringMatching(/no longer matches/) });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
