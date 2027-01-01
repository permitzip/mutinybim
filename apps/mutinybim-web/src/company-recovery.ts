// SPDX-License-Identifier: Apache-2.0
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const optionalText = z.string().nullable();
const recovery = z.object({
  modelId: z.string(), name: z.string(), organization: z.string(), company: z.string(),
  ownerId: z.string(), ownerName: z.string(), custodianId: z.string(),
  state: z.enum(["eligible", "pending", "recovered", "declined", "cancelled", "expired"]),
  canRequest: z.boolean(), canDecide: z.boolean(), canCancel: z.boolean(),
  requestId: optionalText, reason: optionalText, requestedBy: optionalText, requestedAt: optionalText,
  decidedBy: optionalText, decidedAt: optionalText, expiresAt: optionalText,
});
export type CompanyRecovery = z.infer<typeof recovery>;
export interface CompanyRecoveryStore {
  recoveries(actor: string, modelId?: string): Promise<readonly CompanyRecovery[]>;
  recover(actor: string, model: string, team: string, owner: string, requestId: string,
    action: "request" | "approve" | "decline" | "cancel", reason: string | null, limit: number, previous?: string | null): Promise<boolean>;
}

export function hostedCompanyRecovery(rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>): CompanyRecoveryStore {
  return {
    async recoveries(actor, modelId) {
      return recovery.array().parse(await rpc("web_company_recoveries", { p_actor: actor, p_model: modelId ?? null }) ?? []);
    },
    async recover(actor, model, team, owner, requestId, action, reason, limit, previous) {
      return await rpc("web_recover_company_model", { p_actor: actor, p_model: model, p_team: team,
        p_owner: owner, p_request: requestId, p_action: action, p_reason: reason, p_limit: limit, p_previous: previous ?? null }) === true;
    },
  };
}

// Like handover receipts, this audit outlives model, membership and account deletion.
// Never use an audit row as a source of access.
export const SQLITE_COMPANY_RECOVERY_SCHEMA = `
CREATE TABLE IF NOT EXISTS company_model_recoveries (
  request_id TEXT PRIMARY KEY NOT NULL, model_id TEXT NOT NULL, team_id TEXT NOT NULL,
  owner_id TEXT NOT NULL, custodian_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
  requested_by TEXT NOT NULL, requested_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','recovered','declined','cancelled','expired')),
  decided_by TEXT, decided_at TEXT,
  CHECK (owner_id <> custodian_id AND requested_by <> owner_id),
  CHECK ((state IN ('pending','expired') AND decided_by IS NULL AND decided_at IS NULL)
      OR (state='cancelled' AND decided_by IS NOT NULL AND decided_by=requested_by AND decided_at IS NOT NULL)
      OR (state IN ('recovered','declined') AND decided_by IS NOT NULL AND decided_by<>requested_by
          AND decided_by<>owner_id AND custodian_id IN (requested_by,decided_by) AND decided_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pending_company_recovery ON company_model_recoveries(model_id) WHERE state='pending';
CREATE INDEX IF NOT EXISTS company_recovery_history ON company_model_recoveries(model_id,requested_at);
CREATE TRIGGER IF NOT EXISTS end_recovery_on_owner_loss AFTER DELETE ON organization_co_owners BEGIN
  UPDATE company_model_recoveries SET state='expired' WHERE team_id=OLD.team_id AND state='pending';
END;
CREATE TRIGGER IF NOT EXISTS end_recovery_on_owner_change AFTER UPDATE ON organization_co_owners BEGIN
  UPDATE company_model_recoveries SET state='expired' WHERE team_id=OLD.team_id AND state='pending';
END;
CREATE TRIGGER IF NOT EXISTS end_recovery_on_share_loss AFTER DELETE ON team_shares BEGIN
  UPDATE company_model_recoveries SET state='expired' WHERE model_id=OLD.model_id AND team_id=OLD.team_id AND state='pending';
END;
CREATE TRIGGER IF NOT EXISTS end_recovery_on_share_change AFTER UPDATE ON team_shares BEGIN
  UPDATE company_model_recoveries SET state='expired' WHERE model_id=OLD.model_id AND team_id=OLD.team_id AND state='pending';
END;
`;

