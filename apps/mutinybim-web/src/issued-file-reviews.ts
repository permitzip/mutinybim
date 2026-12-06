import type { DatabaseSync } from "node:sqlite";

export const SQLITE_ISSUED_FILE_REVIEWS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS issued_file_reviews (
    id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL REFERENCES model_files(id) ON DELETE CASCADE,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    recipient_email TEXT NOT NULL,
    recipient_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    explanation TEXT NOT NULL CHECK (length(explanation) <= 500),
    state TEXT NOT NULL CHECK (state IN ('draft', 'pending', 'accepted', 'withdrawn')),
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    changed_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS issued_file_reviews_file ON issued_file_reviews(file_id, created_at);
`;

export type IssuedReviewState = "draft" | "pending" | "accepted" | "withdrawn";
export interface IssuedFileReview {
  readonly id: string;
  readonly file_id: string;
  readonly recipient_email: string;
  readonly revision: number;
  readonly sha256: string;
  readonly explanation: string;
  readonly state: IssuedReviewState;
  readonly expires_at: string;
}

export interface DraftIssuedReview {
  readonly id: string;
  readonly fileId: string;
  readonly ownerId: string;
  readonly email: string;
  readonly revision: number;
  readonly sha256: string;
  readonly explanation: string;
  readonly now: string;
  readonly expiresAt: string;
}

export type IssuedReviewChange =
  | { readonly action: "publish"; readonly id: string; readonly fileId: string; readonly actorId: string; readonly now: string; readonly expiresAt: string }
  | { readonly action: "withdraw"; readonly id: string; readonly fileId: string; readonly actorId: string; readonly now: string }
  | { readonly action: "accept"; readonly id: string; readonly actorId: string; readonly now: string };

export interface IssuedFileReviews {
  draft(input: DraftIssuedReview): Promise<boolean>;
  of(fileId: string, ownerId: string): Promise<readonly IssuedFileReview[]>;
  change(input: IssuedReviewChange): Promise<boolean>;
  forRecipient(id: string, userId: string, now: string): Promise<IssuedFileReview | null>;
}

export function issuedFileReviewRow(value: unknown): IssuedFileReview {
  const r = (value ?? {}) as Record<string, unknown>;
  for (const key of ["id", "file_id", "recipient_email", "sha256", "explanation", "expires_at"]) {
    if (typeof r[key] !== "string") throw new Error("Invalid issued file review field " + key);
  }
  if (typeof r.revision !== "number" || !Number.isSafeInteger(r.revision)) throw new Error("Invalid review revision");
  if (r.state !== "draft" && r.state !== "pending" && r.state !== "accepted" && r.state !== "withdrawn") throw new Error("Invalid review state");
  return {
    id: r.id as string, file_id: r.file_id as string, recipient_email: r.recipient_email as string, revision: r.revision,
    sha256: r.sha256 as string, explanation: r.explanation as string, state: r.state, expires_at: r.expires_at as string,
  };
}

const COLUMNS = "r.id, r.file_id, r.recipient_email, r.revision, r.sha256, r.explanation, r.state, r.expires_at";
const FILE_MATCH = `f.id = r.file_id AND f.kind = 'issued_set' AND f.content_type = 'application/pdf'
  AND f.revision = r.revision AND f.sha256 = r.sha256`;
const OWNER = `EXISTS (SELECT 1 FROM model_files f JOIN models m ON m.id = f.model_id
  WHERE f.id = r.file_id AND m.owner_id = ?)`;
const CONFIRMED_ISSUER = `EXISTS (SELECT 1 FROM users owner WHERE owner.id = r.created_by AND owner.email_confirmed_at IS NOT NULL)`;
const CONFIRMED_RECIPIENT = `EXISTS (SELECT 1 FROM users u WHERE u.id = ?
  AND lower(u.email) = r.recipient_email AND u.email_confirmed_at IS NOT NULL)`;

export function sqliteIssuedFileReviews(db: DatabaseSync, write: <T>(f: () => T) => T): IssuedFileReviews {
  return {
    async draft(d) {
      return write(() => Boolean(db.prepare(`INSERT INTO issued_file_reviews
        (id, file_id, created_by, recipient_email, revision, sha256, explanation, state, expires_at, created_at, changed_at)
        SELECT ?, f.id, m.owner_id, ?, f.revision, f.sha256, ?, 'draft', ?, ?, ?
        FROM model_files f JOIN models m ON m.id = f.model_id
        WHERE f.id = ? AND m.owner_id = ? AND f.kind = 'issued_set' AND f.content_type = 'application/pdf'
          AND f.revision = ? AND f.sha256 = ?
          AND EXISTS (SELECT 1 FROM users owner WHERE owner.id = m.owner_id AND owner.email_confirmed_at IS NOT NULL) ON CONFLICT DO NOTHING`)
        .run(d.id, d.email, d.explanation, d.expiresAt, d.now, d.now, d.fileId, d.ownerId, d.revision, d.sha256).changes));
    },
    async of(fileId, ownerId) {
      return db.prepare(`SELECT ${COLUMNS} FROM issued_file_reviews r WHERE r.file_id = ? AND ${OWNER}
        ORDER BY r.created_at DESC, r.id`).all(fileId, ownerId).map(issuedFileReviewRow);
    },
    async change(c) {
      return write(() => {
        if (c.action === "publish") return Boolean(db.prepare(`UPDATE issued_file_reviews AS r
          SET state = 'pending', changed_at = ?, expires_at = ?
          WHERE r.id = ? AND r.file_id = ? AND r.created_by = ? AND r.state = 'draft' AND r.expires_at > ?
            AND ${OWNER} AND ${CONFIRMED_ISSUER} AND EXISTS (SELECT 1 FROM model_files f WHERE ${FILE_MATCH})`)
          .run(c.now, c.expiresAt, c.id, c.fileId, c.actorId, c.now, c.actorId).changes);
        if (c.action === "withdraw") return Boolean(db.prepare(`UPDATE issued_file_reviews AS r
          SET state = 'withdrawn', changed_at = ?
          WHERE r.id = ? AND r.file_id = ? AND r.state <> 'withdrawn' AND ${OWNER}`)
          .run(c.now, c.id, c.fileId, c.actorId).changes);
        return Boolean(db.prepare(`UPDATE issued_file_reviews AS r SET state = 'accepted', changed_at = ?, recipient_id = ?
          WHERE r.id = ? AND r.state = 'pending' AND r.expires_at > ? AND ${CONFIRMED_RECIPIENT}
            AND EXISTS (SELECT 1 FROM model_files f WHERE ${FILE_MATCH})`)
          .run(c.now, c.actorId, c.id, c.now, c.actorId).changes);
      });
    },
    async forRecipient(id, userId, now) {
      const row = db.prepare(`SELECT ${COLUMNS} FROM issued_file_reviews r JOIN model_files f ON ${FILE_MATCH}
        WHERE r.id = ? AND ${CONFIRMED_RECIPIENT} AND ((r.state = 'pending' AND r.expires_at > ?)
          OR (r.state = 'accepted' AND r.recipient_id = ?))`).get(id, userId, now, userId);
      return row ? issuedFileReviewRow(row) : null;
    },
  };
}
