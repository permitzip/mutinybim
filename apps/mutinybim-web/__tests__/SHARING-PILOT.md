# Hosted sharing pilot acceptance

This is a test contract for a proposed named issue handoff, not a feature announcement. The fixture uses synthetic accounts to stand for two firms. No organization model is introduced here.

## What the regression tests cover today

| Surface | Enforced behavior |
| --- | --- |
| [Hosted assistant scripts](assistant-scripts.test.ts) | The reviewer accepts a real personal view invitation and can read a saved shared note. The assistant’s model summary and Storybook result omit the internal note. Revocation ends subsequent reads on the same assistant session. |
| [Authorized local agent](../../../packages/bim-mcp/__tests__/private-notes-and-type-provenance.test.ts) | The existing local-host opt-in returns the internal note. The hosted app does not expose that opt-in for project staff yet. Seeing the saved note on the server is a fixture check, not a claim that the hosted owner’s assistant can read it. |
| [Hosted issued files](model-files.test.ts) | Reading the Files page and downloading an issued PDF both require live-model access today. Removing the only model share disables an already-known file URL without deleting or changing the stored file. |

## Where to extend

The drawing-set tools already [capture a revision and store its bytes](../src/model-file-store.ts). The app’s file listing and download [check model access](../src/app.ts), so they cannot express a reviewer who may see just the issued file. Keep those live-model routes intact. The pilot needs an independent grant on a single issued artifact and a redemption route that checks that grant instead of requiring a model share. Reuse the issue record, digest and approval flow. Do not copy model history or grant access to the live model as a shortcut.

## Acceptance case for the next implementation

**Given** Firm A has an issued coordination PDF and shared rationale from Revision 12, an internal note on the same decision, and a later Revision 13. Firm B has no live-model share.

| When | Then |
| --- | --- |
| An issuer previews and approves sharing precisely the Revision 12 artifact with the named Firm B coordinator | The approved request names the recipient, revision, digest and payload. The coordinator can retrieve those bytes and the shared explanation without getting live-model access. |
| A different account, a signed-out request, or the coordinator before approval presents the same URL | No bytes, note, or identifying file metadata are returned. |
| The source advances, a recipient examines its history, or a request substitutes another file from the same model | The approved bytes and revision stay fixed. No newer revision, live history, or internal rationale is served. |
| The issuer changes the pending payload or recipient, or loses permission before applying | The old approval does not authorize the changed or stale operation. |
| Firm A withdraws the issue grant | The same recipient and URL cannot fetch more bytes. Firm A still has the unchanged artifact. A download already made is not recalled. |

Do not give this case a passing result until the grant and redemption path exist.
