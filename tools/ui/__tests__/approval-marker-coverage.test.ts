// SPDX-License-Identifier: Apache-2.0
//
// Every approval control in the editor and the web client carries the marker
// the click guard reads (`data-mutiny-approval`, see click-reachability.ts),
// so computer use refuses a click on it (#3449). This reads the source; it
// renders nothing.
//
// Three checks:
// 1. Every file that reaches an approval action is listed below, with the
//    marker values it must carry, or with why its decision is drawn elsewhere.
// 2. In each listed file, every control matching its `controls` pattern sits
//    inside a marked element: lexically, or because every place its component
//    is drawn is marked. A confirmation (`ConfirmAction`) or a choice list
//    (`SelectContent`) is drawn in a portal, so it needs its own mark.
// 3. The checker itself finds an unmarked control in small samples.
//
// A new approval control fails check 1 until it is listed, and a marker taken
// off fails check 2.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { DEFAULT_APPROVAL_MARKER_ATTRS } from "../click-reachability";

const ROOT = path.resolve(__dirname, "../../..");
const SCANNED = ["packages/bim-editor/src", "apps/mutinybim-web/src", "apps/mutinybim-web/client"];
const MARKER_ATTRS: readonly string[] = DEFAULT_APPROVAL_MARKER_ATTRS;

