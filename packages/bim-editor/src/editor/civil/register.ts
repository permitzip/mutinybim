import { ADDON_UI } from '@permitzip/bim-pack-civil/ui'
import type { AddonScheduleOffer } from '../../contracts/bim/addon-schedule-templates'
import { contributionsFrom, tabsFrom } from '../contributions/screens'

/** Civil add-on UI registration: ribbon tab + workflow host, loaded lazily via `import()`. */
export const SCREENS = contributionsFrom(ADDON_UI, {
  tabs: tabsFrom(ADDON_UI, () => import('./civil-tab')),
  components: { [ADDON_UI.slots[0].id]: () => import('./workflow-host').then((m) => m.WorkflowHost) },
})

export const SCHEDULE_OFFER: AddonScheduleOffer = ADDON_UI
