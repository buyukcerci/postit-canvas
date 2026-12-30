import { useEffect } from "react";
import { hideToast, undo, useApp } from "../state/store";

const VISIBLE_MS = 7000;
/** Names of files can make a text long, and then it takes longer to read. */
const MS_PER_LETTER = 60;

export function Toast() {
  const toast = useApp((state) => state.toast);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(hideToast, Math.max(VISIBLE_MS, toast.text.length * MS_PER_LETTER));
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    // Always there, because screen readers announce only changes inside a known region.
    <div className="toast-place" role="status" aria-label="Last action">
      {toast && (
        <div className="toast">
          <span>{toast.text}</span>
          {toast.canUndo && (
            <button className="button" onClick={undo}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
