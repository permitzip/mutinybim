'use client'

import { useMemo, useState } from 'react'
import { Box, Download } from 'lucide-react'
import { toast } from 'sonner'
import {
  asElementId,
  elementsOfKind,
  type ModelState,
} from '@permitzip/bim-kernel'
import {
  exportTo,
  type ExportScope,
} from '@permitzip/bim-kernel/formats'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Label } from '../../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Spinner } from '../../ui/spinner'
import { initPartGeometry } from '../../contracts/bim/part-geometry'

type Export3dFormat = 'glb' | 'obj' | 'stl'
type Export3dDetail = 'fine' | 'medium' | 'coarse'
type Export3dUnit = 'm' | 'mm' | 'in' | 'ft'
type Export3dUpAxis = 'y' | 'z'
type ScopeChoice = 'selected' | 'model' | `level:${string}`

interface LastExportSummary {
  readonly fileName: string
  readonly sizeBytes: number
  readonly meshCount: number
  readonly triangleCount: number
  readonly warningCount: number
  readonly skippedParts: readonly string[]
  readonly warnings: readonly string[]
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function safeStem(raw: string): string {
  return (
    raw
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9._ -]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/^[.-]+/, '')
      .slice(0, 64) || 'mutinybim-export'
  )
}

function triggerDownload(bytes: Uint8Array, mime: string, fileName: string): void {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const blob = new Blob([copy], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function Export3dDialog({
  model,
  projectName,
  selectedIds = [],
  onClose,
}: {
  readonly model: ModelState
  readonly projectName?: string
  readonly selectedIds?: readonly string[]
  readonly onClose: () => void
}) {
  const levels = useMemo(
    () =>
      elementsOfKind(model.elements, 'level')
        .filter((l) => !('deleted' in l && l.deleted))
        .sort((a, b) => a.elevationMm - b.elevationMm),
    [model.elements],
  )
  const hasSelection = selectedIds.length > 0
  const [format, setFormat] = useState<Export3dFormat>('glb')
  const [scopeChoice, setScopeChoice] = useState<ScopeChoice>(hasSelection ? 'selected' : 'model')
  const [detail, setDetail] = useState<Export3dDetail>('fine')
  const [unit, setUnit] = useState<Export3dUnit>('in')
  const [upAxis, setUpAxis] = useState<Export3dUpAxis>('y')
  const [centerAtOrigin, setCenterAtOrigin] = useState<boolean>(hasSelection && selectedIds.length === 1)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastSummary, setLastSummary] = useState<LastExportSummary | null>(null)

  const handleScopeChange = (next: ScopeChoice) => {
    setScopeChoice(next)
    setCenterAtOrigin(next === 'selected' && selectedIds.length === 1)
  }

  const runExport = async () => {
    setExporting(true)
    setError(null)
    try {
      await initPartGeometry()
      let scope: ExportScope
      let stem = safeStem(projectName || model.modelId || 'building-model')
      if (scopeChoice === 'selected' && selectedIds.length > 0) {
        scope = { kind: 'elements', ids: selectedIds.map((id) => asElementId(id)) }
        if (selectedIds.length === 1) {
          const el = model.elements[selectedIds[0]!]
          if (el && el.kind === 'part' && el.mark.trim()) stem = safeStem(el.mark)
          else if (el && el.kind === 'part_type' && el.definition.typeName.trim()) stem = safeStem(el.definition.typeName)
          else stem = safeStem(selectedIds[0]!)
        } else {
          stem = `${stem}-${selectedIds.length}-selected`
        }
      } else if (scopeChoice.startsWith('level:')) {
        const levelId = scopeChoice.slice('level:'.length)
        const level = levels.find((l) => l.id === levelId)
        scope = { kind: 'level', levelId: asElementId(levelId) }
        stem = `${stem}-${safeStem(level?.name ?? levelId)}`
      } else {
        scope = { kind: 'model' }
      }
      const fileName = `${stem}.${format}`
      const res = exportTo(format, {
        model,
        project: { id: model.modelId || 'model', name: projectName || model.modelId || 'Building Model' },
        timeStamp: new Date().toISOString(),
        scope,
        fileName,
        options: {
          detail,
          centerAtOrigin,
          ...(format !== 'glb' ? { unit } : {}),
          ...(format === 'obj' ? { upAxis } : {}),
        },
      })
      const bytes = res.bytes
      const counts = res.row.counts
      const meshCount = counts.objects ?? 0
      const triangleCount = counts.triangles ?? 0
      const warningCount = res.row.warnings.length
      const skippedParts: string[] = []
      if ((counts.skipped_planned ?? 0) > 0) skippedParts.push(`${counts.skipped_planned} planned`)
      if ((counts.skipped_no_geometry ?? 0) > 0) skippedParts.push(`${counts.skipped_no_geometry} no geometry`)
      if ((counts.skipped_no_provider ?? 0) > 0) skippedParts.push(`${counts.skipped_no_provider} no provider`)
      if (meshCount === 0 || triangleCount === 0) {
        setError('No 3D geometry matched the selected scope. Select a placed part, wall, slab, or duct/pipe run, or export the entire model.')
        return
      }
      triggerDownload(bytes, res.row.mediaType, fileName)
      setLastSummary({ fileName, sizeBytes: bytes.byteLength, meshCount, triangleCount, warningCount, skippedParts, warnings: res.row.warnings })
      toast.success(`Exported ${fileName} (${triangleCount.toLocaleString()} triangles, ${formatBytes(bytes.byteLength)}).`)
    } catch (err) {
      console.error('[Export3dDialog] 3D export failed', err)
      const msg = err instanceof Error ? err.message : '3D export failed.'
      setError(msg)
      toast.error(msg)
    } finally {
      setExporting(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Box className="size-4 text-muted-foreground" />
            Export 3D Model / Object
          </DialogTitle>
          <DialogDescription>
            Export high-detail 3D meshes with materials and solid geometry for SketchUp, Blender, Rhino, or CAD software.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="export-3d-format">Format</Label>
            <Select value={format} onValueChange={(v) => setFormat(v as Export3dFormat)}>
              <SelectTrigger id="export-3d-format" data-testid="export-3d-format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="glb">GLB — glTF 2.0 Binary (Recommended: SketchUp, Blender, Rhino, PBR materials)</SelectItem>
                <SelectItem value="obj">OBJ — Wavefront OBJ (CAD, SketchUp, Rhino, custom units)</SelectItem>
                <SelectItem value="stl">STL — Binary STL (3D printing, mesh CAD)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="export-3d-scope">What to export</Label>
            <Select value={scopeChoice} onValueChange={(v) => handleScopeChange(v as ScopeChoice)}>
              <SelectTrigger id="export-3d-scope" data-testid="export-3d-scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {hasSelection && (
                  <SelectItem value="selected">
                    Selected elements ({selectedIds.length})
                  </SelectItem>
                )}
                <SelectItem value="model">Entire model</SelectItem>
                {levels.map((l) => (
                  <SelectItem key={l.id} value={`level:${l.id}`}>
                    Level: {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="export-3d-detail">Geometry detail</Label>
              <Select value={detail} onValueChange={(v) => setDetail(v as Export3dDetail)}>
                <SelectTrigger id="export-3d-detail" data-testid="export-3d-detail">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="fine">Fine (highest detail)</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="coarse">Coarse (lightweight)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {format === 'glb' ? (
              <div className="grid gap-2">
                <Label>Scale &amp; Axis</Label>
                <div className="flex h-9 items-center rounded-md border border-input px-3 text-xs text-muted-foreground">
                  Metres, Y-up (glTF 2.0 standard)
                </div>
              </div>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="export-3d-unit">Unit</Label>
                <Select value={unit} onValueChange={(v) => setUnit(v as Export3dUnit)}>
                  <SelectTrigger id="export-3d-unit" data-testid="export-3d-unit">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="in">Inches (in)</SelectItem>
                    <SelectItem value="ft">Feet (ft)</SelectItem>
                    <SelectItem value="mm">Millimetres (mm)</SelectItem>
                    <SelectItem value="m">Metres (m)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {format === 'obj' && (
            <div className="grid gap-2">
              <Label htmlFor="export-3d-up">Up axis</Label>
              <Select value={upAxis} onValueChange={(v) => setUpAxis(v as Export3dUpAxis)}>
                <SelectTrigger id="export-3d-up">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="y">Y-up (SketchUp, Blender, standard OBJ)</SelectItem>
                  <SelectItem value="z">Z-up (AutoCAD / Rhino CAD coordinates)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="flex items-start gap-2.5 pt-1">
            <Checkbox
              id="export-3d-center"
              checked={centerAtOrigin}
              onCheckedChange={(checked) => setCenterAtOrigin(checked === true)}
            />
            <div className="grid gap-0.5 leading-snug">
              <Label htmlFor="export-3d-center" className="cursor-pointer font-normal">
                Center at origin (0, 0, 0) resting on the ground plane
              </Label>
              <p className="text-xs text-muted-foreground">
                Recommended when importing a single piece of equipment into SketchUp or another model. Turn off to preserve building coordinates.
              </p>
            </div>
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertTitle>Export failed</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {lastSummary && (
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{lastSummary.fileName}</Badge>
                <span className="text-muted-foreground">
                  {lastSummary.meshCount} {lastSummary.meshCount === 1 ? 'object' : 'objects'} · {lastSummary.triangleCount.toLocaleString()} triangles · {formatBytes(lastSummary.sizeBytes)}
                </span>
              </div>
              {lastSummary.skippedParts.length > 0 && (
                <span className="text-muted-foreground">
                  Skipped: {lastSummary.skippedParts.join(', ')}
                </span>
              )}
              {lastSummary.warnings.length > 0 && (
                <span className="text-muted-foreground">
                  {lastSummary.warnings[0]}
                </span>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={exporting}>
            Close
          </Button>
          <Button type="button" onClick={() => void runExport()} disabled={exporting} data-testid="export-3d-download">
            {exporting ? (
              <>
                <Spinner className="mr-2 size-4" />
                Exporting…
              </>
            ) : (
              <>
                <Download className="mr-2 size-4" />
                Download {format.toUpperCase()}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
