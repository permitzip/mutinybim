# Verify a site import in Showcase

These screenshots use the disposable Showcase at `b22fe9d8`. Open the 3D view and choose Fetch Context. With the local synthetic provider, the preview shows eight buildings and a terrain grid. Apply must remain disabled. Changing the radius must clear that preview.

[Before import](01-showcase-3d.png) · [Simulated preview](03-preview-only.png) · [After manual import](06-after-click.png)

Use Import GeoJSON with one new building ID and a height of 12 metres. In a new local MCP session, run this read-only script before and after import. Expect one additional building, a new revision and all original IDs and heights. A success message alone cannot establish persistence.

```ts
import { defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["site"] },
  run(ctx) {
    const site = ctx.model.find("site");
    const items = site?.kind === "site" ? site.visualContext?.surroundingMassing : undefined;
    ctx.report("Read-back", {
      revision: ctx.model.revision,
      count: items?.length ?? 0,
      items: items?.map(m => ({ id: m.id, label: m.label, heightMm: m.heightMm })) ?? [],
    });
  },
});
```
