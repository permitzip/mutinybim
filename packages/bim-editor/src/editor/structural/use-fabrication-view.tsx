'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { recordsOfKinds, type BimElement, type ModelState } from '@permitzip/bim-kernel'
import { FABRICATION_ISSUE, FABRICATION_JOB, fabricationJobs, frameSolids, type FabricationSolids } from '@permitzip/bim-pack-structural'
import type { DerivedKind } from '@permitzip/bim-viewer-3d'
import type { WorkflowServices } from '../contributions/types'
import { FabricationPartPanel, FabricationViewPanel } from './FabricationViewPanel'
import type { StructuralAction } from './structural-tab'

/** What the steel of a job is worked out from. An edit to anything else leaves the solids as they are. */
const READ_KINDS = ['beam', 'column', 'level', 'grid', 'element_type', 'site', FABRICATION_JOB, FABRICATION_ISSUE]
/** Dragging changes the model many times a second. The steel is worked out once it rests. */
const REST_MS = 150
const NONE: readonly BimElement[] = []

export type FabricationMode = 'design' | 'fabrication' | 'combined'
type Made = FabricationSolids | { readonly problems: readonly string[] }

export interface FabricationView {
  readonly action: StructuralAction
  readonly overlay: ReactNode
  readonly properties: ReactNode
}

/**
 * Steel as it is made, in the open 3D view: its own solids in place of the design steel or over it. They are worked out
 * from the model each time and never saved. As soon as the model differs from what they came from, they are taken away
 * and the design steel stands there again until the new ones are ready.
 */
export function useFabricationView({ model, selectedIds, derived3d, select }: { readonly model: ModelState | null; readonly selectedIds: readonly string[]; readonly derived3d: WorkflowServices['derived3d']; readonly select?: ((ids: readonly string[]) => void) | undefined }): FabricationView {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<FabricationMode>('fabrication')
  const [hidden, setHidden] = useState<ReadonlySet<DerivedKind>>(new Set())
  const [chosen, setChosen] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  /** The job the camera last went to. It goes there once, when the job is first shown. */
  const framed = useRef<string | null>(null)
  const kept = useMemo(() => (model ? fabricationJobs(model) : { jobs: [], damaged: [] }), [model])
  const job = kept.jobs.find((j) => j.id === chosen) ?? kept.jobs[0] ?? null

  const read = useMemo(() => (open && model ? recordsOfKinds(model.elements, READ_KINDS) : NONE), [open, model])
  const [basis, setBasis] = useState(read)
  if (basis !== read && (basis.length !== read.length || basis.some((el, i) => el !== read[i]))) setBasis(read)

  const [last, setLast] = useState<{ readonly basis: readonly BimElement[]; readonly jobId: string; readonly made: Made } | null>(null)
  const wanted = open && mode !== 'design' && derived3d !== undefined && job !== null
  const made = wanted && last && last.basis === basis && last.jobId === job.id ? last.made : null
  const solids = made && !('problems' in made) ? made : null
  useEffect(() => {
    if (!wanted || made || !model) return
    const timer = setTimeout(() => {
      let answer: Made
      try {
        answer = frameSolids(model, job.request, { keptAs: job.job })
      } catch (err) {
        console.error('[useFabricationView] working out the steel failed', { job: job.id, err })
        answer = { problems: ['The steel of this job could not be worked out. Reload the page and try again.'] }
      }
      setLast({ basis, jobId: job.id, made: answer })
    }, REST_MS)
    return () => clearTimeout(timer)
  }, [wanted, made, model, job, basis])

  useLayoutEffect(() => {
    derived3d?.setDerivedParts(
      solids
        ? {
            parts: solids.solids.map((s) => ({ id: s.id, kind: s.kind, elementId: s.memberIds[0] ?? '', faces: s.faces })),
            of: new Set(solids.solids.flatMap((s) => (s.kind === 'member' ? [s.id] : []))),
            elements: mode === 'combined' ? 'faint' : 'hidden',
          }
        : null,
    )
  }, [derived3d, solids, mode])
  const zoomToJob = () => { if (solids) void derived3d?.frameDerived(solids.solids.map((s) => s.id)) }
  useEffect(() => {
    if (!open) framed.current = null
    if (!solids || !job || framed.current === job.id) return
    framed.current = job.id
    void derived3d?.frameDerived(solids.solids.map((s) => s.id))
  }, [open, solids, job, derived3d])
  useEffect(() => () => derived3d?.setDerivedParts(null), [derived3d])
  useEffect(() => derived3d?.hideDerived(hidden), [derived3d, hidden])
  useEffect(() => derived3d?.onPick(setPicked), [derived3d])

  const own = useMemo(() => solids?.solids.filter((s) => s.memberIds.some((id) => selectedIds.includes(id))) ?? [], [solids, selectedIds])
  const part = own.find((s) => s.id === picked) ?? own.find((s) => s.kind === 'member') ?? null
  const partId = part?.id
  useEffect(() => derived3d?.selectDerived(new Set(partId === undefined ? [] : [partId])), [derived3d, partId, solids, hidden, mode])

  return {
    action: {
      run: () => setOpen(true),
      blocked: !model ? 'The model is still loading.' : kept.jobs.length ? null : kept.damaged.length ? 'The fabrication job in this model is damaged. Save it again from a script.' : 'This model keeps no steel fabrication job. A script saves one with structural.saveSteelFrameJob.',
    },
    overlay: open && job && derived3d ? (
      <FabricationViewPanel jobs={kept.jobs} jobId={job.id} onJob={setChosen} mode={mode} onMode={setMode} hidden={hidden} onHidden={setHidden} made={made} onSelect={select} onZoom={zoomToJob} onClose={() => setOpen(false)} />
    ) : null,
    properties: part && solids ? <FabricationPartPanel part={part} parts={own} onPart={setPicked} onZoom={() => void derived3d?.frameDerived([part.id])} /> : null,
  }
}
