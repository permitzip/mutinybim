// SPDX-License-Identifier: Apache-2.0
// Installed locations shared by browser discovery and the unpinned browser policy.
const DEFAULT_CHROMIUM_PATHS_DARWIN: readonly string[] = Object.freeze([
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
]);

const DEFAULT_CHROMIUM_PATHS_LINUX: readonly string[] = Object.freeze([
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "/usr/local/bin/chromium",
]);

const DEFAULT_CHROMIUM_PATHS_WIN32: readonly string[] = Object.freeze([
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
]);

export function systemChromiumPaths(platform: NodeJS.Platform): readonly string[] {
  if (platform === "darwin") return DEFAULT_CHROMIUM_PATHS_DARWIN;
  return platform === "win32" ? DEFAULT_CHROMIUM_PATHS_WIN32 : DEFAULT_CHROMIUM_PATHS_LINUX;
}
