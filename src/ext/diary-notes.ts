/**
 * Diary notes: what a note is, and how it becomes a markdown file. Nothing here touches the page or
 * the browser, so all of it can be tested on its own.
 *
 * Notes live only in the memory of the diary tab. They leave it as downloaded markdown files.
 */

export interface Note {
  id: string;
  title: string;
  /** Markdown, as typed and dictated. */
  text: string;
  created: number;
  updated: number;
  /** True when nothing has changed since the note was last downloaded. */
  saved: boolean;
}

const two = (value: number): string => String(value).padStart(2, '0');

/** "2026-12-26 14:05", in the computer's own time zone. */
export function stamp(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function newNote(now: number, id: string): Note {
  return { id, title: `Diary ${stamp(now)}`, text: '', created: now, updated: now, saved: true };
}

/** A note counts as lost-if-closed when it holds text that was not downloaded. */
export function unsaved(notes: readonly Note[]): Note[] {
  return notes.filter((note) => !note.saved && note.text.trim().length > 0);
}

/** Adds dictated text below what is there, as its own paragraph. */
export function append(text: string, addition: string): string {
  const more = addition.trim();
  if (more.length === 0) return text;
  const before = text.replace(/\s+$/, '');
  return before.length === 0 ? more : `${before}\n\n${more}`;
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => word.length > 0).length;
}

/** True when every word of the search is somewhere in the title or the text. */
export function matches(note: Note, query: string): boolean {
  const hay = `${note.title}\n${note.text}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .every((word) => hay.includes(word));
}

/** The title as it may appear in a file name on Windows, macOS and Linux. */
export function safeName(title: string): string {
  const cleaned = title
    .replace(/[\u0000-\u001f\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');
  return cleaned.length > 0 ? cleaned : 'Untitled';
}

/** "2026-12-26 1405 My title.md"; the date is left out when the title already starts with it. */
export function fileName(note: Note): string {
  const date = stamp(note.created).replace(':', '');
  const title = safeName(note.title);
  const dated = safeName(`Diary ${stamp(note.created)}`);
  return title === dated ? `Diary ${date}.md` : `${date} ${title}.md`;
}

export function toMarkdown(note: Note): string {
  const title = note.title.trim() || 'Untitled';
  return `# ${title}\n\n*${stamp(note.created)}*\n\n${note.text.trim()}\n`;
}

/** All notes in one file, oldest first, with a line between them. */
export function allToMarkdown(notes: readonly Note[]): string {
  return [...notes]
    .sort((a, b) => a.created - b.created)
    .map(toMarkdown)
    .join('\n---\n\n');
}

/** "Blurt Diary 2026-12-26.md" */
export function allFileName(now: number): string {
  return `Blurt Diary ${stamp(now).slice(0, 10)}.md`;
}

/** "03:07", or "1:02:09" from an hour on. */
export function clock(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const rest = `${two(Math.floor((seconds % 3600) / 60))}:${two(seconds % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}
