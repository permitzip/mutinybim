// SPDX-License-Identifier: Apache-2.0
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, FileDropzone, Progress } from "@permitzip/bim-ui";
import { formatBytes } from "./model-files";
import { acceptUploads, categories, mediaType, type Upload, type Usage } from "./uploads";

const amount = (bytes: number) => bytes < 1024 ** 3 ? formatBytes(bytes).replace("KB", "KiB").replace("MB", "MiB") : Number((bytes / 1024 ** 3).toFixed(2)) + " GiB";

export function StorageLink({ usage }: { usage: Usage }) {
  return <> · <a className="tabular-nums" href="/settings#storage">{amount(usage.used)} of {amount(usage.quota)} uploads</a></>;
}

export function StorageCard({ usage }: { usage: Usage }) {
  const available = usage.quota - usage.used - usage.reserved;
  return <Card id="storage">
    <CardHeader>
      <CardTitle>Storage</CardTitle>
      <p className="tabular-nums">{amount(usage.used)} used of {amount(usage.quota)} included</p>
    </CardHeader>
    <CardContent>
      <Progress aria-label="Upload space used" value={100 * usage.used / usage.quota} className="h-2" />
      {usage.reserved > 0 && <p>{amount(usage.reserved)} reserved for pending uploads. Cancelled uploads release space within 30 minutes.</p>}
      {available <= usage.quota / 5 && <p role="status">{amount(available)} left for new uploads.</p>}
      <CardDescription>Only files you upload count. Your models, branches and version history don’t use this space.</CardDescription>
      <dl className="grid gap-2">{Object.entries(categories).map(([key, label]) => {
        const size = usage.categories[key as keyof typeof categories];
        return size ? <div key={key} className="flex justify-between"><dt>{label}</dt><dd className="tabular-nums">{amount(size)}</dd></div> : null;
      })}</dl>
    </CardContent>
  </Card>;
}

export function UploadCard({ items, usage, model, writable, page }: {
  items: Upload[]; page: number; usage: Usage; model: string; writable: boolean;
}) {
  const base = "/api/models/" + model + "/uploads";
  return <Card>
    <CardHeader>
      <CardTitle>Model files</CardTitle>
      <CardDescription>Everyone with access to this model can download these files. Uploading a drawing or IFC keeps the original file without changing the model.</CardDescription>
    </CardHeader>
    <CardContent>
      {writable && <div data-upload-model={model} className="grid gap-2">
        <FileDropzone aria-label="Upload a model file" accept={acceptUploads}
          hint="IFC, DWG, DXF, PDF, WebM, MP4, OGG, MP3, GLB, PNG, JPEG, EXR or WebP" />
        <div className="flex items-center justify-between gap-2">
          <span role="status" className="min-w-0 break-words text-xs text-(--mutiny-muted)">{amount(usage.quota - usage.used - usage.reserved)} available · 512 MiB per file · 150 MiB for IFC</span>
          <div hidden data-cancel=""><Button size="sm" variant="outline">Cancel</Button></div>
        </div>
        <div hidden data-progress=""><Progress aria-label="Upload progress" value={0} /></div>
      </div>}
      {(page > 0 || items.length > 100) && <nav className="flex gap-4" aria-label="File pages">
        {page > 0 && <a href={`?page=${page - 1}`}>Newer files</a>}
        {items.length > 100 && <a href={`?page=${page + 1}`}>Older files</a>}
      </nav>}
      {Object.entries(categories).map(([category, label]) => {
        const group = items.slice(0, 100).filter(f => f.category === category);
        return group.length ? <section key={category} className="grid gap-2">
          <h3 className="font-semibold">{label}</h3>
          {group.map(item => {
            const href = base + "/" + item.id;
            const type = mediaType(item.name);
            return <div key={item.id} className="grid gap-2 border-t border-(--mutiny-border) pt-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="min-w-0 flex-1 truncate" title={item.name}>{item.name}</span>
                <span className="text-xs text-(--mutiny-muted)">{amount(item.size_bytes)}</span>
                <Button asChild size="sm" variant="outline"><a download href={href + "?download"}>Download</a></Button>
              </div>
              {type && <details><summary className="cursor-pointer">Preview</summary>
                {type.startsWith("audio") ? <audio controls preload="none" src={href} className="w-full" /> :
                  <video controls preload="none" src={href} className="max-h-96 w-full" />}
              </details>}
            </div>;
          })}
        </section> : null;
      })}
    </CardContent>
  </Card>;
}
