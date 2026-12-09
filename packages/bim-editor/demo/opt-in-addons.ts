/**
 * Registers opt-in add-ons bundled into the browser editor from
 * `MUTINYBIM_OPT_IN_ADDONS` by `demo/build.ts`. No-op with zero imports by
 * default so unconfigured builds carry zero opt-in add-on or `installed-packs`
 * code in the entry bundle.
 */
export function registerOptInAddOns(): void {}
