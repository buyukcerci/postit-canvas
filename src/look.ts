import { useSyncExternalStore } from "react";
import { useApp } from "./state/store";

export type Look = "light" | "dark";

/** Styles.css does the rest: every colour there has a light and a dark value. */
export function showLook(look: Look | null): void {
  if (look) document.documentElement.dataset.look = look;
  else delete document.documentElement.dataset.look;
}

/** The look that is shown: the one the user has chosen or else that of the system. */
export function useLook(): Look {
  const chosen = useApp((state) => state.settings.look);
  const isDark = useSyncExternalStore(subscribe, () => darkQuery().matches);
  return chosen ?? (isDark ? "dark" : "light");
}

const darkQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

function subscribe(onChange: () => void): () => void {
  const query = darkQuery();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
