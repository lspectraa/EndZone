import { Heading } from './Heading';

interface Props {
  variant: 'desktop' | 'phone' | 'landscape';
  parked: number;
  firstRun: boolean;
  onHome: () => void;
}

/** The multiview when nothing is live and nothing is waiting out a commercial. */
export function NoGamesOn({ variant, parked, firstRun, onHome }: Props) {
  return (
    <section className={`nogames ${variant}`} aria-labelledby="nogames-title">
      <p className="sr-only" aria-live="polite">
        Final closed. No games on right now.
      </p>
      <p className="kick">Multiview</p>
      <Heading lines={['No games', 'on right now']} as="h1" id="nogames-title" tone="amber" run={0} />
      <p>
        Nothing is live, and nothing is waiting to close. Go to Home to find something to watch: what's on
        later, your teams and the headlines.
      </p>
      {parked > 0 && (
        <p>
          {parked} {parked === 1 ? 'game is' : 'games are'} at halftime. They come back here when play resumes.
        </p>
      )}
      <button type="button" className="fbtn pri" autoFocus onClick={onHome}>
        Go to Home
      </button>
      <p>Stories only fill spare tiles next to games, so none are shown here.</p>
      {firstRun && (
        <p>
          {variant === 'phone'
            ? 'No sources yet. Add a source in Settings.'
            : 'No sources yet. Press S to add one.'}
        </p>
      )}
    </section>
  );
}
