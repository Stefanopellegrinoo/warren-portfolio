// Third party text on its way to the model (news headlines, bank names): one line, no control or invisible characters.

/** Newlines, tabs and other control characters (and the line and paragraph separators) become a space. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g
/** Soft hyphen, zero-width, directional and word-joiner marks, the byte order mark, variation selectors and Unicode tag characters (ASCII smuggling): invisible, so they can hide text. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufe00-\ufe0f\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu

/** Clipped to `max` characters by code point, so a surrogate pair is never cut in half. */
export function cleanText(text: string, max: number): string {
  return [...text.replace(INVISIBLE, '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim()
}
