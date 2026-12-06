import { DEFAULT_SETTINGS, asRevision, executeCommand, preparePublicationReview, projectParameterId,
  projectParametersOf, projectPublicationMetadataOf, publicationRegistryKey, sheetFieldValues, withUpgradePolicy,
  type Command, type ModelState, type PublicationClaim } from "../src";

const source = { documentId: "practice-brief", revision: "02",
  sha256: "fa2ee134ff539474ba407a18cd99666f07c54daa9eb7951056c61f2f52f189df", locator: { kind: "page" as const, page: 2 } };
const empty: ModelState = { modelId: "synthetic-project", revision: asRevision(14), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const publicClaims: readonly PublicationClaim[] = [
  { field: "client_address", state: "masked", source },
  { field: "site_location", state: "confirmed", source, value: "Fictional Parcel West", reviewRef: "site-r2", use: "draft-paper" },
  { field: "official_contact", state: "confirmed", source, value: "Confirmed internal contact", reviewRef: "contact-r2", use: "registry-only" },
  { field: "contract_id", state: "unconfirmed", source, aliasOf: "drawing_project_code" },
  { field: "drawing_project_code", state: "confirmed", source, value: "SAMPLE-A17", reviewRef: "title-r2", use: "draft-paper" },
];
const draft = { number: "G-705", name: "Synthetic draft" };

function run(model: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

describe("source-reviewed project publication metadata", () => {
  it("does not print registry-only data, masked bytes or unconfirmed aliases", () => {
    const masked = { ...publicClaims[0]!, value: "Masked secret address" };
    const alias = { ...publicClaims[3]!, value: "Candidate contract code" };
    const prepared = preparePublicationReview(empty, { claims: [masked, alias, publicClaims[1], publicClaims[2], publicClaims[4]], draft });
    expect(prepared.report.fields).toEqual([
      expect.objectContaining({ field: "client_address", state: "masked", source }),
      expect.objectContaining({ field: "site_location", state: "confirmed", value: "Fictional Parcel West" }),
      expect.objectContaining({ field: "official_contact", state: "confirmed", use: "registry-only" }),
      expect.objectContaining({ field: "contract_id", state: "unconfirmed", aliasOf: "drawing_project_code" }),
      expect.objectContaining({ field: "drawing_project_code", state: "confirmed", value: "SAMPLE-A17" }),
    ]);
    expect(prepared.report.draft?.fields).toEqual({ address: "Fictional Parcel West", client_correspondence_address: "WITHHELD",
      official_project_contact: "WITHHELD", contract_id: "NOT CONFIRMED", project_number: "SAMPLE-A17" });
    expect(JSON.stringify(prepared.report)).not.toMatch(/Masked secret address|Candidate contract code|Confirmed internal contact/);
    expect(JSON.stringify(prepared.claims)).not.toMatch(/Masked secret address|Candidate contract code/);
  });

  it("commits an independent native registry while leaving pre-existing sheet fields untouched", () => {
    const project = run(empty, { type: "set_project_parameters", values: { address: "Legacy location", project_number: "LEGACY-ID" } });
    const model = run(project, { type: "create_sheet", sheetId: "past-sheet", number: "A-001", name: "Past design" });
    const past = model.elements["past-sheet"];
    if (!past || past.kind !== "sheet") throw new Error("Missing sheet fixture");
    const before = sheetFieldValues(model, past);
    const reviewed = preparePublicationReview(model, { claims: publicClaims, draft });
    const exact: Command = { type: "set_project_publication", claims: [...reviewed.claims], draft,
      expectedRevision: model.revision, reviewDigest: reviewed.report.digest };
    const next = run(model, exact);
    expect(projectPublicationMetadataOf(next)).toEqual(publicClaims);
    expect(next.elements[projectParameterId(publicationRegistryKey("client_address"))]).toMatchObject({
      entry: { value: "", publication: { field: "client_address", state: "masked", source } },
    });
    expect(projectParametersOf(next).values).toEqual({ address: "Legacy location", project_number: "LEGACY-ID" });
    expect(next.elements["past-sheet"]).toBe(past);
    expect(sheetFieldValues(next, past)).toEqual(before);
    const nextDraft = run(next, { type: "create_sheet", sheetId: "draft", number: draft.number, name: draft.name,
      fields: { ...reviewed.report.draft!.fields, issue_purpose: "DRAFT / NOT ISSUED" },
    });
    const paper = nextDraft.elements.draft;
    if (!paper || paper.kind !== "sheet") throw new Error("Missing draft fixture");
    expect(sheetFieldValues(nextDraft, paper)).toMatchObject({ address: "Fictional Parcel West", project_number: "SAMPLE-A17",
      client_correspondence_address: "WITHHELD", contract_id: "NOT CONFIRMED" });
  });

  it("invalidates the reviewed target, revision or source hash and refuses legacy escape routes", () => {
    const review = preparePublicationReview(empty, { claims: publicClaims, draft });
    const cmd = { type: "set_project_publication" as const, claims: [...review.claims], draft,
      expectedRevision: empty.revision, reviewDigest: review.report.digest };
    const check = (model: ModelState, command: Command) => withUpgradePolicy(() => true, () => executeCommand(model, command));
    expect(check({ ...empty, revision: asRevision(15) }, cmd)).toMatchObject({ ok: false, error: { message: expect.stringContaining("model changed") } });
    expect(check(empty, { ...cmd, draft: { ...draft, number: "X-999" } })).toMatchObject({ ok: false, error: { message: expect.stringContaining("target draft changed") } });
    const changed = publicClaims.map((claim) => claim.field === "site_location" ? { ...claim, source: { ...source, sha256: "a".repeat(64) } } : claim);
    expect(check(empty, { ...cmd, claims: [...changed] })).toMatchObject({ ok: false, error: { message: expect.stringContaining("facts") } });
    expect(withUpgradePolicy(() => false, () => executeCommand(empty, cmd))).toMatchObject({ ok: false, error: { message: expect.stringContaining("does not keep publication evidence") } });
    expect(check(empty, { type: "set_project_parameters", values: { [publicationRegistryKey("contract_id")]: "unsafe route" } }))
      .toMatchObject({ ok: false, error: { message: expect.stringContaining("reviewed publication metadata") } });
    expect(() => preparePublicationReview(empty, { claims: [publicClaims[0], publicClaims[0]] })).toThrow("one disposition");
  });

  it("overrides old sheet fallbacks in a new draft when a value is missing or masked", () => {
    const model = run(empty, { type: "set_project_parameters", values: { address: "Earlier published site", project_number: "EARLIER-CODE" } });
    const reviewed = preparePublicationReview(model, { claims: [{ field: "site_location", state: "masked", source }], draft });
    const next = run(model, { type: "create_sheet", sheetId: "draft", number: draft.number, name: draft.name, fields: { ...reviewed.report.draft!.fields } });
    const paper = next.elements.draft;
    if (!paper || paper.kind !== "sheet") throw new Error("Missing draft fixture");
    expect(sheetFieldValues(next, paper)).toMatchObject({ address: "WITHHELD", project_number: "NOT CONFIRMED" });
    expect(JSON.stringify(reviewed.report)).not.toMatch(/Earlier published site|EARLIER-CODE/);
  });
});
