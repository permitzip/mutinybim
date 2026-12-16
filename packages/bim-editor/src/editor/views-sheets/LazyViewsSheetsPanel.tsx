'use client'

import { clientOnly as dynamic } from '@permitzip/bim-editor/client-only'
import { LoadingLine } from '../LoadingLine'

// Load the view browser beside the canvas. SurfaceRail keeps these mounted,
// so search and group state survive rail page changes after the chunk loads.
export const ViewsSheetsPanel = dynamic(() => import('./ViewsSheetsPanel').then((m) => m.ViewsSheetsPanel), { ssr: false, loading: () => <LoadingLine label="Loading views and sheets…" /> })
export const NewViewOrSheetMenu = dynamic(() => import('./ViewsSheetsPanel').then((m) => m.NewViewOrSheetMenu), { ssr: false, loading: () => <LoadingLine label="Loading view actions…" /> })
