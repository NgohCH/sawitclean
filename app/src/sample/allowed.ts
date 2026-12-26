/**
 * What the sample project lets through to its own instance (D193): the pages of one project and the changes a person can
 * make there. A list of what is allowed, so a route added later stays out until it is named here.
 */
export type Verdict = { ok: true } | { ok: false; message: string };

const NOT_HERE = 'Not available in the sample project.';
const inReal = (what: string): string => `${NOT_HERE} In a real project, ${what}`;
const ID = '[0-9a-f-]{36}';
const pattern = (...paths: string[]): RegExp => new RegExp(`^/(?:${paths.join('|').replaceAll('ID', ID)})$`);

/** Refused with a word on what they do in a real project. Looked at before the lists below. */
const EXPLAINED: ReadonlyArray<[method: 'GET' | 'CHANGE' | 'ANY', paths: RegExp, message: string]> = [
  ['CHANGE', pattern(
    'projects/ID/(?:questions|reports)', 'projects/ID/ai/.+', '(?:sources|threads)/ID/summaries', 'threads/ID/(?:analyse|analyse-selected|minutes/draft)', 'notes/ID/versions/\\d+/extractions', 'extractions/ID/(?:compare|continue|review-found)',
    'questions/ID/reanswer', 'reports/ID/regenerate',
  ), inReal('AI works on this and shows its sources. The sample shows finished AI results.')],
  ['CHANGE', pattern('projects/ID/(?:invitations(?:/check)?|handover|members|grants|role-requests)', 'invitations/.+'), inReal('this is how you invite people and give them roles.')],
  ['ANY', pattern('projects/ID/imports/(?:template|preview)'), inReal('you can add tasks from an Excel file here.')],
  ['CHANGE', pattern('.+/upload', 'projects/ID/imports(?:/.+)?', 'projects/ID/outputs', 'projects/ID/outputs/ID/versions(?:/\\d+/file)?'), inReal('you can add a file here.')],
  ['ANY', pattern(
    'projects/ID/export(?:/save)?', 'notes/ID/versions/\\d+/original', 'projects/ID/outputs/ID/versions/\\d+/(?:open|download)', 'projects/ID/documents/[a-z_]+/versions/\\d+/export', 'reports/ID/versions/\\d+/markdown',
  ), inReal('you can open or download this.')],
  ['ANY', pattern('projects/ID/duplicate'), inReal('you can start a new project as a copy of this one.')],
];

const READ = pattern(
  'projects/ID(?:/.+)?', 'notes/ID(?:/versions/\\d+(?:/extractions)?)?', 'extractions/ID', 'threads/ID(?:/.+)?', 'messages/ID/versions', 'summaries/ID(?:/versions/\\d+)?', 'reports/ID(?:/versions/\\d+)?',
  'questions/ID', 'records/[a-z]+/ID(?:/restore-preview)?', 'sources/ID/restore-preview', 'series/ID', 'memberships/ID/findings', 'departments', 'report-types', 'stage-templates', 'approval-policy',
  'settings/analysis', 'resources/catalogue(?:/me)?', 'dashboard/me', 'projects',
);

const CHANGE = pattern(
  // The project: details, stages, status and settings.
  'projects/ID/(?:edit|setup|transition|archive|unarchive|stage|stages(?:/.+)?|settings/(?:finance|analysis)|output-settings|notification-settings(?:/preview)?|holidays(?:/.+)?|approval-policy(?:/pm-review)?)',
  // The PM guide and the project's documents.
  'projects/ID/guide/(?:mode|phase|items/[a-z_]+)', 'projects/ID/documents/[a-z_]+/(?:start|versions|restricted|skip|bring-back)',
  // Work: proposals, tasks, dates and records.
  'projects/ID/(?:proposals(?:/authorise-many)?|changes|bulk-changes(?:/check)?|deadline-review|reschedule|closure/.+|lessons(?:/.+)?)',
  'extractions/ID/items/ID/(?:review|edit|authorise)', 'extractions/ID/groups/ID/(?:settle|separate)', 'proposals/ID/[a-z]+', 'changes/(?:batch/)?ID/[a-z]+', 'review-flags/ID/clear', 'records/[a-z]+/ID/[a-z-]+(?:/ID/remove)?',
  // Notes, discussion and what AI already wrote.
  'projects/ID/(?:notes(?:/submissions)?|threads|feedback)', 'notes/ID/(?:versions(?:/\\d+/meeting-date)?|publish|return)', 'sources/ID/(?:delete|restore)', 'threads/ID/.+', 'messages/ID(?:/[a-z]+)?',
  'audiences/ID(?:/preview)?', 'feedback/ID/status', 'summaries/ID(?:/.+)?', 'reports/ID(?:/(?:share|unshare))?', 'questions/ID/(?:share|hide|unhide)', 'assist-review/[a-z]+/ID/[a-z]+',
  // Resources, money and outputs.
  'projects/ID/(?:resources/lines(?:/.+)?|finance/.+)', 'projects/ID/outputs/ID(?:/.+)?',
);

/** `path` as the web app sends it, with or without a query. */
export function allowed(method: string, path: string): Verdict {
  const address = path.split('?')[0];
  // Exactly as Kainow writes its own addresses: the router also takes capitals and a closing slash, which could slip past a pattern.
  if (/^(?:\/[a-z0-9_-]+)+$/.test(address)) {
    const kind = method === 'GET' ? 'GET' : 'CHANGE';
    const explained = EXPLAINED.find(([m, paths]) => (m === 'ANY' || m === kind) && paths.test(address));
    if (explained) return { ok: false, message: explained[2] };
    // Downloads that differ from their page only in the query, such as the resources report.
    if (/[?&]format=csv(?:&|$)/.test(path)) return { ok: false, message: inReal('you can open or download this.') };
    if (kind === 'GET' ? READ.test(address) : ['POST', 'PUT'].includes(method) && CHANGE.test(address)) return { ok: true };
    if (method === 'DELETE' && pattern('projects/ID/holidays/ID').test(address)) return { ok: true };
  }
  return { ok: false, message: NOT_HERE };
}
