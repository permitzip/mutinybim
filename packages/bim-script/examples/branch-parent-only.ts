// SPDX-License-Identifier: Apache-2.0
/**
 * Start a child that may merge only into its original parent.
 * Leave parent blank to list open branches: npm run example -- branch-parent-only
 */
import { branches, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {
    parent: { type: "text", label: "Parent branch ID or exact name", default: "", maxLength: 80 },
    name: { type: "text", label: "Child branch name", default: "Controls", maxLength: 80 },
  },
  run(ctx, { parent, name }) {
    if (!parent.trim()) {
      const open = branches.list(ctx).filter(b => b.state === "open");
      ctx.report("Open branches", open.map(b => ({ id: b.id, name: b.name })));
      return;
    }
    branches.create(ctx, { name, from: parent.trim(), parentOnly: true });
  },
});
