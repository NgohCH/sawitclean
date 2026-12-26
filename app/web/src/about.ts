/**
 * The About page: what Kainow does and how it keeps work governed and confidential, then (V0.1 hardening, R20) its version, its licence, the link to the source code of the running version
 * (AGPL-3.0 section 13 offers it to everyone using Kainow over a network) and the notice files the server serves. Read from
 * GET /about, which needs no sign-in; when it cannot be read the page still names the licence and the public repository.
 */

export const ABOUT_HREF = '#/about';

/** The public repository: the source link when the server's own answer cannot be read. */
export const PUBLIC_SOURCE_URL = 'https://github.com/NgohCH/sawitclean';

export const COPYRIGHT = 'Copyright (C) 2026 Ngoh Chee Hung';

/** What Kainow is about, in one line. */
export const ABOUT_LEAD = 'Kainow turns what people say in meetings and discussions into work that someone is accountable for.';

/** `stress`: shown across the page, with the accent colour on its edge. */
export interface AboutFeature { title: string; text: string; points: readonly string[]; stress?: true }

/** What Kainow offers, in the order the page shows it. Seen before sign-in too, so nothing here is about this installation. */
export const ABOUT_FEATURES: readonly AboutFeature[] = [
  {
    title: 'With AI',
    text: 'AI does the reading and the first draft. People decide.',
    points: [
      'It reads your minutes and discussions and proposes tasks, decisions, questions and risks, each with the exact words it came from.',
      'It answers questions about a project and lists the sources it used.',
      'It drafts minutes, summaries, status reports and specifications for you to correct.',
      'It never makes up a person or a date, and nothing it writes counts until a person approves it.',
    ],
  },
  {
    title: 'Without AI',
    text: 'Kainow works in full without AI. Only the AI reading, answers and drafts are missing.',
    points: [
      'People propose tasks, decisions, questions and risks themselves, or import tasks from a spreadsheet.',
      'Approvals, the Work board, timeline, meetings, reminders, outputs and budget all work the same.',
      'Your organisation decides whether to use AI, in which projects, and how much it may spend.',
    ],
  },
  {
    title: 'Everything starts with a project',
    text: 'Most features live inside a project. Until you belong to one, you will not see them. These open once you do:',
    stress: true,
    points: [
      'Work: tasks and subtasks, the board, the timeline, repeating tasks and what a delay moves.',
      'Records: decisions, open questions, risks and lessons, each with its history.',
      'Notes, minutes, meetings and discussion.',
      'Outputs and their approval, people and resources, and the budget.',
      'No project yet? Ask a Project Manager to invite you. People in the organisation can also create a project.',
    ],
  },
  {
    title: 'Governance',
    text: 'It is always clear who agreed to what, and why.',
    points: [
      'An Owner or a Sponsor authorises proposals. The Project Manager may also accept what the AI proposes, unless they turn that off. Each authorised task has one person responsible and a due date.',
      'Changes to approved work are proposed and approved too.',
      'Every change is kept with who made it and when. Nothing is silently overwritten.',
      'In a project of seven or more people, the Project Manager, Owner and Sponsors must be different people.',
    ],
  },
  {
    title: 'Confidentiality',
    text: 'People see only what they are allowed to see, everywhere in Kainow.',
    points: [
      'A project is open only to its people. Administrators run Kainow, but cannot read a project they have no role in.',
      'A note can be restricted to the project’s leaders and the people they name. Search, AI answers and exports follow the same limits.',
      'Text that looks like a password or key is held back before others can read it.',
      'External partners see only the projects they were invited to.',
    ],
  },
  {
    title: 'Role-based access control (RBAC)',
    text: 'Your role in each project decides what you can see and do there.',
    points: [
      'A Member works on their own tasks, a Project Manager runs the project, and an Owner or Sponsor authorises people’s proposals and changes.',
      'You can have a different role in each project.',
      'Audit and Oversight access is read-only and ends on a set date.',
    ],
  },
];

export const LICENCE_STATEMENT =
  'Kainow is free software: you can redistribute it and change it under the terms of the GNU Affero General Public License, ' +
  'version 3 only (AGPL-3.0-only). It comes with no warranty.';

export const SOURCE_STATEMENT =
  'Everyone who uses Kainow, including over a network, may have its source code. The link below is the source of the version running here.';

export interface AboutInfo {
  name: string;
  version: string;
  licence: string;
  sourceUrl: string;
  notices: { licence: string | null; notice: string | null; thirdParty: string | null };
}

/** What the page shows before, or without, the server's answer. */
export const FALLBACK_ABOUT: AboutInfo = {
  name: 'Kainow',
  version: '',
  licence: 'AGPL-3.0-only',
  sourceUrl: PUBLIC_SOURCE_URL,
  notices: { licence: '/LICENSE.txt', notice: '/NOTICE.txt', thirdParty: '/THIRD-PARTY-NOTICES.txt' },
};

const isWebAddress = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\/\S+$/i.test(u);
const isServedPath = (u: unknown): u is string => typeof u === 'string' && /^\/[A-Za-z0-9._-]+\.txt$/.test(u);

/**
 * The server's answer, checked: an address that is not a web address (or a served notice path) is not linked, and a
 * missing source address falls back to the public repository, so the page never loses the offer of source.
 */
export function readAbout(raw: unknown): AboutInfo {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof AboutInfo, unknown>>;
  const n = (r.notices && typeof r.notices === 'object' ? r.notices : {}) as Record<string, unknown>;
  return {
    name: 'Kainow',
    version: typeof r.version === 'string' && r.version !== 'unknown' ? r.version : '',
    licence: typeof r.licence === 'string' && r.licence ? r.licence : FALLBACK_ABOUT.licence,
    sourceUrl: isWebAddress(r.sourceUrl) ? r.sourceUrl : PUBLIC_SOURCE_URL,
    notices: {
      licence: isServedPath(n.licence) ? n.licence : null,
      notice: isServedPath(n.notice) ? n.notice : null,
      thirdParty: isServedPath(n.thirdParty) ? n.thirdParty : null,
    },
  };
}

/** "Version 1.2.3", or "a development build" for 0.0.0 and an unknown version. */
export function versionLine(info: AboutInfo): string {
  if (!info.version) return 'Version not known';
  if (info.version === '0.0.0') return 'Development build (0.0.0), not a release';
  return `Version ${info.version}`;
}

export interface AboutLink {
  label: string;
  href: string;
  /** Said after the link: what it opens. */
  note: string;
  external: boolean;
}

/** The links of the page, in order: the source code, then each notice file this installation has. */
export function aboutLinks(info: AboutInfo): AboutLink[] {
  const links: AboutLink[] = [{ label: 'Source code', href: info.sourceUrl, note: 'opens the code repository in a new tab', external: true }];
  if (info.notices.licence) links.push({ label: 'Licence (GNU AGPL-3.0)', href: info.notices.licence, note: 'plain text', external: false });
  if (info.notices.notice) links.push({ label: 'Copyright notice', href: info.notices.notice, note: 'plain text', external: false });
  if (info.notices.thirdParty) links.push({ label: 'Third-party notices', href: info.notices.thirdParty, note: 'the licences of the components Kainow includes, plain text', external: false });
  return links;
}
