import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rowOpener, rowsOpenedBy, settingShown } from './settingRows.ts';

const ROWS = [
  { key: 'keep' },
  { key: 'warn', group: 'levels' },
  { key: 'floor' },
  { key: 'critical', group: 'levels' },
  { key: 'fixed', group: 'levels', readOnly: true },
];

test('a setting on its own opens alone; one that affects others opens its whole group', () => {
  assert.deepEqual(rowsOpenedBy(ROWS, 'keep'), ['keep']);
  assert.deepEqual(rowsOpenedBy(ROWS, 'critical'), ['warn', 'critical']);
  assert.deepEqual(rowsOpenedBy(ROWS, 'gone'), []);
});

test('a form shows the settings being edited, or all of them when it is opened whole', () => {
  assert.equal(settingShown(null, ['keep']), true);
  assert.equal(settingShown(['warn'], ['keep', 'warn']), true);
  assert.equal(settingShown(['warn'], ['keep']), false);
});

test('a box with one value keeps its own opener key; several values each have theirs', () => {
  assert.equal(rowOpener('name', [1], 'name'), 'name');
  assert.equal(rowOpener('rules', [1, 2], 'keep'), 'rules/keep');
});
