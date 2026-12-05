// Copied into the isolated install and executed with that install's SDK.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const modelId = "package-smoke";
const client = new Client({ name: "package-smoke", version: "1.0.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [process.argv[2], "--model", modelId, "--read-only"],
  cwd: process.cwd(),
  stderr: "inherit",
});
const deadline = { timeout: 10_000 };
let step = "start the installed entrypoint";
try {
  await client.connect(transport, { timeout: 45_000 });
  step = "list the default tools";
  const { tools } = await client.listTools(undefined, deadline);
  const names = tools.map(({ name }) => name).sort();
  assert.ok(names.includes("bim_model_summary"), "The default pack must have the model summary tool.");
  assert.ok(names.length <= 10, "The local default must stay within the core tool budget.");
  step = "read the seeded model";
  const result = await client.callTool({ name: "bim_model_summary", arguments: { model_id: modelId } }, undefined, deadline);
  assert.equal(result.isError ?? false, false, "The installed server must actually answer a model read.");
  const content = result.content.find((item) => item.type === "text");
  assert.ok(content, "The MCP summary did not contain text.");
  const summary = JSON.parse(content.text);
  assert.equal(summary.modelId, modelId);
  assert.equal(summary.revision, 0);
  assert.equal(summary.elementCount, 1, "The synthetic model must have its starter level.");
  console.log(JSON.stringify({ server: client.getServerVersion(), tools: names, model: { id: modelId, revision: summary.revision, elements: summary.elementCount } }));
} catch (error) {
  process.stderr.write(`Package smoke could not ${step}. ${error.message}\n`);
  process.exitCode = 1;
} finally {
  await client.close();
}
