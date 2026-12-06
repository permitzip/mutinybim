/** A made-up opt-in add-on that takes a first-party add-on's id (#447): the runner's build must refuse it. */
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { definePack } from "@permitzip/bim-pack/runtime";

export const TAKEN_ID = FIRST_PARTY_ADDONS[0]!.manifest.id;

export const addOnPack = definePack({ id: TAKEN_ID, name: "Taken id", version: "0.1.0", kernel: "^1.14.0", description: "A synthetic add-on reusing a first-party id." }, []);
