/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  SURFACE_COVERAGE_SLAB_CLASS_POINT,
  SURFACE_COVERAGE_TARGETS_FEATURE,
  canonicalJson,
  evaluateSurfaceCoverage,
  executeCommand,
  organizationOf,
  withUpgradePolicy,
  type ModelState,
  type Vec2,
} from "@permitzip/bim-kernel";
import { activePackSet, contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { Log, twoLevels } from "./a13a-fixtures";

const rect = (left: number, right: number, bottom = 0, top = 2000): Vec2[] => [
  { x: left, y: bottom },
  { x: right, y: bottom },
  { x: right, y: top },
  { x: left, y: top },
];
const area = (m2: number) => ({ kind: "area", value: expect.closeTo(m2, 12) });
const exec = (...args: Parameters<typeof executeCommand>) => withUpgradePolicy(() => true, () => executeCommand(...args));

/** Synthetic 10 m² (5 m × 2 m) room with two 5 m² floor-finish pieces. */
function buildTenSquareMeterFixture(): Log {
  installFirstPartyAddOns();
  const m = twoLevels("finish-guard-1834");
  m.ok({
    type: "add_architecture",
    levelId: "L1",
    walls: [{ wallId: "unrelated-wall", start: { x: 0, y: 5000 }, end: { x: 4000, y: 5000 }, thicknessMm: 150 }],
    openings: [],
    casework: [],
    rooms: [{ roomId: "room-10m2", number: "101", name: "Ten SqM Room", outline: rect(0, 5000, 0, 2000) }],
  });
  m.ok({
    type: "create_element",
    kind: "slab",
    elementId: "finish-left",
    levelId: "L1",
    size: { thicknessMm: 15 },
    placement: { kind: "area", outline: rect(0, 2500, 0, 2000) },
  });
  m.ok({
    type: "create_element",
    kind: "slab",
    elementId: "finish-right",
    levelId: "L1",
    size: { thicknessMm: 15 },
    placement: { kind: "area", outline: rect(2500, 5000, 0, 2000) },
  });
  m.ok({
    type: "create_element",
    kind: "slab",
    elementId: "unrelated-slab",
    levelId: "L1",
    size: { thicknessMm: 15 },
    placement: { kind: "area", outline: rect(10000, 12000, 0, 2000) },
  });
  return m;
}

describe("surface coverage validation and edit guard (#1834)", () => {
  it("asks for an explicit confirmed target rather than inferring from fixtures or passing", () => {
    const m = buildTenSquareMeterFixture();
    const res = evaluateSurfaceCoverage(m.head, { target: undefined, finishIds: ["finish-left", "finish-right"] });
    expect(res).toMatchObject({ status: "needs_target", reason: expect.stringMatching(/confirm/i) });
  });

  it("evaluates the union of proposed final pieces and gives identical findings in either edit order", () => {
    const baseA = buildTenSquareMeterFixture();
    const baseB = buildTenSquareMeterFixture();

    // Order A: move left piece -100 mm, then move right piece +100 mm -> 200 mm × 2000 mm = 0.40 m² gap in the middle.
    baseA.ok({ type: "move_elements", ids: ["finish-left"], delta: { x: -100, y: 0 } });
    baseA.ok({ type: "move_elements", ids: ["finish-right"], delta: { x: 100, y: 0 } });

    // Order B: move right piece +100 mm first, then move left piece -100 mm.
    baseB.ok({ type: "move_elements", ids: ["finish-right"], delta: { x: 100, y: 0 } });
    baseB.ok({ type: "move_elements", ids: ["finish-left"], delta: { x: -100, y: 0 } });

    const evalSpec = { target: { roomId: "room-10m2" }, phaseId: "phase-new", finishIds: ["finish-left", "finish-right"] } as const;
    const resA = evaluateSurfaceCoverage(baseA.head, evalSpec, { targetId: "cov-room-10m2" });
    const resB = evaluateSurfaceCoverage(baseB.head, evalSpec, { targetId: "cov-room-10m2" });

    expect(resA).toMatchObject({
      status: "fail",
      expectedArea: area(10),
      coveredArea: area(9.6),
      uncoveredArea: area(0.4),
      regions: [{ area: area(0.4) }],
    });
    expect(resB).toEqual(resA);
  });

  it("blocks unapproved gaps on opted-in targets, allows multi-step full coverage, and honors digest-bound exclusions", () => {
    const m = buildTenSquareMeterFixture();
    // Opt room-10m2 into server-side coverage enforcement.
    m.ok({
      type: "upsert_surface_coverage_target",
      target: {
        id: "cov-room-10m2",
        label: "Room 101 floor finish",
        target: { roomId: "room-10m2" },
        phaseId: "phase-new",
        finishIds: ["finish-left", "finish-right"],
      },
    });
    expect(organizationOf(m.head).surfaceCoverageTargets).toHaveLength(1);
    const savedRevision = m.head.revision;
    const savedSnapshot = canonicalJson(m.head);

    // 1. Applying a move that leaves a 0.40 m² strip uncovered WITHOUT a preview is blocked; model unchanged.
    const blocked = exec(m.head, { type: "move_elements", ids: ["finish-right"], delta: { x: 200, y: 0 } });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error.message).toContain("0.40 m²");
      expect(blocked.error.message).toContain("sha256:");
    }
    expect(m.head.revision).toBe(savedRevision);
    expect(canonicalJson(m.head)).toBe(savedSnapshot);

    // 2. Unrelated edits are completely unaffected.
    m.ok({ type: "move_elements", ids: ["unrelated-slab"], delta: { x: 500, y: 0 } });

    // 3. Multi-step batch where step 1 temporarily opens a gap and step 2 closes it passes (final geometry evaluated).
    m.ok({
      type: "batch_edits",
      label: "Shift both pieces keeping full coverage",
      commands: [
        { type: "move_elements", ids: ["finish-right"], delta: { x: 200, y: 0 } },
        {
          type: "set_element_placement",
          elementId: "finish-left",
          placement: { kind: "area", levelId: "L1", vertical: "top", offsetMm: 0, outline: rect(0, 2700, 0, 2000) },
        },
      ],
    });
    expect(
      evaluateSurfaceCoverage(m.head, { target: { roomId: "room-10m2" }, phaseId: "phase-new", finishIds: ["finish-left", "finish-right"] }),
    ).toMatchObject({ status: "pass", expectedArea: area(10), coveredArea: area(10), uncoveredArea: area(0) });

    // 4. Preview a 0.40 m² intentional strip (move finish-right +200 mm -> gap at x=2700..2900).
    const previewMove = exec(
      m.head,
      { type: "move_elements", ids: ["finish-right"], delta: { x: 200, y: 0 } },
      { skipCoverageGuard: true },
    );
    expect(previewMove.ok).toBe(true);
    if (!previewMove.ok) throw new Error("Expected preview move to stage.");
    const previewCoverage = evaluateSurfaceCoverage(
      previewMove.model,
      { target: { roomId: "room-10m2" }, phaseId: "phase-new", finishIds: ["finish-left", "finish-right"] },
      { targetId: "cov-room-10m2" },
    );
    expect(previewCoverage).toMatchObject({ status: "fail", uncoveredArea: area(0.4) });
    if (previewCoverage.status !== "fail") throw new Error("Expected gap.");

    // 5. Changing the proposal (e.g. moving 250 mm instead of 200 mm) invalidates the prior confirmation digest!
    const staleProposal = exec(m.head, {
      type: "batch_edits",
      label: "Changed proposal with stale digest",
      commands: [{ type: "move_elements", ids: ["finish-right"], delta: { x: 250, y: 0 } }],
      coverageConfirmations: [
        {
          targetId: "cov-room-10m2",
          digest: previewCoverage.confirmationDigest,
          exclusions: [rect(2700, 2900, 0, 2000)],
          reason: "Recessed mat strip",
        },
      ],
    });
    expect(staleProposal.ok).toBe(false);
    if (!staleProposal.ok) {
      expect(staleProposal.error.code).toBe("conflict");
      expect(staleProposal.error.message).toMatch(/stale/i);
    }

    // 6. Confirming a smaller exclusion polygon that does NOT cover the 0.40 m² gap is rejected.
    const partialExclusion = exec(m.head, {
      type: "batch_edits",
      label: "Partial exclusion",
      commands: [{ type: "move_elements", ids: ["finish-right"], delta: { x: 200, y: 0 } }],
      coverageConfirmations: [
        {
          targetId: "cov-room-10m2",
          digest: previewCoverage.confirmationDigest,
          exclusions: [rect(2700, 2800, 0, 2000)],
          reason: "Half strip only",
        },
      ],
    });
    expect(partialExclusion.ok).toBe(false);

    // 7. Confirming the exact 0.40 m² strip with matching digest succeeds and can persist the exclusion!
    m.ok({
      type: "batch_edits",
      label: "Confirmed 0.40 m² mat strip",
      commands: [{ type: "move_elements", ids: ["finish-right"], delta: { x: 200, y: 0 } }],
      coverageConfirmations: [
        {
          targetId: "cov-room-10m2",
          digest: previewCoverage.confirmationDigest,
          exclusions: [rect(2700, 2900, 0, 2000)],
          persistExclusions: true,
          reason: "Intentional recessed mat strip",
        },
      ],
    });

    // Re-evaluating with the persisted exclusion passes with 9.60 m² expected and covered.
    const storedTarget = organizationOf(m.head).surfaceCoverageTargetById.get("cov-room-10m2")?.entry.target;
    expect(storedTarget?.exclusions).toHaveLength(1);
    expect(
      evaluateSurfaceCoverage(m.head, {
        target: { roomId: "room-10m2" },
        phaseId: "phase-new",
        finishIds: ["finish-left", "finish-right"],
        exclusions: storedTarget?.exclusions,
      }),
    ).toMatchObject({ status: "pass", expectedArea: area(9.6), coveredArea: area(9.6), uncoveredArea: area(0) });

    // 8. Restoring full coverage (removing persisted exclusion and moving finish-right back -200 mm) saves with 10 m² covered.
    m.ok({
      type: "batch_edits",
      label: "Restore full 10 m² coverage",
      commands: [
        { type: "move_elements", ids: ["finish-right"], delta: { x: -200, y: 0 } },
        {
          type: "upsert_surface_coverage_target",
          target: {
            id: "cov-room-10m2",
            label: "Room 101 floor finish",
            target: { roomId: "room-10m2" },
            phaseId: "phase-new",
            finishIds: ["finish-left", "finish-right"],
          },
        },
      ],
    });
    expect(
      evaluateSurfaceCoverage(m.head, { target: { roomId: "room-10m2" }, phaseId: "phase-new", finishIds: ["finish-left", "finish-right"] }),
    ).toMatchObject({ status: "pass", expectedArea: area(10), coveredArea: area(10), uncoveredArea: area(0) });
  });

  it("invalidates prior confirmation when the target itself changes", () => {
    const m = buildTenSquareMeterFixture();
    m.ok({
      type: "upsert_surface_coverage_target",
      target: {
        id: "cov-room-10m2",
        target: { roomId: "room-10m2" },
        phaseId: "phase-new",
        finishIds: ["finish-left", "finish-right"],
      },
    });
    const preview = exec(
      m.head,
      { type: "move_elements", ids: ["finish-right"], delta: { x: 200, y: 0 } },
      { skipCoverageGuard: true },
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error("Expected preview.");
    const cov = evaluateSurfaceCoverage(
      preview.model,
      { target: { roomId: "room-10m2" }, phaseId: "phase-new", finishIds: ["finish-left", "finish-right"] },
      { targetId: "cov-room-10m2" },
    );
    if (cov.status !== "fail") throw new Error("Expected gap.");

    // Change the target (e.g. increase tolerance or change zone/room) before applying the old confirmation.
    m.ok({
      type: "upsert_surface_coverage_target",
      target: {
        id: "cov-room-10m2",
        target: { roomId: "room-10m2" },
        phaseId: "phase-new",
        finishIds: ["finish-left", "finish-right"],
        toleranceMm2: 10,
      },
    });
    const staleTarget = exec(m.head, {
      type: "batch_edits",
      label: "Apply with digest from before target changed",
      commands: [{ type: "move_elements", ids: ["finish-right"], delta: { x: 200, y: 0 } }],
      coverageConfirmations: [{ targetId: "cov-room-10m2", digest: cov.confirmationDigest, reason: "Mat strip" }],
    });
    expect(staleTarget.ok).toBe(false);
    if (!staleTarget.ok) expect(staleTarget.error.code).toBe("conflict");
  });

  it("enforces coverage in the relevant phase and catches demolished finishes", () => {
    const m = buildTenSquareMeterFixture();
    m.ok({
      type: "upsert_surface_coverage_target",
      target: {
        id: "cov-room-10m2",
        target: { roomId: "room-10m2" },
        phaseId: "phase-new",
        finishIds: ["finish-left", "finish-right"],
      },
    });
    // Demolishing finish-right in phase-new leaves 5 m² uncovered in phase-new -> blocked!
    const demo = exec(m.head, {
      type: "set_element_phases",
      ids: ["finish-right"],
      phaseCreated: "phase-existing",
      phaseDemolished: "phase-new",
    });
    expect(demo.ok).toBe(false);
    if (!demo.ok) expect(demo.error.message).toContain("5.00 m²");
  });

  it("leaves projects without configured targets completely unchanged", () => {
    const m = buildTenSquareMeterFixture();
    // Moving finish-right to leave a gap is allowed when no target opted in.
    m.ok({ type: "move_elements", ids: ["finish-right"], delta: { x: 200, y: 0 } });
    expect(organizationOf(m.head).surfaceCoverageTargets).toHaveLength(0);
  });

  it("respects the SURFACE_COVERAGE_TARGETS_FEATURE peer gate", () => {
    const m = buildTenSquareMeterFixture();
    const res = withUpgradePolicy(
      (f) => f !== SURFACE_COVERAGE_TARGETS_FEATURE,
      () =>
        executeCommand(m.head, {
          type: "upsert_surface_coverage_target",
          target: {
            id: "cov-room-10m2",
            target: { roomId: "room-10m2" },
            phaseId: "phase-new",
            finishIds: ["finish-left", "finish-right"],
          },
        }),
    );
    expect(res.ok).toBe(false);
  });

  it("allows an independent second pack to register its own finish slab class while keeping structural decks excluded", () => {
    const m = buildTenSquareMeterFixture();
    const leftEl = m.head.elements["finish-left"];
    if (!leftEl) throw new Error("Expected finish-left fixture.");
    const terrazzoSlab: ModelState = {
      ...m.head,
      elements: {
        ...m.head.elements,
        "finish-left": { ...leftEl, classId: "terrazzo.slab" } as ModelState["elements"][string],
      },
    };
    const deckSlab: ModelState = {
      ...m.head,
      elements: {
        ...m.head.elements,
        "finish-left": { ...leftEl, classId: "struct.floor_deck" } as ModelState["elements"][string],
      },
    };
    const customPack = definePack(
      { id: "terrazzo", name: "Terrazzo", version: "1.0.0", kernel: "^" + PACK_CONTRACT_VERSION },
      [contribute(SURFACE_COVERAGE_SLAB_CLASS_POINT, [{ classId: "terrazzo.slab" }])],
    );
    const customPackSet = PackSet.create([...activePackSet().packs, customPack]);
    withPackSet(customPackSet, () => {
      expect(
        evaluateSurfaceCoverage(terrazzoSlab, {
          target: { roomId: "room-10m2" },
          phaseId: "phase-new",
          finishIds: ["finish-left", "finish-right"],
        }),
      ).toMatchObject({ status: "pass", expectedArea: area(10), coveredArea: area(10) });

      expect(
        evaluateSurfaceCoverage(deckSlab, {
          target: { roomId: "room-10m2" },
          phaseId: "phase-new",
          finishIds: ["finish-left", "finish-right"],
        }),
      ).toMatchObject({ status: "not_verified" });
    });
  });
});
