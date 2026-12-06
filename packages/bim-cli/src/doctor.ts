import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { summarizeModel } from "@permitzip/bim-sync";
import { ModelFileError, parseModelFile } from "./model-file";

export interface DoctorCheck {
  readonly id: "cli" | "tool-packs" | "model";
  readonly status: "ok" | "failed" | "skipped";
  readonly message: string;
}

/** Reuses the model reader, never loads a script, creates a tool host, or changes any file. */
export async function inspectLocalInstall(
  read: (file: string) => Promise<Uint8Array | null>,
  modelFile: string | undefined,
  options: { readonly toolPacks: boolean; readonly requireToolPacks: boolean },
): Promise<readonly DoctorCheck[]> {
  try {
    installFirstPartyAddOns();
  } catch {
    return [
      { id: "cli", status: "failed", message: "The built-in add-ons did not initialize. Reinstall matching MutinyBIM package versions." },
      { id: "model", status: "skipped", message: "The CLI could not start." },
    ];
  }
  const checks: DoctorCheck[] = [
    { id: "cli", status: "ok", message: `The local CLI and built-in add-ons loaded on Node ${process.versions.node}.` },
    options.toolPacks
      ? { id: "tool-packs", status: "ok", message: "The optional MCP tool-pack adapter loaded. No tools were enabled or served." }
      : { id: "tool-packs", status: options.requireToolPacks ? "failed" : "skipped", message: "The optional MCP tool-pack adapter is unavailable. Check that the matching package and its peers are installed." },
  ];
  const modelCheck = async (): Promise<DoctorCheck> => {
    if (!modelFile) return { id: "model", status: "skipped", message: "No file was given. Run mutiny doctor <file> to check a model." };
    let bytes: Uint8Array | null;
    try {
      bytes = await read(modelFile);
    } catch {
      return { id: "model", status: "failed", message: "The file could not be read. Check the file or mount permissions and try again." };
    }
    if (!bytes) return { id: "model", status: "failed", message: "There is no readable model file at that path. Check the path and try again." };
    try {
      const state = parseModelFile(new TextDecoder("utf-8", { fatal: true }).decode(bytes), "The supplied file");
      const { revision, elementCount } = summarizeModel(state);
      return { id: "model", status: "ok", message: `Opened revision ${revision} with ${elementCount} ${elementCount === 1 ? "element" : "elements"}. This does not check the design.` };
    } catch (error) {
      return { id: "model", status: "failed", message: error instanceof ModelFileError && error.kind === "server_backup"
        ? "This is a saved model server, not a single-model snapshot. Export its head to a model file first."
        : "The file is not a readable single-model snapshot. Open it with the version that saved it and check the file." };
    }
  };
  return [...checks, await modelCheck()];
}