/** Source that reaches an approval: deciding, signing, merging, applying a proposal, or changing who approves. */
const APPROVAL_ACTIONS: readonly RegExp[] = [
  /\b(decideRequestFrom|acceptResponsibilityFrom|decideMergePartFrom|decideOverrideOfferFrom|setChangeOrderStatusFrom|secureLatestEntryFrom)\b/,
  /\b(lineage_review|lineage_accept_back|review_submittal)\b/,
  /\bapprovals\.answer\(/,
  /<AssuranceButton\b/,
  /\bonApplyKept\b/,
  /action=\{`\/approvals\//,
  /\bBranchApprovals\b/,
  /\brequestApply\b/,
  /\bport\.land\b/,
  /\brun\('merge'\)/,
  /\bverifyRule\(/,
  /\bdecide_override\b/,
  /act\([^)]*'(approve|decline|return)'/,
];

interface Marked {
  /** Every marker value the file must carry, and no other. */
  readonly kinds: readonly string[];
  /** Matches the handler or form action of each approval control in the file. */
  readonly controls: RegExp;
}
interface Elsewhere {
  /** Why the file reaches an approval action but draws no control for it. */
  readonly elsewhere: string;
}

const E = "packages/bim-editor/src/editor/";
const W = "apps/mutinybim-web/";

/** The inventory. Listed in the pull request body too. */
const APPROVAL_FILES: Record<string, Marked | Elsewhere> = {
  [`${E}branches/BranchApprovalDialog.tsx`]: { kinds: ["branch-approvals"], controls: /\bupdate(Policy)?\(|\bsubmit\(/ },
  [`${E}pull-requests/PullRequestRules.tsx`]: { kinds: ["branch-protection"], controls: /\bsave\(|\bchange\(/ },
  [`${E}pull-requests/PullRequestDetail.tsx`]: { kinds: ["pull-request-review", "pull-request-merge"], controls: /\bsetNote\(|\bdecide\(|^\{?merge\}?$/ },
  [`${E}proposals/AgentProposalQueue.tsx`]: { kinds: ["agent-proposal"], controls: /act\(active\.id, '(approve|decline|rebase|return)'|\bset(Notes|ReturningId)\(/ },
  [`${E}proposals/ProposalChangeReview.tsx`]: { kinds: ["agent-proposal"], controls: /\bset(Kept|Note)\(|\bonApplyKept\(|\bcheck\(\)/ },
  [`${E}checklist/MergesWaiting.tsx`]: { kinds: ["merge-approval", "responsibility"], controls: /\bonDecide\(|take\.onTake|decideRequestFrom|acceptResponsibilityFrom/ },
  [`${E}merge/ProposeMergeDialog.tsx`]: { kinds: ["merge-approval", "responsibility"], controls: /\bdecideLocal\(|\bmerge\(proposal\)|\bpropose\(|\btake\(/ },
  [`${E}branches/MergeIntoBranchDialog.tsx`]: { kinds: ["branch-merge"], controls: /\brun\('(merge|preview)'\)/ },
  [`${E}responsibilities/ResponsibilitiesDialog.tsx`]: { kinds: ["responsibility"], controls: /\b(onAccept|onAcceptSecured|onDecide|onRemove|onNameFromFirm|onChange|setKind)\b/ },
  [`${E}change-orders/AnswerChangeOrderDialog.tsx`]: { kinds: ["change-order-answer"], controls: /\bconfirm\(/ },
  [`${E}meet/Asks.tsx`]: { kinds: ["meet-approval"], controls: /\banswer\(item\.id/ },
  [`${E}code-change/OverrideDialog.tsx`]: { kinds: ["sign-off"], controls: /\bsave\(\)|setStep\(\{ step: 'confirm' \}\)/ },
  [`${E}code-change/CodeChangeBanner.tsx`]: { kinds: ["sign-off"], controls: /\bon(Recheck|Override|NewApproval)\(b\)/ },
  [`${E}checklist/ProvenanceOverrideDialog.tsx`]: { kinds: ["provenance-override"], controls: /\bhandle(SupersedeAndApply|ConfirmKeepBasis|TurnOffStrict)\b/ },
  [`${E}hub/ChangeOrdersHubSection.tsx`]: { kinds: ["change-order-answer"], controls: /\b(transition|saveDecision|setActingRole)\(/ },
  [`${E}checklist/ChecklistNeeds.tsx`]: { kinds: ["requirement-verify"], controls: /\bverify\(\)/ },
  [`${E}copies/CopiesDialog.tsx`]: { kinds: ["copy-accept-back", "copy-review", "copy-access"], controls: /\b(accept|record)\(delta\.value\)|\bset(Outcome|Reason|Picked|Capability|Who)\b|port\.(name|remove)\(/ },
  [`${E}submittals/SubmittalsPanel.tsx`]: { kinds: ["submittal-review"], controls: /\breview_submittal\b/ },
  [`${E}hub/ProjectHubSurface.tsx`]: { kinds: ["submittal-review"], controls: /\b(handleDropSubmittalLane|setDraggingSubId)\(/ },
  [`${E}signing/AssuranceButton.tsx`]: { kinds: ["sign-off"], controls: /\bstart\b|\bcheck\(\)/ },
  [`${W}client/ApprovalNotices.tsx`]: { kinds: ["approval-notices"], controls: /\banswer\(item, / },
  [`${W}client/Decision.tsx`]: { kinds: ["review-decision"], controls: /\bdraft\?\.choose\(/ },
  [`${W}src/ui.tsx`]: { kinds: ["assistant-approval"], controls: /^\{?w\.href\}?$/ },
  [`${W}src/pages.tsx`]: { kinds: ["assistant-approval"], controls: /^\{?`\/approvals\// },
  [`${W}src/approval-plan-view.tsx`]: { kinds: ["assistant-approval"], controls: /^\{?`\/approvals\// },

  [`${E}change-orders/ChangeOrderForYou.tsx`]: { elsewhere: "Answers go through AnswerChangeOrderDialog, which is marked." },
  [`${E}change-orders/ChangeOrdersDialog.tsx`]: { elsewhere: "Sends its own change orders; answers go through AnswerChangeOrderDialog, which is marked." },
  [`${E}change-orders/NewChangeOrderDialog.tsx`]: { elsewhere: "Opens and sends a change order; it decides nothing." },
  [`${E}pull-requests/PullRequestDesk.tsx`]: { elsewhere: "Lands a pull request after the marked confirmation in PullRequestDetail." },
  [`${E}BuildingModelSurface.tsx`]: { elsewhere: "Wires the merge and proposal handlers into the marked dialogs and panels; draws no decision itself." },
};

/** The click guard reads these values as "not an approval", so a marker must never use one. */
const NOT_A_MARK = new Set(["", "false", "0", "no", "off", "none"]);

function scannedFiles(): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(child);
      } else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) out.push(child);
    }
  };
  for (const dir of SCANNED) walk(dir);
  return out.sort();
}

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

function tagOf(node: Opening): string {
  return node.tagName.getText();
}

function literalValue(attribute: ts.JsxAttribute): string {
  const init = attribute.initializer;
  if (init && ts.isStringLiteral(init)) return init.text;
  if (init && ts.isJsxExpression(init) && init.expression && ts.isStringLiteralLike(init.expression)) return init.expression.text;
  return "?";
}

/** The values an element itself marks: the marker attribute, or ConfirmAction's `approval`. */
function markedKinds(node: Opening): string[] {
  const kinds: string[] = [];
  for (const p of node.attributes.properties) {
    if (!ts.isJsxAttribute(p)) continue;
    const name = p.name.getText();
    if (MARKER_ATTRS.includes(name)) kinds.push(literalValue(p));
    if (name === "approval" && tagOf(node) === "ConfirmAction") kinds.push(literalValue(p));
  }
  return kinds;
}

/** AssuranceButton marks itself, so drawing one needs no mark around it. */
function isMarked(node: Opening): boolean {
  return markedKinds(node).length > 0 || tagOf(node) === "AssuranceButton";
}

function openingOf(node: ts.Node): Opening | null {
  if (ts.isJsxElement(node)) return node.openingElement;
  if (ts.isJsxSelfClosingElement(node)) return node;
  return null;
}

/** The component a node is drawn by: the nearest capitalised function or const. */
function componentOf(node: ts.Node): string | null {
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name && /^[A-Z]/.test(at.name.text)) return at.name.text;
    if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name) && /^[A-Z]/.test(at.parent.name.text)) return at.parent.name.text;
  }
  return null;
}

interface MarkerReport {
  /** Every value marked anywhere in the file. */
  readonly kinds: readonly string[];
  /** Approval controls found by the pattern. */
  readonly controls: number;
  /** Controls with no marked element around them, as "line: tag". */
  readonly unmarked: readonly string[];
}

/** Checks one file's source: each control matching `controls` must be inside a marked element. */
function checkMarkers(fileName: string, text: string, controls: RegExp): MarkerReport {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const openings: Opening[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) openings.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);

  const kinds = openings.flatMap(markedKinds);
  const usages = new Map<string, Opening[]>();
  for (const o of openings) usages.set(tagOf(o), [...(usages.get(tagOf(o)) ?? []), o]);

  const coveredComponents = new Map<string, boolean>();
  const covered = (node: Opening): boolean => {
    if (isMarked(node)) return true;
    // A portal is outside its JSX ancestors in the DOM.
    if (tagOf(node) === "ConfirmAction" || tagOf(node) === "SelectContent") return false;
    // An opening element's own parent is its element: start above it.
    for (let at: ts.Node | undefined = ts.isJsxOpeningElement(node) ? node.parent.parent : node.parent; at; at = at.parent) {
      const opening = openingOf(at);
      if (opening && isMarked(opening)) return true;
    }
    const component = componentOf(node);
    if (!component) return false;
    if (!coveredComponents.has(component)) {
      coveredComponents.set(component, false);
      const drawn = usages.get(component) ?? [];
      coveredComponents.set(component, drawn.length > 0 && drawn.every(covered));
    }
    return coveredComponents.get(component) === true;
  };

  const reachesDecision = (o: Opening) => o.attributes.properties.some((p) => ts.isJsxAttribute(p)
    && /^(on[A-Z]\w*|action|formAction)$/.test(p.name.getText())
    && !!p.initializer && controls.test(p.initializer.getText()));
  const found = openings.filter((o) => {
    if (reachesDecision(o)) return true;
    if (tagOf(o) !== "SelectContent") return false;
    const parent = openingOf(o.parent.parent);
    return !!parent && tagOf(parent) === "Select" && reachesDecision(parent);
  });
  const unmarked = found.filter((o) => !covered(o)).map((o) => `${source.getLineAndCharacterOfPosition(o.getStart()).line + 1}: <${tagOf(o)}>`);
  return { kinds: [...new Set(kinds)].sort(), controls: found.length, unmarked };
}

const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("approval control markers", () => {
  const files = scannedFiles();

  it("lists every file that reaches an approval action", () => {
    const reaching = files.filter((f) => APPROVAL_ACTIONS.some((re) => re.test(read(f))));
    expect(reaching.filter((f) => !(f in APPROVAL_FILES))).toEqual([]);
    expect(Object.keys(APPROVAL_FILES).filter((f) => !files.includes(f))).toEqual([]);
  });

  for (const [file, entry] of Object.entries(APPROVAL_FILES)) {
    if ("elsewhere" in entry) continue;
    it(`marks every approval control in ${file}`, () => {
      const report = checkMarkers(file, read(file), entry.controls);
      expect(report.controls).toBeGreaterThan(0);
      expect(report.unmarked).toEqual([]);
      expect(report.kinds).toEqual([...entry.kinds].sort());
    });
  }

  it("never uses a value the click guard reads as unmarked", () => {
    for (const entry of Object.values(APPROVAL_FILES)) {
      if ("kinds" in entry) for (const kind of entry.kinds) expect(NOT_A_MARK.has(kind.trim().toLowerCase())).toBe(false);
    }
  });
});

describe("the marker checker", () => {
  const approve = /\bapprove\(/;

  it("finds an approval control with no marker around it", () => {
    const report = checkMarkers("sample.tsx", `
      export function Card() {
        return <div><Button onClick={() => approve()}>Approve</Button></div>
      }`, approve);
    expect(report).toEqual({ kinds: [], controls: 1, unmarked: ["3: <Button>"] });
  });

  it("accepts a marked parent, a marked ConfirmAction and a component drawn only inside a mark", () => {
    const report = checkMarkers("sample.tsx", `
      function Row() { return <Button onClick={() => approve()}>Approve</Button> }
      export function Card() {
        return <section>
          <div data-mutiny-approval="merge-approval"><Row /></div>
          <ConfirmAction approval="pull-request-merge" onConfirm={() => approve()}><Button>Merge</Button></ConfirmAction>
        </section>
      }`, approve);
    expect(report).toEqual({ kinds: ["merge-approval", "pull-request-merge"], controls: 2, unmarked: [] });
  });

  it("requires portalled confirmations and approval choices to carry their own marks", () => {
    const report = checkMarkers("sample.tsx", `
      <div data-mutiny-approval="responsibility">
        <ConfirmAction onConfirm={() => approve()} />
        <Select onValueChange={() => approve()}><SelectContent><SelectItem /></SelectContent></Select>
      </div>`, approve);
    expect(report.unmarked).toEqual(["3: <ConfirmAction>", "4: <SelectContent>"]);
  });

  it("refuses a component drawn once inside a mark and once outside", () => {
    const report = checkMarkers("sample.tsx", `
      function Row() { return <Button onClick={() => approve()}>Approve</Button> }
      export function Card() {
        return <section><div data-mutiny-approval="merge-approval"><Row /></div><Row /></section>
      }`, approve);
    expect(report.unmarked).toEqual(["2: <Button>"]);
  });
});
