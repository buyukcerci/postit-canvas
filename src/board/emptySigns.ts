/**
 * The two signs of a format in the text field. When the closing one follows the opening one
 * directly, they are empty: the app has put them there for text that is still to be written,
 * or the text between them was deleted. Then they are not in the note. A single sign always
 * is, and so are signs that were typed with nothing between them.
 */
export interface SignPair {
  open: Stretch;
  close: Stretch;
}

export interface Stretch {
  from: number;
  to: number;
}

/** What is between `from` and `to` was replaced with something of this length. */
interface Replacement extends Stretch {
  length: number;
}

/** Where the pairs are after a change of the text. One is forgotten as soon as a part of it is gone. */
export function movePairs(pairs: SignPair[], { from, to, length }: Replacement): SignPair[] {
  const move = (sign: Stretch): Stretch | null => {
    if (sign.to <= from) return sign;
    const by = length - (to - from);
    return sign.from >= to ? { from: sign.from + by, to: sign.to + by } : null;
  };
  return pairs.flatMap((pair) => {
    const [open, close] = [move(pair.open), move(pair.close)];
    return open && close ? [{ open, close }] : [];
  });
}

/** What was replaced, when the cursor is right behind the new text, as after typing and deleting. */
export function findReplacement(before: string, after: string, cursor: number): Replacement {
  const most = Math.min(before.length, after.length);
  let kept = 0;
  while (kept < Math.min(most, after.length - cursor) && before.at(-1 - kept) === after.at(-1 - kept)) kept++;
  let from = 0;
  while (from < most - kept && before[from] === after[from]) from++;
  return { from, to: before.length - kept, length: after.length - kept - from };
}

/** The empty pairs as they are in the text now, also those with only such a pair in them. The larger ones are last. */
export function findEmpty(text: string, pairs: SignPair[]): Stretch[] {
  const found: Stretch[] = [];
  const sizeOf = ({ open, close }: SignPair) => close.from - open.to;
  for (const { open, close } of pairs.toSorted((a, b) => sizeOf(a) - sizeOf(b))) {
    const isEmpty = open.to === close.from || found.some(({ from, to }) => from === open.to && to === close.from);
    const [first, last] = [text.slice(open.from, open.to), text.slice(close.from, close.to)];
    const isPair = /^[*_~]+$/.test(first) && last === first.split("").reverse().join("");
    if (isEmpty && isPair) found.push({ from: open.from, to: close.to });
  }
  return found;
}

/** The text without the empty pairs, for the note. */
export function withoutEmpty(text: string, pairs: SignPair[]): string {
  let rest = "";
  let read = 0;
  for (const { from, to } of findEmpty(text, pairs).sort((a, b) => a.from - b.from || b.to - a.to)) {
    // The others are in a larger one.
    if (from < read) continue;
    rest += text.slice(read, from);
    read = to;
  }
  return rest + text.slice(read);
}
