# Review incoming documents and prepare a discipline brief

The local intake report compares requirements with the explicit document
inventory you supply. It groups signed originals, editables, supplements,
templates, out-of-project files and undefined inputs. The document name is
not proof that it is the requested file or that a signature is authentic.

An exact code match is a candidate. Confirm it only by naming the
requirement, reviewer, exact source revision and SHA-256. A changed or
incomplete source leaves its requirement unconfirmed. A signed-original
requirement without recorded signature evidence is also unconfirmed. An
empty folder does not count as a received document.

```sh
mutiny intake board inventory.json
mutiny intake brief structural-brief-input.json --markdown > structural-brief.md
```

The first input supplies the project name, file inventory, requirements and
confirmations. The second includes that inventory plus the receiving
discipline, scope, permitted actions, facts, decision requests and whether
the instructions were read completely. Only eligible facts backed by a
confirmed source revision enter the brief. If an import is truncated or
not read, the brief explains what was not reviewed and stays in review.

Both commands only produce previews on standard output. They do not read
the files named by the source references, authenticate signatures, modify
the model, or send anything. For an in-editor preview see Showcase
**Q-005** and the `discipline-brief` example.
