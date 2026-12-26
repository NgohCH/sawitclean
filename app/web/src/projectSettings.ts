import { PM_REVIEWS_AI } from './changes.ts';
import { plural } from './format.ts';
import type { SettingRow } from './ui/settingRows.ts';

/** One line of a project's "At a glance" table: a value in force, where it comes from and who may change it. */
export interface GlanceRow { key: string; setting: string; value: string; warning?: string; source: string; who: string }

export const YOURS = 'You may change this.';

/**
 * Where the action-item email schedule comes from (audit L34). There is no organisation schedule: a project has its own
 * or none. "Set for this project" beside "The Administrator has not allowed projects to change this" read as a
 * contradiction, so a schedule kept from before says so, and no schedule says "Not set".
 */
export function digestSource(scheduled: boolean, projectsMayChange: boolean): string {
  if (!scheduled) return 'Not set';
  return projectsMayChange ? 'Set for this project' : 'Set for this project before the Administrator stopped projects changing it';
}

/** A project's approval settings; `own`: it set its own count. The count and the switch may be changed by different people. */
export interface ApprovalSettings { effective: number; own: boolean; mayEdit: boolean; pmReviewsAi: boolean; mayEditPmReview: boolean }

/** The two values of the Approvals box. */
export const approvalRows = (a: ApprovalSettings): SettingRow[] => [
  { key: 'approvals', readOnly: !a.mayEdit, label: 'Approvals needed in this project', value: `${a.effective}${a.own ? '' : ', from the organisation'}` },
  { key: 'pmReview', readOnly: !a.mayEditPmReview, label: PM_REVIEWS_AI, value: a.pmReviewsAi ? 'On' : 'Off' },
];

export interface MovedSettings {
  /** The rows already built (calendar, reminders, analysis, outputs, finance, contract). */
  existing: GlanceRow[];
  /** The project's approval count; null when it could not be read (the Overview then showed nothing). */
  approvals: ApprovalSettings | null;
  /** The owning department; null unless the person is an Administrator (the only one who saw it as a box). */
  department: { name: string; mayEdit: boolean } | null;
  /** Record deletion; null when the person was not shown the box. */
  recordDeletion: { delegated: boolean; mayEdit: boolean } | null;
}

/** The existing rows, then Approvals needed, whether the Project Manager may decide AI proposals, Owning department and Record deletion (those the person may see), in the words the Overview used. */
export function projectGlanceRows(input: MovedSettings): GlanceRow[] {
  const rows = [...input.existing];
  const { approvals, department, recordDeletion } = input;
  if (approvals) {
    rows.push({
      key: 'approvals',
      setting: 'Approvals needed',
      value: plural(approvals.effective, 'approval'),
      source: approvals.own ? 'Set for this project' : 'The organisation',
      who: approvals.mayEdit ? YOURS : 'You may not change this.',
    });
    rows.push({
      key: 'pmReview',
      setting: PM_REVIEWS_AI,
      value: approvals.pmReviewsAi ? 'On' : 'Off',
      source: 'Set for this project',
      who: approvals.mayEditPmReview ? YOURS : 'An Owner or Sponsor changes it.',
    });
  }
  if (department) {
    rows.push({
      key: 'department',
      setting: 'Owning department',
      value: department.name,
      source: 'Set for this project',
      who: department.mayEdit ? YOURS : 'Only an Enterprise Administrator can move a project to another department.',
    });
  }
  if (recordDeletion) {
    rows.push({
      key: 'recordDeletion',
      setting: 'Record deletion',
      value: recordDeletion.delegated ? 'Project Manager allowed' : 'Owners and Sponsors only',
      source: 'Set for this project',
      who: recordDeletion.mayEdit ? YOURS : 'An Owner or Sponsor changes it.',
    });
  }
  return rows;
}
