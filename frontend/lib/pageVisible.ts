/** True when the tab is visible (or SSR). Use to skip background polls. */
export function pageVisible() {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}
