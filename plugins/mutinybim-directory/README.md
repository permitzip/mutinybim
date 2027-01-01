# MutinyBIM for ChatGPT

Connect your MutinyBIM account and work with your team in the same live building model. Ask ChatGPT to model a floor, size equipment, check a design or turn the model into construction drawings. See proposed changes before you approve them and get the saved revision afterward.

## First session

Once the plugin is available in ChatGPT, choose **MutinyBIM** by **PermitZIP**, select **Connect**, and sign in with the MutinyBIM account that has access to your project. You can use a project name or paste a model link. No API key or local server is needed.

Try “Show my projects and help me pick up where I left off.” If your account is empty, ask to start a sample model.

1. “Use the latest drawings to check the site plan and floor plans. List discrepancies by sheet and detail.”
2. “Check the scheduled equipment against manufacturer cut sheets. Preview the corrected parts, service clearances and affected sheets.”
3. “Show me the linked requirements, design decisions and clash results. Wait for my approval, then save and verify the revision.”

For lighting, try “Which fixtures still need matching IES files?” For coordination, try “Trace this diffuser back to its unit and show the result on the mechanical plan.”

## What ships

- [One skill](mutinybim/skills/mutinybim/SKILL.md) covers project selection, design, calculations, drawing review, approval and verification. It looks up current examples through the connected server.
- [One generated connection](build.mjs) uses the [existing hosted endpoint](../../packages/bim-plugin/mcp.json) and adds ChatGPT's required OAuth settings. The server continues to control permissions, script execution and writes.
- [The listing](mutinybim/plugin.json) includes prompts, review cases and release details. The icon comes from [the UI package](../../packages/bim-ui/assets/mutiny-icon-512.png).

Keep the [generated cross-client plugin](../../packages/bim-plugin/) and [contributor review plugin](../mutinybim-review/) separate. This directory adds no tools. Keep the skill aligned with the [core workflow](../../packages/bim-plugin/skills/mutinybim/SKILL.md) when the server changes.

## Build and test

The [ChatGPT workflow](../../.github/workflows/chatgpt-plugin.yml) tests and builds changes to the directory plugin, core plugin, icon or workflow on pull requests and pushes to main. You can also start it manually. For a release, download the **MutinyBIM-ChatGPT** ZIP from the successful main run in Actions. Upload that file directly in the [OpenAI dashboard](https://platform.openai.com/plugins). Publication stays manual.

To reproduce it after `npm ci`, run these commands from the repository root with Node 22, `zip` and `unzip` installed.

```sh
node --import tsx --test plugins/mutinybim-directory/build.test.mjs
node --import tsx plugins/mutinybim-directory/build.mjs
```

The build writes a versioned archive in `plugins/mutinybim-directory/dist/`. It validates the portable server configuration, adds the [required ChatGPT OAuth extension](https://developers.openai.com/plugins/deploy/submission#configure-authentication-for-submission) and packages exactly the listing, connection, icon and skill. Check OAuth changes against the [host metadata](https://app.mutinybim.com/.well-known/oauth-authorization-server).

## Workflow checks

- Supply a cut sheet and a similarly named fixture with different optics. Verify the exact product and source page, service orientation and schedule entry. An unmatched IES file must remain unresolved. Check that the PDF opens from the saved reference. A host without upload access should report the attachment as pending.
- Ask for a riser, then change a connection. Confirm the native view follows the network. Inspect affected sheets and open ends.
- Test a project rule change against a known conflict. Check the saved severity, cited source and decision. Confirm an external preview omits internal notes. Decline a second preview and confirm both settings and revision stay unchanged.

## Before public release

1. Verify PermitZIP and the domain in the publishing organization. Confirm the privacy policy covers ChatGPT data flows, retention and deletion. Confirm availability in the intended countries.
2. Upload privately for testing. Use a dedicated reviewer account with a resettable Showcase model and blank Site Sandbox and Study Sandbox projects (give Study Sandbox one level). Test a fresh connection, the five positive and three negative cases in the listing, cancellation, a stale preview and reconnect. Keep credentials out of the ZIP.
3. Record the end-to-end demo, document how the scripting environment restricts operations and enforces review, and complete the [OpenAI review process](https://developers.openai.com/plugins/deploy/submission). Local example runs do not establish directory approval.

### Reviewer walkthrough

Record a fresh ChatGPT session using sample data. Show Connect and the signed-in result while keeping credentials off screen. Run the listing's sample prompts for project selection, the site preview, air terminal tracing and panel loads. Show the site revision stays unchanged. In Study Sandbox, show the proposed reference, approval, saved revision, change note and live schedule on G-101. Include a general question that needs no model access.

Check the recording for readable outputs and sensitive information. Host it where reviewers can play it without requesting access. Test the link in a signed-out browser, add it to `extensions.com.openai.review.demo_recording_url` and rebuild the ZIP. Enter reviewer login instructions and credentials only in the dashboard's secure fields.
