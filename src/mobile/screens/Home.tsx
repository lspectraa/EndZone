import type { CSSProperties } from 'react';
import { SituationBar } from '../../components/SituationBar';
import { SportMotif } from '../../components/SportMotif';
import { TeamLogo } from '../../components/TeamLogo';
import { liveSummary } from '../../lib/hero';
import { matchup, wpPercents } from '../../lib/format';
import { themeFor } from '../../lib/sportTheme';
import { StoryRotator } from '../StoryRotator';
import type { GameView, Settings, UiSnapshot } from '../../types';
import { LiveGames } from './LiveGames';
import { Icon, PageHead } from '../parts';
import { gameFor, scoreLine, statusLine } from '../lib/view';

const ADAPTER: Record<Settings['dataAdapter'], string> = { demo: 'sample slate', cfbd: 'CFBD', espn: 'ESPN' };

/** Live: ticker, the featured game, what's on the multiview, and every game. */
export function Home({
  snap,
  settings,
  shown,
  sourceCount,
  pendingId,
  onWatch,
  onMultiview,
  onSources,
  onSettings,
  onToggleSpoilers,
  onRetry,
  onTile,
  onAdd,
  onFind,
}: {
  snap: UiSnapshot;
  settings: Settings;
  shown: number[];
  sourceCount: number;
  pendingId: string | null;
  onWatch: () => void;
  onMultiview: () => void;
  onSources: () => void;
  onSettings: () => void;
  onToggleSpoilers: () => void;
  onRetry: () => void;
  onTile: (tile: number) => void;
  onAdd: (tile: number) => void;
  onFind: (g: GameView) => void;
}) {
  const sf = settings.spoilerFree;
  const sum = liveSummary(snap.games);
  const ft = snap.tiles.find((t) => t.index === snap.featured);
  const hero = gameFor(snap, ft) ?? snap.games.find((g) => g.status === 'in_progress') ?? snap.games[0];
  const live = snap.games.filter(
    (g) => g.status !== 'scheduled' && g.status !== 'final' && g.status !== 'postponed',
  );
  const ds = snap.dataStatus;
  return (
    <div className="m-page-in m-home">
      <div className="m-tab">
        <span className="m-wm" aria-label="EndZone">
          <Icon name="goal" />
          End<i>Zone</i>
        </span>
        <span className="m-sp" />
        <span className="m-chipn">
          <span className="m-dot" aria-hidden="true" /> {sum.live} live
        </span>
        <button
          type="button"
          className={`m-ib${sf ? ' on' : ''}`}
          aria-pressed={sf}
          aria-label="Spoiler-free"
          onClick={onToggleSpoilers}
        >
          <Icon name={sf ? 'eyeOff' : 'eye'} />
        </button>
        <button type="button" className="m-ib" aria-label="Settings" onClick={onSettings}>
          <Icon name="gear" />
        </button>
      </div>
      {live.length > 0 && (
        <div className="m-ticker" aria-label="Live scores">
          <span className="lv">Live</span>
          <ul>
            {live.map((g) => {
              // A score the stream hasn't shown yet is hidden like every other Live surface does
              // (the engine sends 0 for it; Dec 6 audit, E9).
              const hide = sf || !!g.scorePending;
              return (
                <li key={g.id}>
                  <TeamLogo team={g.away} size={16} />
                  {g.away.abbr} <span data-spoiler="score">{hide ? '–' : g.awayScore}</span>
                  <TeamLogo team={g.home} size={16} />
                  {g.home.abbr} <span data-spoiler="score">{hide ? '–' : g.homeScore}</span>
                  <em>{g.clockLabel}</em>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {ds && (
        <div className={`m-status ${ds.severity}`} role="status">
          <b>{ds.title}</b>
          <span>{ds.message}</span>
          {ds.actions.includes('retry_now') && (
            <button type="button" className="m-btn xs" onClick={onRetry}>
              Retry now
            </button>
          )}
        </div>
      )}
      <PageHead kicker="Scoreboard" stat={ADAPTER[settings.dataAdapter]} title="Live" id="m-home-t" />
      <p className="m-livesum">
        <b>{sum.live}</b>
        <span>
          {sum.line1}
          {sum.line2 ? <small>{sum.line2}</small> : null}
        </span>
      </p>
      {hero && (
        <>
          <HeroCard g={hero} snap={snap} spoilerFree={sf} />
          <StoryRotator game={hero} spoilerFree={sf} />
        </>
      )}
      <div className="m-cta">
        <button type="button" className="m-btn pri" onClick={onWatch} disabled={shown.length === 0}>
          <Icon name="watch" />
          Watch
        </button>
        <button type="button" className="m-btn" onClick={onMultiview}>
          <Icon name="grid" />
          Multiview · {shown.length}
        </button>
      </div>
      {sourceCount === 0 && snap.mode !== 'demo' && (
        <div className="m-empty-card">
          <b>No streams yet</b>
          <p>EndZone ships with no sources. Add your own streams, add-ons or a tuner.</p>
          <button type="button" className="m-btn sm" onClick={onSources}>
            <Icon name="plug" />
            Sources
          </button>
        </div>
      )}
      <section className="m-onmv" aria-labelledby="m-onmv-h">
        <h2 id="m-onmv-h" className="m-cardh">
          On the multiview <small>{shown.length} playing</small>
        </h2>
        <div className="m-hsc">
          {shown.map((i) => {
            const t = snap.tiles.find((x) => x.index === i);
            if (!t) return null;
            const g = gameFor(snap, t);
            return (
              <button
                key={i}
                type="button"
                className={`m-mini${t.featured ? ' pgm' : ''}`}
                onClick={() => onTile(i)}
              >
                <span className="n">
                  {i + 1}
                  {t.featured ? <em>PGM</em> : null}
                  {t.audible ? <em className="am">Audio</em> : null}
                </span>
                {g ? (
                  <span className="lgs" aria-hidden="true">
                    <TeamLogo team={g.away} size={22} />
                    <TeamLogo team={g.home} size={22} />
                  </span>
                ) : null}
                <b>{g ? scoreLine(g, sf) : t.source?.label}</b>
                <small>{statusLine(g, t, snap.now)}</small>
              </button>
            );
          })}
          {shown.length === 0 && <p className="m-empty">Nothing playing yet. Pick a game below.</p>}
        </div>
      </section>
      <LiveGames
        snap={snap}
        settings={settings}
        shown={shown}
        pendingId={pendingId}
        onAdd={onAdd}
        onFind={onFind}
        onOpenTile={onTile}
        onMultiview={onMultiview}
      />
    </div>
  );
}

function HeroCard({ g, snap, spoilerFree }: { g: GameView; snap: UiSnapshot; spoilerFree: boolean }) {
  const wp = wpPercents(g);
  const hide = spoilerFree || g.status === 'scheduled' || !!g.scorePending;
  const cap = snap.caption;
  const t = snap.tiles.find((x) => x.gameId === g.id);
  const theme = themeFor(g.sport);
  const style = { ['--ca' as string]: g.away.color, ['--ch' as string]: g.home.color } as CSSProperties;
  return (
    <article className={`m-hero sp-${theme}`} style={style} aria-label={`Featured: ${matchup(g)}`}>
      <SportMotif theme={theme} />
      <div className="m-hero-tags">
        {g.redZone && <span className="m-tag">Red zone</span>}
        {cap && !spoilerFree && <span className="m-tag paper">{cap.reasonLabel}</span>}
        <span className="m-hero-clk">{statusLine(g, t, snap.now)}</span>
      </div>
      <div className="m-hero-teams">
        <div className="side">
          <TeamLogo team={g.away} size={46} sticker />
          <b>{g.away.name}</b>
          {g.away.shortName ? <small>{g.away.shortName}</small> : null}
          <span className="big" data-spoiler="score">
            {hide ? '–' : g.awayScore}
          </span>
        </div>
        <div className="side r">
          <TeamLogo team={g.home} size={46} sticker />
          <b>{g.home.name}</b>
          {g.home.shortName ? <small>{g.home.shortName}</small> : null}
          <span className="big" data-spoiler="score">
            {hide ? '–' : g.homeScore}
          </span>
        </div>
      </div>
      <SituationBar game={g} spoilerFree={spoilerFree} mob />
      {cap && !spoilerFree && <p className="m-hero-cap">{cap.headline}</p>}
      {wp && !spoilerFree && (
        <div
          className="m-wp"
          aria-label={`Win probability ${g.away.abbr} ${wp.away}%, ${g.home.abbr} ${wp.home}%`}
        >
          <span>
            {g.away.abbr} {wp.away}%
          </span>
          <i>
            <b style={{ width: `${wp.away}%` }} />
          </i>
          <span>
            {wp.home}% {g.home.abbr}
          </span>
        </div>
      )}
    </article>
  );
}
