import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import { about, errorNotesOpen, type About } from '../ipc/about';
import { Button, Problem } from '../workflows/ui';
import { Row, Section } from './controls';

/** Version, licences, and the notes Lumen keeps on its own errors. */
export function AboutPanel() {
  const [info, setInfo] = useState<About | null>(null);
  const [licences, setLicences] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    about().then(setInfo, (err: unknown) => {
      setProblem(errorMessage(err));
    });
  }, []);

  const showLicences = async () => {
    // Made for release builds only (`scripts/licenses.mjs`).
    const answer = await fetch('/licenses.txt').catch(() => null);
    const isText = answer?.headers.get('content-type')?.startsWith('text/plain') === true;
    setLicences(answer?.ok === true && isText ? await answer.text() : '');
  };

  return (
    <>
      <Section title="Lumen">
        <Row label="Version">
          <span className="select-text">{info?.version}</span>
        </Row>
        <Row label="System">
          <span className="select-text">{info?.system}</span>
        </Row>
        <Row label="Licence">MIT or Apache-2.0, as you prefer</Row>
      </Section>
      <Section title="When something goes wrong">
        <p className="mb-3 text-fg-muted">
          If Lumen itself fails, it writes a small note about where in its code that happened. The
          notes stay on this computer and hold none of your commands, output or folders. You can
          attach one when you report a problem.
        </p>
        <div className="flex items-center gap-3">
          <Button
            onClick={() => {
              errorNotesOpen().catch((err: unknown) => {
                setProblem(errorMessage(err));
              });
            }}
          >
            Open the folder
          </Button>
          <span className="text-fg-muted">
            {info && (info.notes === 0 ? 'No notes' : `${String(info.notes)} of up to 10 notes`)}
          </span>
        </div>
        {problem !== null && <Problem>{problem}</Problem>}
      </Section>
      <Section title="Other people’s work in Lumen">
        <p className="mb-3 text-fg-muted">
          Lumen is built from open-source libraries, colour schemes, a font, and command
          descriptions made by others.
        </p>
        {licences === null ? (
          <Button onClick={() => void showLicences()}>Show their licences</Button>
        ) : licences === '' ? (
          <p>This build doesn’t include the texts. Release builds do.</p>
        ) : (
          <textarea
            readOnly
            aria-label="Licences"
            value={licences}
            className="h-64 w-full resize-none rounded-control border border-line bg-chrome p-2.5 font-mono text-[11px] text-fg-muted outline-none select-text focus-visible:ring-2 focus-visible:ring-accent"
          />
        )}
      </Section>
    </>
  );
}
