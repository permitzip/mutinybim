/**
 * @jest-environment jsdom
 *
 * Approve, Decline and Dismiss sit inside `data-mutiny-approval` on the
 * approval pages, so computer use refuses a click on them (#3449).
 */
import { approvalPage, approvalsPage } from "../src/pages";
import type { PendingApproval } from "../src/assistant-approvals";
import type { WebConfig } from "../src/config";
import type { UserRow } from "../src/db";

const MARKED = "[data-mutiny-approval]";
const config = { port: 0, host: "127.0.0.1", origin: "http://127.0.0.1", dataDir: "", modelLimit: 3, signupOpen: true, providers: [], quote: null, secure: false } as unknown as WebConfig;
const user = { id: "u1", email: "sam@example.com", display_name: "Sam Example", password_hash: "x", color_scheme: "system" } as unknown as UserRow;
const waiting: PendingApproval = {
  id: "approval-1", userId: "u1", clientName: "Example assistant", modelId: "m1", modelName: "Example model",
  summary: "Repaint the lobby", details: ["Changes 1 wall."], createdAt: 0, kind: "edit", key: "k", state: "waiting", outcome: null, landing: null,
};

/** Every form that posts to an approval, and every decision button, with whether it sits inside the marker. */
function decisions(root: ParentNode) {
  const forms = [...root.querySelectorAll<HTMLFormElement>('form[action^="/approvals/"]')];
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('button[name="decision"]')];
  return [...forms, ...buttons].map((el) => ({ what: el.outerHTML.slice(0, 80), marked: el.closest(MARKED) !== null }));
}

test.each([
  ["one request", () => approvalPage(config, user, waiting)],
  ["the list", () => approvalsPage(config, user, [waiting])],
])("Approve and Decline on %s are inside the marker", (_name, page) => {
  const doc = new DOMParser().parseFromString(page(), "text/html");
  const found = decisions(doc);
  expect(found.length).toBeGreaterThan(0);
  expect(found.filter((d) => !d.marked)).toEqual([]);
  expect(doc.querySelector(`form ${MARKED}, form${MARKED}`)?.getAttribute("data-mutiny-approval")).toBe("assistant-approval");
});
