import { useState } from 'react';
import { ApiError, api } from '../../api.ts';
import { SAMPLE_HREF, type SampleView } from '../../sample.ts';
import { SAMPLE_NAME, daysLabel, removeQuestion } from '../../sampleText.ts';
import { Box } from '../../ui/Box.tsx';
import { Button, ButtonLink } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';

/** Asks once, then takes the sample out of the person's view. */
export async function removeSample(view: SampleView | null): Promise<SampleView | null> {
  return window.confirm(removeQuestion(view?.lastDay ?? null)) ? api.post<SampleView>('/sample/remove') : null;
}
export const sampleError = (e: unknown): string => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/**
 * The way into the sample project (D193): on Projects, on Home for someone with no project yet (`welcome`), and on My
 * profile, to bring it back after removing it.
 */
export function SampleCard({ view, onView, welcome = false }: { view: SampleView; onView: (v: SampleView) => void; welcome?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<SampleView | null>) => {
    setError(null);
    work().then((v) => v && onView(v), (e) => setError(sampleError(e)));
  };
  const failed = error && <Notice tone="error">{error}</Notice>;
  if (view.state === 'removed') {
    return (
      <Box title="Sample project" className="sample-card">
        <p>You removed the sample project from your view. You can have it back for the days you have left: {daysLabel(view.daysLeft).toLowerCase()}.</p>
        {failed}
        <div className="actions"><Button onClick={() => run(() => api.post<SampleView>('/sample/restore'))}>Show the sample project again</Button></div>
      </Box>
    );
  }
  return (
    <Box as="section" label="Sample project" className="sample-card">
      <p className="sample-head"><span className="sample-tag">Tutorial</span> <span className="meta">{daysLabel(view.daysLeft)}</span></p>
      <h2 className="box-title">{welcome ? 'New to Kainow? Try it on a sample project.' : SAMPLE_NAME}</h2>
      <p>Try Kainow for yourself. Nothing here is real. What you change is only yours, and resets when you sign out.</p>
      {failed}
      <div className="actions">
        <ButtonLink variant="main" href={`${SAMPLE_HREF}?tour=1`}>Start the tour</ButtonLink>
        <ButtonLink href={SAMPLE_HREF}>Open the project</ButtonLink>
        <Button variant="quiet" onClick={() => run(() => removeSample(view))}>Remove from my view</Button>
      </div>
    </Box>
  );
}
