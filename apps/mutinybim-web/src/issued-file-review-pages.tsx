/** @jsxRuntime automatic */
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, Label, Textarea } from "@permitzip/bim-ui";
import type { WebConfig } from "./config";
import type { ModelRow, UserRow } from "./db";
import type { IssuedFileReview } from "./issued-file-reviews";
import { formatBytes, type ModelFile } from "./model-files";
import { page, waitingApprovalsOf, type Flash } from "./ui";

const frame = (user: UserRow, config: WebConfig, title: string) => ({
  title, user: { displayName: user.display_name, email: user.email, scheme: user.color_scheme, waitingApprovals: waitingApprovalsOf(user.id) }, quote: config.quote, current: "models" as const,
});

function FileFacts({ file }: { file: ModelFile }) {
  return (
    <dl className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap gap-2"><dt>Model revision</dt><dd className="font-semibold">{file.revision}</dd></div>
      <div className="flex flex-wrap gap-2"><dt>Size</dt><dd>{formatBytes(file.size_bytes)}</dd></div>
      <div className="flex flex-wrap gap-2"><dt>File fingerprint</dt><dd className="break-all font-mono">{file.sha256}</dd></div>
    </dl>
  );
}

export function manageIssuedReviewsPage(config: WebConfig, user: UserRow, model: ModelRow, file: ModelFile,
  reviews: readonly IssuedFileReview[], now: string, flash?: Flash): string {
  const manage = `/files/${file.id}/reviews`;
  return page(
    <>
      <p className="text-sm"><a href={`/models/${model.id}/files`}>Back to model files</a></p>
      <Card>
        <CardHeader>
          <CardTitle>Share one issued set for review</CardTitle>
          <CardDescription>{file.name} · This gives access to the issued PDF and your shared explanation, not to the live model.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FileFacts file={file} />
          {user.email_confirmed_at ? <form method="post" action={manage} className="flex flex-col gap-4">
            <Field>
              <Label htmlFor="reviewer-email">Reviewer’s email</Label>
              <Input id="reviewer-email" name="email" type="email" required maxLength={254} autoComplete="email" />
            </Field>
            <Field>
              <Label htmlFor="review-explanation">Shared explanation (optional)</Label>
              <Textarea id="review-explanation" name="explanation" maxLength={500} rows={3} />
            </Field>
            <div><Button type="submit">Preview invitation</Button></div>
          </form> : <p>Confirm your email in <a href="/settings">Settings</a> before inviting a reviewer.</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Reviewer invitations</CardTitle><CardDescription>Withdrawing an invitation stops future access through it. It cannot recall a PDF already downloaded.</CardDescription></CardHeader>
        <CardContent>
          {reviews.length ? (
            <ul className="flex flex-col gap-4">
              {reviews.map((r) => {
                const expired = (r.state === "draft" || r.state === "pending") && Date.parse(r.expires_at) <= Date.parse(now);
                const label = expired ? "Expired" : { draft: "Not approved", pending: "Awaiting acceptance", accepted: "Accepted", withdrawn: "Withdrawn" }[r.state];
                const manageReview = `${manage}/${r.id}`;
                return (
                  <li key={r.id} className="flex flex-col gap-2 border-b border-(--mutiny-border) pb-3 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="break-all">{r.recipient_email}</span>
                      <Badge variant="outline">{label}</Badge>
                    </div>
                    {!expired && r.state === "draft" ? <a href={manageReview}>Review invitation</a> : null}
                    {!expired && (r.state === "pending" || r.state === "accepted") ? (
                      <Field>
                        <Label htmlFor={`url-${r.id}`}>Copy the link for this reviewer</Label>
                        <Input id={`url-${r.id}`} type="url" readOnly value={`${config.origin}/issued-review/${r.id}`} />
                      </Field>
                    ) : null}
                    {!expired && r.state !== "withdrawn" ? (
                      <form method="post" action={`${manageReview}/withdraw`}><Button type="submit" variant="outline" size="sm">Withdraw</Button></form>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : <p>No invitations for this issued set yet.</p>}
        </CardContent>
      </Card>
    </>,
    { ...frame(user, config, "Share an issued set"), flash: flash ?? null },
  );
}

export function previewIssuedReviewPage(config: WebConfig, user: UserRow, file: ModelFile, review: IssuedFileReview): string {
  const manage = `/files/${file.id}/reviews`;
  return page(
    <Card>
      <CardHeader>
        <CardTitle>Approve this invitation?</CardTitle>
        <CardDescription>Only the selected issued PDF and the shared explanation below will be available to the reviewer.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p>Recipient <strong className="break-all">{review.recipient_email}</strong></p>
        <p>Issued set <strong>{file.name}</strong></p>
        <div><Button asChild size="sm" variant="outline"><a href={`/files/${file.id}`} download>Check the exact PDF</a></Button></div>
        <FileFacts file={file} />
        {review.explanation ? <div><h2 className="font-semibold">Shared explanation</h2><p className="whitespace-pre-wrap break-words">{review.explanation}</p></div> : null}
        <form method="post" action={`${manage}/${review.id}/approve`} className="flex flex-wrap items-center gap-3">
          <Button type="submit">Approve invitation</Button>
          <a href={manage}>Back without approving</a>
        </form>
      </CardContent>
    </Card>,
    frame(user, config, "Approve an issued set invitation"),
  );
}

export function recipientIssuedReviewPage(config: WebConfig, user: UserRow, review: IssuedFileReview, file?: ModelFile): string {
  const target = `/issued-review/${review.id}`;
  return page(
    <Card>
      <CardHeader>
        <CardTitle>{file ? file.name : "Accept an issued set for review"}</CardTitle>
        <CardDescription>This invitation is for one PDF. It does not give access to its live model.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {file ? (
          <>
            <FileFacts file={file} />
            {review.explanation ? <div><h2 className="font-semibold">Shared explanation</h2><p className="whitespace-pre-wrap break-words">{review.explanation}</p></div> : null}
            <div><Button asChild><a href={`${target}/download`} download>Download the issued PDF</a></Button></div>
          </>
        ) : (
          <form method="post" action={`${target}/accept`}><Button type="submit">Accept invitation</Button></form>
        )}
      </CardContent>
    </Card>,
    frame(user, config, "Issued set review"),
  );
}
