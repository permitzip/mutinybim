// Idempotently ensure PR governance labels exist on the repository.
// Works inside actions/github-script via ensureLabels({ github, owner, repo, config })
// or standalone via `GITHUB_TOKEN=... node .github/scripts/ensure-labels.cjs`.
"use strict";

const { loadGovernanceConfig } = require("./pr-governance.cjs");

async function ensureLabels({ github, owner, repo, config = loadGovernanceConfig() }) {
  const existing = await github.paginate(github.rest.issues.listLabelsForRepo, {
    owner,
    repo,
    per_page: 100,
  });
  const byName = new Map(existing.map((l) => [l.name.toLowerCase(), l]));
  const summary = { created: [], updated: [], unchanged: [] };

  for (const [name, spec] of Object.entries(config.labels || {})) {
    const current = byName.get(name.toLowerCase());
    if (!current) {
      await github.rest.issues.createLabel({
        owner,
        repo,
        name,
        color: spec.color,
        description: spec.description,
      });
      summary.created.push(name);
      continue;
    }
    const colorSame = String(current.color || "").toLowerCase() === String(spec.color || "").toLowerCase();
    const descSame = String(current.description || "") === String(spec.description || "");
    if (colorSame && descSame) {
      summary.unchanged.push(name);
      continue;
    }
    await github.rest.issues.updateLabel({
      owner,
      repo,
      name: current.name,
      new_name: name,
      color: spec.color,
      description: spec.description,
    });
    summary.updated.push(name);
  }

  return summary;
}

async function runCli() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.error("Set GITHUB_TOKEN to sync repository labels.");
    process.exit(1);
  }
  const slug = process.env.GITHUB_REPOSITORY || "permitzip/mutinybim";
  const [owner, repo] = slug.split("/");
  const config = loadGovernanceConfig();
  const base = `https://api.github.com/repos/${owner}/${repo}/labels`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "mutinybim-ensure-labels",
  };

  const listRes = await fetch(`${base}?per_page=100`, { headers });
  if (!listRes.ok) {
    throw new Error(`Failed to list labels: ${listRes.status} ${await listRes.text()}`);
  }
  const existing = await listRes.json();
  const byName = new Map(existing.map((l) => [l.name.toLowerCase(), l]));

  for (const [name, spec] of Object.entries(config.labels || {})) {
    const current = byName.get(name.toLowerCase());
    if (!current) {
      const res = await fetch(base, {
        method: "POST",
        headers,
        body: JSON.stringify({ name, color: spec.color, description: spec.description }),
      });
      if (!res.ok) throw new Error(`Create label ${name}: ${res.status} ${await res.text()}`);
      console.log(`created: ${name}`);
    } else if (
      String(current.color || "").toLowerCase() !== String(spec.color || "").toLowerCase() ||
      String(current.description || "") !== String(spec.description || "")
    ) {
      const res = await fetch(`${base}/${encodeURIComponent(current.name)}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ new_name: name, color: spec.color, description: spec.description }),
      });
      if (!res.ok) throw new Error(`Update label ${name}: ${res.status} ${await res.text()}`);
      console.log(`updated: ${name}`);
    } else {
      console.log(`unchanged: ${name}`);
    }
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { ensureLabels };
