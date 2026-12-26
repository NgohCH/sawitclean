/** What a project document's text and rows say about it (guided mode, spec A3). Pure. */
import type { Section } from './catalogue';

/** The first version's text: each heading in order, with what Kainow already knows below it. Never a hint or an example. */
export function startingBody(sections: readonly Section[], filled: Readonly<Record<string, string>>): string {
  return `${sections.map((s) => (filled[s.heading] ? `## ${s.heading}\n\n${filled[s.heading]}` : `## ${s.heading}`)).join('\n\n')}\n`;
}

const same = (heading: string) => heading.replace(/\s*#+\s*$/, '').trim().toLowerCase();

/** The template's headings with nothing written under them, or no longer in the text. A sub-heading alone is nothing. */
export function emptySections(body: string, sections: readonly Section[]): string[] {
  const written = new Set<string>();
  let current: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const heading = /^##\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) current = same(heading[1]);
    else if (current !== null && line.trim() !== '' && !/^#{1,6}(\s|$)/.test(line)) written.add(current);
  }
  return sections.filter((s) => !written.has(same(s.heading))).map((s) => s.heading);
}

export type DocumentState = 'not_started' | 'draft' | 'waiting' | 'approved' | 'skipped';

/** A document with an approved version stays `approved` while a later draft is written or waits. */
export function documentState(d: { versions: number; hasApproved: boolean; pending: boolean; skipped: boolean }): DocumentState {
  if (d.skipped) return 'skipped';
  if (d.hasApproved) return 'approved';
  if (d.pending) return 'waiting';
  return d.versions > 0 ? 'draft' : 'not_started';
}

/** Approved at least once, or skipped. */
export const isSettled = (d: { hasApproved: boolean; skipped: boolean }): boolean => d.hasApproved || d.skipped;
