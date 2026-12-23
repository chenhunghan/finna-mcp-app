/** Short names for loans and reservations, so answers stay small and don't carry the library system's own numbers. */

/** cyrb53, by bryc (public domain): only to tell a few things apart, not for security */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, "0");
}

/** Which card it's on, so one can be found without opening every card */
const cardPart = (cardId: string) => hash(`card ${cardId}`).slice(-2);

export const shortId = (cardId: string, value: string): string => cardPart(cardId) + hash(`${cardId} ${value}`).slice(-6);
export const onCard = (id: string, cardId: string): boolean => id.startsWith(cardPart(cardId));
