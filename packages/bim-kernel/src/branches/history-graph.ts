/**
 * Kernel History & Branch DAG Graph Primitive (`HistoryGraph`).
 *
 * Unifies `Changeset` history, `BranchRef` / working copies, and `SavedVersion`
 * checkpoints into one deterministic, host-independent Git-style DAG layout:
 *   - Lane 0 is always `main`.
 *   - Lanes 1..N are open/closed working copies sorted by recency & name.
 *   - Every node carries its `(laneIndex, rowIndex)`, commit metadata,
 *     attached branch tips, saved version tags, and fork/head markers.
 *   - Edges capture commit chains (`"commit"`), branch forks (`"fork"`), and
 *     merges (`"merge"`), ready for SVG, PDF, CLI, or AI-agent consumption.
 */
import type { Changeset } from "../changeset";
import type { BranchRef, SavedVersion } from "./types";

export const HISTORY_MAIN_LINEAGE_ID = "main";

export interface HistoryCommitSummary {
  readonly revision: number;
  readonly lineageId: string;
  readonly actorName: string;
  readonly actorKind: "human" | "agent" | "system";
  readonly committedAt: string;
  readonly summary: string;
  readonly commandType: string;
  readonly elementCount: number;
  readonly changedIds: readonly string[];
  readonly rebased: boolean;
  readonly synthetic?: boolean;
}

export interface HistoryLane {
  readonly lineageId: string;
  readonly modelId: string;
  readonly label: string;
  readonly laneIndex: number;
  readonly colorToken: string;
  readonly state: "open" | "merge_proposed" | "merged" | "closed";
  readonly baseRevision: number | null;
  readonly headRevision: number;
  readonly aheadCount: number;
  readonly behindCount: number;
  readonly isMain: boolean;
  readonly createdBy?: string;
  readonly createdAt?: string;
}

export interface HistoryGraphNode {
  /** Stable node id: `${lineageId}@${revision}` */
  readonly id: string;
  readonly revision: number;
  readonly lineageId: string;
  readonly laneIndex: number;
  readonly rowIndex: number;
  readonly commit: HistoryCommitSummary;
  /** Branch lineage IDs whose tip sits on this exact node (`"main"` or `branchId`). */
  readonly branchTips: readonly string[];
  /** Saved version tags pinned to this exact node. */
  readonly tags: readonly SavedVersion[];
  /** True when one or more branches forked off this node. */
  readonly isForkPoint: boolean;
  /** True when this node is the live head of the active session's lineage. */
  readonly isActiveHead: boolean;
}

export interface HistoryGraphEdge {
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly fromLane: number;
  readonly toLane: number;
  readonly fromRow: number;
  readonly toRow: number;
  readonly kind: "commit" | "fork" | "merge";
  readonly lineageId: string;
  readonly colorToken: string;
}

export interface HistoryGraph {
  readonly lanes: readonly HistoryLane[];
  readonly nodes: readonly HistoryGraphNode[];
  readonly edges: readonly HistoryGraphEdge[];
  readonly mainHead: number;
  readonly totalCommits: number;
}

export interface BuildHistoryGraphInput {
  readonly mainModelId: string;
  readonly mainHead: number;
  readonly mainCommits: readonly HistoryCommitSummary[];
  readonly branches: readonly BranchRef[];
  readonly branchCommits: Readonly<Record<string, readonly HistoryCommitSummary[]>>;
  readonly versions: readonly SavedVersion[];
  readonly activeLineageId?: string;
}

const LANE_COLORS = [
  "#2563eb", // main (royal blue)
  "#16a34a", // lane 1 (emerald)
  "#d97706", // lane 2 (amber)
  "#9333ea", // lane 3 (purple)
  "#0891b2", // lane 4 (cyan)
  "#e11d48", // lane 5 (rose)
  "#4f46e5", // lane 6 (indigo)
] as const;

function laneColor(index: number): string {
  return LANE_COLORS[index % LANE_COLORS.length]!;
}

/** Human-readable one-line summary of a kernel `Changeset` without building-discipline coupling. */
export function summarizeChangeset(cs: Changeset, lineageId: string): HistoryCommitSummary {
  const touchedSet = new Set<string>();
  for (const el of cs.elements) touchedSet.add(el.id);
  for (const id of cs.removedIds ?? []) touchedSet.add(id);
  const changedIds = [...touchedSet];

  const cmd = cs.command as Record<string, unknown>;
  const cmdType = typeof cmd.type === "string" ? cmd.type : "edit";
  let summary = formatCommandSummary(cmdType, cmd, cs);

  return {
    revision: Number(cs.revision),
    lineageId,
    actorName: cs.actor.name || cs.actor.id || "Unknown",
    actorKind: cs.actor.kind === "agent" ? "agent" : (cs.actor.kind as string) === "system" ? "system" : "human",
    committedAt: cs.committedAt,
    summary,
    commandType: cmdType,
    elementCount: changedIds.length,
    changedIds: changedIds.slice(0, 64),
    rebased: cs.rebased,
  };
}

