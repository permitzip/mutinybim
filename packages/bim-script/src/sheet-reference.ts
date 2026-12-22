import { documentIndex, type ModelState, type Sheet } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { sliceOf } from "./working";

/** Match a live id first, then a number, then a unique title. */
export function resolveSheetElement(ctx: ScriptContext, model: ModelState, ref: string, hint = ""): Sheet {
  const trimmed = ref.trim();
  const direct = model.elements[trimmed];
  if (direct && direct.kind === "sheet" && !direct.deleted) return direct;
  const lower = trimmed.toLowerCase();
  const sheets = documentIndex(model).sheets;
  const numbers = sheets.filter(sheet => sheet.number.trim().toLowerCase() === lower);
  if (numbers.length === 1 && numbers[0]) return numbers[0];
  const matches = numbers.length ? numbers : sheets.filter(sheet => sheet.title.trim().toLowerCase() === lower);
  if (matches.length > 1) {
    const choices = matches.map(sheet => `${sheet.number} (${sheet.id})`).sort().join(", ");
    throw new ScriptRunError(`Sheet "${ref}" is ambiguous. Pass a sheet ID. Matches: ${choices}.`);
  }
  // A title on a partial read may hide a higher priority number or a second title.
  const slice = sliceOf(ctx);
  if (slice && !sliceHoldsAll(slice, "sheet")) {
    if (matches.length) {
      throw new ScriptReadError(`To resolve sheet title "${ref}", add "sheet" to reads.kinds or pass the sheet ID from reads.ids.`);
    }
    throw new ScriptReadError(`Sheet "${ref}" isn't in what this script reads, so this run can't see it, though the model may have it. Add "sheet" to reads.kinds or include the sheet ID in reads.ids, then run the script again.`);
  }
  if (matches[0]) return matches[0];
  throw new ScriptRunError(`Sheet "${ref}" was not found.${hint}`);
}
