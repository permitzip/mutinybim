# MutinyBIM Cryptography & Post-Quantum Policy

> **Urgent Policy (December 2026):** Following the December 1–2, 2026 advisories
> from NSA, ONCD, CISA, and NIST warning of immediate cryptographic risk to
> classical RSA and 256-bit elliptic curves (`P-256` / `ES256`, `Ed25519`,
> `X25519` / `Curve25519`), MutinyBIM treats standalone classical ECC and RSA as
> **unsafe for new designs** and is actively migrating all existing signing
> surfaces to NIST Post-Quantum Cryptography (PQC) standards.

## Scope: Issued Record Drawings & Formal Deliverables Only

In real AEC practice, licensed professionals sign and seal **issued record
drawings, formal calculations, and signed engineering reports** — **never** a
live, editable BIM model and **never** Git commits or pull requests.

- **Professional signing / sealing:** Applies strictly to immutable issued
  record deliverables (issued PDF drawing sets, sealed calculation packages,
  and formal engineering reports).
- **Working BIM model records:** Authorship, provenance, and review records on
  the editable BIM model (`packages/bim-kernel/src/authorship/`) are internal
  design-history and QA attribution — not a PE seal on the model.
- **Git `Signed-off-by` (`git commit -s`):** Purely the Apache-2.0 Developer
  Certificate of Origin (DCO) contributor attestation — never an engineering
  stamp or professional sign-off.

---

## Mandatory Algorithm Rules

| Purpose | Approved Standard | Forbidden for New Code |
| --- | --- | --- |
| **Digital signatures** (issued record drawings, formal calc/report deliverables, key-log checkpoints, add-on bundles) | **NIST FIPS 204** (`ML-DSA-65`, `ML-DSA-87`), **NIST FIPS 205** (`SLH-DSA`), or PQC+classical hybrid during transition | Standalone `Ed25519`, `ECDSA P-256` (`ES256`), `secp256k1`, `RSA` |
| **Key establishment / transport** (TLS, sync connections, encrypted payloads) | **NIST FIPS 203** (`ML-KEM-768`, `ML-KEM-1024`) or hybrid `X25519MLKEM768` | Classical-only `X25519`, `P-256 ECDH`, `RSA` key wrap |
| **Content hashing & immutable pinning** (evidence anchors, deliverables, cost snapshots, canonical payloads) | Algorithm-agile `<alg>:<hex>`: **`sha384` / `sha512`** (CNSA 2.0 archival preference) and **`sha256`** (symmetric hash; unaffected by elliptic-curve breaks) | `md5`, `sha1`, unprefixed bare hashes |

---

## Codebase Inventory & Immediate Migration Status

| Surface | File(s) | Current Algorithm | Status & Action |
| --- | --- | --- | --- |
| **Canonical hashing & digest parser** | `packages/bim-kernel/src/authorship/canonical.ts` | `sha256` default; `parseDigest()` reads arbitrary `<alg>:<hex>` | **Safe** (symmetric hash, not ECC). Add `sha384`/`sha512` writers alongside `sha256` for CNSA 2.0 archival pinning. |
| **Evidence anchors, deliverables & cost pins** | `packages/bim-kernel/src/graph/document-evidence.ts`, `drawing/deliverable-matrix.ts`, `cost/reconciliation.ts` | `CONTENT_DIGEST_RE` accepts `sha256`, `sha384`, `sha512` | **Aligned** (symmetric hash only; algorithm-agile across SHA-256/384/512). |
| **Signature envelope wire format** | `packages/bim-kernel/src/authorship/envelope.ts` | Open `alg` token + `MAX_SIGNATURE = 65_536` bytes (64 KB) | **Format PQC-ready** (fits ML-DSA-65/87 & SLH-DSA). Widen strict writer digest regex from `sha256:` to `sha256`/`sha384`/`sha512` in the PQC migration PR. |
| **Host key-log checkpoints** | `packages/bim-kernel/src/authorship/checkpoint.ts` | `CHECKPOINT_ALG = "ed25519"` | **HIGH PRIORITY MIGRATION:** Add native **FIPS 204 `ml-dsa-65` / `ml-dsa-87`** (or hybrid `ed25519-ml-dsa-65`) checkpoint signing & verification (supported natively by Node 26 / OpenSSL 3.5+) and deprecate standalone `ed25519`. |
| **Browser passkey sign-off** | `packages/bim-kernel/src/authorship/webauthn.ts`, `packages/bim-editor/src/contracts/bim/signing/client.ts` | `webauthn-es256` (`COSE -7`, `P-256`) | **HIGH PRIORITY MIGRATION:** Browser WebAuthn/CTAP2 authenticators do not yet universally expose PQC passkeys. Pair passkey assertions with mandatory **server-side ML-DSA counter-signing / timestamped PQC envelopes** immediately, and adopt PQC WebAuthn algorithms as OS/browser support ships. |
| **Add-on bundle verification** | `docs/ADD-ON-CONTRACT.md`, `packages/bim-kernel/src/packs/` | `sha256` content digests + envelope signatures | **Migrate verifier** to require ML-DSA / hybrid signatures for all newly signed packages. |

---

## Rules for Contributors & Coding Agents

1. **Never add new standalone `Ed25519`, `P-256` (`ES256`), `X25519`, or `RSA` primitives** anywhere in `packages/`, `services/`, or `apps/`.
2. **Always keep digests and signature algorithms agile:** validate `<alg>:<hex>` digests with `CONTENT_DIGEST_RE` / `parseDigest()` rather than hardcoding a single hash algorithm, and route all signatures through `SignatureEnvelope` so PQC algorithms (`ml-dsa-65`, `ml-dsa-87`, `slh-dsa-*`) work without schema changes.
3. **Treat `checkpoint.ts` (`ed25519`) and `webauthn.ts` (`ES256`) as active PQC remediation items**, not acceptable templates to copy for new features.
