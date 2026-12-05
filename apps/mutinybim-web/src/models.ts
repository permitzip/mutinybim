/**
 * The models this app serves. Each model runs in this process behind the
 * same sync protocol the model server speaks (bim-sync's in-memory host:
 * sequencer, hub, branches and versions), opened on first use. After every
 * change (debounced) the whole model is written to one file: Main and its
 * history, every branch with its own edits, and every saved version. It is
 * read back when the model is next opened, so all of it survives a restart.
 *
 * This is the single-machine store. A deployment that outgrows it points the
 * editor at a model server with a Postgres commit store instead.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalJson, DEFAULT_SETTINGS, executeCommand, isBuildingStoryLevel, modelSetupOf, parseBranchModelId, type ModelState, type Sheet } from "@permitzip/bim-kernel";
import { lineageRole } from "@permitzip/bim-kernel/lineages";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { InMemoryBranchHost, type InMemoryHostSnapshot, type PrincipalLineage, type SyncHub } from "@permitzip/bim-sync";
import { lineageRights, rightsOn, type LineageGrantRecord } from "@permitzip/bim-sync/lineages";

/** A model with one level, the same start the tool server gives a new model. */
export function blankModel(modelId: string): ModelState {
  const empty: ModelState = { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = executeCommand(empty, { type: "create_level", levelId: "level-1", name: "Level 1", elevationMm: 0 });
  if (!made.ok) throw new Error(`[mutinybim-web] the blank model couldn't be made: ${made.error.message}`);
  return { ...made.model, revision: 0 as ModelState["revision"] };
}

/** The hosted app's two registered starters, used for both creation and discovery. */
const STARTERS = {
  blank: { label: "A blank model", build: blankModel },
  sample: { label: "The sample building showcase", build: createShowcaseDemoModel },
} as const;

export type StarterKind = keyof typeof STARTERS;
export const DEFAULT_STARTER: StarterKind = "blank";

export function isStarterKind(value: string): value is StarterKind {
  return Object.hasOwn(STARTERS, value);
}

export function starterModel(modelId: string, kind: StarterKind): ModelState {
  if (!isStarterKind(kind)) throw new Error("[mutinybim-web] that model starter is not registered");
  return STARTERS[kind].build(modelId);
}

export interface StarterPreview {
  readonly kind: StarterKind;
  readonly label: string;
  readonly levels: readonly { readonly name: string; readonly datum: boolean }[];
  readonly sheets: readonly { readonly number: string; readonly title: string }[];
  readonly pins: readonly { readonly id: string; readonly version: string }[];
}

const starterPreviews = new Map<StarterKind, StarterPreview | null>();

/** Read each detached built-in fixture once per process. No account, reservation or model volume is touched. */
export function previewOfStarter(kind: StarterKind): StarterPreview | null {
  const cached = starterPreviews.get(kind);
  if (cached !== undefined) return cached;
  try {
    const fixture = starterModel(`starter-preview-${kind}`, kind);
    const elements = Object.values(fixture.elements);
    const preview: StarterPreview = {
      kind, label: STARTERS[kind].label,
      levels: elements.filter((el) => el.kind === "level").sort((a, b) => a.elevationMm - b.elevationMm || a.name.localeCompare(b.name))
        .map((level) => ({ name: level.name, datum: !isBuildingStoryLevel(level) })),
      sheets: elements.filter((el): el is Sheet => el.kind === "sheet" && !el.deleted).sort((a, b) => a.number.localeCompare(b.number) || a.title.localeCompare(b.title))
        .map(({ number, title }) => ({ number, title })),
      pins: modelSetupOf(fixture).pins.map(({ id, version }) => ({ id, version })),
    };
    starterPreviews.set(kind, preview);
    return preview;
  } catch (error) {
    console.error("[mutinybim-web] starter preview could not read its fixture", { kind, error });
    starterPreviews.set(kind, null);
    return null;
  }
}

export function previewsOfStarters(): readonly StarterPreview[] {
  return (Object.keys(STARTERS) as StarterKind[]).map(previewOfStarter).filter((preview) => preview !== null);
}

/** Available in every model on this host. These are not starter-specific model pins. */
export const HOST_STARTER_ADDONS = FIRST_PARTY_ADDONS.map(({ manifest: { id, name, version } }) => ({ id, name, version }));

/** The file's shape. A bare model (the first files this app wrote) still opens, with no branches or history. */
const FILE_FORMAT = "mutinybim-web/model@2";
interface ModelFile {
  readonly format: typeof FILE_FORMAT;
  readonly host: InMemoryHostSnapshot;
  readonly privateCopyShares?: unknown;
}

export type CopyShareCapability = "read" | "edit";

interface CopyShare extends LineageGrantRecord {
  readonly lineageId: string;
  readonly userId: string;
  readonly grantedBy: string;
  readonly capability: CopyShareCapability;
}

export interface PrivateCopySharing {
  readonly id: string;
  readonly name: string;
  readonly open: boolean;
  readonly shares: readonly Pick<CopyShare, "userId" | "capability">[];
}

function readCopyShares(raw: unknown): readonly CopyShare[] {
  return Array.isArray(raw) ? raw.flatMap((row: unknown) => {
    if (typeof row !== "object" || row === null || !("lineageId" in row) || !("userId" in row) || !("grantedBy" in row) || !("capability" in row)
      || typeof row.lineageId !== "string" || typeof row.userId !== "string" || typeof row.grantedBy !== "string"
      || (row.capability !== "read" && row.capability !== "edit")) return [];
    return [{ lineageId: row.lineageId, userId: row.userId, grantedBy: row.grantedBy, capability: row.capability }];
  }) : [];
}

function isModelFile(value: unknown): value is ModelFile {
  if (typeof value !== "object" || value === null || !("format" in value) || value.format !== FILE_FORMAT || !("host" in value)) return false;
  const host = value.host;
  return typeof host === "object" && host !== null && "main" in host && "registry" in host && "copies" in host && typeof host.main === "object" && host.main !== null && "head" in host.main && isModelState(host.main.head);
}

function isModelState(value: unknown): value is ModelState {
  return typeof value === "object" && value !== null && "modelId" in value && typeof value.modelId === "string" && "elements" in value && typeof value.elements === "object" && "revision" in value && typeof value.revision === "number";
}

export interface ModelSummary {
  readonly revision: number;
  readonly elements: number;
  readonly byKind: Readonly<Record<string, number>>;
  readonly levels: readonly string[];
  readonly connections: number;
}

export function summarize(model: ModelState): ModelSummary {
  const byKind: Record<string, number> = {};
  const levels: string[] = [];
  for (const element of Object.values(model.elements)) {
    byKind[element.kind] = (byKind[element.kind] ?? 0) + 1;
    if (element.kind === "level" && "name" in element && typeof element.name === "string") levels.push(element.name);
  }
  return { revision: model.revision, elements: Object.keys(model.elements).length, byKind, levels, connections: model.connections.length };
}

interface Open {
  readonly host: InMemoryBranchHost;
  readonly stopSaving: () => void;
  copyShares: readonly CopyShare[];
  saveTimer: NodeJS.Timeout | null;
  saving: Promise<void>;
}

export class ModelStore {
  private readonly open = new Map<string, Promise<Open>>();

  constructor(
    private readonly dir: string,
    private readonly onSaved: (modelId: string) => void = () => {},
  ) {}

  private file(modelId: string): string {
    if (!/^[a-z0-9-]{8,64}$/.test(modelId)) throw new Error(`[mutinybim-web] "${modelId}" is not a model id this app made`);
    return path.join(this.dir, `${modelId}.json`);
  }

  /** Writes a new model's first snapshot. */
  async create(modelId: string, kind: StarterKind): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.file(modelId), canonicalJson(starterModel(modelId, kind)), { flag: "wx" });
  }

  private async load(modelId: string): Promise<{ readonly head: ModelState; readonly host: InMemoryHostSnapshot | null; readonly copyShares: readonly CopyShare[] }> {
    const raw = await readFile(this.file(modelId), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isModelFile(parsed)) return { head: parsed.host.main.head, host: parsed.host, copyShares: readCopyShares(parsed.privateCopyShares) };
    if (isModelState(parsed)) return { head: parsed, host: null, copyShares: [] };
    throw new Error(`[mutinybim-web] the saved file for model ${modelId} is not a model`);
  }

  private async persist(modelId: string, opened: Open, copyShares = opened.copyShares, recordActivity = true): Promise<void> {
    await opened.host.main.sequencer.exportSnapshot();
    const file: ModelFile = { format: FILE_FORMAT, host: await opened.host.snapshot(), ...(copyShares.length > 0 ? { privateCopyShares: copyShares } : {}) };
    const target = this.file(modelId);
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(file));
    await rename(temp, target);
    if (recordActivity) this.onSaved(modelId);
  }

  private scheduleSave(modelId: string, opened: Open): void {
    if (opened.saveTimer) return;
    opened.saveTimer = setTimeout(() => {
      opened.saveTimer = null;
      opened.saving = opened.saving
        .then(() => this.persist(modelId, opened))
        .catch((err: unknown) => console.error("[mutinybim-web] saving a model failed; it stays in memory and is retried on the next change", { modelId, err }));
    }, 750);
  }

  private async openModel(modelId: string): Promise<Open> {
    const saved = await this.load(modelId);
    const host = await InMemoryBranchHost.start(saved.head, {}, null, {}, saved.host ?? undefined);
    const opened: Open = { host, stopSaving: () => {}, copyShares: saved.copyShares, saveTimer: null, saving: Promise.resolve() };
    const stop = host.onChange(() => this.scheduleSave(modelId, opened));
    return Object.assign(opened, { stopSaving: stop });
  }

  private served(modelId: string): Promise<Open> {
    let opened = this.open.get(modelId);
    if (!opened) {
      opened = this.openModel(modelId);
      this.open.set(modelId, opened);
      opened.catch((err: unknown) => {
        console.error("[mutinybim-web] a model couldn't be opened", { modelId, err });
        this.open.delete(modelId);
      });
    }
    return opened;
  }

  /** Existing project grants reach the root; the shared lineage rules decide each copy. */
  async copyAdmission(baseModelId: string, modelId: string, personId: string, canEditRoot: boolean): Promise<{ readonly lineage: PrincipalLineage; readonly canWrite: boolean; readonly name: string } | null> {
    const opened = await this.served(baseModelId);
    const chain = await opened.host.chainOf(modelId);
    const here = chain?.[0];
    if (!chain || !here) return null;
    const rightsOf: PrincipalLineage["rightsOf"] = (on) => lineageRights({
      userId: personId, model: { read: true, edit: canEditRoot }, chain: on, grants: opened.copyShares,
    });
    const rights = rightsOf(chain);
    const mine = rightsOn(rights, here.lineage.id);
    return mine.has("read") ? { lineage: { lineageId: here.lineage.id, personId, rights, rightsOf }, canWrite: mine.has("edit"), name: here.lineage.name } : null;
  }

  /** Copy access settings are visible only to each private working copy's creator. */
  async copySharing(baseModelId: string, creatorId: string): Promise<readonly PrivateCopySharing[]> {
    const opened = await this.served(baseModelId);
    return (await opened.host.registry.rows(baseModelId))
      .filter(({ lineage }) => lineage.parent !== null && lineage.role === "private_option" && lineage.createdBy.kind === "person" && lineage.createdBy.subject === creatorId)
      .map(({ lineage }) => ({
        id: lineage.id, name: lineage.name, open: lineage.state === "open",
        shares: opened.copyShares.filter((row) => row.lineageId === lineage.id && row.grantedBy === creatorId)
          .map(({ userId, capability }) => ({ userId, capability })),
      }));
  }

  /** Only the creator may name another person. This never changes the model's own grants. */
  async changeCopyShare(baseModelId: string, input: { readonly copyId: string; readonly creatorId: string; readonly userId: string; readonly capability: CopyShareCapability | null }): Promise<boolean> {
    const opened = await this.served(baseModelId);
    const saved = opened.saving.then(async () => {
      const owned = (await this.copySharing(baseModelId, input.creatorId)).find((copy) => copy.id === input.copyId);
      if (!owned || input.userId === input.creatorId || (input.capability !== null && !owned.open)) return false;
      const previous = opened.copyShares.find((r) => r.lineageId === input.copyId && r.userId === input.userId);
      if ((previous?.capability ?? null) === input.capability) return true;
      const next = opened.copyShares.filter((r) => !(r.lineageId === input.copyId && r.userId === input.userId));
      if (input.capability !== null) next.push({
        lineageId: input.copyId, userId: input.userId, grantedBy: input.creatorId, capability: input.capability,
      });
      // A setting is visible to the authorizer only after its snapshot was saved.
      await this.persist(baseModelId, opened, next);
      opened.copyShares = next;
      return true;
    });
    opened.saving = saved.then(() => undefined, () => undefined);
    return saved;
  }

  /** Files currently publish to all readers of Main. A named-only copy or its descendants cannot use that destination. */
  async filesCanPublishFrom(modelId: string, legacy = false): Promise<boolean> {
    const branch = parseBranchModelId(modelId);
    if (!branch) return !modelId.includes("~");
    const { host } = await this.served(branch.baseModelId);
    const chain = await host.chainOf(modelId);
    // Older printing indexed every branch on the base, even after its
    // metadata was deleted. Retain those existing files, not new writes.
    return chain === null ? legacy : chain.every(({ lineage }) => lineage.parent === null || lineageRole(lineage.role)?.read === "parent_readers");
  }

  /** The hub for Main or one of its branches (`<model>~<branch>`); null for a branch this process doesn't have. */
  async hubFor(baseModelId: string, requested: string | null): Promise<SyncHub | null> {
    const opened = await this.served(baseModelId);
    if (requested === null || requested === baseModelId) return opened.host.main.hub;
    const branch = await opened.host.open(requested);
    if (branch) return branch.hub;
    return parseBranchModelId(requested) ? null : opened.host.main.hub;
  }

  /** The branch may release only an exact revision present in the hosted saved snapshot. */
  async keepExactCopyRevision(baseModelId: string, modelId: string, revision: number): Promise<boolean> {
    const opened = await this.served(baseModelId);
    const saved = opened.saving.then(async () => {
      const copy = await opened.host.open(modelId);
      if (!copy || (await copy.sequencer.head()).revision !== revision) return false;
      // Saving the current state for a read-only export is not a model edit.
      await this.persist(baseModelId, opened, opened.copyShares, false);
      return (await copy.sequencer.head()).revision === revision;
    });
    opened.saving = saved.then(() => undefined, () => undefined);
    return saved;
  }

  /** Main, its branches and saved versions for one model, opened if it isn't already. */
  async host(modelId: string): Promise<InMemoryBranchHost> {
    return (await this.served(modelId)).host;
  }

  async head(modelId: string): Promise<ModelState> {
    const opened = this.open.get(modelId);
    if (opened) return (await opened).host.main.sequencer.head();
    return (await this.load(modelId)).head;
  }

  /** Head state for Main or one of its branches (`<model>~<branch>`); null when a requested branch does not exist. */
  async headFor(baseModelId: string, requested: string | null): Promise<ModelState | null> {
    if (requested === null || requested === baseModelId) return this.head(baseModelId);
    const opened = await this.served(baseModelId);
    const branch = await opened.host.open(requested);
    if (branch) return branch.sequencer.head();
    return parseBranchModelId(requested) ? null : opened.host.main.sequencer.head();
  }

  /** Stops serving a deleted model and sets its file aside (renamed, not erased, so a mistake can be undone by hand). */
  async remove(modelId: string): Promise<void> {
    const pending = this.open.get(modelId);
    this.open.delete(modelId);
    if (pending) {
      const opened = await pending;
      if (opened.saveTimer) clearTimeout(opened.saveTimer);
      opened.stopSaving();
      await opened.saving;
    }
    await rename(this.file(modelId), `${this.file(modelId)}.deleted-${Date.now()}`);
  }

  /** Saves every open model now (shutdown). */
  async flush(): Promise<void> {
    for (const [modelId, pending] of this.open) {
      const opened = await pending;
      if (opened.saveTimer) {
        clearTimeout(opened.saveTimer);
        opened.saveTimer = null;
        await opened.saving;
        await this.persist(modelId, opened);
      } else {
        await opened.saving;
      }
    }
  }
}
