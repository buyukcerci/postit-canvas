import { useEffect } from "react";
import { hideToast, undo, useApp } from "../state/store";

const VISIBLE_MS = 7000;

export function Toast() {
  const toast = useApp((state) => state.toast);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(hideToast, VISIBLE_MS);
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
