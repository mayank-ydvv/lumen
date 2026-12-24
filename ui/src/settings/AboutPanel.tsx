import { useEffect, useState } from 'react';
import logo from '../design/logo.svg';
import { errorMessage } from '../ipc';
import { about, errorNotesOpen, updateCheck, type About, type NewVersion } from '../ipc/about';
import { updateAndRestart } from '../session/saver';
import { Button, Problem } from '../workflows/ui';
import { Row, Section } from './controls';

/** Looks for a new version and installs it, each only on a click. */
function Updates() {
  const [found, setFound] = useState<NewVersion | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    await work().catch((err: unknown) => {
      setProblem(errorMessage(err));
    });
    setBusy(false);
  };

  return (
    <Section title="Updates">
      <p className="mb-3 text-fg-muted">
        Lumen looks for a new version only when you ask. The site its releases are on then sees your
        internet address and nothing about what you do.
      </p>
      {found ? (
        <>
          <p>Lumen {found.version} is available.</p>
          {found.notes !== '' && (
            <pre
              tabIndex={0}
              aria-label="What’s new"
              className="mt-2 max-h-40 overflow-auto rounded-control border border-line bg-chrome p-2.5 font-sans whitespace-pre-wrap text-fg-muted outline-none select-text focus-visible:ring-2 focus-visible:ring-accent"
            >
              {found.notes}
            </pre>
          )}
          <p className="my-3 text-fg-muted">
            Lumen closes and opens again, as after any quit. Programs still running in its tabs end.
          </p>
          <Button primary disabled={busy} onClick={() => void run(updateAndRestart)}>
            {busy ? 'Installing…' : 'Install and restart'}
          </Button>
        </>
      ) : (
        <div className="flex items-center gap-3">
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setFound(await updateCheck());
              })
            }
          >
            Look for a new version
          </Button>
          <span role="status" className="text-fg-muted">
            {busy ? 'Looking…' : found === null ? 'This is the newest version.' : ''}
          </span>
        </div>
      )}
      {problem !== null && <Problem>{problem}</Problem>}
    </Section>
  );
}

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
        <img src={logo} alt="" className="mb-3 size-14" />
        <Row label="Version">
          <span className="select-text">{info?.version}</span>
        </Row>
        <Row label="System">
          <span className="select-text">{info?.system}</span>
        </Row>
        <Row label="Licence">MIT or Apache-2.0, as you prefer</Row>
      </Section>
      {info?.updates === true && <Updates />}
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
