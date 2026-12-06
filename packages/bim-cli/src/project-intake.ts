// SPDX-License-Identifier: Apache-2.0
import { resolve } from "node:path";
import { disciplineBriefMarkdown, prepareDisciplineBrief, projectIntakeBoard } from "@permitzip/bim-kernel";
import type { MutinyIo } from "./cli";

const help = `mutiny intake
  intake board <inventory.json> [--json]
  intake brief <brief-input.json> [--json | --markdown]

Both commands only print local previews. They open no referenced documents, exchange no messages and edit no model.
`;

export async function runProjectIntake(args: readonly string[], io: MutinyIo): Promise<number> {
  const [action, file, ...flags] = args;
  if (!action || ["help", "-h", "--help"].includes(action)) { io.stdout(help); return 0; }
  if (!["board", "brief"].includes(action) || !file || file.startsWith("-") || flags.length > 1
      || (flags.length === 1 && flags[0] !== "--json" && (action !== "brief" || flags[0] !== "--markdown"))) throw new Error(help);
  const input: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await io.readFile(resolve(file))));
  if (action === "board") io.stdout(JSON.stringify(projectIntakeBoard(input), null, 2));
  else {
    const brief = prepareDisciplineBrief(input);
    io.stdout(flags[0] === "--markdown" ? disciplineBriefMarkdown(brief) : JSON.stringify(brief, null, 2));
  }
  return 0;
}
