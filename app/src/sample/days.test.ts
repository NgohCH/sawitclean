import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { daysLeft, lastDay } from './days';

describe('the sample project’s 30 days', () => {
  test('the first day is day 1 and the thirtieth is the last', () => {
    const first = '2026-12-16';
    assert.equal(daysLeft(first, '2026-12-16'), 30);
    assert.equal(daysLeft(first, '2026-12-22'), 24);
    assert.equal(daysLeft(first, '2027-01-14'), 1);
    assert.equal(daysLeft(first, '2027-01-15'), 0);
    assert.equal(daysLeft(first, '2027-03-01'), 0);
    assert.equal(lastDay(first), '2027-01-14');
  });
});
