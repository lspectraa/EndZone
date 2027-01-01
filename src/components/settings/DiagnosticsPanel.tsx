import { useState, useSyncExternalStore } from 'react';
import {
  DIAG_TEXT,
  copyDiagText,
  diagEvents,
  diagSession,
  diagTileRow,
  diagTime,
  eventPlace,
  formatDiagnosticsReport,
  redactDiagText,
  streamStateLabel,
  tileWord,
} from '../../lib/diagnostics';
import { getDiagSnapshot, subscribeDiag } from '../../lib/diagnosticsStore';
import type { GameView, TileView, UiSnapshot } from '../../types';
import { Box, SectionHead } from './parts';

export function DiagnosticsPanel({
  snap,
  tiles = [],
  games = [],
  n,
  total,
}: {
  snap?: UiSnapshot | null;
  tiles?: TileView[];
  games?: GameView[];
  n: string;
  total: number;
}) {
  const store = useSyncExternalStore(subscribeDiag, getDiagSnapshot, getDiagSnapshot);
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  const view: Pick<
    UiSnapshot,
    'now' | 'mode' | 'directorOn' | 'featured' | 'audioTile' | 'dataStatus' | 'tiles' | 'games' | 'removals'
  > = snap ?? {
    now: 0,
    mode: 'demo',
    directorOn: true,
    featured: null,
    audioTile: null,
    tiles,
    games,
  };
  const session = diagSession(view);
  const rows = view.tiles.map((t) => diagTileRow(t, view.games, store.playback[t.index]));
  const events = diagEvents(store.events, view.removals);

  const copy = async () => {
    const text = formatDiagnosticsReport({
      snap: view,
      playback: store.playback,
      events: store.events,
    });
    setCopied((await copyDiagText(text)) ? 'ok' : 'fail');
    window.setTimeout(() => setCopied('idle'), 2_000);
  };

  return (
    <>
      <SectionHead id="diag" n={n} title={DIAG_TEXT.title} total={total}>
        {DIAG_TEXT.blurb}
      </SectionHead>
      <div className="grid2 diag-panel">
        <Box span title={DIAG_TEXT.session} aside={session.mode}>
          <ul className="diag-facts">
            <li>
              <b>{DIAG_TEXT.director}</b> {session.directorOn ? DIAG_TEXT.on : DIAG_TEXT.off}
            </li>
            <li>
              <b>{DIAG_TEXT.featured}</b>{' '}
              {session.featured == null ? DIAG_TEXT.none : tileWord(session.featured)}
            </li>
            <li>
              <b>{DIAG_TEXT.audio}</b>{' '}
              {session.audioTile == null ? DIAG_TEXT.none : tileWord(session.audioTile)}
            </li>
            <li>
              <b>{DIAG_TEXT.data}</b> {redactDiagText(session.dataTitle)}
              {session.dataMessage ? ` · ${redactDiagText(session.dataMessage)}` : ''}
            </li>
          </ul>
          <div className="inrow">
            <button type="button" className="fbtn sm pri" onClick={() => void copy()}>
              {DIAG_TEXT.copy}
            </button>
            <span className="hint" role="status">
              {copied === 'ok' ? DIAG_TEXT.copied : copied === 'fail' ? DIAG_TEXT.copyFailed : ''}
            </span>
          </div>
        </Box>
        <Box span title={DIAG_TEXT.tiles} aside={`${rows.length}`}>
          {rows.length === 0 ? (
            <p className="hint">{DIAG_TEXT.noTiles}</p>
          ) : (
            <ul className="diag-tiles">
              {rows.map((row) => (
                <li key={row.index}>
                  <h5>
                    {tileWord(row.index)} · {redactDiagText(row.name)}
                  </h5>
                  <ul className="diag-facts">
                    <li>
                      <b>{DIAG_TEXT.stream}</b> {streamStateLabel(row.stream)}
                      {row.streamDetail ? ` · ${redactDiagText(row.streamDetail)}` : ''}
                    </li>
                    <li>
                      <b>{DIAG_TEXT.source}</b> {redactDiagText(row.sourceLabel)} ·{' '}
                      {redactDiagText(row.sourceKind)}
                    </li>
                    {row.openedAt == null ? null : (
                      <li>
                        <b>{DIAG_TEXT.opened}</b>{' '}
                        <time dateTime={new Date(row.openedAt).toISOString()}>{diagTime(row.openedAt)}</time>
                      </li>
                    )}
                    <li>
                      <b>{DIAG_TEXT.delay}</b> {row.delayLabel} · {row.delayOriginLabel} · {DIAG_TEXT.picture}{' '}
                      {row.pictureLabel}
                      {row.delayLocked ? ` · ${DIAG_TEXT.locked}` : ''}
                    </li>
                    <li>
                      <b>{DIAG_TEXT.break}</b> {row.breakState} · {DIAG_TEXT.confidence}{' '}
                      {row.breakConfidence.toFixed(2)} · {DIAG_TEXT.cause} {redactDiagText(row.breakCause)}
                      {row.halftime ? ` · ${DIAG_TEXT.halftime}` : ''}
                      {row.commercial ? ` · ${DIAG_TEXT.commercial}` : ''}
                      {row.breaksOff ? ` · ${DIAG_TEXT.detectionOff}` : ''}
                    </li>
                    {row.breakEvidence ? (
                      <li>
                        <b>{DIAG_TEXT.evidence}</b> {redactDiagText(row.breakEvidence)}
                      </li>
                    ) : null}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Box>
        <Box span title={DIAG_TEXT.events} aside={`${events.length}`}>
          {events.length === 0 ? (
            <p className="hint">{DIAG_TEXT.noEvents}</p>
          ) : (
            <ol className="diag-events">
              {[...events].reverse().map((ev, i) => (
                <li key={`${ev.at}-${ev.tile}-${i}`}>
                  <time dateTime={new Date(ev.at).toISOString()}>{diagTime(ev.at)}</time>
                  {' · '}
                  {ev.kind} · {eventPlace(ev)} · {redactDiagText(ev.source)} · {redactDiagText(ev.reason)}
                </li>
              ))}
            </ol>
          )}
        </Box>
      </div>
    </>
  );
}
