// SPDX-License-Identifier: Apache-2.0
/** My models: Find, the reader's own dates, pictures still being drawn, and the New model sheet. */

/** A missing picture is drawn when it is asked for. A long list is drawn one model at a time, so keep asking for about five minutes. */
export const PICTURE_RETRY_MS: readonly number[] = [5_000, 5_000, 10_000, 15_000, 30_000, 30_000, 60_000, 60_000, 60_000];

function watchPicture(img: HTMLImageElement): void {
  const words = img.parentElement?.querySelector<HTMLElement>("[data-no-picture]");
  let tries = 0;
  const missing = (): void => {
    img.hidden = true;
    if (words) words.hidden = false;
    const wait = PICTURE_RETRY_MS[tries++];
    // A hidden lazy picture never loads, so ask with a separate one until there is something to show.
    if (wait !== undefined) setTimeout(() => {
      const again = new Image();
      again.onload = () => {
        img.hidden = false;
        img.src = again.src;
      };
      again.onerror = missing;
      again.src = `${img.getAttribute("src")?.split("?")[0] ?? ""}?try=${tries}`;
    }, wait);
  };
  img.addEventListener("load", () => {
    img.hidden = false;
    if (words) words.hidden = true;
  });
  img.addEventListener("error", missing);
  // It may have failed before this script ran.
  if (img.complete && img.naturalWidth === 0 && img.currentSrc) missing();
}

/** The date as the reader's own calendar has it. */
export function dayWords(iso: string, relative: boolean, now = new Date()): string {
  const date = new Date(iso);
  if (relative) {
    const midnight = (d: Date, back = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
    if (midnight(date) === midnight(now)) return "Today";
    if (midnight(date) === midnight(now, 1)) return "Yesterday";
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

function mountFind(root: ParentNode): void {
  const box = root.querySelector<HTMLElement>("[data-find-box]");
  const input = box?.querySelector("input");
  const none = root.querySelector<HTMLElement>("[data-find-none]");
  if (!box || !input || !none) return;
  box.hidden = false;
  const find = (): void => {
    const wanted = input.value.trim().toLocaleLowerCase();
    let found = 0;
    for (const section of root.querySelectorAll<HTMLElement>("[data-find-section]")) {
      let here = 0;
      for (const item of section.querySelectorAll<HTMLElement>("[data-find]")) {
        item.hidden = !(item.dataset.find ?? "").toLocaleLowerCase().includes(wanted);
        if (!item.hidden) here += 1;
      }
      section.hidden = wanted !== "" && here === 0;
      found += here;
    }
    none.hidden = wanted === "" || found > 0;
    none.textContent = none.hidden ? "" : `No model, template or owner matches “${input.value.trim()}”.`;
  };
  input.addEventListener("input", find);
  // A new sheet has no name to find yet, so opening one shows the whole list again.
  const showAll = (hash: string): void => {
    if (!input.value || !/^#new-(model|template)$/.test(hash)) return;
    input.value = "";
    find();
    document.querySelector(hash)?.scrollIntoView();
  };
  window.addEventListener("hashchange", () => showAll(location.hash));
  // The sheet may be open already, and then its link changes no address.
  root.addEventListener("click", (event) => {
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href*="#new-"]');
    if (link) showAll(link.hash);
  }, { capture: true });
  // The browser can bring back what was typed when the person comes back to the page.
  if (input.value) find();
}

function mountNewModel(root: ParentNode): void {
  const sheet = root.querySelector<HTMLElement>("#new-model");
  const showStart = (): void => {
    const chosen = sheet?.querySelector<HTMLInputElement>('input[name="start"]:checked')?.value ?? "";
    for (const part of sheet?.querySelectorAll<HTMLElement>("[data-start-for]") ?? []) part.hidden = part.dataset.startFor !== chosen;
  };
  sheet?.addEventListener("change", showStart);
  showStart();
  const focusName = (): void => {
    if (/^#new-(model|template)$/.test(location.hash)) document.querySelector<HTMLInputElement>(`${location.hash} input[name="name"]`)?.focus();
  };
  window.addEventListener("hashchange", focusName);
  focusName();
  for (const link of root.querySelectorAll<HTMLAnchorElement>("a[data-start]")) {
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      const choice = [...(sheet?.querySelectorAll<HTMLInputElement>('input[name="start"]') ?? [])].find(({ value }) => value === link.dataset.start);
      if (!choice) return;
      event.preventDefault();
      choice.checked = true;
      showStart();
      if (location.hash === "#new-model") {
        sheet?.scrollIntoView();
        focusName();
      } else location.hash = "new-model";
    });
  }
}

/** Exported for tests; the page calls it once on load. */
export function mountMyModels(root: ParentNode): void {
  for (const time of root.querySelectorAll<HTMLTimeElement>("time[data-day]")) {
    time.textContent = dayWords(time.dateTime, time.dataset.day === "relative");
    time.title = new Date(time.dateTime).toLocaleString();
  }
  root.querySelectorAll<HTMLImageElement>("img[data-model-picture]").forEach(watchPicture);
  mountFind(root);
  mountNewModel(root);
  // A fragment link alone leaves the old source and "Everything in it" selected.
  root.querySelector("#new-template form")?.addEventListener("reset", () => { location.hash = "templates"; });
}

if (typeof document !== "undefined" && document.querySelector("#models")) mountMyModels(document);
