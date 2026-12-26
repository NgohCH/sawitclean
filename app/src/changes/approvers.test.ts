import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MembershipRecord, ProjectContext } from '../projects/access.service';
import type { ProjectStatus } from '../projects/matrix';
import type { ProjectRole } from '../projects/membership';
import { actingAs, approversFor, eligibleApprovers, isAiProposal, mayReviewAi } from './approvers';

const OWNER = 'owner';
const SPONSOR = 'sponsor';
const PM = 'pm';
const DEPUTY = 'deputy';
const TODAY = '2026-12-25';

const member = (userId: string, role: ProjectRole, over: Partial<MembershipRecord> = {}): MembershipRecord => ({
  id: `${userId}-${role}`, userId, role, startsOn: '2026-01-01', expiresOn: null, revokedAt: null, heldAt: null, restoredAt: null,
  displayName: userId, email: `${userId}@example.org`, ...over,
});

const context = (rows: MembershipRecord[], viewerId = OWNER, status: ProjectStatus = 'active'): ProjectContext => ({
  project: { id: 'p', status, createdOn: '2026-01-01' },
  roles: rows.filter((r) => r.userId === viewerId).map((r) => r.role),
  isAdmin: false, rows, today: TODAY, missingAccountability: false, missingRoles: [], onHold: false, grants: [], grantKinds: [], viewerId,
});

const rows = [member(OWNER, 'owner'), member(SPONSOR, 'sponsor'), member(PM, 'pm'), member(DEPUTY, 'deputy_pm')];
const ctx = context(rows);
const bothRoles = context([member(OWNER, 'owner'), member(OWNER, 'pm')]);
const asPm = (status: ProjectStatus) => context(rows, PM, status);
const asDeputy = (status: ProjectStatus) => context(rows, DEPUTY, status);

const ai = { kind: 'authorise_proposal', targetKind: 'extraction_item' };
const human = { kind: 'authorise_proposal', targetKind: 'human_proposal' };

test('an AI proposal is a request to authorise an extraction item', () => {
  assert.equal(isAiProposal(ai), true);
  assert.equal(isAiProposal(human), false);
  assert.equal(isAiProposal({ kind: 'amend_task', targetKind: 'extraction_item' }), false);
});

test('the PM approves AI proposals only', () => {
  assert.deepEqual(approversFor(ctx, ai).sort(), [OWNER, SPONSOR, PM].sort());
  assert.deepEqual(approversFor(ctx, human), [OWNER, SPONSOR]);
  assert.deepEqual(approversFor(ctx, { kind: 'cancel_task', targetKind: 'task' }), [OWNER, SPONSOR]);
  assert.deepEqual(approversFor({ ...ctx, pmReviewsAi: false }, ai), [OWNER, SPONSOR]);
  assert.deepEqual(eligibleApprovers(ctx), [OWNER, SPONSOR]);
});

test('only a Project Manager Active today approves', () => {
  for (const over of [{ revokedAt: new Date() }, { heldAt: new Date() }, { expiresOn: '2026-12-24' }, { startsOn: '2026-12-26' }]) {
    const lapsed = context([member(OWNER, 'owner'), member(PM, 'pm', over)]);
    assert.deepEqual(approversFor(lapsed, ai), [OWNER], JSON.stringify(over));
    assert.equal(actingAs(lapsed, PM), null, JSON.stringify(over));
  }
});

test('one person with two roles counts once and acts as Owner', () => {
  assert.deepEqual(approversFor(bothRoles, ai), [OWNER]);
  assert.equal(actingAs(bothRoles, OWNER), 'owner');
  assert.equal(actingAs(context([member(SPONSOR, 'pm'), member(SPONSOR, 'sponsor')]), SPONSOR), 'sponsor');
  assert.equal(actingAs(ctx, PM), 'pm');
  assert.equal(actingAs(ctx, DEPUTY), null);
});

test('mayReviewAi', () => {
  assert.equal(mayReviewAi(asPm('active')).allowed, true);
  assert.equal(mayReviewAi(asPm('planned')).allowed, true);
  assert.deepEqual(mayReviewAi(asPm('draft')), {
    allowed: false,
    reason: 'Only the Project Manager, the Owner or a Sponsor can accept or reject AI proposals, and only while the project is Planned or Active.',
  });
  assert.equal(mayReviewAi(asDeputy('active')).allowed, false);
  assert.deepEqual(mayReviewAi({ ...asPm('active'), pmReviewsAi: false }), {
    allowed: false, reason: 'In this project only the Owner or a Sponsor can accept or reject AI proposals.',
  });
  // The switch is about the Project Manager only: the Owner, also as Project Manager, is not stopped by it.
  assert.equal(mayReviewAi({ ...ctx, pmReviewsAi: false }).allowed, true);
  assert.equal(mayReviewAi({ ...bothRoles, pmReviewsAi: false }).allowed, true);
});
