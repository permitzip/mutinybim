/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { openDb } from "../src/db";
import { externalAssociationChallengeSchema, externalAssociationPreflight, type ExternalAssociationChallenge } from "../src/external-association-preflight";

const site = "https://native.example.test";
const issuer = "https://projects.example.test";
const now = 1_800_000_000_000;
const modelId = "m-synthetic-main";
const requestId = "11111111-1111-4111-8111-111111111111";
const challenge: ExternalAssociationChallenge = {
  protocol: "mutinybim.external-project-association.v1", action: "link", previous: null,
  requestId, nonce: "A".repeat(43), relyingPartyIssuer: issuer, clientId: "example-client",
  nativeAudience: site, externalProjectId: "project-1", externalOrganizationId: "organization-1",
  nativeMainModelId: modelId, issuedAtMs: now - 1, expiresAtMs: now + 10_000,
};
const registration = { active: true, clientId: challenge.clientId, issuer, nativeAudience: site };

async function fixture() {
  const db = openDb(":memory:");
  const owner = await db.createUser({ id: randomUUID(), displayName: "Owner", email: "owner@example.test", passwordHash: null });
  const shared = await db.createUser({ id: randomUUID(), displayName: "Shared", email: "shared@example.test", passwordHash: null });
  const unconfirmed = await db.createUser({ id: randomUUID(), displayName: "Unconfirmed", email: "unconfirmed@example.test", passwordHash: null });
  await db.confirmEmail(owner.id, owner.email);
  await db.confirmEmail(shared.id, shared.email);
  await db.createModel({ id: modelId, ownerId: owner.id, name: "Synthetic Main" });
  await db.createModel({ id: "m-unconfirmed", ownerId: unconfirmed.id, name: "Unconfirmed" });
  await db.share({ modelId, userId: shared.id, role: "edit", invitedBy: owner.id });
  const requestById = jest.fn(async (_id: string): Promise<unknown> => ({ state: "pending", challenge }));
  const registrationByClientId = jest.fn(async (_id: string): Promise<unknown> => registration);
  const recheck = jest.fn(async () => {});
  const preflight = externalAssociationPreflight(db, { nativeOrigin: site, requestById, registrationByClientId }, () => now);
  return { db, owner, shared, unconfirmed, requestById, registrationByClientId, recheck, preflight };
}

test("only a current confirmed native Main owner can see a registered exact pointer preflight; no write", async () => {
  const f = await fixture();
  try {
    const before = await f.db.modelById(modelId);
    const shares = await f.db.sharesOf(modelId);
    const result = await f.preflight(f.owner.id, modelId, requestId, f.recheck);
    expect(result).toMatchObject({ status: "owner_preflight", ownerId: f.owner.id,
      challenge, model: { id: modelId, name: "Synthetic Main" }, humanApprovalRequired: true, organizationAuthorization: "not_checked", mutationAvailable: false });
    expect(result).not.toHaveProperty("receipt");
    expect(result).not.toHaveProperty("apply_with");
    expect(f.requestById).toHaveBeenCalledTimes(2);
    expect(f.registrationByClientId).toHaveBeenCalledTimes(2);
    expect(f.recheck).toHaveBeenCalledTimes(3);
    expect(await f.db.modelById(modelId)).toEqual(before);
    expect(await f.db.sharesOf(modelId)).toEqual(shares);
    f.requestById.mockClear();
    for (const [person, model] of [[f.shared.id, modelId], [f.owner.id, "m-other"], [f.owner.id, "lk-synthetic"],
      [f.owner.id, modelId+"~proposal"], [f.unconfirmed.id, "m-unconfirmed"]] as const) {
      await expect(f.preflight(person, model, requestId, f.recheck)).rejects.toMatchObject({ status: 403 });
    }
    expect(f.requestById).not.toHaveBeenCalled();
    expect(await f.db.markTemplate?.(modelId, f.owner.id)).toBe(true);
    await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toMatchObject({ status: 403 });
  } finally { await f.db.close(); }
});

test("reject expired/future state, malformed IDs, wrong registry/audience and stale exact payload", async () => {
  const f = await fixture();
  try {
    for (const state of ["approved", "consumed", "declined", "revoked"]) {
      f.requestById.mockResolvedValueOnce({ state, challenge });
      await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toMatchObject({ status: 403 });
    }
    for (const changed of [
      { expiresAtMs: now }, { issuedAtMs: now + 1 }, { expiresAtMs: now + 600_001 },
      { relyingPartyIssuer: "https://unknown.example.test" }, { nativeAudience: "https://other.example.test" },
      { clientId: "other" }, { nativeMainModelId: "m-other" }, { requestId: randomUUID() },
      { nonce: "short" }, { externalProjectId: "" }, { action: "replace", previous: null },
    ]) {
      f.requestById.mockResolvedValueOnce({ state: "pending", challenge: { ...challenge, ...changed } });
      await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toMatchObject({ status: 403 });
    }
    f.registrationByClientId.mockResolvedValueOnce({ ...registration, active: false });
    await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toMatchObject({ status: 403 });
    for (const changed of [{ externalProjectId: "project-2" }, { externalOrganizationId: "organization-2" }, { nonce: "B".repeat(43) }]) {
      f.requestById.mockResolvedValueOnce({ state: "pending", challenge })
        .mockResolvedValueOnce({ state: "pending", challenge: { ...challenge, ...changed } });
      await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toMatchObject({ status: 403 });
    }
    f.registrationByClientId.mockResolvedValueOnce(registration)
      .mockResolvedValueOnce({ ...registration, active: false });
    await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toMatchObject({ status: 403 });
    f.requestById.mockRejectedValueOnce(new Error("private transport diagnostic"));
    await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toMatchObject({ status: 503 });
    f.recheck.mockRejectedValueOnce(new Error("Disconnected"));
    await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toThrow("Disconnected");
  } finally { await f.db.close(); }
});

test("replacement names exact previous association/version and a different native Main", async () => {
  const f = await fixture();
  try {
    const previous = { associationId: "association-1", version: 3, nativeMainModelId: "m-old" };
    const replacement = { ...challenge, action: "replace", previous };
    expect(externalAssociationChallengeSchema.safeParse(replacement).success).toBe(true);
    expect(externalAssociationChallengeSchema.safeParse({ ...replacement, previous: { ...previous, version: 0 } }).success).toBe(false);
    expect(externalAssociationChallengeSchema.safeParse({ ...replacement, previous: { ...previous, nativeMainModelId: modelId } }).success).toBe(false);
    f.requestById.mockResolvedValue({ state: "pending", challenge: replacement });
    await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).resolves.toMatchObject({
      challenge: replacement, humanApprovalRequired: true, mutationAvailable: false,
    });
    // Ownership disappears while the second trusted read is pending.
    f.requestById.mockResolvedValueOnce({ state: "pending", challenge: replacement })
      .mockImplementationOnce(async () => {
        await f.db.deleteModel(modelId, f.owner.id);
        return { state: "pending", challenge: replacement };
      });
    await expect(f.preflight(f.owner.id, modelId, requestId, f.recheck)).rejects.toMatchObject({ status: 403 });
  } finally { await f.db.close(); }
});
