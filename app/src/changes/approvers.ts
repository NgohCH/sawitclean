/** Who may approve which request, and as what. Pure. */
import type { ProjectContext } from '../projects/access.service';
import { decide } from '../projects/matrix';
import { type ProjectRole, membershipState } from '../projects/membership';

export const SWITCHED_OFF = 'In this project only the Owner or a Sponsor can accept or reject AI proposals.';

/** The people holding this role Active today. */
const holding = (ctx: ProjectContext, role: ProjectRole): string[] =>
  ctx.rows.filter((m) => m.role === role && membershipState(m, ctx.today) === 'active').map((m) => m.userId);

/** People holding an Active Owner or Sponsor membership today: the ones who may approve (each counts once). */
export const eligibleApprovers = (ctx: ProjectContext): string[] => [...new Set([...holding(ctx, 'owner'), ...holding(ctx, 'sponsor')])];

/** A request to authorise what the AI extracted: the one kind the Project Manager may also approve. */
export const isAiProposal = (r: { kind: string; targetKind: string }): boolean => r.kind === 'authorise_proposal' && r.targetKind === 'extraction_item';

/** Who may approve this request: Owner and Sponsors, and for an AI proposal the Project Manager, unless switched off. */
export function approversFor(ctx: ProjectContext, r: { kind: string; targetKind: string }): string[] {
  const eligible = eligibleApprovers(ctx);
  if (!isAiProposal(r) || ctx.pmReviewsAi === false) return eligible;
  return [...new Set([...eligible, ...holding(ctx, 'pm')])];
}

/** The approvals that count now: those of people who may still approve the request. */
export function countedApprovals<T extends { approverId: string }>(ctx: ProjectContext, r: { kind: string; targetKind: string }, given: T[]): T[] {
  const approvers = new Set(approversFor(ctx, r));
  return given.filter((a) => approvers.has(a.approverId));
}

/** The role this person acts in: someone who is also the Owner or a Sponsor acts as that. */
export function actingAs(ctx: ProjectContext, userId: string): 'owner' | 'sponsor' | 'pm' | null {
  return (['owner', 'sponsor', 'pm'] as const).find((role) => holding(ctx, role).includes(userId)) ?? null;
}

/** Whether this person's rejection of the request rejects the proposal itself: only when they act as Project Manager. */
export const rejectionEndsProposal = (ctx: ProjectContext, r: { kind: string; targetKind: string }, userId: string): boolean =>
  isAiProposal(r) && actingAs(ctx, userId) === 'pm';

/** Whether the person asking may accept and reject AI proposals here now. */
export function mayReviewAi(ctx: ProjectContext): { allowed: true } | { allowed: false; reason: string } {
  const verdict = decide({ action: 'ai_proposal.review', roles: ctx.roles, status: ctx.project.status });
  if (!verdict.allowed) return verdict;
  const onlyAsPm = !ctx.roles.some((r) => r === 'owner' || r === 'sponsor');
  return onlyAsPm && ctx.pmReviewsAi === false ? { allowed: false, reason: SWITCHED_OFF } : { allowed: true };
}
