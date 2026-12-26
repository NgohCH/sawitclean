import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react';
import type { Group, Item, Run } from '../api.ts';
import { type EditFields, dueLine } from '../due.ts';
import { type Draft, basedOnText, combinedForm, combinedOf, choiceOf, keepText, savedDue } from '../proposalGroups.ts';
import type { SourceAddress } from '../proposalLinks.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { kindWord } from '../ui/corrections.ts';
import { Evidence, NOT_IN_NOTES, WordingFields } from './ProposalParts.tsx';
import { QuarantineNote, ReportSecret } from './ReportSecret.tsx';

/** One group of repeated proposals: the mentions, the wording combined from them, and what a reviewer does with it. */
export function ProposalGroup({ group, members, numberOf, total, run, projectId, source, pick, selected, mayReview, saving, searching, draft, note, cardRef, onFocusIn, onPassage, onNotes, onDraft, onSettle, onSeparate }: {
  group: Group;
  members: Item[];
  /** A proposal's number in the whole list, which "Repeat of proposal N." names. */
  numberOf: (id: string) => number;
  total: number;
  run: Run;
  projectId: string;
  source: SourceAddress & { opens?: boolean };
  pick: Record<string, number>;
  selected: string | null;
  mayReview: boolean;
  saving: boolean;
  /** Kainow looks for repeats: the group may be replaced, so no edit is begun. */
  searching: boolean;
  /** The combined wording as it is being edited; undefined until Edit is pressed. The page holds it, as the group may be replaced. */
  draft: Draft | undefined;
  /** A refusal that belongs to this group. */
  note: ReactNode;
  cardRef: Ref<HTMLElement>;
  /** Something in the group took the focus; `id` is the member whose passage it shows. */
  onFocusIn: (id: string) => void;
  /** Show this member's passage in the notes beside the list. */
  onPassage: (id: string) => void;
  /** The same below 900 px, where the notes open in their own view. */
  onNotes: (id: string) => void;
  onDraft: (draft: Draft | null) => void;
  onSettle: (keep: string, combined: EditFields | null) => void;
  /** Takes one proposal out, or ends the group (null). */
  onSeparate: (itemId: string | null) => void;
}) {
  // undefined: nothing chosen or opened by this person yet, so the wording offered beforehand stands while it is offered.
  const [touched, setTouched] = useState<string | undefined>(undefined);
  const [basePicked, setBase] = useState<string | null>(null);
  // The wording went while its fields were open.
  const [lost, setLost] = useState(false);
  const uid = useId();
  const editButton = useRef<HTMLButtonElement>(null);

  const combined = combinedOf(group);
  const isMember = (id: string | null | undefined) => members.some((m) => m.id === id);
  const choice = choiceOf(group, members.map((m) => m.id), touched ?? draft?.choice, mayReview);
  const found = members.filter((m) => m.quoteMatches > 0);
  const base = found.find((m) => m.id === (basePicked ?? draft?.base)) ?? found.find((m) => m.id === group.anchorId) ?? found[found.length - 1];
  const start = combined && base ? combinedForm(combined, base) : null;
  // Until its fields are opened, the combined wording is kept as it is.
  const form = draft?.fields ?? null;
  const fields = start && (form ?? start);
  /** The member whose passage is shown under it. */
  const opened = choice === 'combined' ? base?.id : choice;
  const last = members[members.length - 1];
  const editing = form !== null && start !== null;
  const offered = start !== null;

  const edit = (now: EditFields, on = base?.id, chosen = choice ?? 'combined') => {
    if (on) onDraft({ ...draft, memberIds: group.memberIds, base: on, choice: chosen, fields: now });
  };
  useEffect(() => {
    // Without the right to review, the page drops the edit and says so.
    if (offered || form === null || !mayReview) return;
    onDraft(null);
    setLost(true);
  });

  const place = (id: string) => `${numberOf(id)} of ${total}`;
  const choose = (id: string) => {
    setTouched(id);
    setLost(false);
    if (form) edit(form, base?.id, id);
    const passage = id === 'combined' ? base?.id : id;
    if (passage) onPassage(passage);
  };
  const changeBase = (id: string) => {
    const next = members.find((m) => m.id === id);
    if (!next || !combined) return;
    setBase(id);
    // What was typed stays; fields left as they were start again from the other passage. The AI's event belongs to its proposal.
    if (form) {
      const fresh = combinedForm(combined, next);
      edit(JSON.stringify(form) === JSON.stringify(start) ? fresh : { ...form, ignoreModelEvent: fresh.ignoreModelEvent }, id, 'combined');
    }
    setTouched('combined');
    onPassage(id);
  };
  const settle = () => {
    if (choice === 'combined') {
      if (base && fields) onSettle(base.id, fields);
    } else if (choice) onSettle(choice, null);
  };
  const closeForm = () => {
    // After the group was replaced, only the draft holds what was chosen.
    setTouched(choice ?? undefined);
    setBase(base?.id ?? null);
    onDraft(null);
    requestAnimationFrame(() => editButton.current?.focus());
  };

  const Line = mayReview ? 'div' : 'li';
  const words = `said ${members.length} times`;

  // While the fields are open they show the owner and due.
  const combinedFacts = start && !editing && [start.owner && `Owner: ${start.owner}`, base && savedDue(start, base, members)].filter(Boolean).join(' · ');
  const combinedWording = start && (
    <span className="repeat-words">
      <span className="changed-label">Combined by AI:</span> <span className="proposal-text">{start.text}</span>
      {combinedFacts && <span className="meta repeat-facts">{combinedFacts}</span>}
    </span>
  );
  const rows = (
    <>
      {fields && base && (
        <Line className="repeat">
          {mayReview ? (
            <label className="occurrence">
              <input type="radio" name={`keep-${group.id}`} checked={choice === 'combined'} onChange={() => choose('combined')} />
              {combinedWording}
            </label>
          ) : combinedWording}
          {mayReview && (
            <div className="repeat-more">
              <div className="row">
                <label className="repeat-base">
                  Based on passage
                  <select value={base.id} onChange={(e) => changeBase(e.target.value)}>
                    {found.map((m) => (
                      <option key={m.id} value={m.id}>{basedOnText(numberOf(m.id), m.text, m === last)}</option>
                    ))}
                  </select>
                </label>
                {!editing && (
                  <Button
                    variant="quiet" size="small" ref={editButton} aria-disabled={searching} aria-describedby={searching ? `${uid}-wait` : undefined}
                    onClick={() => {
                      if (searching || !start) return;
                      setTouched('combined');
                      edit(start, base.id, 'combined');
                    }}
                  >
                    Edit<span className="visually-hidden"> the combined wording</span>
                  </Button>
                )}
              </div>
              {searching && !editing && <p id={`${uid}-wait`} className="hint">You can edit this wording when the search for repeats has ended.</p>}
              {editing && form && (
                <div className="edit-form correction-panel" role="group" aria-label="Edit the combined wording">
                  <WordingFields value={form} onChange={(next) => edit(next)} modelEvent={base.dueEvent} focus={draft?.carried ? undefined : 'wording'} />
                  <div className="decision"><Button onClick={closeForm}>Cancel</Button></div>
                </div>
              )}
            </div>
          )}
        </Line>
      )}
      {members.map((m) => {
        const due = dueLine(m, run);
        const facts = [m.owner && `Owner: ${m.owner}`, due?.tone === 'plain' ? due.text : m.due && `Due: “${m.due}”`].filter(Boolean).join(' · ');
        const wording = (
          <span className="repeat-words">
            <span className="meta">{place(m.id)}</span>{' '}
            <span className="proposal-text">{m.text}</span>
            {m === last && <span className="meta"> · last</span>}
            {(m.corrections?.length ?? 0) > 0 && <span className="changed-label meta"> <span aria-hidden="true">✎ </span>Changed by a person</span>}
            {facts && <span className="meta repeat-facts">{facts}</span>}
          </span>
        );
        return (
          <Line key={m.id} id={`item-${m.id}`} tabIndex={-1} className="repeat">
            {mayReview ? (
              <label className="occurrence">
                <input type="radio" name={`keep-${group.id}`} checked={choice === m.id} onChange={() => choose(m.id)} />
                {wording}
              </label>
            ) : (
              <button type="button" className="proposal-main" aria-expanded={opened === m.id} onClick={() => choose(m.id)}>{wording}</button>
            )}
            {mayReview && (
              <Button variant="quiet" size="small" disabled={saving || editing} aria-describedby={editing ? `${uid}-why` : undefined} onClick={() => onSeparate(m.id)}>
                Not a repeat<span className="visually-hidden">: proposal {place(m.id)}</span>
              </Button>
            )}
            <QuarantineNote text={m.quarantineLabel} />
            {opened === m.id && (
              <div className="repeat-more">
                <Evidence item={m} place={place(m.id)} projectId={projectId} source={source} pick={pick[m.id]} />
                <Button variant="quiet" size="small" className="narrow-only" onClick={() => onNotes(m.id)}>
                  Show in the notes<span className="visually-hidden">: proposal {place(m.id)}</span>
                </Button>
                <ReportSecret projectId={projectId} kind="proposal" id={m.id} label={`proposal ${place(m.id)}`} />
                {m.quoteMatches === 0 && <Notice tone="warning" live={false}>{NOT_IN_NOTES}</Notice>}
              </div>
            )}
          </Line>
        );
      })}
    </>
  );

  const shown = opened ?? members[0].id;
  return (
    <article
      tabIndex={-1}
      ref={cardRef}
      data-passage={shown}
      aria-label={`${kindWord(group.kind)}, ${words}`}
      onFocus={() => { if (!isMember(selected)) onFocusIn(shown); }}
      className={`proposal ai-proposed kind-${group.kind} status-pending${isMember(selected) ? ' is-selected' : ''}`}
      aria-current={isMember(selected) ? 'true' : undefined}
    >
      <p className="proposal-head">
        <span className="ai-label">AI proposed</span>
        <span className="meta proposal-place">{group.method === 'ai' ? 'AI grouped' : 'Grouped by wording'}</span>
      </p>
      <p className="repeat-title"><span className="kind">{kindWord(group.kind)}</span> <span className="meta">· {words}</span></p>
      {group.mayDisagree && <Notice tone="warning" live={false}>These may not agree. Check before choosing.</Notice>}
      {mayReview ? (
        <fieldset className="chooser repeats">
          <legend>Keep<span className="visually-hidden"> one of these repeats</span>:</legend>
          {rows}
        </fieldset>
      ) : (
        <ul className="repeats">{rows}</ul>
      )}
      {mayReview && (
        <div className="decision">
          <Button variant="main" disabled={saving || choice === null || (choice === 'combined' && !fields?.text.trim())} onClick={settle}>{keepText(members.length)}</Button>
          <Button disabled={saving || editing} aria-describedby={editing ? `${uid}-why` : undefined} onClick={() => onSeparate(null)}>These are not repeats</Button>
        </div>
      )}
      {editing && <p id={`${uid}-why`} className="meta">You are editing the combined wording. Cancel the edit to take a proposal out or to end the group.</p>}
      <StatusRegion>{lost && <Notice tone="warning" live={false}>The combined wording is no longer offered, because a proposal in the group changed. Your edit was not saved.</Notice>}</StatusRegion>
      {note}
    </article>
  );
}

