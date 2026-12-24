import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type AccessPerson, NO_ACCESS_FILTER, accessCounts, accessText, filterPeople, leadershipText, projectsText, shownText } from './peopleAccess.ts';

const people: AccessPerson[] = [
  { email: 'aisha@example.com', displayName: 'Aisha Rahman', role: 'enterprise_administrator', status: 'active', department: { name: 'Operations' } },
  { email: 'ben@example.com', displayName: 'Ben Tan', role: 'member', status: 'invited', department: null },
  { email: 'jane@partnerco.example', displayName: 'Jane Lee', role: 'member', status: 'active', outside: true },
  { email: 'old@example.com', displayName: 'Old Account', role: 'member', status: 'disabled' },
];
const names = (list: AccessPerson[]) => list.map((p) => p.displayName);

test('no filter keeps everyone, in the order given', () => {
  assert.deepEqual(names(filterPeople(people, NO_ACCESS_FILTER)), ['Aisha Rahman', 'Ben Tan', 'Jane Lee', 'Old Account']);
});

test('people are filtered by where they are from and by account state, together', () => {
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, from: 'outside' })), ['Jane Lee']);
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, from: 'organisation' })), ['Aisha Rahman', 'Ben Tan', 'Old Account']);
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, account: 'active' })), ['Aisha Rahman', 'Jane Lee']);
  assert.deepEqual(names(filterPeople(people, { from: 'organisation', account: 'active', text: '' })), ['Aisha Rahman']);
});

test('search matches every word, in any case, across name, email and department', () => {
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, text: 'partnerco' })), ['Jane Lee']);
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, text: '  OPERATIONS aisha ' })), ['Aisha Rahman']);
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, text: 'aisha ben' })), []);
});

test('the tiles count people from the organisation and outside it, and each account state', () => {
  assert.deepEqual(accessCounts(people), { organisation: 3, outside: 1, active: 2, invited: 1, disabled: 1 });
  assert.deepEqual(accessCounts([]), { organisation: 0, outside: 0, active: 0, invited: 0, disabled: 0 });
});

test('the count line says how many are shown', () => {
  assert.equal(shownText(4, 4), '4 people');
  assert.equal(shownText(1, 1), '1 person');
  assert.equal(shownText(1, 4), 'Showing 1 of 4 people');
});

const alpha = { projectId: 'a', projectName: 'Newsletter trial' };
const beta = { projectId: 'b', projectName: 'Office move' };
const holder: AccessPerson = {
  ...people[0], displayName: 'Holder',
  access: [{ ...alpha, as: 'pm', state: 'active' }, { ...alpha, as: 'owner', state: 'active' }, { ...beta, as: 'member', state: 'on_hold' }],
};
const leader: AccessPerson = { ...people[1], displayName: 'Leader', access: [{ ...beta, as: 'audit', state: 'scheduled' }], leadership: [{ scopeKind: 'departments', names: ['Finance', 'IT'], state: 'active' }] };

test('the Projects column counts projects, not roles, and says when there is Leadership access (D196)', () => {
  assert.equal(projectsText(people[0]), 'None');
  assert.equal(projectsText(holder), '2');
  assert.equal(projectsText(leader), '1 and Leadership');
  assert.equal(projectsText({ ...leader, access: [] }), 'Leadership');
});

test('each line says the role or access, and its state when it is not simply Active (D196)', () => {
  assert.deepEqual(holder.access?.map(accessText), ['Project Manager', 'Owner', 'Member, On Hold']);
  assert.deepEqual(leader.access?.map(accessText), ['Audit access, starts later']);
  assert.equal(accessText({ ...beta, as: 'oversight', state: 'suspended' }), 'Oversight access, suspended');
  assert.deepEqual(leader.leadership?.map(leadershipText), ['Leadership access to departments: Finance, IT']);
  assert.equal(leadershipText({ scopeKind: 'organisation', names: [], state: 'scheduled' }), 'Leadership access to the whole organisation, starts later');
});

test('search also finds a project, a role and an access (D196)', () => {
  const all = [holder, leader];
  assert.deepEqual(names(filterPeople(all, { ...NO_ACCESS_FILTER, text: 'newsletter' })), ['Holder']);
  assert.deepEqual(names(filterPeople(all, { ...NO_ACCESS_FILTER, text: 'office move' })), ['Holder', 'Leader']);
  assert.deepEqual(names(filterPeople(all, { ...NO_ACCESS_FILTER, text: 'audit' })), ['Leader']);
});
