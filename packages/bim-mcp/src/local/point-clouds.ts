import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { SCAN_SHOWCASE_FILE, SCAN_SHOWCASE_LINK } from "@permitzip/bim-first-party/seed";
import { readScanCloud, ScanReadError, SCAN_LIMITS, scanLinkProblem, type ScanCloud, type ScanLink } from "@permitzip/bim-kernel";
import type { ScriptToolHost } from "../host";

/**
 * Linked point clouds on this computer (#2272, first slice): a link names a file here and keeps what the person
 * stated about it (`ScanLink`: unit, placement, digest). A script's run gets each cloud it asks for as a bounded
 * sample, read only after the file's bytes match the link's digest. The script never opens the file.
 */
export interface LocalPointCloudLink {
  readonly link: ScanLink;
  /** The file on this computer. */
  readonly file: string;
}

/** The local demo's links: the Showcase's synthetic room scan, from the kit's example fixtures. Offered to every model. */
export function demoPointCloudLinks(repoRoot: string): readonly LocalPointCloudLink[] {
  return [{ link: SCAN_SHOWCASE_LINK, file: join(repoRoot, "packages/bim-script/examples/fixtures", SCAN_SHOWCASE_FILE) }];
}

/** A `pointClouds` provider over these links. Reuse decoded samples only after rechecking the file on every run. */
export function localPointClouds(links: readonly LocalPointCloudLink[]): NonNullable<ScriptToolHost["pointClouds"]> {
  const decoded = new Map<ScanLink, ScanCloud>();
  const load = async ({ link, file }: LocalPointCloudLink): Promise<ScanCloud> => {
    const problem = scanLinkProblem(link);
    if (problem) throw new ScanReadError(problem);
    const size = (await stat(file)).size;
    if (size > SCAN_LIMITS.bytes) throw new ScanReadError(`Point cloud ${link.id} is over 250 MB.`);
    const bytes = await readFile(file);
    const digest = `sha384:${createHash("sha384").update(bytes).digest("hex")}`;
    if (digest !== link.digest) throw new ScanReadError(`Point cloud ${link.id}: the file no longer matches the digest it was linked with. Link it again.`);
    const cached = decoded.get(link);
    if (cached) return cached;
    const cloud = readScanCloud(bytes, link);
    decoded.set(link, cloud);
    return cloud;
  };
  return async (_extra, _projectId, _modelId, wanted) => {
    const chosen = wanted === true ? links : links.filter((l) => wanted.includes(l.link.id));
    const missing = wanted === true ? [] : wanted.filter((id) => !links.some((l) => l.link.id === id));
    const clouds: ScanCloud[] = [];
    const notes: string[] = [];
    if (missing.length) notes.push(`No point cloud is linked as ${missing.join(", ")} here.`);
    for (const l of chosen) {
      try {
        clouds.push(await load(l));
      } catch (err) {
        notes.push(err instanceof ScanReadError ? err.message : `Point cloud ${l.link.id} could not be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (clouds.some((c) => c.synthetic)) notes.push("A linked point cloud here is synthetic (made up for the demo), not a survey of a real building.");
    return { clouds, note: notes.length ? notes.join(" ") : null };
  };
}
