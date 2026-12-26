import { NEW_MESSAGES_LINE, type Span, placeItem } from '../analysis/transcript';
import { locateQuote } from '../notes/text';
import type { ModelAnswer, RawItem } from './model';

/**
 * Reading a long note in parts (docs/superpowers/specs/2026-12-24-long-notes-in-parts-design.md): where the text is cut,
 * what each request holds, and how the answers become one list. No database and no AI here.
 */

/** A text up to this long is read whole, in one request. Characters are UTF-16 code units, as everywhere in Kainow. */
export const WHOLE_MAX = 50_000;
/** A longer one is cut into parts of about this size. */
export const PART_CHARS = 30_000;
/** At most this much of the text before a part is repeated in front of it, so an item across the cut is seen whole. */
export const NOTE_OVERLAP = 1_500;
/** In a discussion: at most this much of the messages before a part goes with it, as earlier context. */
export const DISCUSSION_OVERLAP = 10_000;
/** A part no longer than this is not split further when its answer is too long. */
export const SMALLEST_SPLIT = 4_000;
/** A cut may move this share of a part's size away from the even place, to reach a better one. */
const WINDOW = 0.15;

/** One part of a text: it reports what is in [start, end); [overlapStart, start) goes with it only to be understood. */
export interface Part {
  overlapStart: number;
  start: number;
  end: number;
}

/** An item of an answer with its place in the whole text (null when its quote is nowhere in it). */
export interface PlacedItem extends RawItem {
  start: number | null;
  end: number | null;
  matches: number;
}

/** In how many parts a note of this length is read. */
export const partsNeeded = (charCount: number): number => (charCount <= WHOLE_MAX ? 1 : Math.ceil(charCount / PART_CHARS));

/** Never between the halves of a surrogate pair (emoji, some CJK). */
const whole = (text: string, at: number): number => (/[\uDC00-\uDFFF]/.test(text[at] ?? '') && /[\uD800-\uDBFF]/.test(text[at - 1] ?? '') ? at - 1 : at);