/** Under a proposal kept from a group: the passages of the others. */
export function AlsoSaid({ item, byId, numberOf, canMark, onPassage, onNotes, ...where }: {
  item: Item;
  byId: Map<string, Item>;
  numberOf: (id: string) => number;
  /** The notes beside the list can mark passages. */
  canMark: boolean;
  onPassage: (id: string) => void;
  onNotes: (id: string) => void;
  projectId: string;
  source: SourceAddress & { opens?: boolean };
  total: number;
}) {
  if (item.alsoSaid.length === 0) return null;
  return (
    <div className="alternatives">
      <span className="meta">Also said here:</span>
      <ul>
        {item.alsoSaid.map((a) => {
          const repeat = byId.get(a.itemId);
          if (!repeat) return null;
          const place = `${numberOf(a.itemId)} of ${where.total}`;
          if (a.quote === null || a.start === null || !canMark) {
            return <li key={a.itemId}><Evidence item={repeat} place={place} projectId={where.projectId} source={where.source} pick={undefined} /></li>;
          }
          return (
            <li key={a.itemId}>
              <button type="button" className="proposal-main" onClick={() => onPassage(a.itemId)}>
                <span className="proposal-text">{a.quote}</span>
              </button>
              <Button variant="quiet" size="small" className="narrow-only" onClick={() => onNotes(a.itemId)}>
                Show in the notes<span className="visually-hidden">: proposal {place}</span>
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
