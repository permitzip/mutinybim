import type { Pack } from '@permitzip/bim-kernel/packs'

/**
 * Opt-in add-ons bundled into the browser editor from `MUTINYBIM_OPT_IN_ADDONS`
 * by `demo/build.ts`. Empty by default so unconfigured builds carry zero
 * opt-in add-on code.
 */
export const OPT_IN_ADDONS: readonly Pack[] = []