/** Places a cut may fall, best first: after a blank line or before a heading, a line, a sentence, a space. */
const CUTS: RegExp[] = [/\n[ \t]*\n+(?=\S)|\n(?=#{1,6} )/g, /\n(?=[^\n])/g, /[.!?。！？][ \t]*(?=\S)/g, /[ \t]+(?=\S)/g];

/** The best cut in [from, to], as near to `target` as that kind of place allows. */
function cutNear(text: string, target: number, from: number, to: number): number {
  const window = text.slice(from, to);
  for (const kind of CUTS) {
    let best: number | null = null;
    for (const m of window.matchAll(kind)) {
      const at = from + m.index + m[0].length;
      if (at > from && at < to && (best === null || Math.abs(at - target) < Math.abs(best - target))) best = at;
    }
    if (best !== null) return best;
  }
  return whole(text, target);
}

/** The message start nearest to `target` strictly inside (from, to), or null. */
function messageNear(spans: Span[], target: number, from: number, to: number): number | null {
  let best: number | null = null;
  for (const s of spans) {
    if (s.headerStart > from && s.headerStart < to && (best === null || Math.abs(s.headerStart - target) < Math.abs(best - target))) best = s.headerStart;
  }
  return best;
}

/** Where the text to report on starts: the first new message of a discussion, else the first character. */
const regionStart = (spans: Span[] | null): number => spans?.find((s) => !s.isContext)?.headerStart ?? 0;

function overlapOf(text: string, start: number, spans: Span[] | null): number {
  const first = regionStart(spans);
  if (spans) {
    // Whole messages, back to back: the new ones already read, or before the first new one the earlier context.
    const isContext = start === first;
    let from = start;
    for (const s of [...spans].reverse()) {
      if (s.headerStart >= start) continue;
      if (s.isContext !== isContext || start - s.headerStart > DISCUSSION_OVERLAP) break;
      from = s.headerStart;
    }
    return from;
  }
  if (start === 0) return 0;
  const earliest = Math.max(0, start - NOTE_OVERLAP);
  // From the first whole paragraph (else line, sentence, word) that fits.
  const window = text.slice(earliest, start);
  for (const kind of CUTS) {
    for (const m of window.matchAll(kind)) {
      const at = earliest + m.index + m[0].length;
      if (at < start) return at;
    }
  }
  return whole(text, earliest);
}

const partAt = (text: string, start: number, end: number, spans: Span[] | null): Part => ({ overlapStart: overlapOf(text, start, spans), start, end });

/** The whole text as one part (nothing before it to repeat). `spans`: the messages of a discussion's transcript. */
export const wholePart = (text: string, spans: Span[] | null): Part => ({ overlapStart: 0, start: regionStart(spans), end: text.length });

/** The parts a text is read in; one means it is read whole, exactly as it stands. */
export function planParts(text: string, spans: Span[] | null): Part[] {
  const first = regionStart(spans);
  const count = text.length <= WHOLE_MAX ? 1 : Math.ceil((text.length - first) / PART_CHARS);
  if (count <= 1) return [wholePart(text, spans)];
  const starts = [first];
  for (let left = count; left > 1; left--) {
    const start = starts[starts.length - 1];
    const size = (text.length - start) / left;
    const target = Math.round(start + size);
    const at = spans
      ? messageNear(spans, target, start, text.length)
      : cutNear(text, target, Math.floor(target - size * WINDOW), Math.ceil(target + size * WINDOW));
    if (at === null || at <= start) break;
    starts.push(at);
  }
  return starts.map((s, i) => partAt(text, s, starts[i + 1] ?? text.length, spans));
}

/** The two halves of a part whose answer was too long, or null when it is too small to split. */
export function splitPart(text: string, part: Part, spans: Span[] | null): [Part, Part] | null {
  const size = part.end - part.start;
  if (size <= SMALLEST_SPLIT) return null;
  const middle = part.start + Math.round(size / 2);
  const at = (spans && messageNear(spans, middle, part.start, part.end)) || cutNear(text, middle, Math.floor(middle - size * WINDOW), Math.ceil(middle + size * WINDOW));
  return [{ ...part, end: at }, partAt(text, at, part.end, spans)];
}

/** What is sent for a part. A discussion keeps its shape: context, the line, then the messages to report on. */
export function partInput(text: string, part: Part, spans: Span[] | null): string {
  if (!spans || part.overlapStart === 0) return text.slice(part.overlapStart, part.end);
  const context = spans.filter((s) => s.headerStart >= part.overlapStart && s.headerStart < part.start);
  const before = context.length > 0 ? `${text.slice(part.overlapStart, Math.min(context[context.length - 1].bodyEnd, part.start))}\n\n` : '';
  return `${before}${NEW_MESSAGES_LINE}\n\n${text.slice(part.start, part.end)}`;
}

/** The item's place: inside its own part, else in the text repeated before it, else the first anywhere. */
function place(text: string, item: RawItem, part: Part, spans: Span[] | null): PlacedItem | 'context_only' {
  let all = locateQuote(text, item.source_quote);
  const matches = all.length;
  if (spans) {
    // Only a place wholly inside one new message counts (placeItem's rule); among those, this part's come first.
    const placed = placeItem(item.source_quote, text, spans);
    if (placed.kind === 'context_only') return 'context_only';
    if (placed.kind === 'unlocated') return { ...item, start: null, end: null, matches: 0 };
    all = all.filter((p) => spans.some((s) => !s.isContext && p.start >= s.bodyStart && p.end <= s.bodyEnd));
  }
  const at = all.find((p) => p.start >= part.start && p.end <= part.end) ?? all.find((p) => p.start >= part.overlapStart && p.end <= part.end) ?? all[0];
  return { ...item, start: at?.start ?? null, end: at?.end ?? null, matches };
}

const words = (s: string): string[] => s.normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [];
const plain = (s: string | null): string => words(s ?? '').join(' ').toLowerCase();
/** Names, numbers and the like: words that say which one is meant. The first word has its capital anyway. */
const telling = (s: string): string[] => words(s).filter((w, i) => /\p{N}/u.test(w) || (i > 0 && /^\p{Lu}/u.test(w))).map((w) => w.toLowerCase());

/** How alike two wordings are, from 0 to 1; 0 when each names something the other does not (another person, another number). */
export function alike(a: string, b: string): number {
  const x = new Set(words(a).map((w) => w.toLowerCase()));
  const y = new Set(words(b).map((w) => w.toLowerCase()));
  if (telling(a).some((w) => !y.has(w)) && telling(b).some((w) => !x.has(w))) return 0;
  const shared = [...x].filter((w) => y.has(w)).length;
  return x.size + y.size === 0 ? 0 : (2 * shared) / (x.size + y.size);
}

const ALIKE = 0.6;
const agree = (a: string | null, b: string | null): boolean => plain(a) === '' || plain(b) === '' || plain(a) === plain(b);
const details = (i: PlacedItem): number => [i.owner, i.due, i.due_event].filter((v) => plain(v) !== '').length;

/** How sure it is that two parts reported the same item: 0 is "not clearly", and then both are shown. */
function sameness(a: PlacedItem, b: PlacedItem): number {
  if (a.kind !== b.kind || a.start === null || b.start === null || a.end === null || b.end === null) return 0;
  const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  if (overlap < Math.min(a.end - a.start, b.end - b.start) / 2) return 0;
  if (!agree(a.owner, b.owner) || !agree(a.due, b.due) || !agree(a.due_event, b.due_event)) return 0;
  const score = alike(a.text, b.text);
  return score >= ALIKE ? score : 0;
}

/**
 * One list from the answers of the parts read, in the order of the text. An item two parts reported is kept once, with
 * the fuller details; items of one answer are never merged with each other. `repeated` counts a discussion's items that
 * only repeat earlier context, which are left out as for one request. The meeting date is given only when no two differ.
 */
export function mergeParts(text: string, parts: Array<Part & { answer: ModelAnswer }>, spans: Span[] | null): { items: PlacedItem[]; repeated: number; meetingDate: string | null } {
  const items: PlacedItem[] = [];
  let repeated = 0;
  for (const part of [...parts].sort((a, b) => a.start - b.start)) {
    const earlier = items.length;
    const taken = new Set<number>();
    for (const raw of part.answer.items) {
      const item = place(text, raw, part, spans);
      if (item === 'context_only') {
        repeated++;
        continue;
      }
      let best = -1;
      let score = 0;
      for (let i = 0; i < earlier; i++) {
        const s = taken.has(i) ? 0 : sameness(items[i], item);
        if (s > score) [best, score] = [i, s];
      }
      if (best === -1) {
        items.push(item);
        continue;
      }
      taken.add(best);
      if (details(item) > details(items[best])) items[best] = item;
    }
  }
  const dates = new Set(parts.map((p) => p.answer.meetingDate).filter((d) => d !== null));
  return { items, repeated, meetingDate: dates.size === 1 ? [...dates][0] : null };
}
