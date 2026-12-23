import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const view = (name: string) => readFileSync(new URL(`../views/${name}.tsx`, import.meta.url), 'utf8');

test('a project’s header and About box call its kind "Type of project", as the new-project form does, not "Stages" beside "Stage"', () => {
  assert.match(view('NewProjectForm'), /Type of project/);
  assert.match(view('ProjectHeader'), /<dt>Type of project<\/dt><dd>\{project\.stageTemplate\.name\}/);
  assert.match(view('ProjectPage'), /term: 'Type of project', value: project\.stageTemplate\?\.name/);
  assert.doesNotMatch(view('ProjectHeader') + view('ProjectPage'), /<dt>Stages<\/dt>|term: 'Stages'/);
});
