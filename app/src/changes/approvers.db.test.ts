import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { loadProjectContexts } from '../dashboards/project-contexts';
import { ProjectAccess } from '../projects/access.service';
import { SKIP_NO_DB } from '../testing/db';
import { seedProject, seedUser } from '../testing/projects';
import { type TestApp, startTestApp } from '../testing/http';

describe('the switch for the Project Manager and AI proposals', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let pm: string;
  let projectId: string;

  before(async () => {
    t = await startTestApp();
    pm = await seedUser(t.pool, 'pm@example.org');
    projectId = await seedProject(t.pool, { status: 'active', members: [{ userId: pm, role: 'pm' }] });
  });
  after(async () => {
    await t?.close();
  });

  test('is on for a project unless turned off, however its context is loaded', async () => {
    const access = new ProjectAccess(t.pool, () => new Date());
    const user = { id: pm, role: 'user' } as Parameters<ProjectAccess['load']>[1];
    const both = async () => [
      (await access.load(projectId, user))?.pmReviewsAi,
      (await loadProjectContexts(t.pool, user, [projectId], access.today())).get(projectId)?.ctx.pmReviewsAi,
    ];
    assert.deepEqual(await both(), [true, true]);
    await t.pool.query(`UPDATE projects SET pm_reviews_ai = false WHERE id = $1`, [projectId]);
    assert.deepEqual(await both(), [false, false]);
  });

  test('a change of the switch can be kept in the approval policy history', async () => {
    await t.pool.query(
      `INSERT INTO approval_policy_changes (id, project_id, field, old_value, new_value, reason, actor_id, at)
       VALUES ($1, $2, 'pm_reviews_ai', 'true', 'false', 'Why', $3, now())`,
      [uuidv7(), projectId, pm],
    );
  });
});
