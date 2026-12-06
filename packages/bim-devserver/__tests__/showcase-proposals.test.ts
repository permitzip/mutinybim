import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { DevProposalQueue, seedShowcaseProposals } from "../src/showcase-proposals";

describe("Showcase DevProposalQueue", () => {
  test("seeds pending agent proposals with real diffs, supports return-with-pin, and approves atomically onto the live model", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-proposals-test"));
    const queue = new DevProposalQueue(host, () => "2026-12-05T00:00:00.000Z");
    const seeded = await seedShowcaseProposals(queue, "showcase-proposals-test");
    expect(seeded).toHaveLength(3);

    const beforeHead = await host.main.sequencer.head();
    expect(beforeHead.elements["dc-crah-1b-proposed"]).toBeUndefined();

    const listed = await queue.list("showcase-proposals-test");
    expect(listed).toHaveLength(3);
    const docProp = listed.find((p) => p.id === "prop-mep-schedule-notes-detail")!;
    expect(docProp).toBeDefined();
    expect(docProp.diff.changedIds).toEqual(expect.arrayContaining(["ef-1", "note-g706-action-review", "note-wh-addendum1-detail"]));
    const crahProp = listed.find((p) => p.id === "prop-mep-crah-standby")!;
    expect(crahProp.status).toBe("pending");
    expect(crahProp.diff.counts.added).toBeGreaterThanOrEqual(1);
    expect(crahProp.diff.counts.modified).toBe(1);
    expect(crahProp.diff.added.some((e) => e.id === "dc-crah-1b-proposed")).toBe(true);
    expect(crahProp.diff.modified[0]).toMatchObject({
      id: "dc-crah-1",
      fields: [{ path: "values.serves", before: "Data Hall 01", after: "Data Hall 01 (Primary, paired w/ CRAH-1B)" }],
    });
    expect(crahProp.afterElements["dc-crah-1b-proposed"]).toBeTruthy();

    const returned = await queue.returnForChanges("prop-coord-rfi101-clearance", "Shift hanger 6 inches east of busway splice.", "dc-crah-1");
    expect(returned.ok).toBe(true);
    if (returned.ok) {
      expect(returned.proposal.status).toBe("returned");
      expect(returned.proposal.feedback).toMatchObject({ note: "Shift hanger 6 inches east of busway splice.", elementId: "dc-crah-1" });
    }
    expect((await host.main.sequencer.head()).revision).toBe(beforeHead.revision);

    const approved = await queue.approve("prop-mep-crah-standby", "Kenny PE");
    expect(approved.ok).toBe(true);
    const afterHead = await host.main.sequencer.head();
    expect(Number(afterHead.revision)).toBe(Number(beforeHead.revision) + 1);
    expect(afterHead.elements["dc-crah-1b-proposed"]).toBeDefined();
    expect((afterHead.elements["dc-crah-1"] as { values?: Record<string, unknown> }).values?.serves).toBe("Data Hall 01 (Primary, paired w/ CRAH-1B)");
  });
});