function formatCommandSummary(cmdType: string, cmd: Record<string, unknown>, cs: Changeset): string {
  if (cmdType === "batch_edits" && Array.isArray(cmd.commands)) {
    const inner = cmd.commands as readonly Record<string, unknown>[];
    if (inner.length === 1 && typeof inner[0]?.type === "string") {
      return formatCommandSummary(inner[0].type, inner[0], cs);
    }
    const types = [...new Set(inner.map((c) => (typeof c.type === "string" ? c.type.replaceAll("_", " ") : "edit")))];
    const preview = types.slice(0, 2).join(", ");
    return `Batch (${inner.length} steps): ${preview}${types.length > 2 ? ", …" : ""}`;
  }
  if (cmdType === "record_determination" && typeof cmd.title === "string") {
    return `Decision: ${cmd.title}`;
  }
  if (cmdType === "set_parameters" && typeof cmd.id === "string") {
    const vals = cmd.values && typeof cmd.values === "object" ? Object.keys(cmd.values as Record<string, unknown>) : [];
    return `Updated ${cmd.id}${vals.length > 0 ? ` (${vals.slice(0, 3).join(", ")})` : ""}`;
  }
  if (cmdType === "edit_text_note" && typeof cmd.itemId === "string") {
    return `Edited note ${cmd.itemId}`;
  }
  if (cmdType === "create_text_note" && typeof cmd.itemId === "string") {
    return `Added note ${cmd.itemId}`;
  }
  if (cmdType === "place_part" && typeof cmd.mark === "string") {
    return `Placed ${cmd.mark}`;
  }
  if (cmdType === "edit_schedule" && typeof cmd.viewId === "string") {
    return `Edited schedule ${cmd.viewId}`;
  }
  if (cmdType === "lock_group" && typeof cmd.groupId === "string") {
    return `${cmd.locked ? "Locked" : "Unlocked"} group ${cmd.groupId}`;
  }
  const readable = cmdType.replaceAll("_", " ");
  const count = cs.elements.length + (cs.removedIds?.length ?? 0);
  return `${readable.charAt(0).toUpperCase()}${readable.slice(1)}${count > 0 ? ` (${count} record${count === 1 ? "" : "s"})` : ""}`;
}

function nodeIdOf(lineageId: string, revision: number): string {
  return `${lineageId}@${revision}`;
}

