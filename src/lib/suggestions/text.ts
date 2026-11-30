/** Keeps user text from closing a prompt's <score_data> block early. */
export const quoteData = (text: string) => text.replace(/<\/?score_data/gi, (tag) => tag.replace("<", "&lt;"));

/** text.slice(0, end) without splitting an emoji's surrogate pair (the API rejects a lone half). */
export const cut = (text: string, end: number) => {
  const head = text.slice(0, end);
  return /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
};
