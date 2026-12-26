import type { Item } from '../api.ts';
import { evidenceView } from '../discussion.ts';
import type { EditFields } from '../due.ts';
import { type SourceAddress, placeLink } from '../proposalLinks.ts';
import { DateField } from '../ui/DateField.tsx';
import { Notice } from '../ui/Notice.tsx';

/** What a proposal and a group of repeats both show on the review page. */

export const NOT_IN_NOTES = 'This quote is not in the notes. The model may have made it up, so it cannot be approved.';

/** The passage a proposal quotes, what is known about it, and the link to its place in the source. */
export function Evidence({ item, place: name, projectId, source, pick }: { item: Item; place: string; projectId: string; source: SourceAddress & { opens?: boolean }; pick: number | undefined }) {
  const ev = evidenceView({ quote: item.quote, quoteMasked: item.quoteMasked, sourceFlag: item.sourceFlag, discussionEvidence: item.discussionEvidence }, source.opens === false ? undefined : projectId);
  const place = placeLink(projectId, source, item, pick);
  return (
    ev.kind === 'quote' && (
      <>
        <blockquote>{ev.quote}</blockquote>
        {ev.flag && <Notice tone="warning" live={false}>{ev.flag}</Notice>}
        {item.quoteChanged && <Notice tone="warning" live={false}>{item.quoteChanged}</Notice>}
        {ev.from && <p className="meta">{ev.href ? <a href={ev.href}>{ev.from}</a> : ev.from}</p>}
        {!ev.from && place && (
          <p className="meta">
            <a href={place.href}>
              {place.exact ? 'Open this passage in its source' : 'Open the source'}
              <span className="visually-hidden">: proposal {name}</span>
            </a>
          </p>
        )}
      </>
    )
  );
}

/** The wording, owner and due of a correction. `modelEvent` is the event the AI named, which a reviewer may set aside. */
export function WordingFields({ value, onChange, modelEvent, focus }: { value: EditFields; onChange: (next: EditFields) => void; modelEvent: string | null; focus?: 'wording' | 'date' }) {
  return (
    <>
      <label>
        Wording
        <textarea required rows={3} maxLength={2000} autoFocus={focus === 'wording'} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} />
      </label>
      <label>
        Owner
        <input maxLength={200} value={value.owner} onChange={(e) => onChange({ ...value, owner: e.target.value })} />
      </label>
      <label>
        Due, as worded
        <input maxLength={200} value={value.due} onChange={(e) => onChange({ ...value, due: e.target.value })} />
      </label>
      <fieldset className="due-dates">
        <legend>Due dates (a range is fine; the latest day is the deadline)</legend>
        <DateField
          label="Earliest date"
          autoFocus={focus === 'date'}
          value={value.dueEarliest}
          onChange={(e) => onChange({ ...value, dueEarliest: e.target.value, dueEvent: '' })}
        />
        <DateField label="Latest date (leave blank for one day)" value={value.dueLatest} onChange={(e) => onChange({ ...value, dueLatest: e.target.value, dueEvent: '' })} />
        <label>
          Or waits on an event
          <input
            maxLength={200}
            value={value.dueEvent}
            onChange={(e) => onChange({ ...value, dueEvent: e.target.value, dueEarliest: '', dueLatest: '' })}
          />
        </label>
        {modelEvent && (
          <label className="check">
            <input
              type="checkbox"
              checked={value.ignoreModelEvent}
              onChange={(e) => onChange({ ...value, ignoreModelEvent: e.target.checked })}
            />{' '}
            The event the AI named (“{modelEvent}”) does not apply
          </label>
        )}
      </fieldset>
    </>
  );
}
