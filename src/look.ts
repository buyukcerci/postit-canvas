import { useSyncExternalStore } from "react";
import { useApp } from "./state/store";

export type Look = "light" | "dark";

/** Styles.css does the rest: every colour there has a light and a dark value. */
export function showLook(look: Look): void {
  document.documentElement.dataset.look = look;
}

/**
 * At the start the window tells the page which look is right: the one chosen
 * earlier or that of the system. A choice in this run comes before that.
 */
export function useLook(): Look {
  const chosen = useApp((state) => state.look);
  const isDark = useSyncExternalStore(subscribe, () => darkQuery().matches);
  return chosen ?? (isDark ? "dark" : "light");
}

const darkQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

function subscribe(onChange: () => void): () => void {
  const query = darkQuery();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
