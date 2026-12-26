/**
 * "My words": names and terms the speech model should prefer when it hears something like them
 * (Croatia, not Creation). The engine calls them key terms and leans towards them while it turns
 * speech into text; nothing is retrained, and nothing is replaced afterwards.
 *
 * The list is kept short on purpose. The engine's own notes say that a long list costs accuracy on
 * the words that are not in it.
 */

/** The most words the list holds. */
export const MAX_WORDS = 100;
/** The longest a word (or a name of several words) may be. */
export const MAX_WORD_LENGTH = 60;

/**
 * The list as the user typed it, one word or name per line, made into what the engine takes: no
 * empty lines, nothing twice (whatever the capitals), no commas (the engine separates with them).
 * The spelling and capitals of the first mention are the ones asked for in the text.
 */
export function readWords(typed: string | readonly string[]): string[] {
  const lines = typeof typed === 'string' ? typed.split(/[\n,;]/) : typed.flatMap((entry) => (typeof entry === 'string' ? entry.split(/[\n,;]/) : []));
  const seen = new Set<string>();
  const words: string[] = [];
  for (const line of lines) {
    const word = line.replace(/\s+/g, ' ').trim().slice(0, MAX_WORD_LENGTH).trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    words.push(word);
    if (words.length === MAX_WORDS) break;
  }
  return words;
}

/** Only Moonshine's streaming models can lean towards a list of words; the older Base model cannot. */
export const takesWords = (modelId: string): boolean => modelId.endsWith('-streaming');
