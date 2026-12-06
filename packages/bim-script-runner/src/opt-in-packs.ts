/**
 * The opt-in add-ons this script machine carries beside the first-party ones
 * (#447). Empty in source. When the runner is bundled (`build.ts`), this
 * module is replaced by one entry per package the build names
 * (`MUTINYBIM_OPT_IN_ADDONS`, see `opt-in.ts`): the add-on's id and version,
 * which the build read and checked, and a loader for its `addOnPack`.
 * Carrying an add-on doesn't load it: a run calls the loader only for the
 * add-ons its model pins (`installRunAddOns`).
 */
import type { OptInAddOn } from "./opt-in";

export interface CarriedOptInAddOn extends OptInAddOn {
  /** Loads the package and returns its `addOnPack` export. */
  readonly load: () => Promise<unknown>;
}

export const OPT_IN_ADDONS: readonly CarriedOptInAddOn[] = [];
