import type { DirectorScoreView } from '../../lib/directorScore';

/** The director's view in a game sheet: its place in the order and why, in words (no score). */
export function DirectorScore({ view, id }: { view: DirectorScoreView; id: string }) {
  return (
    <section className="dscore" aria-labelledby={id} data-kind={view.kind}>
      <h3 id={id}>Director</h3>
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
    </section>
  );
}
