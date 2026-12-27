import type { RecordNotDeleted } from '@permitzip/bim-kernel'

/** Every record a merge leaves in place because nothing shows the other side got it from this branch. The words beside it say why. */
export function NotDeletedRecords({ records, testId }: { readonly records: readonly RecordNotDeleted[]; readonly testId: string }) {
  return (
    <ul className="max-h-32 list-disc overflow-y-auto pl-4 text-xs" data-testid={testId} aria-label="Deleted on this branch, not removed by the merge" tabIndex={0}>
      {records.map((r) => (
        <li key={r.elementId}>
          {r.name} <span className="font-mono">{r.elementId}</span>
        </li>
      ))}
    </ul>
  )
}
