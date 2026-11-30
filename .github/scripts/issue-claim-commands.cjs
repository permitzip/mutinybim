// Parse /claim, /take, /unclaim and /release from an issue comment body.
// Used by .github/workflows/issue-claim.yml. Keep this free of network I/O.
"use strict";

/**
 * Blank out regions that must not trigger a command: fenced code blocks,
 * inline code spans, and Markdown quoted-reply lines.
 * @param {string} text
 * @returns {string}
 */
function stripIgnoredRegions(text) {
  let s = String(text);
  // Fenced code blocks (``` … ```), including a language tag on the opener.
  s = s.replace(/```[\s\S]*?```/g, (m) => " ".repeat(m.length));
  // Inline code spans (single backticks, no newlines).
  s = s.replace(/`[^`\n]+`/g, (m) => " ".repeat(m.length));
  // Quoted reply lines ("> …"), including nested ">> …".
  s = s.replace(/^[ \t]*>[^\n]*$/gm, (m) => " ".repeat(m.length));
  return s;
}

/**
 * Standalone slash-command token: not part of a path/URL like "foo/claims".
 * Word-ish characters may not touch either side of "/command".
 */
const SLASH_CLAIM = /(?<![A-Za-z0-9_])\/(?:claim|take)(?![A-Za-z0-9_-])/i;
const SLASH_RELEASE = /(?<![A-Za-z0-9_])\/(?:unclaim|release)(?![A-Za-z0-9_-])/i;

/**
 * @param {string | null | undefined} rawBody
 * @returns {{ kind: "claim" | "release" | "ambiguous" | null }}
 */
function parseIssueClaimCommand(rawBody) {
  const body = String(rawBody || "").trim();
  if (!body) return { kind: null };

  // Bare "take" is too common in prose ("take a look"); only the whole comment.
  if (/^take$/i.test(body)) {
    return { kind: "claim" };
  }

  const visible = stripIgnoredRegions(body);
  const hasClaim = SLASH_CLAIM.test(visible);
  const hasRelease = SLASH_RELEASE.test(visible);

  if (hasClaim && hasRelease) return { kind: "ambiguous" };
  if (hasClaim) return { kind: "claim" };
  if (hasRelease) return { kind: "release" };
  return { kind: null };
}

module.exports = {
  parseIssueClaimCommand,
  stripIgnoredRegions,
};
