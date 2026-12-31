/** Whether something is written there. The text field of a note is in a shadow tree, see textField.ts. */
export function isField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, [contenteditable], [data-field]") !== null;
}

/** What has the keyboard, also when it is in a shadow tree. The page itself only knows the element around that. */
export function focusedElement(): Element | null {
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  return focused;
}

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
    if (!isField(event.target)) event.preventDefault();
  });
  for (const type of ["dragover", "drop"] as const) {
    window.addEventListener(type, (event) => {
      const target = event.target as Element | null;
      // Text can be dropped in a text field. Files are only for the canvas, see useFiles.ts.
      const isFile = event.dataTransfer?.types.includes("Files") ?? false;
      if (isFile && !target?.closest(".canvas")) event.dataTransfer!.dropEffect = "none";
      if (isFile || !isField(target)) event.preventDefault();
    });
  }
}
