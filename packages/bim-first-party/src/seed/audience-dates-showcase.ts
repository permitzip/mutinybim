import { reviewAudienceDates, type Command } from "@permitzip/bim-kernel";

const consultantBrief = { documentId: "showcase-consultant-brief", revision: "02", locator: "Coordination dates" };
const reportedReceipt = { documentId: "showcase-consultant-log", revision: "03", locator: "Receipt entry 7" };

/** Project only the synthetic dates explicitly intended for this consultant. */
export function audienceDatesShowcaseCommands(): readonly Command[] {
  const report = reviewAudienceDates({
    audience: "consultant",
    terms: [
      {
        id: "review",
        audience: "main team",
        label: "Internal owner deadline",
        terms: { agreementId: "MAIN-ONLY", wording: "Owner contract return date." },
        source: { documentId: "showcase-private-main-terms", revision: "8", locator: "Owner dates" },
        rule: { kind: "fixed", date: "2027-02-26" },
      },
      {
        id: "review",
        audience: "consultant",
        label: "Consultant markups",
        terms: { agreementId: "CONSULT", wording: "Two business days after receipt." },
        source: consultantBrief,
        rule: {
          kind: "business-days",
          days: 2,
          from: { kind: "event", eventId: "receipt" },
          calendar: {
            source: { documentId: "showcase-working-days", revision: "01", locator: "January" },
            from: "2027-01-01",
            through: "2027-01-31",
            nonworkingWeekdays: [6, 7],
            holidays: ["2027-01-11"],
          },
        },
      },
      {
        id: "recap",
        audience: "consultant",
        label: "Recap note",
        terms: { agreementId: "CONSULT", wording: "Two calendar days after receipt." },
        source: consultantBrief,
        rule: { kind: "calendar-days", days: 2, from: { kind: "event", eventId: "receipt" } },
      },
      {
        id: "kickoff",
        audience: "consultant",
        label: "Kickoff",
        terms: { agreementId: "CONSULT", wording: "Fixed coordination date." },
        source: consultantBrief,
        rule: { kind: "fixed", date: "2027-01-05" },
      },
      {
        id: "approval",
        audience: "consultant",
        label: "Approval",
        terms: { agreementId: "CONSULT", wording: "On receipt of the approval record." },
        source: consultantBrief,
        rule: { kind: "event", eventId: "approval" },
      },
      {
        id: "walk",
        audience: "consultant",
        label: "Walkthrough",
        terms: { agreementId: "CONSULT", wording: "Estimated only." },
        source: consultantBrief,
        rule: { kind: "estimate", earliest: "2027-01-19", latest: "2027-01-22" },
      },
    ],
    events: [{ id: "receipt", audience: "consultant", date: "2027-01-08", source: reportedReceipt }],
  });
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  const sheetId = "sheet-g700-audience-dates";
  return [
    {
      type: "create_sheet",
      sheetId,
      number: "G-700",
      name: "CONSULTANT DATE REVIEW",
      discipline: "general",
      group: "Coordination",
      sortOrder: 700,
      titleBlock: "ansi_b_mutinybim",
    },
    { type: "add_drawing_item", itemId: "g700-frame", ownerId: sheetId, shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 248 }] },
    { type: "add_drawing_item", itemId: "g700-hdr-rule", ownerId: sheetId, shape: "line", points: [{ x: 20, y: 40 }, { x: 336, y: 40 }] },
    {
      type: "create_text_note",
      itemId: "note-g700-audience-dates",
      ownerId: sheetId,
      at: { x: 28, y: 25 },
      width: 300,
      textSize: 3.7,
      paragraphs: [
        paragraph("SYNTHETIC CONSULTANT DATES  /  REVIEW ONLY", true),
        paragraph("This preview includes only terms explicitly addressed to the receiving consultant (internal owner deadlines withheld)."),
        paragraph(""),
        ...report.dates.flatMap(({ label, terms, source, outcome }) => {
          const date =
            "date" in outcome
              ? outcome.date
              : outcome.status === "estimated"
                ? `${outcome.earliest} to ${outcome.latest} (estimate)`
                : outcome.status === "pending-event"
                  ? "pending event"
                  : "outside calendar";
          return [paragraph(`${label}: ${date}`, true), paragraph(`${terms.wording}  [${source.documentId} r${source.revision}]`)];
        }),
        paragraph(""),
        paragraph("The explicit sample working calendar excludes Sat/Sun and the 2027-01-11 holiday."),
        paragraph("An estimated window is not a deadline. This sheet is neither sent nor issued."),
      ],
    },
  ];
}
