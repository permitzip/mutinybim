"use strict";

const mod = require("../issue-claim-commands.cjs");
const { parseIssueClaimCommand } = mod.parseIssueClaimCommand ? mod : mod.default;

describe("parseIssueClaimCommand", () => {
  it.each([
    ["/claim", "claim"],
    ["/take", "claim"],
    ["take", "claim"],
    ["TAKE", "claim"],
    ["/unclaim", "release"],
    ["/release", "release"],
    ["/claim testing this claim thing", "claim"],
    ["/claim I'll take this", "claim"],
    ["happy to /take this", "claim"],
    ["I can do it /claim", "claim"],
    ["Please /unclaim for now", "release"],
    ["dropping this /release thanks", "release"],
  ])("parses %j as %s", (body, kind) => {
    expect(parseIssueClaimCommand(body)).toEqual({ kind });
  });

  it.each([
    [""],
    ["take a look at this"],
    ["I'll take this on"],
    ["foo/claims"],
    ["see https://example.com/claim"],
    ["path/to/release/notes"],
    ["claim without a slash"],
    ["unclaim without a slash"],
  ])("ignores non-command prose %j", (body) => {
    expect(parseIssueClaimCommand(body)).toEqual({ kind: null });
  });

  it("ignores commands inside inline code spans", () => {
    expect(parseIssueClaimCommand("use `/claim` in a comment")).toEqual({ kind: null });
    expect(parseIssueClaimCommand("try `/unclaim` later")).toEqual({ kind: null });
  });

  it("ignores commands inside fenced code blocks", () => {
    expect(
      parseIssueClaimCommand(["```", "/claim", "```"].join("\n")),
    ).toEqual({ kind: null });
    expect(
      parseIssueClaimCommand(["before", "```js", "const x = '/take'", "```", "after"].join("\n")),
    ).toEqual({ kind: null });
  });

  it("ignores commands on quoted reply lines", () => {
    expect(parseIssueClaimCommand("> someone said /claim")).toEqual({ kind: null });
    expect(parseIssueClaimCommand(">> nested /take")).toEqual({ kind: null });
    expect(
      parseIssueClaimCommand(["> quoted /claim", "", "/claim for real"].join("\n")),
    ).toEqual({ kind: "claim" });
  });

  it("asks for clarity when both claim and release appear", () => {
    expect(parseIssueClaimCommand("/claim then /unclaim")).toEqual({ kind: "ambiguous" });
    expect(parseIssueClaimCommand("I'll /take it — wait /release")).toEqual({
      kind: "ambiguous",
    });
  });

  it("still sees a real command outside ignored regions", () => {
    expect(
      parseIssueClaimCommand(["`/claim` is the command", "", "/claim I'll do it"].join("\n")),
    ).toEqual({ kind: "claim" });
  });
});
