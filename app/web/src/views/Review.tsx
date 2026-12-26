import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { QuarantineNote, ReportSecret } from './ReportSecret.tsx';
import { ApiError, api, type Comparison, type Group, type Item, type Kind, type Project, type Run } from '../api.ts';
import { FeedbackButton } from './Feedback.tsx';
import { AuthoriseForm, type Person } from './AuthoriseForm.tsx';
import { ProjectCalendarProvider } from './ProjectCalendar.tsx';
import { ChangeRequestPanel, pendingAuthorisation, useRequests } from './ChangeRequest.tsx';
import { aiApproversLine, waitingLine, type RequestView } from '../changes.ts';
import { type AlreadyAuthorised, alreadyAuthorisedLine } from '../authoriseMany.ts';
import { plural } from '../format.ts';
import { KINDS, correctionLine, kindWord, needsReason, originalLine, setAsideWarning } from '../ui/corrections.ts';
import { REVIEW_STATUS_LABEL, reviewMark } from '../records.ts';
import { canMarkByOffset, occurrenceChoiceText } from '../discussion.ts';
import { cardForKey, keysHint, mayAct, mayTakeFocus, openingSelection, reviewOwnsKey, stepCard } from '../reviewKeys.ts';
import { buildSegments, contextAround, markedSpan } from '../segments.ts';
import { recordHref } from '../proposalLinks.ts';
import { useFocusItem } from './useFocusItem.ts';
import { type EditFields, blocksApproval, dueLine, editFormFrom, meetingDateLine } from '../due.ts';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';
import { incompleteText } from '../extractionRuns.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import type { Meaning } from '../ui/meanings.ts';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';
import { type Draft, carryDrafts, comparisonLine, firstChoice, foundNothing, holdGroups, mayLookForRepeats, refusalText, rowsOf, settleBody, settledText, tallyText } from '../proposalGroups.ts';
import { AlsoSaid, ProposalGroup } from './ProposalGroup.tsx';
import { Evidence, NOT_IN_NOTES, WordingFields } from './ProposalParts.tsx';

interface RunView {
  projectId: string;
  run: Run;
  source: { sourceId: string; title: string; versionNo: number; sourceKind: string; threadId: string | null; opens?: boolean };
  items: Item[];
  groups: Group[];
  comparison: Comparison;
  /** What this viewer may do here; note says why approving is not open to them, when it is not. */
  permissions: { approve: boolean; reject: boolean; edit: boolean; note: string | null };
}

const STATUS_LABEL = REVIEW_STATUS_LABEL;
/** The review state of a proposal as a status label: Approve and Reject are plain buttons, so the state shows here (spec §6). */
const REVIEW_MEANING: Record<keyof typeof REVIEW_STATUS_LABEL, Meaning> = { pending: 'review', approved: 'ok', rejected: 'failing' };

