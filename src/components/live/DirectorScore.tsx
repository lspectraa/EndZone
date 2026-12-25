import type { DirectorScoreView } from '../../lib/directorScore';
import { MATCHUP_TEXT, type GamePhase } from '../../lib/matchup';
import { PageSection } from './MatchupSections';

/** The director's view on the game page: the game's place in the order and why, in words (no score). */
export function DirectorScore({ view, phase }: { view: DirectorScoreView; phase: GamePhase }) {
  return (
    <PageSection
      title={MATCHUP_TEXT.director}
      kicker={phase === 'pregame' ? MATCHUP_TEXT.rank : MATCHUP_TEXT.rotation}
      className="dscore"
    >
      {view.kind === 'reason' ? (
        <>
          <p className="dscore-v">
            <b>{view.place === 1 ? 'First' : `Next up · ${view.place} of ${view.of}`}</b>
            <span>{view.reason}</span>
          </p>
          {view.raises.length + view.lowers.length > 0 ? (
            <ul aria-label="What moves it">
              {view.raises.map((f) => (
                <li key={`up-${f}`} className="up">
                  <span>{f}</span>
                  <b>raises it</b>
                </li>
              ))}
              {view.lowers.map((f) => (
                <li key={`dn-${f}`} className="dn">
                  <span>{f}</span>
                  <b>lowers it</b>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="dscore-n">{view.note}</p>
      )}
    </PageSection>
  );
}
