/**
 * An initializer control for the opt-in add-on list (#447): a made-up add-on
 * whose module throws when it loads inside the sealed script child (Node's
 * permission model on), as a package might that touches the disk at load.
 * The build's probe runs without the permission model, so it reads the
 * manifest; a run must load this module only when its model pins it.
 */
import { PACK_READ_POINT, contribute, definePack } from "@permitzip/bim-pack/runtime";

export const THROWING_WORDS = "The throwing test add-on was loaded in the script child";

if ((process as { permission?: unknown }).permission !== undefined) throw new Error(THROWING_WORDS);

export const addOnPack = definePack(
  { id: "optinthrows", name: "Opt-in throwing test", version: "0.1.0", kernel: "^1.14.0", description: "A synthetic add-on that throws when loaded in the script child." },
  [contribute(PACK_READ_POINT, [{ id: "optinthrows.answer", label: "Throwing answer", run: () => ({ name: "never" }) }])],
);
