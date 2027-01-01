// SPDX-License-Identifier: Apache-2.0
/**
 * Internal, read-only owner-side contract for an external project's pointer.
 * No endpoint, registered exchange, persisted approval, receipt or apply is
 * installed here. A successful preflight is not consent or remote authority.
 */
import { z } from "zod";
import { canonicalJson } from "@permitzip/bim-kernel";
import type { WebStore } from "./db";
import { confirmedModelAccessAccount, ModelAccessRefusal, requireOwnedNativeMain } from "./native-main-owner";

const protocol = z.literal("mutinybim.external-project-association.v1");
const origin = z.string().max(2048).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value;
  } catch { return false; }
}, "Use a canonical HTTPS origin.");
const opaqueId = z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/);
const nativeMainId = z.string().regex(/^[a-z0-9-]{1,120}$/);
const MAX_REQUEST_MS = 10 * 60_000;
const previous = z.strictObject({
  associationId: opaqueId,
  version: z.int().positive(),
  nativeMainModelId: nativeMainId,
});
const binding = z.strictObject({
  protocol,
  requestId: z.uuid(),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  relyingPartyIssuer: origin,
  clientId: opaqueId,
  nativeAudience: origin,
  externalProjectId: opaqueId,
  externalOrganizationId: opaqueId,
  nativeMainModelId: nativeMainId,
  issuedAtMs: z.int().nonnegative(),
  expiresAtMs: z.int().positive(),
});
export const externalAssociationChallengeSchema = z.discriminatedUnion("action", [
  binding.extend({ action: z.literal("link"), previous: z.null() }),
  binding.extend({ action: z.literal("replace"), previous }),
]).refine(challenge => challenge.expiresAtMs > challenge.issuedAtMs &&
  challenge.expiresAtMs - challenge.issuedAtMs <= MAX_REQUEST_MS,
"An association request must have a short, bounded lifetime.")
  .refine(challenge => challenge.action !== "replace" ||
    challenge.previous.nativeMainModelId !== challenge.nativeMainModelId,
  "A replacement must name a different Main model.");
export type ExternalAssociationChallenge = z.infer<typeof externalAssociationChallengeSchema>;

const storedChallenge = z.strictObject({
  state: z.enum(["pending", "declined", "approved", "consumed", "revoked"]),
  challenge: externalAssociationChallengeSchema,
});
const registration = z.strictObject({
  active: z.boolean(),
  clientId: opaqueId,
  issuer: origin,
  nativeAudience: origin,
});

/** This interface must be implemented by the owning host's own authenticated
 * registered exchange and durable request store. The caller can name only a
 * request ID and native model ID; it cannot provide challenge or registration
 * bytes. There is deliberately no network implementation or write method. */
interface TrustedAssociationReaders {
  readonly nativeOrigin: string;
  requestById(id: string): Promise<unknown>;
  registrationByClientId(id: string): Promise<unknown>;
}

function unavailable(): ModelAccessRefusal {
  return new ModelAccessRefusal(403, "This external project association request is unavailable. Check the native owner and the registered request.");
}
async function readTrusted(reader: () => Promise<unknown>): Promise<unknown> {
  try { return await reader(); }
  catch { throw new ModelAccessRefusal(503, "Could not verify the external project association request. Try again when the registered host is available."); }
}
function live(challenge: ExternalAssociationChallenge, now: number): boolean {
  return Number.isSafeInteger(now) && now >= challenge.issuedAtMs && now < challenge.expiresAtMs;
}

/** Preflight is an internal owner-side read for a future human decision.
 * The authenticated host supplies the person ID and a live-session/grant
 * recheck. Both current owner and registration are verified again after
 * asynchronous reads. No model permission, grant, signature or receipt is
 * created here. A future apply must transactionally recheck the exact
 * challenge, owner, approval, registration, expiry and consumption state. */
export function externalAssociationPreflight(db: Pick<WebStore, "userById" | "accessTo">,
  readers: TrustedAssociationReaders, clock: () => number = Date.now) {
  const nativeOrigin = origin.parse(readers.nativeOrigin);
  async function current(requestId: string, nativeMainModelId: string) {
    const stored = storedChallenge.safeParse(await readTrusted(() => readers.requestById(requestId)));
    if (!stored.success || stored.data.state !== "pending") throw unavailable();
    const challenge = stored.data.challenge;
    if (challenge.requestId !== requestId || challenge.nativeMainModelId !== nativeMainModelId ||
      challenge.nativeAudience !== nativeOrigin || !live(challenge, clock())) throw unavailable();
    const found = registration.safeParse(await readTrusted(() => readers.registrationByClientId(challenge.clientId)));
    if (!found.success || !found.data.active ||
      found.data.clientId !== challenge.clientId || found.data.issuer !== challenge.relyingPartyIssuer ||
      found.data.nativeAudience !== nativeOrigin || !live(challenge, clock())) throw unavailable();
    return challenge;
  }
  return async (personId: string, nativeMainModelId: string, requestId: string,
    recheck: () => Promise<void>) => {
    if (!z.uuid().safeParse(requestId).success || !nativeMainId.safeParse(nativeMainModelId).success) throw unavailable();
    await recheck();
    await confirmedModelAccessAccount(db, personId);
    // Check owner before reading any external request metadata.
    await requireOwnedNativeMain(db, personId, nativeMainModelId);
    const first = await current(requestId, nativeMainModelId);
    await recheck();
    const second = await current(requestId, nativeMainModelId);
    await confirmedModelAccessAccount(db, personId);
    const model = await requireOwnedNativeMain(db, personId, nativeMainModelId);
    await recheck();
    if (!live(second, clock()) || canonicalJson(first) !== canonicalJson(second)) throw unavailable();
    return {
      status: "owner_preflight" as const,
      challenge: second,
      ownerId: personId,
      model: { id: model.id, name: model.name },
      humanApprovalRequired: true as const,
      organizationAuthorization: "not_checked" as const,
      mutationAvailable: false as const,
      // Internal comparison value only. Never a signed receipt or proof.
      snapshot: canonicalJson({ ownerId: personId, model: { id: model.id, name: model.name }, challenge: second }),
    };
  };
}
