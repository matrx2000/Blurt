/**
 * Turning the engine's output into text. The engine cuts speech into "lines" at pauses and says
 * when each one started and how long it lasted.
 */

export interface SpokenLine {
  readonly text: string;
  /** Seconds since the recording (or the engine's current stream) began. */
  readonly startTime: number;
  readonly duration: number;
  /** False while the speaker is still in the middle of this line. */
  readonly isComplete?: boolean;
}

/** A silence at least this long between two lines starts a new paragraph (long recordings only). */
export const PARAGRAPH_GAP_SECONDS = 2;

/** All lines in order as one run of text: what a short dictation into a field needs. */
export function plain(lines: readonly SpokenLine[]): string {
  return lines
    .map((line) => line.text.trim())
    .filter((text) => text.length > 0)
    .join(' ');
}

/** The same, with an empty line wherever the speaker paused for a while: for long recordings. */
export function paragraphs(lines: readonly SpokenLine[], gapSeconds = PARAGRAPH_GAP_SECONDS): string {
  let result = '';
  let previousEnd: number | undefined;
  for (const line of lines) {
    const text = line.text.trim();
    if (text.length === 0) continue;
    if (previousEnd !== undefined) result += line.startTime - previousEnd >= gapSeconds ? '\n\n' : ' ';
    result += text;
    previousEnd = line.startTime + line.duration;
  }
  return result;
}

/**
 * Seconds of silence since the last line ended, or -1 while a line is still open or nothing was
 * said yet. `now` is the length of the recording so far, in seconds.
 */
export function pauseSoFar(lines: readonly SpokenLine[], now: number): number {
  const last = lines.at(-1);
  if (!last || last.isComplete !== true) return -1;
  return now - (last.startTime + last.duration);
}
