// A migrated project may keep its active drawings on an unmerged branch.
// Accept only identifiers, never an arbitrary redirect destination.
export function openingSheet(id: string, entries = process.env.MUTINYBIM_WEB_OPENING_SHEET ?? "") {
  const entry = entries.split(",").find(row => row.startsWith(id + ":"));
  if (!entry) return null;
  const [model, branch, sheet, ...extra] = entry.split(":");
  if (model !== id || extra.length || !branch || !sheet || !/^[a-zA-Z0-9_-]{1,64}$/.test(branch) || !/^[a-zA-Z0-9._-]{1,64}$/.test(sheet)) return null;
  return { branch, sheet };
}

export function openHref(id: string, entries?: string) {
  const target = openingSheet(id, entries);
  if (target?.sheet === "ifc") return `/m/${id}?view=3d`;
  if (!target || target.sheet === "level") return `/m/${id}?view=plan`;
  const copy = target.branch === "main" ? "" : `branch=${target.branch}&`;
  return `/m/${id}?${copy}view=sheet&sheet=${target.sheet}`;
}
