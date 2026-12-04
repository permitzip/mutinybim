import { reviewAudienceDates, type AudienceCalendarInput, type AudienceCalendarTerm, type BusinessCalendar } from "../src/construction/calendar-review";

const source = { documentId: "consultant-brief", revision: "r1", locator: "Page 1, date notes" };
const occurrenceSource = { documentId: "consultant-log", revision: "r7", locator: "Message 2" };
const calendar: BusinessCalendar = {
  source: { documentId: "working-calendar", revision: "r2", locator: "February–March" },
  from: "2027-02-01", through: "2027-03-31", nonworkingWeekdays: [6, 7], holidays: ["2027-03-08"],
};
const term = (id: string, rule: AudienceCalendarTerm["rule"]): AudienceCalendarTerm =>
  ({ id, audience: "consultant", label: id, terms: { agreementId: "CONSULT-15", wording: "Exact  wording." }, source, rule });

describe("audience calendar review", () => {
  it("counts from day zero through weekends and explicit holidays in both directions", () => {
    const from = { kind: "date", date: "2027-03-05" } as const;
    const report = reviewAudienceDates({ audience: "consultant", terms: [
      term("calendar", { kind: "calendar-days", from, days: 2 }),
      term("business", { kind: "business-days", from, days: 2, calendar }),
      term("backwards", { kind: "business-days", from: { kind: "date", date: "2027-03-10" }, days: -2, calendar }),
      term("zero", { kind: "business-days", from: { kind: "date", date: "2027-03-06" }, days: 0, calendar }),
      term("year", { kind: "calendar-days", from: { kind: "date", date: "2027-12-31" }, days: 1 }),
      term("leap", { kind: "calendar-days", from: { kind: "date", date: "2028-02-28" }, days: 1 }),
      term("local-weekend", { kind: "business-days", from, days: 1, calendar: { ...calendar, nonworkingWeekdays: [5, 6], holidays: [] } }),
    ] });
    expect(report.dates.map((item) => item.outcome)).toEqual([
      { status: "resolved", date: "2027-03-07" }, { status: "resolved", date: "2027-03-10" },
      { status: "resolved", date: "2027-03-05" }, { status: "resolved", date: "2027-03-06" },
      { status: "resolved", date: "2028-01-01" }, { status: "resolved", date: "2028-02-29" },
      { status: "resolved", date: "2027-03-07" },
    ]);
    expect(report.dates[1]).toMatchObject({ source, terms: { agreementId: "CONSULT-15", wording: "Exact  wording." },
      rule: { calendar } });
  });

  it("preserves estimates and pending events without treating a private event as received", () => {
    const eventRule = { kind: "event", eventId: "notice" } as const;
    const terms = [term("fixed", { kind: "fixed", date: "2027-03-01" }),
      term("estimate", { kind: "estimate", earliest: "2027-03-15", latest: "2027-03-19" }),
      term("event", eventRule), term("upstream", { kind: "calendar-days", from: eventRule, days: 2 })];
    const hidden = { id: "notice", audience: "owner", date: "2027-02-28", source: { ...source, documentId: "owner-only" } };
    const pending = reviewAudienceDates({ audience: "consultant", terms, events: [hidden] });
    expect(pending).toEqual(reviewAudienceDates({ audience: "consultant", terms }));
    expect(pending.dates.map(({ outcome }) => outcome)).toEqual([
      { status: "fixed", date: "2027-03-01" }, { status: "estimated", earliest: "2027-03-15", latest: "2027-03-19" },
      { status: "pending-event", eventId: "notice" }, { status: "pending-event", eventId: "notice" },
    ]);
    const received = reviewAudienceDates({ audience: "consultant", terms, events: [hidden,
      { id: "notice", audience: "consultant", date: "2027-03-04", source: occurrenceSource }] });
    expect(received.dates[2]).toMatchObject({ outcome: { status: "resolved", date: "2027-03-04" }, eventSource: occurrenceSource });
    expect(received.dates[3]).toMatchObject({ outcome: { status: "resolved", date: "2027-03-06" }, eventSource: occurrenceSource });
    expect(JSON.stringify(received)).not.toContain("owner-only");
  });

  it("builds each exact audience report by allow-list, not by masking or counting hidden rows", () => {
    const consultant = {
      ...term("due", { kind: "fixed", date: "2027-03-07" }),
      terms: { agreementId: "SUB-2", wording: "Operations dates only.", privateWording: "secret term metadata" },
      source: { ...source, hiddenNotes: "secret source metadata" },
    };
    const main = { ...term("due", { kind: "fixed", date: "2027-06-07" }),
      audience: "owner", label: "Private main deadline", terms: { agreementId: "MAIN-9", wording: "Main-term test." },
      source: { ...source, documentId: "private-main-source" } };
    const malformedHidden = { ...main, rule: { kind: "fixed", date: "not-a-date" } } as const;
    const terms = Object.freeze([Object.freeze(consultant), Object.freeze(main), malformedHidden]);
    const input: AudienceCalendarInput = { audience: "consultant", terms };
    const before = JSON.stringify(input);
    const report = reviewAudienceDates(input);
    expect(report).toEqual(reviewAudienceDates({ audience: "consultant", terms: [consultant] }));
    expect(report.dates).toEqual([{ id: "due", label: "due", terms: { agreementId: "SUB-2", wording: "Operations dates only." },
      source, rule: { kind: "fixed", date: "2027-03-07" }, outcome: { status: "fixed", date: "2027-03-07" } }]);
    expect(JSON.stringify(input)).toBe(before);
    expect(reviewAudienceDates({ audience: "*", terms })).toEqual({ audience: "*", dates: [] });
    expect(reviewAudienceDates({ audience: "owner", terms: [main, consultant] }).dates[0]).toMatchObject({
      terms: { agreementId: "MAIN-9" }, outcome: { status: "fixed", date: "2027-06-07" },
    });
  });

  it("refuses to infer holiday coverage, roll an anchor or normalize malformed dates", () => {
    const from = { kind: "date", date: "2027-03-31" } as const;
    const review = (rule: AudienceCalendarTerm["rule"]) => reviewAudienceDates({ audience: "consultant", terms: [term("one", rule)] }).dates[0]!.outcome;
    expect(review({ kind: "business-days", from, days: 1, calendar })).toEqual({ status: "outside-calendar" });
    expect(review({ kind: "business-days", from: { kind: "date", date: "2027-01-31" }, days: 1, calendar })).toEqual({ status: "outside-calendar" });
    expect(review({ kind: "calendar-days", from, days: 1 })).toEqual({ status: "resolved", date: "2027-04-01" });
    expect(() => review({ kind: "fixed", date: "2027-02-29" })).toThrow("real date");
    expect(() => review({ kind: "estimate", earliest: "2027-03-05", latest: "2027-03-01" })).toThrow("window ends before");
    expect(() => review({ kind: "calendar-days", from, days: 0.5 })).toThrow("whole day offset");
    expect(() => review({ kind: "business-days", from, days: 1, calendar: { ...calendar, holidays: ["2027-01-31"] } })).toThrow("outside this business calendar");
  });

  it("requires a choice between competing occurrences or duplicate visible terms", () => {
    const first = { id: "receipt", audience: "consultant", date: "2027-03-05", source };
    expect(() => reviewAudienceDates({ audience: "consultant", terms: [], events: [first, { ...first, date: "2027-03-06" }] })).toThrow("choose the source occurrence");
    const date = term("same", { kind: "fixed", date: "2027-03-02" });
    expect(() => reviewAudienceDates({ audience: "consultant", terms: [date, date] })).toThrow("its own ID");
  });
});
