// SPDX-License-Identifier: Apache-2.0
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { IdentityProviderRegistry, payloadDigest, sha256HexOf, type AuthorRef, type IdentityProviderDef, type SignatureEnvelope } from "@permitzip/bim-kernel";

const PROVIDER = "local.coordination";
const ALG = "ed25519";
const trustSchema = "local-coordination-trust/v1";

export const obj = (raw: unknown, what: string): Record<string, unknown> => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${what} must be a JSON object.`);
  return raw as Record<string, unknown>;
};

export const str = (raw: unknown, what: string): string => {
  if (typeof raw !== "string" || !raw.trim() || raw.trim() !== raw || /\p{Cc}/u.test(raw)) throw new Error(`Name ${what} as nonempty text.`);
  return raw;
};

export const list = (raw: unknown, what: string): unknown[] => {
  if (!Array.isArray(raw)) throw new Error(`Give ${what} as a list.`);
  return raw;
};

const fingerprint = (key: KeyObject): string => sha256HexOf(key.export({ type: "spki", format: "der" }));

/** Local trust is exactly this operator-selected roster. This is not a hosted identity, licence or seal. */
export class LocalCoordinationTrust {
  readonly identities: IdentityProviderRegistry;
  private readonly people = new Map<string, { readonly author: AuthorRef; readonly key: KeyObject; readonly disciplines: ReadonlySet<string> }>();

  constructor(raw: unknown) {
    const doc = obj(raw, "The local trust roster");
    if (doc.schema !== trustSchema) throw new Error(`Use a roster with schema ${trustSchema}.`);
    const keyIds = new Set<string>();
    for (const raw of list(doc.reviewers, "reviewed public keys")) {
      const rec = obj(raw, "A roster entry");
      const subject = str(rec.id, "the reviewer's id");
      const name = str(rec.name, "the reviewer's name");
      const disciplines = new Set(list(rec.disciplines, "authorized handoff disciplines").map((d) => str(d, "a discipline")));
      if (typeof rec.publicKeyPem !== "string" || !rec.publicKeyPem.startsWith("-----BEGIN PUBLIC KEY-----")) throw new Error("A roster entry needs an Ed25519 public PEM, not a private key.");
      const key = createPublicKey(rec.publicKeyPem);
      if (key.asymmetricKeyType !== ALG) throw new Error("A reviewed local key must be Ed25519.");
      const keyId = fingerprint(key);
      if (keyIds.has(keyId) || this.people.has(subject)) throw new Error("Each reviewed id and public key must appear only once in the roster.");
      keyIds.add(keyId);
      this.people.set(subject, { author: { subject, kind: "person", provider: PROVIDER, displayName: name, keyId }, key, disciplines });
    }
    const provider: IdentityProviderDef = {
      id: PROVIDER, label: "Locally reviewed coordination key", version: "1.0.0", algorithms: [ALG],
      resolveAuthor: async (id) => {
        const person = this.people.get(id);
        return person ? { author: person.author, licences: [] } : null;
      },
      verify: async (env, bytes) => {
        const person = this.people.get(env.signer.subject);
        if (!person || env.v !== 1 || env.keyId !== person.author.keyId || env.signer.provider !== PROVIDER ||
            env.signer.keyId !== person.author.keyId || env.signer.displayName !== person.author.displayName || !/^[A-Za-z0-9_-]{86}$/.test(env.signature) ||
            !verify(null, bytes, person.key, Buffer.from(env.signature, "base64url"))) return { status: "invalid", reason: "The signature is not from the reviewed local public key." };
        return { status: "valid", signer: person.author };
      },
    };
    this.identities = new IdentityProviderRegistry([provider]);
  }

  canApprove(signer: AuthorRef, discipline: string): boolean {
    return signer.provider === PROVIDER && signer.kind === "person" && this.people.get(signer.subject)?.disciplines.has(discipline) === true;
  }

  sign(subject: string, privatePem: Uint8Array, bytes: Uint8Array, discipline?: string): SignatureEnvelope {
    const entry = this.people.get(subject);
    if (!entry || (discipline !== undefined && !this.canApprove(entry.author, discipline))) throw new Error("This person is not authorized by the reviewed local roster.");
    const key = createPrivateKey(Buffer.from(privatePem));
    if (key.asymmetricKeyType !== ALG || fingerprint(createPublicKey(key)) !== entry.author.keyId) throw new Error("The local private key doesn't match the reviewed public key.");
    return { v: 1, provider: PROVIDER, alg: ALG, signer: entry.author, keyId: entry.author.keyId!,
      payloadDigest: payloadDigest(bytes), signature: sign(null, bytes, key).toString("base64url") };
  }
}
