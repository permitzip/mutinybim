'use client'

import { useMemo, type ReactNode } from 'react'
import { usePublishWorkflow } from '../contributions/host-slots'
import type { WorkflowHostProps } from '../contributions/types'
import type { CivilAction, CivilRibbon } from './civil-tab'

const NOTHING = (): void => undefined

/** Civil add-on workflow host: bridges Civil ribbon commands onto the shared placement, pipe routing, and live schedule services. */
export function WorkflowHost({ services, outlet }: WorkflowHostProps): ReactNode {
  const { editBlocked, modelToolsOff, routeAs, placeType, choosePlace, openNewSchedule, notify } = services

  const ribbon = useMemo<CivilRibbon>(() => {
    const modelBlocked = editBlocked ?? (modelToolsOff ? 'Open a site plan or the 3D view from Views and sheets to place civil elements.' : null)
    const routePipe: CivilAction = {
      blocked: modelBlocked,
      run: () => {
        if (modelBlocked) return
        routeAs('pipe')
      },
    }
    const browseCatalog: CivilAction = {
      blocked: modelBlocked,
      run: () => {
        if (modelBlocked) return
        choosePlace()
      },
    }
    const placePart = (typeId: string, label: string): CivilAction => ({
      blocked: modelBlocked,
      run: () => {
        if (modelBlocked) return
        const refusal = placeType(typeId)
        if (refusal) notify(`Could not arm ${label}: ${refusal}`, 'error')
      },
    })
    const openSchedule = (pick: string): CivilAction => ({
      blocked: editBlocked ?? (openNewSchedule ? null : 'Open Schedules from the Views and sheets panel.'),
      run: openNewSchedule ? () => openNewSchedule(pick) : NOTHING,
    })
    return { routePipe, placePart, browseCatalog, openSchedule }
  }, [editBlocked, modelToolsOff, routeAs, placeType, choosePlace, openNewSchedule, notify])

  usePublishWorkflow(outlet, { data: { ribbon, autoTab: null, shared: {} } })
  return null
}
