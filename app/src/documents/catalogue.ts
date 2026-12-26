/**
 * The project documents Kainow offers (guided mode, spec A3): their keys, titles, phases and starter templates. Pure.
 * The words are the Product Owner's own; hints and examples are shown beside the text and never put in a document.
 */
export type DocumentKey = 'charter' | 'scope' | 'closing_report' | 'stakeholders' | 'communications' | 'quality' | 'changes' | 'procurement' | 'acceptance';
export type GuideMode = 'simplified' | 'complete';
export type Phase = 'initiating' | 'planning' | 'executing' | 'closing';
export const PHASES: readonly Phase[] = ['initiating', 'planning', 'executing', 'closing'];
export const PHASE_LABEL: Readonly<Record<Phase, string>> = { initiating: 'Initiating', planning: 'Planning', executing: 'Executing', closing: 'Closing' };

export interface Section {
  heading: string;
  hint: string;
  example?: string;
}

export interface DocumentDef {
  key: DocumentKey;
  title: string;
  mode: GuideMode;
  /** Where it stands on the guide's checklist. */
  phase: Phase;
  /** Reminders about it start when the project reaches this phase. */
  dueFrom: Phase;
  /** Kainow's own starter template; the Administrator may have changed it (templates.service.ts). */
  sections: readonly Section[];
}

const s = (heading: string, hint: string, example?: string): Section => (example === undefined ? { heading, hint } : { heading, hint, example });

export const DOCUMENTS: readonly DocumentDef[] = [
  {
    key: 'charter', title: 'Charter', mode: 'simplified', phase: 'initiating', dueFrom: 'initiating',
    sections: [
      s('Purpose', 'Why this project exists and what problem it solves.', 'Replace the current student portal before the 2027 intake.'),
      s('Objectives', 'Two to four results you can measure.', '90% of students register online by 1 March.'),
      s('In scope', 'What the project will deliver.', 'Online registration and fee statements.'),
      s('Not in scope', 'What people might expect but will not get. Writing it here prevents most later arguments.', 'Alumni accounts.'),
      s('Key people', 'Who is responsible, who decides and who must be consulted.'),
      s('Main milestones', 'Three to six dates that matter.', 'Pilot with one faculty: 15 January.'),
      s('Budget', 'The amount asked for and where it comes from. If only managers should see it, mark this document Restricted.'),
      s('Biggest risks', 'The three to five things most likely to go wrong.', 'The supplier delivers late.'),
      s('How we will know it succeeded', 'What the Owner will check at the end.', 'No paper forms in the March intake.'),
    ],
  },
  {
    key: 'scope', title: 'Scope statement', mode: 'simplified', phase: 'planning', dueFrom: 'planning',
    sections: [
      s('Deliverables', 'Each thing the project hands over.', 'A tested registration page.'),
      s('Included', 'The work needed to produce them.', 'Moving two years of student records.'),
      s('Not included', 'Work others will do, or nobody will.', 'Training for branch campuses.'),
      s('Acceptance criteria', 'How each deliverable will be judged complete.', '500 students can register in one hour.'),
      s('Assumptions', 'What you believe is true but have not confirmed.', 'The finance system stays unchanged this year.'),
      s('Constraints', 'Fixed limits: dates, money, people, rules.', 'Go live before 1 March.'),
    ],
  },
  {
    key: 'closing_report', title: 'Closing report', mode: 'simplified', phase: 'closing', dueFrom: 'closing',
    sections: [
      s('Results against objectives', 'Take each objective in the charter and say what happened.', '93% registered online; the target was 90%.'),
      s('Acceptance', 'Who accepted the deliverables, and when.'),
      s('Final cost and dates', 'Planned and actual, with reasons for any difference.'),
      s('Unfinished work', 'What remains and who has it now.'),
      s('Handover', 'Who runs the result from now on, and what they were given.'),
      s('Lessons', 'The most useful things to repeat or avoid.', 'Book the pilot users a month earlier.'),
    ],
  },
  {
    key: 'stakeholders', title: 'Stakeholder list', mode: 'complete', phase: 'initiating', dueFrom: 'initiating',
    sections: [
      s('People and groups', 'Everyone affected or able to affect the project.'),
      s('Interest', 'What each one wants or worries about.'),
      s('Influence', 'How much each can help or stop the work.'),
      s('How to involve them', 'Inform, consult or decide, and how often.'),
    ],
  },
  {
    key: 'communications', title: 'Communications plan', mode: 'complete', phase: 'planning', dueFrom: 'planning',
    sections: [
      s('Who needs what', 'The information each group needs.'),
      s('How often', 'The rhythm for each.'),
      s('How', 'The meeting, email or page used.'),
      s('Who sends it', 'One named person for each.'),
    ],
  },
  {
    key: 'quality', title: 'Quality plan', mode: 'complete', phase: 'planning', dueFrom: 'planning',
    sections: [
      s('Standards', 'The rules or expectations the work must meet.'),
      s('Checks', 'What will be checked, and when.'),
      s('Who checks', 'Someone other than the person who did the work, where possible.'),
      s('When something fails', 'How it is recorded, fixed and checked again.'),
    ],
  },
  {
    key: 'changes', title: 'Change plan', mode: 'complete', phase: 'planning', dueFrom: 'planning',
    sections: [
      s('Raising a change', 'Who may ask, and how.'),
      s('Assessing it', 'The effect on scope, time, cost and risk.'),
      s('Deciding', 'Who approves what size of change.'),
      s('Telling people', 'Who must know, and how.'),
    ],
  },
  {
    key: 'procurement', title: 'Procurement plan', mode: 'complete', phase: 'planning', dueFrom: 'planning',
    sections: [
      s('What to buy', 'Goods and services from outside.'),
      s('How suppliers are chosen', 'Quotes, tender or existing contract.'),
      s('Dates', 'When each is needed and ordered.'),
      s('Who manages each supplier', 'One named person.'),
    ],
  },
  {
    // Nobody can finish it on the first day of the work, so it is reminded about only at closing.
    key: 'acceptance', title: 'Acceptance record', mode: 'complete', phase: 'executing', dueFrom: 'closing',
    sections: [
      s('Deliverables', 'Each item handed over.'),
      s('Accepted by', 'Name and role.'),
      s('Date', 'When it was accepted.'),
      s('Conditions', 'Anything still to be done.'),
    ],
  },
];

export const DOCUMENT_KEYS: readonly DocumentKey[] = DOCUMENTS.map((d) => d.key);
export const definition = (key: string): DocumentDef | undefined => DOCUMENTS.find((d) => d.key === key);