// These exclusions and the fixed rollout boundary match the hosted migration.
const rollout = Date.parse("2027-01-01T03:43:27Z");
const consumer = new Set(["gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com",
  "msn.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "mail.com", "gmx.com", "gmx.net",
  "fastmail.com", "yandex.com", "yandex.ru", "qq.com", "163.com", "pm.me"]);
function workDomain(address: string) {
  const domain = /^[^@\s]+@([^@\s]+)$/.exec(address.toLowerCase())?.[1];
  if (!domain || !domain.includes(".") || domain.length > 253 || consumer.has(domain) ||
      domain.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return domain;
}

type Adoption = { custodian: string; creator: string };
const latest = `SELECT r.model_id AS modelId, m.name, t.id AS organization, t.name AS company, r.owner_id AS ownerId,
  author.display_name AS ownerName, t.owner_id AS custodianId, m.created_at, author.email,
  x.request_id AS requestId, x.reason, x.requested_by AS requestedBy, x.requested_at AS requestedAt,
  x.decided_by AS decidedBy, x.decided_at AS decidedAt, x.expires_at AS expiresAt, x.state,
  x.custodian_id AS requestedCustodian,
  (m.owner_id=r.owner_id AND m.owner_id<>t.owner_id AND author.email_confirmed_at IS NOT NULL
    AND r.organization_role='edit' AND s.role='edit' AND s.shared_by=r.owner_id AND s.created_at=m.created_at
    AND EXISTS (SELECT 1 FROM organization_roster member WHERE member.team_id=t.id AND member.user_id=r.owner_id
      AND julianday(member.created_at)<julianday(m.created_at))
    AND NOT EXISTS (SELECT 1 FROM team_shares extra WHERE extra.model_id=m.id AND extra.team_id<>t.id)
    AND NOT EXISTS (SELECT 1 FROM model_transfers WHERE model_id=m.id)
    AND NOT EXISTS (SELECT 1 FROM model_fork_requests WHERE model_id=m.id)
    AND NOT EXISTS (SELECT 1 FROM model_fork_permissions WHERE model_id=m.id)) AS original
  FROM model_creations r JOIN models m ON m.id=r.model_id AND NOT m.is_template
  JOIN teams t ON t.id=r.organization_id JOIN team_shares s ON s.team_id=t.id AND s.model_id=m.id
  JOIN users author ON author.id=r.owner_id
  JOIN organization_roster me ON me.team_id=t.id AND me.role='owner' AND me.user_id=$actor
  JOIN users account ON account.id=me.user_id AND account.email_confirmed_at IS NOT NULL
  LEFT JOIN company_model_recoveries x ON x.rowid=(SELECT rowid FROM company_model_recoveries
    WHERE model_id=m.id AND team_id=t.id AND owner_id=r.owner_id ORDER BY rowid DESC LIMIT 1)
  WHERE r.state='ready' AND r.company_custodian IS NULL AND ($model IS NULL OR m.id=$model)
    AND (m.owner_id=r.owner_id OR EXISTS (SELECT 1 FROM company_models c WHERE c.model_id=m.id AND c.team_id=t.id AND c.created_by=r.owner_id))
  ORDER BY t.name,m.name,m.id`;

export function sqliteCompanyRecovery(db: DatabaseSync, write: <T>(body: () => T) => T,
  adoption: (creator: string, model: string, team: string, limit: number) => Adoption | null,
  bind: (model: string, team: string, plan: Adoption) => void): CompanyRecoveryStore {
  const owners = db.prepare(`SELECT r.user_id, r.created_at, u.email, c.granted_at
    FROM organization_roster r JOIN users u ON u.id=r.user_id
    LEFT JOIN organization_co_owners c USING(team_id,user_id)
    WHERE r.team_id=? AND r.role='owner' AND u.email_confirmed_at IS NOT NULL`);
  const rows = db.prepare(latest);

  function visible(actor: string, model: string | null, now: number): CompanyRecovery[] {
    return rows.all({ $actor: actor, $model: model }).flatMap(row => {
      const item = recovery.parse({ ...row, state: row.state ?? "eligible", canRequest: false, canDecide: false, canCancel: false });
      const { ownerId, modelId, organization, custodianId, requestedBy, requestedAt } = item;
      const created = Date.parse(String(row.created_at));
      const domain = workDomain(String(row.email));
      const eligible = row.original === 1 && created < rollout && domain &&
        adoption(ownerId, modelId, organization, 2147483647);
      const participants = new Map<string, number>();
      if (eligible) for (const member of owners.all(organization)) {
        const id = String(member.user_id);
        const granted = id === custodianId ? 0 : Date.parse(String(member.granted_at));
        if (id !== ownerId && granted <= now && Date.parse(String(member.created_at)) < created &&
            workDomain(String(member.email)) === domain) participants.set(id, granted);
      }
      const pair = participants.has(custodianId) && participants.size > 1;
      if (item.state === "pending" && requestedBy && requestedAt && item.expiresAt) {
        const at = Date.parse(requestedAt);
        const pinned = (id: string) => (participants.get(id) ?? Infinity) <= at;
        if (!pair || row.requestedCustodian !== custodianId || !pinned(requestedBy) ||
            ![...participants.keys()].some(id => id !== custodianId && pinned(id)) || Date.parse(item.expiresAt) <= now) {
          item.state = "expired";
        } else {
          item.canCancel = actor === requestedBy;
          item.canDecide = actor !== requestedBy && pinned(actor) && (requestedBy === custodianId || actor === custodianId);
        }
      }
      item.canRequest = pair && participants.has(actor) && item.state !== "pending" && item.state !== "recovered";
      return item.requestId || item.canRequest ? [item] : [];
    });
  }

  return {
    async recoveries(actor, modelId) {
      // Sort after expiration checks, preserving company/name order within each group.
      return visible(actor, modelId ?? null, Date.now()).sort((a, b) => Number(b.state === "pending") - Number(a.state === "pending"));
    },
    async recover(actor, model, team, owner, requestId, action, reason, limit, previous) {
      return write(() => {
        if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(requestId)) return false;
        const id = requestId.toLowerCase();
        const now = Date.now();
        const at = new Date(now).toISOString();
        const item = visible(actor, model, now)[0];
        if (!item || item.ownerId !== owner || item.organization !== team) return false;
        if (action === "request") {
          if ((previous ?? null) !== item.requestId) return false;
          if (!item.canRequest || !reason || reason !== reason.trim() || [...reason].length < 10 || [...reason].length > 500 ||
              /\p{Cc}|[\u2028\u2029]/u.test(reason) || !adoption(owner, model, team, limit) ||
              db.prepare("SELECT 1 FROM company_model_recoveries WHERE request_id=?").get(id)) return false;
          db.prepare("UPDATE company_model_recoveries SET state='expired' WHERE model_id=? AND state='pending'").run(model);
          db.prepare(`INSERT INTO company_model_recoveries(request_id,model_id,team_id,owner_id,custodian_id,
            reason,requested_by,requested_at,expires_at,state) VALUES(?,?,?,?,?,?,?,?,?,'pending')`)
            .run(id, model, team, owner, item.custodianId, reason, actor, at, new Date(now + 7 * 86400000).toISOString());
          return true;
        }
        if (reason !== null || item.state !== "pending" || id !== item.requestId) return false;
        if (action === "cancel" ? !item.canCancel : !item.canDecide || (action !== "approve" && action !== "decline")) return false;
        const plan = action === "approve" ? adoption(owner, model, team, limit) : null;
        if (action === "approve" && (!plan || plan.custodian !== item.custodianId)) return false;
        const state = action === "approve" ? "recovered" : action === "decline" ? "declined" : "cancelled";
        const result = db.prepare(`UPDATE company_model_recoveries SET state=?, decided_by=?, decided_at=?
          WHERE request_id=? AND model_id=? AND team_id=? AND state='pending'`).run(state, actor, at, id, model, team);
        if (result.changes !== 1) return false;
        if (plan) bind(model, team, plan);
        return true;
      });
    },
  };
}
