// SPDX-License-Identifier: Apache-2.0
//
// Browser- and jsdom-safe provenance and approval summary exports from @permitzip/bim-agent
// (no Node-only local runner / esbuild imports).

export {
  formatAgentRunLine,
  formatChecksAndPreviews,
  formatReadSummary,
  howAiGotHereLines,
  type AgentScript,
  type ApplyVerification,
  type ApprovalTrail,
} from "./approval";
export {
  AGENT_RUN_META_KEY,
  agentRunFrom,
  agentRunOf,
  type AgentRun,
  type AgentRunCost,
  type AgentRunTokens,
} from "./provenance";
export {
  cleanForRecord,
  extractDeclaredReads,
  sha384Of,
  summarizeDeclaredReads,
} from "./run-record";
