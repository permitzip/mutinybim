# Reuse a project structure without reusing its data

A reference template contains phase IDs and numbers, portable folder paths,
document slots, review policy, and exact references to shared methods. It
does not contain a project's history, client data, access credentials, private
notes, source files, or model geometry. There is no implicit method download.

Use the [worked example](../packages/bim-script/examples/project-template-preview.ts)
as a structural example, or inspect a template on Showcase sheet **Q-001**.
The existing model stays unchanged unless you separately apply the optional
synthetic notes sheet.

```sh
mutiny template seal reference.json > sealed.json
mutiny template preview sealed.json --project pilot-a
mutiny template preview sealed.json --project pilot-b --optional survey
mutiny template scaffold sealed.json --project pilot-b --optional survey --root ./pilot-b
```

Seal and preview print JSON without changing anything. Scaffolding makes only
the selected empty directories and a new `workspace.json`. The chosen root
must not exist. A failed scaffold is explicitly incomplete rather than a
valid workspace. It does not configure permissions or create a model in
another host.

An optional disabled discipline keeps its reserved deliverable numbers in
the register but creates no folders. Other discipline and phase numbers do
not move. Method revisions are separate from the template revision and from
each new project's evidence.

To start again from a workspace that already contains project values, extract
only its retained reference. The command rechecks the template digest and
discards the rest of the workspace.

```sh
mutiny template extract ./pilot-b/workspace.json > next-reference.json
```
