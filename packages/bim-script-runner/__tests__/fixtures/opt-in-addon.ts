/** A made-up opt-in add-on for the runner's tests (#447): one read, not first-party. */
import { PACK_READ_POINT, contribute, definePack } from "@permitzip/bim-pack/runtime";

export const OPT_IN_READ_ID = "optintest.answer";
export const OPT_IN_ANSWER = "Opt-in level";

export const addOnPack = definePack(
  { id: "optintest", name: "Opt-in test", version: "0.1.0", kernel: "^1.14.0", description: "A synthetic read for the opt-in add-on list." },
  [contribute(PACK_READ_POINT, [{ id: OPT_IN_READ_ID, label: "Opt-in answer", run: (model) => ({ name: OPT_IN_ANSWER, elements: Object.keys(model.elements).length }) }])],
);
