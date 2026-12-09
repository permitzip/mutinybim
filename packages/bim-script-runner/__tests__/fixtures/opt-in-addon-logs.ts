/**
 * A made-up add-on that prints to stdout while its module loads, as a package
 * or one of its dependencies might (#540 review). The build's probe must still
 * read its manifest: what a listed module prints can't reach the probe's result.
 */
import { PACK_READ_POINT, contribute, definePack } from "@permitzip/bim-pack/runtime";

console.log("opt-in logging test add-on: loading");
process.stdout.write('{"not":"the probe result"}\n');

export const addOnPack = definePack(
  { id: "optinlogs", name: "Opt-in logging test", version: "0.1.0", kernel: "^1.14.0", description: "A synthetic add-on that prints while it loads." },
  [contribute(PACK_READ_POINT, [{ id: "optinlogs.answer", label: "Logging answer", run: () => ({ name: "logged" }) }])],
);
