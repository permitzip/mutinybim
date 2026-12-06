# Offline native model handoff

Ship a Mutiny script, its declared values and an optional base model so the
receiver can reconstruct the IFC and the native model. The replay helper uses
the normal Mutiny CLI and kit. It does not install dependencies, add a tool,
or modify the source. It runs twice from clean working directories, checks
the saved model, reopens the emitted IFC with web-ifc, then writes a receipt.

## Pack

The source directory contains `handoff.json`, `generator.ts` and
`values.json`. With `start: "base"`, it also contains `base.model.json`.
Use an ordinary kit script with explicit parameters. The handoff declares the
revision of the prepared Mutiny runtime, its `package-lock.json` digest,
Node version, output names and expected native IDs and IFC entity counts.
It also declares the IFC schema and one fixed export timestamp. No external
source files, tool settings or machine paths go into the package.

```bash
mkdir -p handoffs
node tools/model-handoff/handoff.mjs pack tools/model-handoff/examples/service-bay handoffs/service-bay
```

Give the recipient the new `service-bay` directory. They can check the source
and reproduce the outputs from another checkout. Compare the receipt's
manifest hash to the one reviewed at handoff.

## Replay

Prepare the pinned native runtime with its locked dependencies before going
offline. The bundled replay script never downloads them. The generator is
trusted source code, like any local Mutiny script. Use a disposable no-network
container if isolation is needed.

```bash
node handoffs/service-bay/replay.mjs replay handoffs/service-bay /path/to/clean/native/runtime handoffs/regenerated
```

The included example is pinned to Node 22.23.3 and the Mutiny source
`957f9e38`. If you want to use another built runtime, prepare a new handoff
with its pins and run the checks again. An installed evaluation image may
carry its build-time revision marker instead of a Git checkout.

The receipt identifies the exact manifest, runtime, native revision and
SHA-256 of both deliverables. IFC bytes must match across both runs. The
entire parsed native model must match, even if its JSON serialization differs.
The output directory must be new. No receipt is written on failure.

The independent reader checks the actual named IFC schema and declared entity
counts. It does not certify geometric, document, or engineering compliance.
If the runtime cannot emit the requested schema or reports an export warning,
replay refuses the handoff.

## Verify the example offline

Run `node --test tools/model-handoff/handoff.test.mjs` for packaging controls.
Set `HANDOFF_TEST_RUNTIME` to the prepared native runtime to also run actual
generation, IFC readback and the wrong-schema rejection. A disposable Linux
container with a read-only root, a writable temporary directory and no network
works for the complete check.

The optional `verify-service-bay.py <regenerated-folder>` fixture check uses
IfcOpenShell to validate the saved IFC with EXPRESS rules and verify independent
geometry and door host relationships. IfcOpenShell is not part of the replay
runtime.