/** `focusId`: the proposal its address names, selected, scrolled to and focused once everything has loaded. */
export function Review({ runId, focusId, meId }: { runId: string; focusId?: string; meId: string }) {
  const [view, setView] = useState<RunView | null>(null);
  const [text, setText] = useState<string | null>(null);
  // The source text was read, or could not be.
  const [textTried, setTextTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // For a quote that repeats: the place the reviewer has picked (an index into the item's occurrences).
  const [pick, setPick] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());
  // The proposal being corrected, and what has been typed so far (type and reason as well as the wording, D130).
  const [editing, setEditing] = useState<(EditFields & { id: string; focusDue: boolean; kind: Kind; reason: string }) | null>(null);
  // Below 900 px the notes open in their own view: the proposal whose passage is being shown there.
  const [sourceFor, setSourceFor] = useState<string | null>(null);
  // A repeat whose passage was chosen under the proposal kept instead of it; it shows while that proposal is selected.
  const [repeat, setRepeat] = useState<{ under: string; id: string } | null>(null);
  const [mayLook, setMayLook] = useState(false);
  // Groups arrived while a form was open in the list; they are asked for again once it is closed.
  const [held, setHeld] = useState(false);
  // The combined wordings being edited, by group; and what became of those whose group was replaced or went.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [draftNotes, setDraftNotes] = useState<{ id: string; text: string; focus: boolean }[]>([]);
  // The meeting date being typed, while the banner's input is open.
  const [meetingInput, setMeetingInput] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The proposal whose Authorise form is open, and the project's people to choose from.
  const [authorising, setAuthorising] = useState<string | null>(null);
  // The proposal whose reject form is open, and the reason typed so far.
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  const reasonBox = useRef<HTMLTextAreaElement | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  // The organisation's hours in a working day, for estimates written in days; 8 until it is read (C129).
  const [hoursPerDay, setHoursPerDay] = useState(8);
  // Authorisations already waiting for more approvers (a second Owner sees the request, not a fresh form).
  const { requests, reload: reloadRequests } = useRequests(view?.projectId);
  useEffect(() => {
    if (!view?.projectId) return;
    api.get<{ hoursPerDay?: number }>(`/projects/${view.projectId}/records`).then((r) => setHoursPerDay(r.hoursPerDay ?? 8), () => undefined);
    api.get<{ project: Project }>(`/projects/${view.projectId}`).then(
      (r) => {
        setMayLook(mayLookForRepeats(r.project));
        const live = r.project.memberships.filter((m) => m.state === 'active' || m.state === 'scheduled');
        setPeople([...new Map(live.map((m) => [m.userId, { userId: m.userId, displayName: m.displayName, email: m.email }])).values()]);
      },
      () => setPeople([]),
    );
  }, [view?.projectId]);

  // A refusal or a "someone else got there first" that belongs to one proposal, shown at its card (M10, H1).
  const [cardNote, setCardNote] = useState<{ id: string; tone: 'error' | 'warning'; text: string; focus?: boolean } | null>(null);
  const clearNotes = useCallback(() => {
    setCardNote(null);
    setDraftNotes([]);
  }, []);
  const cards = useRef(new Map<string, HTMLElement>());
  /** Whether a form of any kind is open in the list, but for the rows of the proposals named. */
  const formOpen = useCallback((except: string[] = []) => [...cards.current].some(([id, card]) => !except.includes(id) && card.querySelector('form, .edit-form') !== null), []);
  /** Every whole answer about the run comes in here, so no group ever takes away a card in which someone is writing. `acting`: the group it is about. */
  const receive = useCallback((fresh: Partial<RunView>, acting?: Group) => {
    const hold = formOpen(acting?.memberIds);
    setHeld(hold);
    setView((v) => {
      const next = { ...v, ...fresh } as RunView;
      return v && hold ? holdGroups(v, next, acting?.id ?? null) : next;
    });
  }, [formOpen]);
  /**
   * A 409 means the proposal changed under this reviewer (another reviewer acted first): the run is read again so the
   * card shows where it now stands, and the refusal is shown at the card rather than at the top of the page (M10).
   */
  const refusedAtCard = useCallback(
    async (id: string, e: unknown, fallback: string, focus = false) => {
      if (e instanceof ApiError && e.status === 409) {
        reloadRequests();
        const fresh = await api.get<RunView>(`/extractions/${runId}`).catch(() => null);
        if (fresh) receive(fresh);
        setCardNote({ id, tone: 'error', text: refusalText(e.message, fresh !== null), focus });
        return;
      }
      setError(e instanceof ApiError ? e.message : fallback);
    },
    [runId, reloadRequests, receive],
  );

  /** Authorise one proposal into its record; on success reload the run so the card shows it. */
  const authorise = useCallback(
    async (item: Item, body: Record<string, unknown>) => {
      if (!view) return false;
      setError(null);
      clearNotes();
      try {
        const r = await api.post<{ record?: { kind: string }; request?: RequestView; delivered?: boolean; alreadyAuthorised?: AlreadyAuthorised }>(`/extractions/${runId}/items/${item.id}/authorise`, {
          sourceVersionId: view.run.sourceVersionId,
          occurrence: item.quoteMatches > 1 ? pick[item.id] : undefined,
          editId: item.editId,
          ...body,
        });
        receive(await api.get<RunView>(`/extractions/${runId}`));
        setAuthorising(null);
        reloadRequests();
        if (r.request) setNotice(`${waitingLine(r.request)}. ${aiApproversLine(r.request)}`);
        else if (r.alreadyAuthorised) {
          // Someone else got there first (H1): say who, and that these choices were not applied. The card links to it.
          const line = alreadyAuthorisedLine(r.alreadyAuthorised, meId);
          setNotice(line);
          setCardNote({ id: item.id, tone: 'warning', text: line });
        } else setNotice(r.delivered === false ? 'Authorised. The invitation email was not sent; send it again from People.' : `Authorised: a ${r.record?.kind ?? 'record'} is now on the Work tab.`);
        return true;
      } catch (e) {
        await refusedAtCard(item.id, e, 'It was not authorised. Try again.', true);
        return false;
      }
    },
    [view, runId, pick, reloadRequests, meId, refusedAtCard, receive, clearNotes],
  );
  const root = useRef<HTMLDivElement>(null);
  const marks = useRef(new Map<string, HTMLElement>());
  const sourceBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get<RunView>(`/extractions/${runId}`).then(
      async (v) => {
        setView(v);
        // The page of a Deleted or held source does not answer: the proposals are shown without its text.
        if (v.source.opens === false) return;
        const t = await api.get<{ version: { text: string } }>(`/notes/${v.source.sourceId}/versions/${v.source.versionNo}`);
        setText(t.version.text);
      },
    ).catch((e: Error) => setError(e.message)).finally(() => setTextTried(true));
  }, [runId]);

  const saveMeeting = useCallback(async () => {
    if (!view || meetingInput === null) return;
    setError(null);
    clearNotes();
    try {
      await api.post(`/notes/${view.source.sourceId}/versions/${view.source.versionNo}/meeting-date`, { meetingDate: meetingInput });
      receive(await api.get<RunView>(`/extractions/${runId}`));
      setMeetingInput(null);
      setNotice('Saved. The due dates were worked out again from this meeting date.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The meeting date was not saved. Try again.');
    }
  }, [view, meetingInput, runId, receive, clearNotes]);

  const items = view?.items ?? [];
  // A discussion transcript is shown with hidden and deleted messages masked, so its quote offsets no longer fit the text: no passage is marked there.
  const offsetsFit = canMarkByOffset(view?.source.sourceKind);
  const segments = useMemo(
    () => (text === null ? [] : buildSegments(text, offsetsFit ? items.map((i) => ({ id: i.id, ...markedSpan(i, pick[i.id]) })) : [])),
    [text, items, pick, offsetsFit],
  );
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const numberOf = (id: string) => items.findIndex((i) => i.id === id) + 1;
  const groups = view?.groups ?? [];
  const rows = rowsOf(items, groups);
  const rowIds = rows.map((r) => ('group' in r ? r.members[0].id : r.item.id));
  /** The row a proposal is in: a group goes by its first member. */
  const rowOf = (id: string | null) => rows.flatMap((r) => ('group' in r && r.members.some((m) => m.id === id) ? [r.members[0].id] : []))[0] ?? id;

  // The address is followed once, when the run is there or the address changes; whatever the reader does after that stands.
  const moved = useRef(false);
  const loaded = view !== null;
  const missing = loaded && openingSelection(items.map((i) => i.id), focusId, null).missing;
  useEffect(() => {
    if (!loaded) return;
    moved.current = false;
    // A group that opens with its combined wording chosen shows the passage that wording is based on.
    const opens = groups.find((g) => g.memberIds[0] === items[0]?.id && firstChoice(g) !== null && view.permissions.reject)?.anchorId ?? null;
    setSelected((cur) => openingSelection(items.map((i) => i.id), focusId, cur ?? opens).selected);
    // Only opening the address moves the reader; later refreshes of the run do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, loaded]);
  /** Brings a proposal's passage into the notes pane without moving the page, which stays at the proposal. */
  const showPassage = useCallback((id: string) => {
    const mark = marks.current.get(id);
    const box = sourceBox.current;
    if (mark && box) box.scrollTop += mark.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2;
  }, []);
  // Focus waits for the text, which changes the cards' heights (and may fail to load).
  const ready = loaded && textTried;
  useEffect(() => {
    if (focusId && ready && !moved.current) showPassage(focusId);
  }, [focusId, ready, showPassage]);
  useFocusItem(focusId, ready, () => mayTakeFocus(document.activeElement, moved.current));

  const select = useCallback((id: string, scrollSource: boolean) => {
    moved.current = true;
    setSelected(id);
    setRepeat(null);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = reduce ? 'auto' : 'smooth';
    if (scrollSource) marks.current.get(id)?.scrollIntoView({ block: 'center', behavior });
    else cards.current.get(id)?.scrollIntoView({ block: 'nearest', behavior });
  }, []);
  /** The passage of a repeat, shown from the proposal kept instead of it. */
  const showRepeat = (under: string, id: string) => {
    select(id, true);
    setSelected(under);
    setRepeat({ under, id });
  };
  /** Below 900 px: the notes in their own view, at a passage, with the way back to the row it was opened from. */
  const openNotes = (from: string, passage: string) => {
    setSelected(from);
    setRepeat(passage === from ? null : { under: from, id: passage });
    setSourceFor(from);
    requestAnimationFrame(() => {
      const mark = marks.current.get(passage);
      sourceBox.current?.focus({ preventScroll: true });
      (mark ?? sourceBox.current)?.scrollIntoView({ block: 'center', behavior: 'auto' });
    });
  };

  const decide = useCallback(
    async (item: Item, decision: 'approved' | 'rejected', reason?: string) => {
      if (!view || saving.has(item.id)) return;
      setSaving((s) => new Set(s).add(item.id));
      setError(null);
      clearNotes();
      try {
        const r = await api.post<{ item: Item }>(`/extractions/${runId}/items/${item.id}/review`, {
          decision,
          sourceVersionId: view.run.sourceVersionId,
          occurrence: decision === 'approved' && item.quoteMatches > 1 ? pick[item.id] : undefined,
          reason: decision === 'rejected' && reason?.trim() ? reason.trim() : undefined,
        });
        setView((v) => (v ? { ...v, items: v.items.map((i) => (i.id === item.id ? r.item : i)) } : v));
        if (decision === 'rejected') {
          setRejecting(null);
          cards.current.get(item.id)?.focus({ preventScroll: true });
        }
      } catch (e) {
        await refusedAtCard(item.id, e, 'The decision was not saved. Try again.');
      } finally {
        setSaving((s) => {
          const next = new Set(s);
          next.delete(item.id);
          return next;
        });
      }
    },
    [view, saving, runId, pick, refusedAtCard, clearNotes],
  );

  const saveEdit = useCallback(async () => {
    if (!view || !editing || saving.has(editing.id)) return;
    const id = editing.id;
    const before = view.items.find((i) => i.id === id);
    setSaving((s) => new Set(s).add(id));
    setError(null);
    clearNotes();
    try {
      const r = await api.post<{ item: Item }>(`/extractions/${runId}/items/${id}/edit`, {
        sourceVersionId: view.run.sourceVersionId,
        text: editing.text,
        owner: editing.owner,
        due: editing.due,
        dueEarliest: editing.dueEarliest,
        dueLatest: editing.dueLatest,
        dueEvent: editing.dueEvent,
        ignoreModelEvent: editing.ignoreModelEvent,
        kind: editing.kind,
        reason: editing.reason,
      });
      setView((v) => (v ? { ...v, items: v.items.map((i) => (i.id === id ? r.item : i)) } : v));
      setPick((p) => {
        const { [id]: _gone, ...rest } = p;
        return rest;
      });
      setEditing(null);
      // A waiting authorisation was set aside by the correction.
      reloadRequests();
      setNotice(before && before.reviewStatus !== 'pending' ? 'Saved. The earlier decision was withdrawn, so this proposal needs review again.' : 'Saved.');
    } catch (e) {
      await refusedAtCard(id, e, 'The change was not saved. Try again.');
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  }, [view, editing, saving, runId, reloadRequests, refusedAtCard, clearNotes]);

  /** j and k: the card moved to has the focus as well as the selection. */
  const moveTo = useCallback(
    (id: string) => {
      moved.current = true;
      const card = cards.current.get(id);
      // A group says which of its passages it shows.
      const passage = card?.dataset.passage ?? id;
      setSelected(passage);
      setRepeat(null);
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      showPassage(passage);
    },
    [showPassage],
  );

  const setDraft = (groupId: string, draft: Draft | null) =>
    setDrafts(({ [groupId]: _was, ...rest }) => (draft ? { ...rest, [groupId]: draft } : rest));
  // Whatever answer took the group of an open edit away, what was typed moves to the group that replaced it, or its loss is said.
  useLayoutEffect(() => {
    const mayReview = view?.permissions.reject ?? false;
    const moved = carryDrafts(drafts, groups, mayReview);
    if (!moved) return;
    setDrafts(moved.drafts);
    // A refusal says first why; it has the focus already.
    const note = (text: string) => (d: Draft) => ({ id: d.base, text, focus: !cardNote?.focus });
    setDraftNotes([
      ...moved.carried.map(note('The group was made again while you were editing. What you typed is still here: check it, then press Keep again.')),
      ...moved.lost.map(note(mayReview ? 'The group changed while you were editing its combined wording. What you typed was not saved.' : 'You can no longer decide on these proposals. Your edit was not saved.')),
    ]);
  });

  // The row to focus once an answer about a group is drawn; and the row that has the focus, which moves with its proposal when groups arrive or end.
  const focusNext = useRef<string | null>(null);
  const focusedRow = useRef<{ id: string; card: HTMLElement } | null>(null);
  useEffect(() => {
    if (focusNext.current) {
      const card = cards.current.get(focusNext.current);
      focusNext.current = null;
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    } else if (document.activeElement === document.body && focusedRow.current && !focusedRow.current.card.isConnected) {
      cards.current.get(focusedRow.current.id)?.focus({ preventScroll: true });
    }
    const at = [...cards.current].find(([, card]) => card.contains(document.activeElement));
    focusedRow.current = at ? { id: at[0], card: at[1] } : null;
  });

  // While Kainow looks for repeats, or groups wait for a form to close, the page asks again.
  const latest = useRef(view);
  latest.current = view;
  const looking = view?.comparison.state === 'looking';
  useEffect(() => {
    if (!looking && !held) return;
    const t = setInterval(async () => {
      if (formOpen()) return;
      const before = latest.current;
      const fresh = await api.get<RunView>(`/extractions/${runId}`).catch(() => null);
      if (!fresh || (fresh.comparison.state === 'looking' && !held) || latest.current !== before || formOpen()) return;
      receive(fresh);
    }, 2000);
    return () => clearInterval(t);
  }, [looking, held, runId, receive, formOpen]);

  const editingCombined = Object.keys(drafts).length > 0;
  const look = async () => {
    if (looking || editingCombined || saving.has(runId)) return;
    setSaving((s) => new Set(s).add(runId));
    setError(null);
    setNotice(null);
    try {
      receive(await api.post<Partial<RunView>>(`/extractions/${runId}/compare`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The search for repeats did not start. Try again.');
      // Someone else may have asked already, or the request ended at once.
      const fresh = await api.get<RunView>(`/extractions/${runId}`).catch(() => null);
      if (fresh) receive(fresh);
    } finally {
      setSaving((s) => new Set([...s].filter((x) => x !== runId)));
    }
  };

  /** What a reviewer does with a group: the fresh list, what happened, and the focus on `next`. */
  const onGroup = async (group: Group, act: 'settle' | 'separate', body: unknown, next: string, said: string) => {
    if (saving.has(group.id)) return;
    setSaving((s) => new Set(s).add(group.id));
    setError(null);
    clearNotes();
    setNotice(null);
    try {
      const r = await api.post<Partial<RunView>>(`/extractions/${runId}/groups/${group.id}/${act}`, body);
      focusNext.current = next;
      setDraft(group.id, null);
      receive(r, group);
      setSelected(next);
      setRepeat(null);
      setNotice(said);
    } catch (e) {
      const stale = e instanceof ApiError && e.status === 409;
      const fresh = stale ? await api.get<RunView>(`/extractions/${runId}`).catch(() => null) : null;
      if (stale) reloadRequests();
      if (fresh) receive(fresh, group);
      // Drawn at the row that holds the proposal now, which may no longer be a group.
      setCardNote({ id: next, tone: 'error', text: e instanceof ApiError ? refusalText(e.message, !stale || fresh !== null) : 'It was not saved. Try again.', focus: stale });
    } finally {
      setSaving((s) => new Set([...s].filter((x) => x !== group.id)));
    }
  };

  /** r and the Reject button: open the reject form for one proposal, with the focus in its Reason box. */
  const openReject = useCallback((id: string) => {
    setAuthorising(null);
    setRejecting((r) => (r?.id === id ? r : { id, reason: '' }));
    reasonBox.current?.focus();
  }, []);
  useEffect(() => {
    if (rejecting) reasonBox.current?.focus();
  }, [rejecting?.id]);
  const closeReject = useCallback((id: string) => {
    setRejecting(null);
    cards.current.get(id)?.focus({ preventScroll: true });
  }, []);

  // j and k move between proposals, a opens Authorise and r opens the reject form for the selected one, which follows the focus.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Inside the project shell the Ask panel can sit over the review: its keys, and any outside the review, are not shortcuts.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!reviewOwnsKey(e.target as HTMLElement | null, root.current, document.body, document.querySelector('.ask-panel') !== null)) return;
      const focused = [...cards.current].find(([, card]) => card.contains(e.target as Node))?.[0] ?? null;
      if (e.key === 'j' || e.key === 'k') {
        const to = stepCard(e.key, rowIds, rowOf(focused), rowOf(selected));
        if (to) moveTo(to);
        return;
      }
      const id = cardForKey(focused, selected);
      const current = id ? byId.get(id) : undefined;
      // A group is decided with its own buttons.
      if (!current || !view || groups.some((g) => g.memberIds.includes(current.id))) return;
      const its = { hasRecord: current.record !== null && current.record !== undefined, waiting: pendingAuthorisation(requests, current.id) !== undefined, saving: saving.has(current.id) };
      if (e.key === 'a' && mayAct({ ...its, allowed: view.permissions.approve, ready: canApprove(current, pick) })) { setRejecting(null); setAuthorising(current.id); }
      else if (e.key === 'r' && mayAct({ ...its, allowed: view.permissions.reject, ready: current.reviewStatus !== 'rejected' })) openReject(current.id);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (error && !view) return <Notice tone="error">{error}</Notice>;
  if (!view) return <p className="loading">Loading</p>;

  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const i of items) counts[i.reviewStatus]++;
  const marked = repeat && repeat.under === selected ? repeat.id : selected;
  const searchLine = [comparisonLine(view.comparison), foundNothing(view.comparison, groups) && 'No repeats found.'].filter(Boolean).join(' ');
  // At the row of its proposal; one no longer listed is told at the top, with the focus, as its row went.
  const cardNotice = (at: (id: string) => boolean) => (
    <>
      {cardNote && at(cardNote.id) && <Notice tone={cardNote.tone} role="alert" focusRef={cardNote.focus || !byId.has(cardNote.id) ? takeFocus : undefined}>{cardNote.text}</Notice>}
      {draftNotes.filter((n) => at(n.id)).map((n) => <Notice key={n.id} tone="warning" role="alert" focusRef={n.focus ? takeFocus : undefined}>{n.text}</Notice>)}
    </>
  );
  const status = (id: string) => byId.get(id)?.reviewStatus ?? 'pending';

  return (
    <div className={`review${sourceFor ? ' showing-source' : ''}`} ref={root}>
      <p>
        {view.source.opens === false
          ? <a href={`#/projects/${view.projectId}/proposals`}>Back to Proposals</a>
          : <a href={`#/notes/${view.source.sourceId}/v/${view.source.versionNo}`}>Back to {view.source.title}</a>}
      </p>
      <div className="row">
        <h2>Review proposals</h2>
        <p className="tally" aria-live="polite">
          {tallyText(counts, groups.length)}
        </p>
      </div>
      <p className="meta">
        From {view.source.title}, version {view.source.versionNo}. Approving a proposal confirms the quoted passage in this version says it.{' '}
        {keysHint(view.permissions)}
      </p>
      {view.permissions.note && <Notice tone="warning" live={false}>{view.permissions.note}</Notice>}
      {incompleteText(view.run.parts) && <Notice tone="warning" live={false}>{incompleteText(view.run.parts)}</Notice>}
      {missing && <Notice tone="warning">That proposal is not in this run.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {mayLook && (counts.pending >= 2 || looking) && (
        <p className="look-for-repeats">
          <Button aria-disabled={looking || editingCombined} aria-describedby="look-hint" onClick={() => void look()}>Look for repeats</Button>
          <span id="look-hint" className="hint">{editingCombined && !looking ? 'You are editing a combined wording. Keep it or cancel the edit first.' : 'Uses some of the AI allowance. The note is not read again.'}</span>
        </p>
      )}
      {cardNotice((id) => !byId.has(id))}
      <StatusRegion>{searchLine && <p className="meta">{searchLine}</p>}</StatusRegion>
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {items.length > 0 && (
      <div className={`meeting-date${view.run.meetingDateSource === 'none' ? ' needs-date' : ''}`}>
        {meetingInput !== null || (view.run.meetingDateSource === 'none' && view.permissions.edit) ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveMeeting();
            }}
          >
            <DateField
              label={view.run.meetingDateSource === 'none' ? 'The notes do not give a meeting date. Enter it to work out the due dates:' : 'Meeting date:'}
              required
              value={meetingInput ?? ''}
              onChange={(e) => setMeetingInput(e.target.value)}
            />{' '}
            <Button type="submit" disabled={!meetingInput}>Save</Button>
            {view.run.meetingDateSource !== 'none' && (
              <Button type="button" onClick={() => setMeetingInput(null)}>Cancel</Button>
            )}
          </form>
        ) : (
          <p>
            {meetingDateLine(view.run)}{' '}
            {view.permissions.edit && (
              <Button type="button" variant="quiet" size="small" onClick={() => setMeetingInput(view.run.meetingDate ?? '')}>Change</Button>
            )}
          </p>
        )}
      </div>
      )}
      {items.length === 0 && <Empty>The model found nothing to propose in this version.</Empty>}

      <div className="split review-split">
        <section aria-label="Proposals" className="proposals">
          {rows.map((row) => {
            if ('group' in row) {
              const { group, members } = row;
              const ids = members.map((m) => m.id);
              return (
                <ProposalGroup
                  key={group.id}
                  group={group} members={members} numberOf={numberOf} total={items.length} run={view.run} projectId={view.projectId} source={view.source}
                  pick={pick} selected={selected} mayReview={view.permissions.reject} saving={saving.has(group.id)}
                  searching={looking || saving.has(runId)} draft={drafts[group.id]}
                  note={cardNotice((id) => ids.includes(id))}
                  cardRef={(el) => ids.forEach((id) => (el ? cards.current.set(id, el) : cards.current.delete(id)))}
                  onFocusIn={(id) => { moved.current = true; setSelected(id); }}
                  onPassage={(id) => select(id, true)}
                  onNotes={(id) => openNotes(id, id)}
                  onDraft={(d) => {
                    setDraft(group.id, d);
                    if (!d) setDraftNotes((notes) => notes.filter((n) => !ids.includes(n.id)));
                  }}
                  onSettle={(keep, combined) => void onGroup(group, 'settle', settleBody(view.run.sourceVersionId, members, keep, combined), keep, settledText(numberOf(keep), members.length))}
                  onSeparate={(id) => void onGroup(group, 'separate', id ? { itemId: id } : { all: true }, id ?? ids[0], id ? `Proposal ${numberOf(id)} was taken out of the group.` : 'The group was ended. Its proposals are back in the list.')}
                />
              );
            }
            const { item } = row;
            const n = numberOf(item.id);
            return (
            <article
              key={item.id}
              id={`item-${item.id}`}
              tabIndex={-1}
              onFocus={() => {
                // Whatever brings focus into a card (a click, Tab, a form opening) selects it, so a key never acts on another one.
                moved.current = true;
                setSelected(item.id);
              }}
              ref={(el) => void (el ? cards.current.set(item.id, el) : cards.current.delete(item.id))}
              className={`proposal ai-proposed kind-${item.kind} status-${item.reviewStatus}${item.id === selected ? ' is-selected' : ''}`}
              aria-current={item.id === selected ? 'true' : undefined}
            >
              <p className="proposal-head">
                <span className="ai-label">AI proposed</span>
                {(item.corrections?.length ?? 0) > 0 && (
                  <span className="changed-label">
                    <span aria-hidden="true">✎ </span>Changed by a person
                  </span>
                )}
                <span className="meta proposal-place">{n} of {items.length}</span>
              </p>
              <button className="proposal-main" onClick={() => select(item.id, true)}>
                <span className="kind">{kindWord(item.kind)}</span>
                <span className="proposal-text">{item.text}</span>
                {item.owner && <span className="meta">Owner: {item.owner}</span>}
              </button>
              <Button
                type="button"
                variant="quiet" size="small" className="narrow-only"
                onClick={() => openNotes(item.id, item.id)}
              >
                Show in the notes<span className="visually-hidden">: proposal {n} of {items.length}</span>
              </Button>
              <QuarantineNote text={item.quarantineLabel} />
              {(() => {
                const line = dueLine(item, view.run);
                return line && (line.tone === 'warn'
                  ? <p id={`due-${item.id}`} role="note" className="due-line"><StatusLabel meaning="attention" word={line.text} /></p>
                  : <p id={`due-${item.id}`} role="note" className="meta due-line">{line.text}</p>);
              })()}
              {view.permissions.edit && !item.record && blocksApproval(item) && editing?.id !== item.id && (
                <Button
                  type="button"
                  variant="quiet" size="small"
                  onClick={() => {
                    setNotice(null);
                    setEditing({ id: item.id, ...editFormFrom(item), focusDue: true, kind: item.kind, reason: '' });
                  }}
                >
                  Add a date
                </Button>
              )}
              {/* A question's model-given answers are kept, but shown only while the proposal is a question (spec §9). */}
              {item.kind === 'question' && item.alternatives.length > 0 && (
                <div className="alternatives">
                  <span className="meta">Possible answers:</span>
                  <ul>
                    {item.alternatives.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(item.corrections?.length ?? 0) > 0 && item.original && (
                <div className="change-history">
                  <h3>Change history</h3>
                  <ol>
                    {(item.corrections ?? []).map((c, k) => (
                      <li key={`${c.at}-${k}`}>
                        {correctionLine(c)}
                        {c.reason && <span className="meta correction-reason">Reason: {c.reason}</span>}
                      </li>
                    ))}
                    <li>{originalLine(item.original, view.run.finishedAt ?? view.run.createdAt)}</li>
                  </ol>
                </div>
              )}
              {editing?.id === item.id ? (
                <form
                  className="edit-form correction-panel"
                  aria-label={`Edit/Correct proposal ${n} of ${items.length}`}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveEdit();
                  }}
                >
                  <label>
                    Type
                    <select value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as Kind })}>
                      {KINDS.map((k) => (
                        <option key={k} value={k}>{kindWord(k)}</option>
                      ))}
                    </select>
                  </label>
                  <WordingFields value={editing} onChange={(next) => setEditing({ ...editing, ...next })} modelEvent={item.dueEvent} focus={editing.focusDue ? 'date' : undefined} />
                  <label>
                    {needsReason(item.kind, editing.kind) ? 'Reason (needed because the type changes)' : 'Reason (optional)'}
                    <textarea
                      rows={2}
                      maxLength={500}
                      required={needsReason(item.kind, editing.kind)}
                      value={editing.reason}
                      onChange={(e) => setEditing({ ...editing, reason: e.target.value })}
                    />
                  </label>
                  {(() => {
                    const warning = setAsideWarning(item.reviewStatus, pendingAuthorisation(requests, item.id)?.approvals.length ?? 0);
                    return warning ? (
                      <>
                        <Notice tone="warning" live={false}>{warning}</Notice>
                        <p className="meta">The quoted passage does not change, and the AI's original is kept.</p>
                      </>
                    ) : (
                      <p className="meta">Saving sends this proposal back to review. The quoted passage does not change, and the AI's original is kept.</p>
                    );
                  })()}
                  <div className="decision">
                    <Button
                      type="submit"
                      variant="main"
                      disabled={saving.has(item.id) || editing.text.trim() === '' || (needsReason(item.kind, editing.kind) && editing.reason.trim() === '')}
                    >
                      Save
                    </Button>
                    <Button type="button" onClick={() => setEditing(null)}>Cancel</Button>
                  </div>
                </form>
              ) : view.permissions.edit && !item.record && (
                // An authorised proposal is a record now: it is changed from the Work tab, not corrected here.
                <Button
                  type="button"
                  variant="quiet" size="small"
                  onClick={() => {
                    setNotice(null);
                    setEditing({ id: item.id, ...editFormFrom(item), focusDue: false, kind: item.kind, reason: '' });
                  }}
                >
                  Edit/Correct this<span className="visually-hidden"> proposal {n} of {items.length}</span>
                </Button>
              )}
              <Evidence item={item} place={`${n} of ${items.length}`} projectId={view.projectId} source={view.source} pick={pick[item.id]} />
              <AlsoSaid
                item={item} byId={byId} numberOf={numberOf} total={items.length} projectId={view.projectId} source={view.source} canMark={offsetsFit && text !== null}
                onPassage={(id) => showRepeat(item.id, id)}
                onNotes={(id) => openNotes(item.id, id)}
              />
              <ReportSecret projectId={view.projectId} kind="proposal" id={item.id} label="this proposal" />
              {item.quoteMatches === 0 && (
                <Notice tone="warning" live={false}>{NOT_IN_NOTES}</Notice>
              )}
              {item.quoteMatches > 1 && text !== null && (
                <fieldset className={`chooser${(item.chosenOccurrence ?? pick[item.id]) === undefined ? ' needs-choice' : ''}`}>
                  <legend>
                    The quote appears {plural(item.quoteMatches, 'time')} in the notes. Choose the passage meant.
                  </legend>
                  {(item.occurrences ?? []).map((o, n) => {
                    const ctx = offsetsFit ? contextAround(text, o.start, o.end) : { before: '', match: '', after: '' };
                    const checked = (item.chosenOccurrence ?? pick[item.id]) === n;
                    return (
                      <label key={n} className="occurrence">
                        <input
                          type="radio"
                          name={`place-${item.id}`}
                          checked={checked}
                          onChange={() => {
                            setPick((p) => ({ ...p, [item.id]: n }));
                            setSelected(item.id);
                            setRepeat(null);
                            requestAnimationFrame(() => marks.current.get(item.id)?.scrollIntoView({ block: 'center', behavior: 'auto' }));
                          }}
                        />
                        <span>
                          <span className="meta">Place {n + 1}: </span>
                          {offsetsFit ? (
                            <>
                              {ctx.before}
                              <strong>{ctx.match}</strong>
                              {ctx.after}
                            </>
                          ) : (
                            occurrenceChoiceText(o.label)
                          )}
                        </span>
                      </label>
                    );
                  })}
                  {item.occurrences && item.quoteMatches > item.occurrences.length && (
                    <span className="meta">Only the first {item.occurrences.length} places are listed.</span>
                  )}
                </fieldset>
              )}
              <div className="decision">
                {item.record ? (
                  item.recordOpens ? (
                    <>
                    <StatusLabel meaning="ok" word={STATUS_LABEL.approved} />{' '}
                    <a href={recordHref(view.projectId, item.record)}>
                      Authorised: open the {item.record.kind}<span className="visually-hidden"> from proposal {n} of {items.length}</span>
                    </a>
                    </>
                  ) : (
                    <>
                    <StatusLabel meaning="ok" word={STATUS_LABEL.approved} />{' '}
                    <a href={`#/projects/${view.projectId}/work`}>
                      Authorised: see the Work tab
                    </a>
                    </>
                  )
                ) : item.approvedWithoutRecord ? (
                  <StatusLabel meaning="ok" word="Approved before records existed" />
                ) : (
                  <StatusLabel meaning={REVIEW_MEANING[item.reviewStatus]} word={STATUS_LABEL[item.reviewStatus]} />
                )}
                {reviewMark(item) && <span className="meta">{reviewMark(item)}</span>}
                {item.reviewStatus === 'rejected' && item.rejectReason && <span className="meta reject-reason">Rejected: {item.rejectReason}</span>}
                <FeedbackButton projectId={view.projectId} targetKind="proposal" targetId={item.id} label="Flag this proposal" />
                {view.permissions.approve && !item.record && !pendingAuthorisation(requests, item.id) && (
                <Button
                  variant="main"
                  disabled={saving.has(item.id) || !canApprove(item, pick)}
                  title={blocksApproval(item) ? 'Add a due date, a date range or the event it waits on first' : undefined}
                  aria-describedby={blocksApproval(item) ? `due-${item.id}` : undefined}
                  aria-expanded={authorising === item.id}
                  onClick={() => { setRejecting(null); setAuthorising(authorising === item.id ? null : item.id); }}
                >
                  Authorise
                </Button>
                )}
                {view.permissions.reject && !item.record && !pendingAuthorisation(requests, item.id) && (
                <Button disabled={saving.has(item.id) || item.reviewStatus === 'rejected'} aria-expanded={rejecting?.id === item.id} onClick={() => (rejecting?.id === item.id ? closeReject(item.id) : openReject(item.id))}>
                  Reject
                </Button>
                )}
              </div>
              {cardNotice((id) => id === item.id)}
              {!item.record && pendingAuthorisation(requests, item.id) && (
                <ChangeRequestPanel
                  request={pendingAuthorisation(requests, item.id) as RequestView}
                  onChanged={(m) => {
                    setNotice(m);
                    reloadRequests();
                    api.get<RunView>(`/extractions/${runId}`).then((fresh) => receive(fresh), () => undefined);
                  }}
                />
              )}
              {rejecting?.id === item.id && !item.record && !pendingAuthorisation(requests, item.id) && (
                <form
                  aria-label="Reject this proposal"
                  className="reject-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void decide(item, 'rejected', rejecting.reason);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      closeReject(item.id);
                    }
                  }}
                >
                  <label>
                    Reason (optional)
                    <textarea
                      ref={reasonBox}
                      rows={2}
                      maxLength={500}
                      value={rejecting.reason}
                      onChange={(e) => setRejecting({ id: item.id, reason: e.target.value })}
                    />
                  </label>
                  <div className="row">
                    <Button type="submit" disabled={saving.has(item.id)}>Reject</Button>
                    <Button type="button" onClick={() => closeReject(item.id)}>Cancel</Button>
                  </div>
                </form>
              )}
              {authorising === item.id && !pendingAuthorisation(requests, item.id) && (
                <ProjectCalendarProvider projectId={view.projectId}>
                {/* Another wording starts the form again, so an old owner or due is not authorised with it. */}
                <AuthoriseForm
                  key={item.editId}
                  kind={item.kind}
                  text={item.text}
                  owner={item.owner}
                  due={item.dueReading}
                  people={people}
                  meId={meId}
                  projectId={view.projectId}
                  hoursPerDay={hoursPerDay}
                  onSubmit={(body) => authorise(item, body)}
                  onCancel={() => setAuthorising(null)}
                />
                </ProjectCalendarProvider>
              )}
            </article>
            );
          })}
        </section>

        <section aria-label="Source text" className="source-pane">
          <div className="source" tabIndex={0} ref={sourceBox}>
            {segments.map((s) =>
              s.ids.length === 0 ? (
                <span key={s.start}>{s.text}</span>
              ) : (
                <mark
                  key={s.start}
                  ref={(el) => {
                    for (const id of s.ids) {
                      if (!el) marks.current.delete(id);
                      else if (!marks.current.has(id)) marks.current.set(id, el);
                    }
                  }}
                  className={`passage passage-${status(s.ids.includes(marked ?? '') ? (marked as string) : s.ids[0])}${s.ids.includes(marked ?? '') ? ' is-selected' : ''}`}
                  onClick={() => select(s.ids.includes(marked ?? '') ? (marked as string) : s.ids[0], false)}
                >
                  {s.text}
                </mark>
              ),
            )}
          </div>
          {sourceFor && (
            <p className="narrow-only source-return">
              <Button
                type="button"
                variant="quiet" size="small"
                onClick={() => {
                  const id = sourceFor;
                  setSourceFor(null);
                  requestAnimationFrame(() => {
                    const card = cards.current.get(id);
                    card?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
                    // In a group: the choice or the wording of the proposal itself.
                    (document.getElementById(`item-${id}`) ?? card)?.querySelector<HTMLElement>('.proposal-main, input')?.focus();
                  });
                }}
              >
                Back to proposal {numberOf(sourceFor)} of {items.length}
              </Button>
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

/** A message that takes the focus as it appears. */
const takeFocus = (el: HTMLDivElement | null) => el?.focus();

function canApprove(item: Item, pick: Record<string, number>): boolean {
  if (blocksApproval(item)) return false;
  return item.quoteMatches === 1 || (item.quoteMatches > 1 && pick[item.id] !== undefined);
}

/** Approved already, and nothing new has been chosen: pressing Approve again would change nothing. */
function isCurrentApproval(item: Item, pick: Record<string, number>): boolean {
  return item.reviewStatus === 'approved' && (item.quoteMatches <= 1 || pick[item.id] === undefined || pick[item.id] === item.chosenOccurrence);
}
