/**
 * @jest-environment node
 *
 * A search word that names a kit namespace ("branch" for `branches.*`) ranks
 * that namespace's functions ahead of other functions that only mention the
 * word, so a short search finds the whole family. The bonus stays the smallest
 * that does so: multi-word searches keep their own best match first.
 */
import { searchReference } from "../src";

const names = (q: string, limit?: number) => searchReference(q, limit).map((h) => h.name);

describe("search: a namespace's own name finds its functions", () => {
  it("'branch' returns the branches.* family in the default results", () => {
    const hits = names("branch");
    for (const fn of ["branches.create", "branches.checkout", "branches.proposeMerge", "branches.close", "branches.list"]) expect(hits).toContain(fn);
    // Routing functions that only mention a pipe branch come after the namespace.
    const firstRoute = hits.findIndex((n) => n.startsWith("routes."));
    if (firstRoute >= 0) expect(hits.indexOf("branches.proposeMerge")).toBeLessThan(firstRoute);
  });

  it("keeps a specific query's best match first", () => {
    expect(names("close branch")[0]).toBe("branches.close");
    expect(names("merge branch")[0]).toBe("branches.proposeMerge");
    expect(names("rebase from main")[0]).toBe("branches.rebaseFromMain");
    expect(names("tap a branch next to a datum")[0]).toBe("Tap a branch next to a datum level on a riser");
    expect(names("tap a branch next to a datum")).toContain("routes.branch");
  });

  it("leaves searches with no namespace word as they were", () => {
    expect(names("render a 3d view to png")[0]).toBe("documents.renderView");
  });
});
