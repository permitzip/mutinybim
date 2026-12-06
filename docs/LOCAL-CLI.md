# Diagnose the local CLI

`mutiny doctor` verifies the local CLI can load. Give it a model snapshot to check that the ordinary file reader can open the snapshot without changing it:

```sh
mutiny doctor
mutiny doctor model.model.json --json
mutiny doctor --require-tool-packs
```

In a source checkout, use `npm run mutiny -- doctor`. The output distinguishes a missing CLI or TypeScript loader, optional MCP pack adapter availability, and a missing, unreadable or unsupported model file. An unavailable adapter is skipped unless `--require-tool-packs` is set. JSON output contains one object with `checks`. Each check gives an ID, a status and a message. The command exits with 1 for a failed check and 2 for invalid usage.

The doctor does not start a server, enable tools, read external credentials, run an agent or script, change the input, or tell you whether the design is valid. It checks a single-model snapshot. If you have a saved model server or database, export its head before checking a file.
