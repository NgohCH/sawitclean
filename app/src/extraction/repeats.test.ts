import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type ItemKind, ModelBadResponse } from './model';
import { type Listed, REPEATS_SCHEMA, anchorOf, comparisonInput, pairKey, readGroups, requestLots, wordingGroups } from './repeats';

const USAGE = { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 };
const line = (id: string, over: Partial<Listed> = {}): Listed => ({ id, kind: 'decision', text: `Wording of ${id}`, owner: null, due: null, dueEvent: null, located: true, ...over });
const items = [
  line('d1', { owner: 'Ali', due: 'May' }),
  line('d2', { owner: ' Sam ', due: 'June' }),
  line('d3'),
  line('d4'),
  line('t5', { kind: 'action' }),
];
const g = (members: number[], over: Record<string, unknown> = {}) => ({ members, agree: true, text: 'Use Supplier A.', owner: null, due: null, ...over });
const read = (groups: unknown[], apart: string[] = []) => readGroups(JSON.stringify({ groups }), items, new Set(apart), USAGE);
const ids = (groups: unknown[], apart: string[] = []) => read(groups, apart).map((x) => x.memberIds);

describe('reading the AI answer about repeats', () => {
  test('a group that breaks a rule is dropped, the others stay', () => {
    assert.deepEqual(ids([g([1]), g([1, 2])]), [['d1', 'd2']]); // one member
    assert.deepEqual(ids([g([3, 3])]), []); // one member, said twice
    assert.deepEqual(ids([g([1, 5])]), []); // decision with task
    assert.deepEqual(ids([g([1, 2]), g([2, 3])]), [['d1', 'd2']]); // used twice
    assert.deepEqual(ids([g([1, 5]), g([1, 2])]), [['d1', 'd2']]); // a dropped group uses up no line
    for (const n of [99, 0, -1, 1.5]) assert.deepEqual(ids([g([1, n])]), [], `no line ${n}`);
  });

  test('members come in the order of the list', () => {
    assert.deepEqual(ids([g([3, 1])]), [['d1', 'd3']]);
  });

  test('owner and due must come from a member, else the last member\'s are used', () => {
    assert.deepEqual(read([g([1, 2], { owner: 'Zed', due: 'July' })])[0].combined, { text: 'Use Supplier A.', owner: 'Sam', due: 'June' });
    assert.deepEqual(read([g([1, 2], { owner: ' Ali ', due: 'May ' })])[0].combined, { text: 'Use Supplier A.', owner: 'Ali', due: 'May' });
    assert.equal(read([g([1, 2], { owner: 'ali' })])[0].combined?.owner, 'Sam', 'as written, not by case');
    assert.equal(read([g([1, 2])])[0].combined?.owner, 'Sam', 'no member is without an owner');
    assert.equal(read([g([1, 3])])[0].combined?.owner, null, 'd3 has none');
  });

  test('agree false: mayDisagree, no combined wording', () => {
    assert.deepEqual(read([g([1, 2], { agree: false })]), [{ memberIds: ['d1', 'd2'], mayDisagree: true, combined: null }]);
  });

  test('agree true without a text: grouped, no combined wording', () => {
    for (const text of [null, '  ']) assert.deepEqual(read([g([1, 2], { text })]), [{ memberIds: ['d1', 'd2'], mayDisagree: false, combined: null }]);
  });

  test('the one kept apart from most others is left out first', () => {
    const apart = (...pairs: Array<[string, string]>) => pairs.map(([a, b]) => pairKey(a, b));
    assert.deepEqual(read([g([1, 2, 3])], apart(['d1', 'd2'], ['d1', 'd3'])), [{ memberIds: ['d2', 'd3'], mayDisagree: false, combined: null }]);
    assert.deepEqual(ids([g([1, 2, 3])], apart(['d1', 'd2'], ['d1', 'd3'], ['d2', 'd3'])), []);
    // Two pairs that have nothing to do with each other: the later one of each goes.
    const four = ['p1', 'p2', 'p3', 'p4'].map((id) => line(id));
    const two = readGroups(JSON.stringify({ groups: [g([1, 2, 3, 4])] }), four, new Set(apart(['p1', 'p2'], ['p3', 'p4'])), USAGE);
    assert.deepEqual(two.map((x) => [x.memberIds, x.combined]), [[['p1', 'p3'], null]]);
  });

  test('a pair kept apart never returns: the later member is left out, and so is the wording made with it', () => {
    const apart = [pairKey('d2', 'd1')];
    assert.deepEqual(read([g([1, 2, 3])], apart), [{ memberIds: ['d1', 'd3'], mayDisagree: false, combined: null }]);
    assert.deepEqual(ids([g([1, 2])], apart), []);
    assert.deepEqual(ids([g([1, 2]), g([2, 3])], apart), [['d2', 'd3']], 'what was left out is still free');
  });

  test('wrong shape is a bad response', () => {
    const wrong = [
      'not json',
      'null',
      JSON.stringify({ groups: 'x' }),
      ...[null, { ...g([1, 2]), members: ['1', '2'] }, { ...g([1, 2]), agree: 'yes' }, { ...g([1, 2]), text: 3 }, { members: [1, 2], agree: true }].map((x) => JSON.stringify({ groups: [x] })),
    ];
    for (const content of wrong) {
      assert.throws(() => readGroups(content, items, new Set(), USAGE), (e: unknown) => e instanceof ModelBadResponse && e.usage === USAGE, content);
    }
  });
});

