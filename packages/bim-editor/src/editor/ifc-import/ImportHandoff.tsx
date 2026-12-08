import { Alert, AlertDescription, AlertTitle, Badge, Button } from '@permitzip/bim-ui'
import type { ImportReportView } from '../../contracts/building-model/ifc-import/contract'
import { HANDOFF_LABELS, ifcHandoffReceipt } from './handoff'

export function ImportHandoff({ report, branchId }: { readonly report: ImportReportView; readonly branchId: string }) {
  const receipt = ifcHandoffReceipt(report, branchId)
  if (!receipt) return null

  function download() {
    if (!receipt) return
    const blob = new Blob([JSON.stringify(receipt, null, 2) + '\n'], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'ifc-proposal-handoff.json'
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const nonNative = receipt.classes.filter((row) => row.reference_only > 0 || row.source_unreadable > 0)
  return (
    <Alert>
      <AlertTitle>IFC proposal handoff</AlertTitle>
      <AlertDescription className="flex min-w-0 flex-col items-start gap-2">
        <p>Evidence for {receipt.reportedObjects.toLocaleString()} of {receipt.totalSourceObjects.toLocaleString()} source objects.
          {receipt.unlistedObjects > 0 ? ' This is a sample, not the full handoff.' : ''}</p>
        <div className="flex flex-wrap gap-1" aria-label="Reported object outcomes">
          {(Object.keys(HANDOFF_LABELS) as Array<keyof typeof HANDOFF_LABELS>).map((key) => (
            <Badge variant="outline" key={key}>{HANDOFF_LABELS[key]}: {receipt.counts[key]}</Badge>
          ))}
        </div>
        <p>Editable means a native record landed. Only the listed checks show differences. This does not certify geometry or a round trip.</p>
        {nonNative.length > 0 && (
          <details>
            <summary>Source classes still linked or unreadable</summary>
            <ul className="list-disc pl-5">
              {nonNative.map((row) => <li key={row.sourceClass}>{row.sourceClass}: {row.reference_only} reference only, {row.source_unreadable} unreadable</li>)}
            </ul>
          </details>
        )}
        <Button type="button" size="sm" variant="outline" onClick={download}>Download handoff receipt</Button>
      </AlertDescription>
    </Alert>
  )
}
