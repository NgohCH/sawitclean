import { useState } from 'react';
import { api } from '../api.ts';
import { GUIDE_CHOICES, type GuideMode, modeWord } from '../guide.ts';
import { InlineForm } from './ContractForms.tsx';

/** Simplified, Complete or No guide. */
export function GuideChoice({ value, onChange }: { value: GuideMode | 'off'; onChange: (v: GuideMode | 'off') => void }) {
  return (
    <fieldset>
      <legend>PM guide</legend>
      <p className="hint">A checklist for the Project Manager, phase by phase. It is advice: it never stops the project, and only you and your Deputies see it.</p>
      {GUIDE_CHOICES.map((c) => (
        <label key={c.value} className="check">
          <input type="radio" name="guide-mode" checked={value === c.value} onChange={() => onChange(c.value)} /> <span><strong>{c.word}.</strong> {c.text}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Turning the guide on, off or to the other mode: under Settings and on the guide itself. */
export function GuideModeForm({ projectId, mode, onDone, onCancel }: { projectId: string; mode: GuideMode | null; onDone: (mode: GuideMode | null, words: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState<GuideMode | 'off'>(mode ?? 'simplified');
  const next = value === 'off' ? null : value;
  return (
    <InlineForm
      label="Change the PM guide"
      submitText="Save"
      run={async () => {
        await api.post(`/projects/${projectId}/guide/mode`, { mode: value });
        return next === null ? 'The PM guide is off. What was ticked is kept.' : `The PM guide is on: ${modeWord(next)}.`;
      }}
      onDone={(words) => onDone(next, words)}
      onCancel={onCancel}
    >
      <GuideChoice value={value} onChange={setValue} />
    </InlineForm>
  );
}
