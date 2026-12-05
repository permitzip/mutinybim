import { Button, CardDescription } from "@permitzip/bim-ui";
import type { ApprovalPlanEvidence } from "./approval-plan";

const MODES = { overlay: "Overlay", before: "Before", after: "After" } as const;
export type ApprovalPlanMode = keyof typeof MODES;

export function approvalPlanMode(value: string | null): ApprovalPlanMode {
  return value === "before" || value === "after" ? value : "overlay";
}

export function ApprovalPlanView({ id, review, mode }: { readonly id: string; readonly review: ApprovalPlanEvidence; readonly mode: ApprovalPlanMode }) {
  const { baseRevision, plan } = review;
  return <section aria-label="Plan review" className="space-y-3" data-testid="approval-plan">
    <h2 className="text-base font-semibold">Review before and after</h2>
    <CardDescription>Saved revision {baseRevision} and the checked proposal. This plan is a guide to affected outlines only. It does not show 3D, elevations, or every property change.</CardDescription>
    <nav aria-label="Plan review view" className="flex flex-wrap gap-2">
      {(Object.keys(MODES) as ApprovalPlanMode[]).map((view) => <Button key={view} asChild size="sm" variant={mode === view ? "default" : "outline"}>
        <a href={`/approvals/${id}?view=${view}`} aria-current={mode === view ? "true" : undefined}>{MODES[view]}</a>
      </Button>)}
    </nav>
    {plan.panels.map((panel, i) => <figure key={i} className="space-y-1">
      <figcaption className="text-sm font-medium">{panel.level}</figcaption>
      <svg viewBox="0 0 640 360" role="img" aria-label={`${MODES[mode]} plan for ${panel.level}`} className="max-h-80 w-full rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-canvas)" data-view={mode}>
        <g fill="none" strokeWidth="2.5" strokeLinecap="round">
          {panel.unchanged && <path d={panel.unchanged} stroke="var(--mutiny-muted)" opacity="0.65" vectorEffect="non-scaling-stroke" data-layer="same-outline" />}
          {mode !== "after" && panel.before && <path d={panel.before} stroke={mode === "overlay" ? "var(--mutiny-danger)" : "var(--mutiny-text)"} strokeDasharray={mode === "overlay" ? "5 4" : undefined} vectorEffect="non-scaling-stroke" data-layer="before" />}
          {mode !== "before" && panel.after && <path d={panel.after} stroke="var(--mutiny-selection)" vectorEffect="non-scaling-stroke" data-layer="after" />}
        </g>
      </svg>
      {mode === "before" && !panel.before && !panel.unchanged ? <CardDescription>No shown outline at this level before the change.</CardDescription> : null}
      {mode === "after" && !panel.after && !panel.unchanged ? <CardDescription>No shown outline at this level after the change.</CardDescription> : null}
    </figure>)}
    <CardDescription>{mode === "overlay" ? "Dashed lines show old outlines that move or disappear. Accent lines show new outlines." : mode === "before" ? "Solid lines show saved outlines." : "Accent lines show proposed outlines."} Faded lines have the same plan outline, even if other properties change.</CardDescription>
    {plan.omitted > 0 ? <CardDescription>{plan.omitted} {plan.omitted === 1 ? "changed record is" : "changed records are"} not pictured because of the review size or supported plan shapes. Check the change summary too.</CardDescription> : null}
  </section>;
}
