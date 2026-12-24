// SPDX-License-Identifier: Apache-2.0
/**
 * Draft for an outside reader from the shared view only.
 *
 * Declaring `sharedOnly: true` in its reads asks the host to leave every
 * private note out of what this script reads, the way an owner or a permit
 * reviewer sees the model. It does so even when the person running the
 * script may read private notes. The draft quotes each recorded decision's
 * public note. It counts the private notes the shared view leaves out, but
 * never quotes them.
 *
 * On the Showcase, sheet G-925 shows this for the backflow preventer RPZ-1.
 * On a new model there are no decisions yet, and the draft says so.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- shared-only-draft`.
 */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["determination"], sharedOnly: true },
  parameters: {},
  run(ctx) {
    // Asking for private notes changes nothing here: the shared view has none to give.
    const story = ctx.decisions.storybook({ includePublicNotes: true, includePrivateNotes: true, limit: 25 });
    const draft = story.entries.map((entry) => `${entry.title}. ${entry.publicNote ?? "No public note recorded."}`);
    ctx.report("Draft for an outside reader", draft.length > 0 ? draft : ["No decisions are recorded on this model yet."]);
    ctx.report("Private notes this draft could not see", documents.audienceWithheld(ctx).notes);
    ctx.report("Private notes in the draft", story.entries.filter((entry) => entry.privateNote !== undefined).length);
  },
});
