// SPDX-License-Identifier: Apache-2.0
import { csvCells, normalizeBranchReviewPatterns } from '@permitzip/bim-kernel'
import { csvField } from '@permitzip/bim-kernel/csv-field'

// A comma inside a name must stay part of that one rule when another is added.
// These are literal names in an editor. Spreadsheet escaping would alter them.
export function branchPatternsText(patterns: readonly string[] = []): string {
  return patterns.map(pattern => csvField(pattern, false)).join(', ')
}

export function readBranchPatterns(text: string): ReturnType<typeof normalizeBranchReviewPatterns> {
  // Dropping the opening quote from '"*, phase 1"' must never turn * into its own rule.
  const rows = csvCells(text, ',', { strictQuotes: true })
  if (!Array.isArray(rows)) return { ok: false, message: 'Check the quotes around each branch name. Double any quote within a name.' }
  return normalizeBranchReviewPatterns(rows.flat().map(entry => entry.trim()).filter(Boolean))
}
