import type { DirectorScoreView } from '../../lib/directorScore';

/** The director score in a game sheet, with the parts behind it. The sheet is the only place it shows. */
export function DirectorScore({ view, id }: { view: DirectorScoreView; id: string }) {
  return (
    <section className="dscore" aria-labelledby={id} data-kind={view.kind}>
      <h3 id={id}>Director score</h3>
      {view.kind === 'score' ? (
        <>
          <p className="dscore-v">
            <b>{view.score}</b>
            {view.reason ? <span>{view.reason}</span> : null}
          </p>
          <ul aria-label="Main factors">
            {view.factors.map((f) => (
              <li key={f.label}>
                <span>{f.label}</span>
                <b>{f.value}</b>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="dscore-n">{view.note}</p>
      )}
    </section>
  );
}
