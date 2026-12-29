/** Turkish has a dotted and a dotless i, and "I" can be the capital of both. */
function sameI(text: string): string {
  return text.replace(/i\u0307|ı/g, "i");
}

/** Two tags are the same tag when their keys are equal: upper and lower case do not matter. */
export function tagKey(tag: string): string {
  return sameI(tag.normalize("NFC").toLowerCase());
}

/** For searching: also ignores accents, so "ozet" finds "Özet". */
export function searchKey(text: string): string {
  return sameI(text.toLowerCase()).normalize("NFD").replace(/\p{M}/gu, "");
}

/** Adds the tags typed in `text` (separated by commas) that are not in the list yet. */
export function addTags(tags: string[], text: string): string[] {
  const result = [...tags];
  const known = new Set(tags.map(tagKey));
  for (const part of text.split(",")) {
    const tag = part.trim().replace(/^#+/, "").trim();
    if (!tag || known.has(tagKey(tag))) continue;
    known.add(tagKey(tag));
    result.push(tag);
  }
  return result.length === tags.length ? tags : result;
}

export function noteTitle(note: { title: string }): string {
  return note.title.trim() || "Untitled note";
}
