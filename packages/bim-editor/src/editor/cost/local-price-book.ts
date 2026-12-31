// SPDX-License-Identifier: Apache-2.0
import { privateBookUnitError, privatePriceBook, type PrivatePriceBook } from '@permitzip/bim-editor-contracts/bim/cost-source/private-book'
import { COST_SOURCE_POINT, priceTakeoff, type CostSourceDef, type ModelState } from '@permitzip/bim-kernel'
import { activePackSet, modelPackSet } from '@permitzip/bim-kernel/packs'

export async function readLocalPriceBook(file: File): Promise<PrivatePriceBook | string> {
  if (file.size > 4 * 1024 * 1024) return 'Choose a JSON price book of 4 MiB or less.'
  try {
    const data: unknown = JSON.parse(await file.text())
    const parsed = privatePriceBook.safeParse(data)
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path
      const row = path?.[1]
      return typeof row === 'number'
        ? `Check rate ${row + 1} in the JSON file. Include a selector, measure, unit, price and provenance.`
        : 'Check the JSON price book. Include a name, currency, effectiveDate (YYYY-MM-DD) and 1–5,000 rates.'
    }
    return parsed.data
  } catch {
    // A JSON parser error can include private file contents.
    return 'Could not read the price book. Choose a valid JSON file.'
  }
}

/** The private book supplies data only. It cannot name a host book, establish access or grant visibility. */
export function pricePrivateBook(model: ModelState, book: PrivatePriceBook) {
  const packs = modelPackSet(model.modelId) ?? activePackSet()
  const issue = privateBookUnitError(model.modelId, book)
  if (issue) return issue
  const source: CostSourceDef = {
    id: 'editor.local_price_book',
    party: { kind: 'estimator', id: 'editor.local_reader', label: book.name },
    basis: 'estimate',
    currency: book.currency,
    effectiveDate: book.effectiveDate,
    visibility: { kind: 'party_only' },
    rates: () => book.rates,
  }
  if (packs.packItems(COST_SOURCE_POINT).some((entry) => entry.id === source.id))
    return 'A model add-on uses the local price book ID. Remove the conflict before pricing.'
  return priceTakeoff(model, source.id, source.party.id, { sources: [source], phaseId: book.phaseId })
}
