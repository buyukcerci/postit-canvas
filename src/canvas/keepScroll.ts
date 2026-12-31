const scrolled = new Map<string, number>();

/** Scrolls the text of a note to where it was, also when it is opened or closed. To be called with the element on the page. */
export function keepScroll(id: string, element: HTMLElement): () => void {
  element.scrollTop = scrolled.get(id) ?? 0;
  return () => {
    if (element.scrollTop > 0) scrolled.set(id, element.scrollTop);
    else scrolled.delete(id);
  };
}
