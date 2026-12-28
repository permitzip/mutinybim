import { useState } from 'react'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'
import { available, labels, overlaps, previewXml, saveAliases, type Action, type Aliases } from './drawing-shortcuts'

export function ShortcutDialog({ userId, current, close, apply }: { userId: string; current: Aliases; close: () => void; apply: (next: Aliases) => void }) {
  const [options, setOptions] = useState<Aliases>({})
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(current).map(([key, action]) => [action, key])))
  const selected: Aliases = {}
  let conflict = ''
  for (const [action, key] of Object.entries(fields)) {
    if (!key) continue
    if (!available(key)) conflict = `${key} is reserved or invalid. Choose one or two letters.`
    else if (overlaps(key, selected)) {
      conflict = `${key} overlaps another shortcut. Choose a different key or clear the other field.`
    }
    selected[key] = action as Action
  }
  const waitsForText = Object.keys(selected).some(key => key.startsWith('T'))
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function read(file: File) {
    setBusy(true)
    try {
      if (file.size > 2_000_000) throw new Error('Choose an XML file under 2 MB.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const encoding = bytes[0] === 255 ? 'utf-16le' : bytes[0] === 254 ? 'utf-16be' : 'utf-8'
      const { matches, skipped } = previewXml(new TextDecoder(encoding).decode(bytes))
      setOptions(matches)
      setMessage(`${Object.keys(matches).length} suggestions. Skipped ${skipped} unsupported, duplicate or reserved shortcuts.`)
    } catch (error) {
      setOptions({})
      setMessage(error instanceof Error ? error.message : 'Could not read the file.')
    } finally {
      setBusy(false)
    }
  }
  function save() {
    try {
      saveAliases(userId, selected)
      apply(selected)
      close()
    } catch {
      setMessage('Allow site storage to save shortcuts.')
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col gap-3 overflow-y-auto p-4 sm:gap-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Drawing shortcuts</DialogTitle>
          <DialogDescription>Choose one or two letters per tool. Clear a field to remove a shortcut. These settings apply only to your account in this browser.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[40vh] min-h-28 space-y-2 overflow-y-auto pr-2">
          {(Object.keys(labels) as Action[]).map(action => (
            <div key={action} className="space-y-1">
              <label className="flex items-center justify-between gap-2 text-sm">
                {labels[action]}
                <Input className="w-20" aria-label={labels[action]} autoComplete="off" maxLength={2}
                  value={fields[action] ?? ''} onChange={e => setFields({ ...fields, [action]: e.target.value.toUpperCase() })} />
              </label>
              <div className="flex flex-wrap justify-end gap-1 empty:hidden">
                {Object.entries(options).filter(([, target]) => target === action).map(([key]) => (
                  <Button key={key} variant="outline" onClick={() => setFields({ ...fields, [action]: key })}>Use {key}</Button>
                ))}
              </div>
            </div>
          ))}
        </div>
        {conflict && <p role="alert" className="text-sm text-destructive">{conflict}</p>}
        {waitsForText && <p className="text-sm">T waits for a second letter before starting Text. Press Esc to cancel.</p>}
        <p className="text-sm">Optional XML import from Revit. Choose which suggestions to use above.</p>
        <Input aria-label="Revit shortcuts XML" type="file" accept=".xml" disabled={busy} onChange={e => {
          const file = e.target.files?.[0]
          if (file) void read(file)
          e.target.value = ''
        }} />
        <p role="status" className="text-sm text-muted-foreground">{busy ? 'Reading shortcuts…' : message}</p>
        <DialogFooter>
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button disabled={busy || !!conflict} onClick={save}>Save shortcuts</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
