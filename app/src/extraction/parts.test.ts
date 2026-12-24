import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type TranscriptMessage, NEW_MESSAGES_LINE, buildTranscript } from '../analysis/transcript';
import type { RawItem } from './model';
import { type Part, mergeParts, partInput, partsNeeded, planParts, splitPart, wholePart } from './parts';

const para = (n: number, size = 400): string => `${`Paragraph ${n}. `.padEnd(size - 1, 'word ')}.`;
/** Notes of about `chars` characters in paragraphs. */
const notes = (chars: number): string => {
  const out: string[] = [];
  for (let n = 1, used = 0; used < chars; n++) {
    out.push(para(n));
    used += 402;
  }
  return out.join('\n\n').slice(0, chars);
};
const item = (over: Partial<RawItem> = {}): RawItem => ({ kind: 'action', text: 'Ali emails Sam', owner: null, due: null, due_event: null, alternatives: [], source_quote: 'x', ...over });
const covers = (parts: Part[], from: number, to: number) => {
  assert.equal(parts[0].start, from);
  assert.equal(parts[parts.length - 1].end, to);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i].start, parts[i - 1].end);
  for (const p of parts) assert.ok(p.end > p.start && p.overlapStart <= p.start);
};

describe('cutting a note into parts', () => {
  test('up to 50,000 characters is read whole', () => {
    assert.equal(partsNeeded(50_000), 1);
    assert.deepEqual(planParts(notes(50_000), null), [{ overlapStart: 0, start: 0, end: 50_000 }]);
  });

  test('longer notes: about 30,000 characters a part, nothing left out, as many as announced', () => {
    for (const [chars, n] of [[50_001, 2], [170_000, 6], [500_000, 17]]) {
      const text = notes(chars);
      const parts = planParts(text, null);
      assert.equal(parts.length, n);
      assert.equal(partsNeeded(chars), n);
      covers(parts, 0, chars);
      for (const p of parts) assert.ok(p.end - p.start <= 36_000, `${p.end - p.start}`);
    }
  });

  test('cuts fall at a blank line, and each part repeats the end of the one before', () => {
    const text = notes(120_000);
    const parts = planParts(text, null);
    for (const p of parts.slice(1)) {
      assert.equal(text.slice(p.start - 2, p.start), '\n\n');
      assert.ok(p.start - p.overlapStart > 300 && p.start - p.overlapStart <= 1_500);
      assert.match(text.slice(p.overlapStart), /^Paragraph /, 'the repeated text starts with a whole paragraph');
    }
    assert.equal(partInput(text, parts[1], null), text.slice(parts[1].overlapStart, parts[1].end));
  });

  test('without blank lines a heading, then a line, then a sentence is used', () => {
    const lines = `${'a line of words\n'.repeat(1_700)}## Next topic\n${'a line of words\n'.repeat(1_700)}`;
    const [, second] = planParts(lines, null);
    assert.match(lines.slice(second.start), /^## Next topic/);
    const sentences = 'One sentence here. '.repeat(3_200);
    assert.match(sentences.slice(planParts(sentences, null)[1].start), /^One sentence/);
  });

  test('one line without spaces is still covered, and an emoji is never cut in two', () => {
    const text = `a${'😀'.repeat(40_000)}`;
    const parts = planParts(text, null);
    covers(parts, 0, text.length);
    for (const p of parts) assert.ok(!/^[\uDC00-\uDFFF]/.test(text.slice(p.start, p.start + 1)) && !/^[\uDC00-\uDFFF]/.test(text.slice(p.overlapStart, p.overlapStart + 1)));
  });

  test('a part is split into two halves that cover it; a small one is not', () => {
    const text = notes(20_000);
    const halves = splitPart(text, wholePart(text, null), null);
    assert.ok(halves);
    covers(halves, 0, text.length);
    assert.ok(Math.abs(halves[0].end - 10_000) < 3_000);
    assert.equal(splitPart(text, { overlapStart: 0, start: 1_000, end: 5_000 }, null), null);
  });
});

describe('cutting a discussion into parts', () => {
  const message = (no: number, size: number): TranscriptMessage => ({ no, versionId: `v${no}`, authorId: 'a', authorName: 'Ada', at: new Date(0), body: `Message ${no} `.padEnd(size, 'x'), isContext: false });
  const many = (from: number, count: number, size: number) => Array.from({ length: count }, (_, i) => message(from + i, size));

  test('between messages, with the messages before as context', () => {
    const { text, spans } = buildTranscript(many(21, 40, 2_000), many(1, 20, 1_000));
    const parts = planParts(text, spans);
    assert.equal(parts.length, 3);
    const fresh = spans.filter((s) => !s.isContext);
    covers(parts, fresh[0].headerStart, text.length);
    const inputs = parts.map((p) => partInput(text, p, spans));
    for (const [i, input] of inputs.entries()) {
      assert.equal(input.split(NEW_MESSAGES_LINE).length, 2, 'the line is there exactly once');
      const [before, after] = input.split(`\n\n${NEW_MESSAGES_LINE}\n\n`);
      assert.match(before, /^\[#\d+ · Ada/);
      assert.ok(before.length <= 10_000);
      assert.ok(fresh.some((s) => s.headerStart === parts[i].start) && after.startsWith('[#'));
    }
  });

  test('few new messages after a long context are read as before', () => {
    const { text, spans } = buildTranscript(many(101, 10, 1_500), many(1, 60, 1_000));
    assert.ok(text.length > 50_000);
    const parts = planParts(text, spans);
    assert.equal(parts.length, 1);
    assert.equal(partInput(text, parts[0], spans), text);
  });

  test('a split goes between messages when there are several, else inside the one', () => {
    const several = buildTranscript(many(1, 6, 2_000), []);
    const halves = splitPart(several.text, wholePart(several.text, several.spans), several.spans);
    assert.ok(halves && several.spans.some((s) => s.headerStart === halves[1].start));
    const one = buildTranscript(many(1, 1, 9_000), []);
    const inside = splitPart(one.text, wholePart(one.text, one.spans), one.spans);
    assert.ok(inside);
    covers(inside, one.spans[0].headerStart, one.text.length);
  });
});

describe('putting the answers together', () => {
  // Two parts; the second repeats "Ali will email Sam by Monday." from the first.
  const A = 'Agreed: ship. ok. Ali will email Sam by Monday.';
  const text = `${A} Bea books the room. ok. Risk: rain.`;
  const parts: Part[] = [{ overlapStart: 0, start: 0, end: A.length + 1 }, { overlapStart: 18, start: A.length + 1, end: text.length }];
  const merge = (first: RawItem[], second: RawItem[], dates: Array<string | null> = [null, null]) =>
    mergeParts(text, [{ ...parts[0], answer: { meetingDate: dates[0], items: first } }, { ...parts[1], answer: { meetingDate: dates[1], items: second } }], null);
  const mail = 'Ali will email Sam by Monday.';

  test('the same item from two parts is kept once, with the fuller details', () => {
    const r = merge([item({ text: 'Ali will email Sam by Monday', source_quote: mail })], [item({ text: 'Ali to email Sam by Monday', owner: 'Ali', due: 'Monday', source_quote: mail })]);
    assert.equal(r.items.length, 1);
    assert.equal(r.items[0].owner, 'Ali');
    assert.equal(r.items[0].start, 18);
  });

  test('different ones are all kept: another type, person, due, place or wording', () => {
    const first = item({ text: 'Ali will email Sam by Monday', owner: 'Ali', due: 'Monday', source_quote: mail });
    for (const other of [
      { ...first, kind: 'risk' as const },
      { ...first, owner: 'Bea' },
      { ...first, due: 'Tuesday' },
      { ...first, text: 'Ali will email Ben by Monday' },
      { ...first, text: 'Confirm the shipping date' },
      { ...first, source_quote: 'Bea books the room.' },
    ]) {
      assert.equal(merge([first], [other]).items.length, 2, JSON.stringify(other));
    }
  });

  test('two like items in one answer are never merged with each other, nor both with the same one', () => {
    const a = item({ text: 'Ali will email Sam by Monday', source_quote: mail });
    assert.equal(merge([a, a], []).items.length, 2);
    assert.equal(merge([a], [a, a]).items.length, 2);
  });

  test('a quote that occurs in both parts points into the part that gave it; the count is over the whole note', () => {
    const r = merge([item({ text: 'First', source_quote: 'ok.' })], [item({ text: 'Second', source_quote: 'ok.' })]);
    assert.deepEqual(r.items.map((i) => [i.start, i.matches]), [[14, 2], [text.lastIndexOf('ok.'), 2]]);
    assert.ok(r.items.every((i) => text.slice(i.start as number, i.end as number) === 'ok.'));
  });

  test('a quote found nowhere has no place, and is never merged', () => {
    const invented = item({ source_quote: 'Never said.' });
    const r = merge([invented], [invented]);
    assert.deepEqual(r.items.map((i) => [i.start, i.end, i.matches]), [[null, null, 0], [null, null, 0]]);
  });

  test('the meeting date: used when the parts agree, blank when they differ or give none', () => {
    assert.equal(merge([], [], ['2026-11-04', null]).meetingDate, '2026-11-04');
    assert.equal(merge([], [], ['2026-11-04', '2026-11-04']).meetingDate, '2026-11-04');
    assert.equal(merge([], [], ['2026-11-04', '2026-11-05']).meetingDate, null);
    assert.equal(merge([], []).meetingDate, null);
  });

  test('a discussion: an item quoted only from earlier context is dropped and counted; one from another part\'s new message stays', () => {
    const m = (no: number, body: string): TranscriptMessage => ({ no, versionId: `v${no}`, authorId: 'a', authorName: 'Ada', at: new Date(0), body, isContext: false });
    const t = buildTranscript([m(2, 'We ship Friday.'), m(3, 'Bea books.')], [m(1, 'Old plan.')]);
    const [two, three] = t.spans.filter((s) => !s.isContext);
    const r = mergeParts(
      t.text,
      [
        { overlapStart: 0, start: two.headerStart, end: three.headerStart, answer: { meetingDate: null, items: [item({ source_quote: 'Old plan.' })] } },
        { overlapStart: two.headerStart, start: three.headerStart, end: t.text.length, answer: { meetingDate: null, items: [item({ source_quote: 'We ship Friday.' })] } },
      ],
      t.spans,
    );
    assert.equal(r.repeated, 1);
    assert.deepEqual(r.items.map((i) => i.start), [two.bodyStart]);
  });
});
