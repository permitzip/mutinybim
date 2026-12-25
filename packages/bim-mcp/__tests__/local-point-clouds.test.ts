/**
 * @jest-environment node
 *
 * #2272: the local host's linked point clouds. A file is read only when its bytes match the digest it was linked
 * with; a link the host doesn't have, or a changed file, is said in the note and left out of the run.
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SCAN_SHOWCASE_LINK } from "@permitzip/bim-first-party/seed";
import { demoPointCloudLinks, localPointClouds } from "../src/local";

const REPO_ROOT = path.resolve(__dirname, "../../..");

it("sends the Showcase's synthetic scan, saying it is made up", async () => {
  const provider = localPointClouds(demoPointCloudLinks(REPO_ROOT));
  const got = await provider({}, "p", "m", true);
  expect(got.clouds.map((c) => [c.linkId, c.pointCount, c.synthetic])).toEqual([["showcase-scan", 16915, true]]);
  expect(got.note).toMatch(/synthetic/);
});

it("rechecks a same-size replacement before reusing a decoded scan and recovers when restored", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "scan-replace-"));
  try {
    const [demo] = demoPointCloudLinks(REPO_ROOT);
    if (!demo) throw new Error("Missing demo link");
    const file = path.join(dir, "room.las");
    copyFileSync(demo.file, file);
    const provider = localPointClouds([{ link: SCAN_SHOWCASE_LINK, file }]);
    expect((await provider({}, "p", "m", true)).clouds).toHaveLength(1);
    const replacement = readFileSync(file);
    replacement[0] = 0;
    writeFileSync(file, replacement);
    const changed = await provider({}, "p", "m", ["showcase-scan"]);
    expect(changed.clouds).toEqual([]);
    expect(changed.note).toMatch(/no longer matches the digest/);
    copyFileSync(demo.file, file);
    expect((await provider({}, "p", "m", true)).clouds).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("names a link it doesn't have and refuses a file that no longer matches its digest", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "scan-link-"));
  try {
    const [demo] = demoPointCloudLinks(REPO_ROOT);
    const file = path.join(dir, "room.las");
    copyFileSync(demo!.file, file);
    writeFileSync(file, Buffer.from([0]), { flag: "a" });
    const provider = localPointClouds([{ link: SCAN_SHOWCASE_LINK, file }]);
    const got = await provider({}, "p", "m", ["showcase-scan", "other"]);
    expect(got.clouds).toEqual([]);
    expect(got.note).toMatch(/No point cloud is linked as other/);
    expect(got.note).toMatch(/no longer matches the digest/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
