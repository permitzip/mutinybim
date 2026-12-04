/**
 * Review synthetic dates for one receiving audience. The report excludes main
 * contract terms and unrelated sources. Pass preview_sample_sheet: false for a
 * read-only run with no revision change, apply step or message.
 * Run locally with npm run example -- audience-calendar-review.
 */
import { defineScript, documents, drafting, units } from "@permitzip/bim-script";

const brief = { documentId: "practice-consultant-brief", revision: "02", locator: "Date notes" };
const eventSource = { documentId: "practice-consultant-log", revision: "3", locator: "Receipt entry 7" };
const calendar = { source: { documentId: "practice-working-days", revision: "1", locator: "January" },
  from: "2027-01-01", through: "2027-01-31", nonworkingWeekdays: [6, 7] as const, holidays: ["2027-01-11"] };

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet", "drawing_item"] },
  parameters: { preview_sample_sheet: { type: "boolean", label: "Preview the synthetic consultant dates sheet", default: true } },
  run(ctx, values) {
    const report = documents.reviewAudienceDates({
      audience: "consultant",
      terms: [
        { id: "return", audience: "main team", label: "Internal owner deadline", terms: { agreementId: "MAIN", wording: "Owner return date." },
          source: { documentId: "practice-main-agreement", revision: "8", locator: "Section 17" }, rule: { kind: "fixed", date: "2027-02-26" } },
        { id: "return", audience: "consultant", label: "Consultant markups", terms: { agreementId: "CONSULT", wording: "Two business days after receipt." },
          source: brief, rule: { kind: "business-days", from: { kind: "event", eventId: "receipt" }, days: 2, calendar } },
        { id: "recap", audience: "consultant", label: "Recap note", terms: { agreementId: "CONSULT", wording: "Two calendar days after receipt." },
          source: brief, rule: { kind: "calendar-days", from: { kind: "event", eventId: "receipt" }, days: 2 } },
        { id: "kickoff", audience: "consultant", label: "Kickoff", terms: { agreementId: "CONSULT", wording: "Fixed coordination date." },
          source: brief, rule: { kind: "fixed", date: "2027-01-05" } },
        { id: "approval", audience: "consultant", label: "Approval", terms: { agreementId: "CONSULT", wording: "Date follows the approval record." },
          source: brief, rule: { kind: "event", eventId: "approval" } },
        { id: "walk", audience: "consultant", label: "Walkthrough", terms: { agreementId: "CONSULT", wording: "Estimated only." },
          source: brief, rule: { kind: "estimate", earliest: "2027-01-19", latest: "2027-01-22" } },
      ],
      events: [{ id: "receipt", audience: "consultant", date: "2027-01-08", source: eventSource }],
    });
    ctx.report("Consultant dates for review", report);
    if (!values.preview_sample_sheet) return;
    ctx.label("Preview the synthetic consultant dates sheet");
    ctx.note({ publicNote: "Add synthetic consultant dates to a review sheet. No dates are issued and no schedule is changed." });
    const sheet = documents.sheet(ctx, { number: "G-702", name: "Synthetic consultant dates", discipline: "general" });
    const lines = report.dates.map(({ label, outcome, source }) => {
      const date = "date" in outcome ? outcome.date : outcome.status === "estimated"
        ? `${outcome.earliest} to ${outcome.latest} (estimate)`
        : outcome.status === "pending-event" ? "pending event" : "outside calendar";
      return `${label}: ${date}  [${source.documentId} r${source.revision}]`;
    });
    drafting.note(ctx, { view: sheet, at: { x: units.mm(90), y: units.mm(100) }, width: units.mm(445), textHeight: units.mm(4),
      text: ["SYNTHETIC CONSULTANT DATES  /  REVIEW ONLY", ...lines].join("\n") });
  },
});