/** Builds a deterministic GitKraken-style commit & branch DAG from Main commits, branches, branch commits, and saved versions. */
export function buildHistoryGraph(input: BuildHistoryGraphInput): HistoryGraph {
  const activeLineageId = input.activeLineageId ?? HISTORY_MAIN_LINEAGE_ID;
  const ownCommitsOf = (b: BranchRef): HistoryCommitSummary[] => {
    const raw = input.branchCommits[b.branchId] ?? input.branchCommits[b.modelId] ?? [];
    const byRev = new Map<number, HistoryCommitSummary>();
    for (const c of raw) {
      if (c.revision > b.baseRevision) byRev.set(c.revision, c);
    }
    return [...byRev.values()].sort((a, c) => a.revision - c.revision);
  };

  const sortedBranches = [...input.branches].sort((a, b) => {
    const aOpen = a.state === "open" ? 0 : 1;
    const bOpen = b.state === "open" ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    const aLen = ownCommitsOf(a).length;
    const bLen = ownCommitsOf(b).length;
    if (aLen !== bLen) return bLen - aLen;
    return a.name.localeCompare(b.name);
  });

  const lanes: HistoryLane[] = [
    {
      lineageId: HISTORY_MAIN_LINEAGE_ID,
      modelId: input.mainModelId,
      label: "Main",
      laneIndex: 0,
      colorToken: laneColor(0),
      state: "open",
      baseRevision: null,
      headRevision: input.mainHead,
      aheadCount: 0,
      behindCount: 0,
      isMain: true,
    },
  ];

  const laneById = new Map<string, HistoryLane>([[HISTORY_MAIN_LINEAGE_ID, lanes[0]!]]);

  sortedBranches.forEach((b, idx) => {
    const own = ownCommitsOf(b);
    const maxRev = own.reduce((m, c) => Math.max(m, c.revision), b.baseRevision);
    const lane: HistoryLane = {
      lineageId: b.branchId,
      modelId: b.modelId,
      label: b.name,
      laneIndex: idx + 1,
      colorToken: laneColor(idx + 1),
      state: b.state,
      baseRevision: b.baseRevision,
      headRevision: maxRev,
      aheadCount: own.length,
      behindCount: Math.max(0, input.mainHead - b.baseRevision),
      isMain: false,
      createdBy: b.createdBy,
      createdAt: b.createdAt,
    };
    lanes.push(lane);
    laneById.set(b.branchId, lane);
  });

  // Collect all unique commits across Main + every branch, plus synthetic anchor nodes for mainHead, branch baseRevisions, and saved versions.
  const mainCommitByRev = new Map<number, HistoryCommitSummary>();
  for (const c of input.mainCommits) {
    mainCommitByRev.set(c.revision, { ...c, lineageId: HISTORY_MAIN_LINEAGE_ID });
  }

  const ensureMainRev = (rev: number, label: string, at: string): void => {
    if (!mainCommitByRev.has(rev)) {
      mainCommitByRev.set(rev, {
        revision: rev,
        lineageId: HISTORY_MAIN_LINEAGE_ID,
        actorName: "Model record",
        actorKind: "system",
        committedAt: at,
        summary: label,
        commandType: "checkpoint",
        elementCount: 0,
        changedIds: [],
        rebased: false,
        synthetic: true,
      });
    }
  };

  ensureMainRev(input.mainHead, `Main head (Rev ${input.mainHead})`, new Date(0).toISOString());
  const forkPointsOnMain = new Set<number>();
  for (const b of sortedBranches) {
    forkPointsOnMain.add(b.baseRevision);
    ensureMainRev(b.baseRevision, `Baseline Rev ${b.baseRevision}`, b.createdAt);
  }
  const versionsByMainRev = new Map<number, SavedVersion[]>();
  for (const v of input.versions) {
    if (v.modelId === input.mainModelId || !v.modelId.includes("~")) {
      ensureMainRev(v.revision, `Saved version: ${v.name}`, v.savedAt);
      const list = versionsByMainRev.get(v.revision) ?? [];
      list.push(v);
      versionsByMainRev.set(v.revision, list);
    }
  }

  type RawNode = {
    readonly id: string;
    readonly revision: number;
    readonly lineageId: string;
    readonly laneIndex: number;
    readonly commit: HistoryCommitSummary;
    readonly sortRev: number;
    readonly sortTime: number;
    readonly branchTips: string[];
    readonly tags: SavedVersion[];
    readonly isForkPoint: boolean;
  };

  const rawNodes: RawNode[] = [];
  const mainRevsAsc = [...mainCommitByRev.keys()].sort((a, b) => a - b);

  for (const rev of mainRevsAsc) {
    const commit = mainCommitByRev.get(rev)!;
    const tips: string[] = [];
    if (rev === input.mainHead) tips.push(HISTORY_MAIN_LINEAGE_ID);
    // Branches with 0 own commits sit visually at their own lane tip or share base — we render an explicit branch tip node for branches with 0 commits ONLY if they are open? Better: keep zero-commit branch tip on its own lane at baseRevision so every open branch has a clickable lane!
    rawNodes.push({
      id: nodeIdOf(HISTORY_MAIN_LINEAGE_ID, rev),
      revision: rev,
      lineageId: HISTORY_MAIN_LINEAGE_ID,
      laneIndex: 0,
      commit,
      sortRev: rev,
      sortTime: Date.parse(commit.committedAt) || 0,
      branchTips: tips,
      tags: versionsByMainRev.get(rev) ?? [],
      isForkPoint: forkPointsOnMain.has(rev),
    });
  }

  // Add branch nodes (commits strictly above baseRevision; if a branch has 0 commits yet, place a lightweight branch-tip node right above its baseRevision on its own lane so users can click/compare/open it!)
  const branchChains = new Map<string, RawNode[]>();
  for (const b of sortedBranches) {
    const lane = laneById.get(b.branchId)!;
    const own = ownCommitsOf(b);
    const chain: RawNode[] = [];
    if (own.length === 0) {
      const tipNode: RawNode = {
        id: nodeIdOf(b.branchId, b.baseRevision),
        revision: b.baseRevision,
        lineageId: b.branchId,
        laneIndex: lane.laneIndex,
        commit: {
          revision: b.baseRevision,
          lineageId: b.branchId,
          actorName: b.createdBy,
          actorKind: "human",
          committedAt: b.createdAt,
          summary: `Branched "${b.name}" from Main Rev ${b.baseRevision} (no edits yet)`,
          commandType: "branch_create",
          elementCount: 0,
          changedIds: [],
          rebased: false,
          synthetic: true,
        },
        sortRev: b.baseRevision + 0.01 * lane.laneIndex,
        sortTime: Date.parse(b.createdAt) || 0,
        branchTips: [b.branchId],
        tags: [],
        isForkPoint: false,
      };
      chain.push(tipNode);
      rawNodes.push(tipNode);
    } else {
      own.forEach((c, i) => {
        const isTip = i === own.length - 1;
        const n: RawNode = {
          id: nodeIdOf(b.branchId, c.revision),
          revision: c.revision,
          lineageId: b.branchId,
          laneIndex: lane.laneIndex,
          commit: { ...c, lineageId: b.branchId },
          sortRev: c.revision + 0.001 * lane.laneIndex,
          sortTime: Date.parse(c.committedAt) || 0,
          branchTips: isTip ? [b.branchId] : [],
          tags: [],
          isForkPoint: false,
        };
        chain.push(n);
        rawNodes.push(n);
      });
    }
    branchChains.set(b.branchId, chain);
  }

  // Order rows newest-at-top (descending revision; tie-break by timestamp descending, then laneIndex descending so branches visually fan out above their fork point)
  rawNodes.sort((a, b) => {
    if (b.sortRev !== a.sortRev) return b.sortRev - a.sortRev;
    if (b.sortTime !== a.sortTime) return b.sortTime - a.sortTime;
    return b.laneIndex - a.laneIndex;
  });

  const nodes: HistoryGraphNode[] = rawNodes.map((n, rowIndex) => {
    const lane = laneById.get(n.lineageId)!;
    const isActiveHead = n.lineageId === activeLineageId && n.branchTips.includes(activeLineageId);
    return {
      id: n.id,
      revision: n.revision,
      lineageId: n.lineageId,
      laneIndex: lane.laneIndex,
      rowIndex,
      commit: n.commit,
      branchTips: n.branchTips,
      tags: n.tags,
      isForkPoint: n.isForkPoint,
      isActiveHead,
    };
  });

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edges: HistoryGraphEdge[] = [];

  // 1. Main commit chain edges (parent -> child)
  for (let i = 1; i < mainRevsAsc.length; i++) {
    const from = nodeById.get(nodeIdOf(HISTORY_MAIN_LINEAGE_ID, mainRevsAsc[i - 1]!));
    const to = nodeById.get(nodeIdOf(HISTORY_MAIN_LINEAGE_ID, mainRevsAsc[i]!));
    if (from && to) {
      edges.push({
        id: `${from.id}->${to.id}`,
        fromNodeId: from.id,
        toNodeId: to.id,
        fromLane: from.laneIndex,
        toLane: to.laneIndex,
        fromRow: from.rowIndex,
        toRow: to.rowIndex,
        kind: "commit",
        lineageId: HISTORY_MAIN_LINEAGE_ID,
        colorToken: laneColor(0),
      });
    }
  }

  // 2. Branch fork edge (main@baseRevision -> branch first node) + branch commit chain edges
  for (const b of sortedBranches) {
    const lane = laneById.get(b.branchId)!;
    const chain = branchChains.get(b.branchId) ?? [];
    if (chain.length === 0) continue;
    const baseNode = nodeById.get(nodeIdOf(HISTORY_MAIN_LINEAGE_ID, b.baseRevision));
    const firstBranchNode = nodeById.get(chain[0]!.id);
    if (baseNode && firstBranchNode) {
      edges.push({
        id: `fork:${baseNode.id}->${firstBranchNode.id}`,
        fromNodeId: baseNode.id,
        toNodeId: firstBranchNode.id,
        fromLane: baseNode.laneIndex,
        toLane: firstBranchNode.laneIndex,
        fromRow: baseNode.rowIndex,
        toRow: firstBranchNode.rowIndex,
        kind: "fork",
        lineageId: b.branchId,
        colorToken: lane.colorToken,
      });
    }
    for (let i = 1; i < chain.length; i++) {
      const from = nodeById.get(chain[i - 1]!.id);
      const to = nodeById.get(chain[i]!.id);
      if (from && to) {
        edges.push({
          id: `${from.id}->${to.id}`,
          fromNodeId: from.id,
          toNodeId: to.id,
          fromLane: from.laneIndex,
          toLane: to.laneIndex,
          fromRow: from.rowIndex,
          toRow: to.rowIndex,
          kind: "commit",
          lineageId: b.branchId,
          colorToken: lane.colorToken,
        });
      }
    }
  }

  return {
    lanes,
    nodes,
    edges,
    mainHead: input.mainHead,
    totalCommits: nodes.filter((n) => !n.commit.synthetic).length,
  };
}
