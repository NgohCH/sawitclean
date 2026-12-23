import { useCallback, useEffect, useState } from 'react';
import { go } from '../../App.tsx';
import { api } from '../../api.ts';
import type { OpenCopy } from '../../sample.ts';
import { SAMPLE_NAME } from '../../sampleText.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { PageHeader } from '../../ui/PageHeader.tsx';
import { sampleError } from './SampleCard.tsx';
import { keepTour } from './SampleFrame.tsx';

/** `#/sample`: opens the person's copy (or makes it) and goes to it. `?tour=1` starts the tour from its first step. */
export function SampleStart({ tour, onOpen }: { tour: boolean; onOpen: (copy: OpenCopy) => void }) {
  const [error, setError] = useState<string | null>(null);
  const open = useCallback(() => {
    setError(null);
    api.post<OpenCopy>('/sample/open').then(
      (copy) => {
        if (tour) keepTour({ at: 0, on: true, of: copy.projectId });
        onOpen(copy);
        go(`#/projects/${copy.projectId}`, { replace: true });
      },
      (e) => setError(sampleError(e)),
    );
  }, [tour, onOpen]);
  useEffect(open, [open]);
  return (
    <main className="page">
      <PageHeader title={SAMPLE_NAME} />
      {error ? (
        <>
          <Notice tone="error">{error}</Notice>
          <div className="actions"><Button onClick={open}>Try again</Button></div>
        </>
      ) : (
        <p role="status" className="loading">Opening your sample…</p>
      )}
    </main>
  );
}
