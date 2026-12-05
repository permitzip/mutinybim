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
import { mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalJson, DEFAULT_SETTINGS, executeCommand, isBuildingStoryLevel, modelSetupOf, parseBranchModelId, type ModelState, type Sheet } from "@permitzip/bim-kernel";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { InMemoryBranchHost, type InMemoryHostSnapshot, type SyncHub } from "@permitzip/bim-sync";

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

  private async load(modelId: string): Promise<{ readonly head: ModelState; readonly host: InMemoryHostSnapshot | null }> {
    const raw = await readFile(this.file(modelId), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isModelFile(parsed)) return { head: parsed.host.main.head, host: parsed.host };
    if (isModelState(parsed)) return { head: parsed, host: null };
    throw new Error(`[mutinybim-web] the saved file for model ${modelId} is not a model`);
  }

  private async persist(modelId: string, opened: Open, requiredRevision?: number): Promise<boolean> {
    const main = opened.host.main.sequencer;
    await main.exportSnapshot();
    const file: ModelFile = { format: FILE_FORMAT, host: await opened.host.snapshot() };
    if (requiredRevision !== undefined && file.host.main.head.revision !== requiredRevision) return false;
    const target = this.file(modelId);
    const temp = `${target}.${process.pid}.tmp`;
    const body = JSON.stringify(file);
    if (requiredRevision === undefined) await writeFile(temp, body);
    else {
      const handle = await open(temp, "w");
      try { await handle.writeFile(body); await handle.sync(); }
      finally { await handle.close(); }
      if ((await main.head()).revision !== requiredRevision) {
        await unlink(temp);
        return false;
      }
    }
    await rename(temp, target);
    this.onSaved(modelId);
    return requiredRevision === undefined || (await main.head()).revision === requiredRevision;
  }

  /** All file writes for this model share one queue. A concurrent confirmation cannot replace a newer snapshot with old bytes. */
  private queueSave(modelId: string, opened: Open, requiredRevision?: number): Promise<boolean> {
    const pending = opened.saving.then(() => this.persist(modelId, opened, requiredRevision));
    opened.saving = pending.then(() => undefined, () => undefined);
    return pending;
  }

  /** Prove this exact Main revision reached the saved model file, or give no receipt. */
  async confirmSavedRevision(modelId: string, revision: number): Promise<boolean> {
    const opened = await this.served(modelId);
    return this.queueSave(modelId, opened, revision);
  }

  private scheduleSave(modelId: string, opened: Open): void {
    if (opened.saveTimer) return;
    opened.saveTimer = setTimeout(() => {
      opened.saveTimer = null;
      void this.queueSave(modelId, opened)
        .catch((err: unknown) => console.error("[mutinybim-web] saving a model failed; it stays in memory and is retried on the next change", { modelId, err }));
    }, 750);
  }

  private async openModel(modelId: string): Promise<Open> {
    const saved = await this.load(modelId);
    const host = await InMemoryBranchHost.start(saved.head, {}, null, {}, saved.host ?? undefined);
    const opened: Open = { host, stopSaving: () => {}, saveTimer: null, saving: Promise.resolve() };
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

  /** The hub for Main or one of its branches (`<model>~<branch>`); null for a branch this process doesn't have. */
  async hubFor(baseModelId: string, requested: string | null): Promise<SyncHub | null> {
    const opened = await this.served(baseModelId);
    if (requested === null || requested === baseModelId) return opened.host.main.hub;
    const branch = await opened.host.open(requested);
    if (branch) return branch.hub;
    return parseBranchModelId(requested) ? null : opened.host.main.hub;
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
        await this.queueSave(modelId, opened);
      } else {
        await opened.saving;
      }
    }
  }
}
