/**
 * The window is an app, not a browser: a reload would throw away the undo
 * history, and a file or link dropped on the page would replace the app.
 */
export function keepBrowserOut(): void {
  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    const isBrowserKey =
      key === "f5" || key === "f3" || key === "f7" || (command && ["r", "p", "g", "j", "u", "s"].includes(key));
    if (isBrowserKey) event.preventDefault();
  }, { capture: true });
  window.addEventListener("contextmenu", (event) => {
    const target = event.target as Element | null;
    if (!target?.closest("input, textarea")) event.preventDefault();
  });
  for (const type of ["dragover", "drop"] as const) {
    window.addEventListener(type, (event) => {
      const target = event.target as Element | null;
      if (!target?.closest("input, textarea")) event.preventDefault();
    });
  }
}
