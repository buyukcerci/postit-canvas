import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { useApp } from "../state/store";

/**
 * Stands around the text of a note, open or closed. A very long one is in a box as it was
 * typed, with a button to copy it. Around other texts nothing of this can be seen.
 */
export function LongText({ id, isLong, canTab, children }: { id: string; isLong: boolean; canTab: boolean; children: ReactNode }) {
  return (
    <div className={isLong ? "long-text" : "short-text"}>
      {isLong && <CopyButton id={id} canTab={canTab} />}
      {children}
    </div>
  );
}

/** Gives a text to the clipboard with the event of the browser, which needs no permission. */
function copyText(text: string): boolean {
  let isCopied = false;
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    // Otherwise the selected notes would be copied, or what is selected in a field.
    event.stopImmediatePropagation();
    event.clipboardData?.setData("text/plain", text);
    isCopied = true;
  };
  window.addEventListener("copy", onCopy, true);
  document.execCommand("copy");
  window.removeEventListener("copy", onCopy, true);
  return isCopied;
}

function CopyButton({ id, canTab }: { id: string; canTab: boolean }) {
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(setCopied, 1500, false);
    return () => clearTimeout(timer);
  }, [isCopied]);
  return (
    <button
      type="button"
      className="copy-button nodrag"
      title="Copy the whole text"
      tabIndex={canTab ? 0 : -1}
      // An open text keeps the keyboard and its selection.
      onMouseDown={(event) => event.preventDefault()}
      // For the canvas these would be clicks on the note, and Enter would open it.
      onClick={(event) => {
        event.stopPropagation();
        setCopied(copyText(useApp.getState().board.notes[id]?.body ?? ""));
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event: KeyboardEvent) => {
        if ((event.key === "Enter" || event.key === " ") && !event.ctrlKey && !event.metaKey) event.stopPropagation();
      }}
    >
      <span role="status">{isCopied ? "Copied" : "Copy"}</span>
    </button>
  );
}