describe('what is sent', () => {
  test('the input holds no quote and no note', () => {
    const sent = comparisonInput([line('d1', { text: 'Two\nlines', dueEvent: 'the approval' }), line('d2')]).split('\n');
    assert.equal(sent.length, 2);
    assert.deepEqual(JSON.parse(sent[0]), { n: 1, type: 'decision', text: 'Two\nlines', owner: null, due: null, waits_on: 'the approval' });
    assert.deepEqual(Object.keys(JSON.parse(sent[1])), ['n', 'type', 'text', 'owner', 'due', 'waits_on']);
  });

  test('lots', () => {
    const many = (n: number, kind: ItemKind = 'decision') => Array.from({ length: n }, (_, i) => line(`${kind}${i}`, { kind }));
    const sizes = (list: Listed[]) => requestLots(list).map((l) => l.length);
    assert.deepEqual(sizes([]), []);
    assert.deepEqual(sizes(many(300)), [300]);
    const mixed = requestLots([...many(1, 'action'), ...many(300)]);
    assert.deepEqual(mixed.map((l) => [l.length, l[0].kind]), [[300, 'decision'], [1, 'action']]);
    assert.deepEqual(sizes(many(650)), [300, 300, 50]);
    assert.deepEqual(requestLots(many(650)).flat(), many(650));
  });

  test('the schema asks for the shape that is read', () => {
    const one = REPEATS_SCHEMA.schema.properties.groups.items;
    assert.deepEqual(one.required, ['members', 'agree', 'text', 'owner', 'due']);
  });
});

describe('comparing wording without the AI', () => {
  const group = (texts: string[], over: Array<Partial<Listed>> = [], apart: string[] = []) =>
    wordingGroups(texts.map((text, i) => line(`w${i}`, { text, ...over[i] })), new Set(apart));

  test('near-equal wording is grouped, without a combined wording', () => {
    assert.deepEqual(group(['Use Supplier A for the pilot', 'Buy a new printer', 'We use Supplier A for the pilot']), [
      { memberIds: ['w0', 'w2'], mayDisagree: false, combined: null },
    ]);
  });

  test('other numbers or another type are not grouped', () => {
    for (const [a, b] of [['Pay 5,000', 'Pay 8,000'], ['Pay 5,000', 'Pay 5,000,000'], ['Pay 5,000', 'Pay 5'], ['Raise it by 1.5', 'Raise it by 5.1']]) {
      assert.deepEqual(group([a, b]), [], `${a} / ${b}`);
    }
    assert.equal(group(['Pay 5,000', 'Pay 5,000 now']).length, 1);
    assert.deepEqual(group(['Pay Sam', 'Pay Sam'], [{}, { kind: 'action' }]), []);
  });

  test('owners or dates that differ may disagree', () => {
    const may = (a: Partial<Listed>, b: Partial<Listed>) => group(['Pay Sam', 'Pay Sam'], [a, b])[0].mayDisagree;
    assert.equal(may({ owner: 'Ali' }, { owner: 'Mei' }), true);
    assert.equal(may({ due: 'May' }, { due: 'June' }), true);
    assert.equal(may({ dueEvent: 'the audit' }, { dueEvent: 'the approval' }), true);
    assert.equal(may({ owner: 'Ali', due: 'May' }, { owner: ' Ali ', due: ' ' }), false);
  });

  test('a pair kept apart is not put together again', () => {
    assert.deepEqual(group(['Pay Sam', 'Pay Sam', 'Pay Sam'], [], [pairKey('w0', 'w1')]).map((x) => x.memberIds), [['w0', 'w2']]);
  });
});

test('the pair key is the same for both orders', () => {
  assert.equal(pairKey('b', 'a'), pairKey('a', 'b'));
  assert.notEqual(pairKey('a', 'b'), pairKey('a', 'c'));
});

test('the anchor is the last located member; null when none is', () => {
  const list = [line('a'), line('b'), line('c', { located: false }), line('d')];
  assert.equal(anchorOf(['c', 'b', 'a'], list), 'b');
  assert.equal(anchorOf(['c'], list), null);
});
