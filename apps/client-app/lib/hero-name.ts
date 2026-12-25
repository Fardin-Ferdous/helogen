// Name shown as the My accounts heading (owner's rule 2026-12-08): always the middle name.
// "Md Fardin Ferdous" -> "Fardin"; two words -> the first; one word -> that word; nothing usable -> null (page title).
export function heroName(first?: string | null, last?: string | null): string | null {
  const words = `${first ?? ''} ${last ?? ''}`.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{M}'.-]/gu, '')).filter(Boolean);
  if (!words.length) return null;
  const pick = words.length >= 3 ? words[Math.floor((words.length - 1) / 2)]! : words[0]!;
  return pick.slice(0, 40);
}

/** A name from the email's first part when no name is known: "fardin.mahi74@x" -> "Fardin"; nothing usable -> null. */
export function nameFromEmail(email?: string | null): string | null {
  const local = (email ?? '').split('@')[0] ?? '';
  const word = local.split(/[._+\-\d]+/).map((w) => w.replace(/[^\p{L}]/gu, '')).find((w) => w.length >= 2);
  if (!word) return null;
  return (word[0]!.toUpperCase() + word.slice(1).toLowerCase()).slice(0, 40);
}
