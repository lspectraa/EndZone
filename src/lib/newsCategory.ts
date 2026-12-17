/**
 * The 12 news categories of the B2 thumbnails (ez-012). A story's category comes from its
 * headline only, by the research classifier's include and exclude patterns in priority order
 * (research/ez012/classify.py, ported as is: do not retune here). The first category whose
 * patterns match wins; a story nothing matches is General ("NEWS").
 *
 * Transfer portal and recruiting are college-only and share one category (PORTAL). A story with
 * no sport (an untagged feed and no confident team) can take every category except those two.
 */

import type { Sport } from '../types';

export type NewsCategoryKey =
  | 'discipline'
  | 'injury'
  | 'portal_recruiting'
  | 'coaching'
  | 'trade'
  | 'signing'
  | 'awards'
  | 'rankings'
  | 'recap'
  | 'preview'
  | 'business'
  | 'general';

export interface NewsCategory {
  key: NewsCategoryKey;
  /** 1..12, the number in the asset names (`news-cat-NN-<key>-glyph`). */
  n: number;
  /** The big word on the thumbnail. */
  word: string;
  /** The longer name for chips and screen readers. */
  name: string;
  /** The retuned category colour (spec §2; ΔE ≥ 15 in normal, deutan and protan views). */
  color: string;
}

export const NEWS_CATEGORIES: readonly NewsCategory[] = [
  { key: 'discipline', n: 1, word: 'DISCIPLINE', name: 'Suspension / discipline', color: '#f04d42' },
  { key: 'injury', n: 2, word: 'INJURY', name: 'Injury', color: '#ff8a3d' },
  {
    key: 'portal_recruiting',
    n: 3,
    word: 'PORTAL',
    name: 'Transfer portal + recruiting',
    color: '#e8d0fb',
  },
  { key: 'coaching', n: 4, word: 'COACHING', name: 'Coaching changes', color: '#30c5c5' },
  { key: 'trade', n: 5, word: 'TRADE', name: 'Trades / roster moves', color: '#14bfff' },
  { key: 'signing', n: 6, word: 'SIGNING', name: 'Signings / contracts', color: '#5fe08f' },
  { key: 'awards', n: 7, word: 'AWARDS', name: 'Awards', color: '#fff833' },
  { key: 'rankings', n: 8, word: 'RANKINGS', name: 'Rankings / playoff picture', color: '#6f8cff' },
  { key: 'recap', n: 9, word: 'RECAP', name: 'Game recap', color: '#ff70a9' },
  { key: 'preview', n: 10, word: 'PREVIEW', name: 'Preview / how to watch', color: '#cdf25f' },
  { key: 'business', n: 11, word: 'LEAGUE', name: 'League business / labor', color: '#a39175' },
  { key: 'general', n: 12, word: 'NEWS', name: 'General', color: '#e6e1d6' },
];

const BY_KEY = Object.fromEntries(NEWS_CATEGORIES.map((c) => [c.key, c])) as Record<
  NewsCategoryKey,
  NewsCategory
>;

export function newsCategory(key: NewsCategoryKey): NewsCategory {
  return BY_KEY[key];
}

/** Asset names of a category's 64×64 glyph and 320×180 motif in `src/assets/thumbs`. */
export function categoryGlyph(key: NewsCategoryKey): string {
  return `news-cat-${String(BY_KEY[key].n).padStart(2, '0')}-${key}-glyph`;
}

export function categoryMotif(key: NewsCategoryKey): string {
  return `news-cat-${String(BY_KEY[key].n).padStart(2, '0')}-${key}-motif`;
}

interface Rule {
  /** The classifier's own key; portal and recruiting both show PORTAL. */
  key: NewsCategoryKey;
  collegeOnly: boolean;
  include: readonly RegExp[];
  exclude: readonly RegExp[];
}

const COLLEGE: readonly Sport[] = ['college_football', 'college_basketball'];

/** Case-insensitive, like the classifier's `re.I`. */
const rx = (patterns: readonly string[]): RegExp[] => patterns.map((p) => new RegExp(p, 'i'));

// The patterns below are classify.py's, in its order. Python and JS agree on every construct
// used here (\b, lookahead, classes); the 465-story sample maps the same way in both.
const RULES: readonly Rule[] = [
  {
    key: 'discipline',
    collegeOnly: false,
    include: rx([
      String.raw`\bsuspend(ed|s)?\b`,
      String.raw`\bsuspension\b`,
      String.raw`\bfines?\b`,
      String.raw`\bfined\b`,
      String.raw`\bejected\b`,
      String.raw`\bejection\b`,
      String.raw`\bineligib(le|ility)\b`,
      String.raw`\beligibility\b`,
      String.raw`\bgambling\b`,
      String.raw`\bgamblers\b`,
      String.raw`\bbanned\b`,
      String.raw`\bban them\b`,
      String.raw`\bjury (finds|rules)\b`,
      String.raw`\bcited\b`,
      String.raw`\bexcused\b`,
      String.raw`\bforfeit\b`,
      String.raw`\bprofane\b`,
      String.raw`\bcursing\b`,
    ]),
    exclude: [],
  },
  {
    key: 'injury',
    collegeOnly: false,
    include: rx([
      String.raw`\binjur(y|ies|ed|es)\b`,
      String.raw`\bIR\b`,
      String.raw`injured reserve`,
      String.raw`\bconcussion\b`,
      String.raw`\bsurgery\b`,
      String.raw`\bfractur(e|ed)\b`,
      String.raw`\bsprain(ed)?\b`,
      String.raw`\bstrain\b`,
      String.raw`\bout for (the )?(season|months)\b`,
      String.raw`\bout (at least|until)\b`,
      String.raw`\bweek-to-week\b`,
      String.raw`\bquestionable\b`,
      String.raw`practice report`,
      String.raw`return from`,
      String.raw`\bnearing return\b`,
      String.raw`\bnears return\b`,
      String.raw`season debut`,
      String.raw`return move`,
      String.raw`return to \w+ practice`,
      String.raw`designate[sd]? .* (for )?return`,
      String.raw`return to \w+ lineup`,
      String.raw`\bopts? out\b`,
      String.raw`\bno longer with (the )?team\b`,
      String.raw`\babsence\b`,
      String.raw`\bseason over\b`,
      String.raw`regular season over`,
      String.raw`\bblood clot\b`,
    ]),
    exclude: rx([String.raw`sold injury`, String.raw`\bpreview\b`, String.raw`how to watch`]),
  },
  {
    key: 'portal_recruiting',
    collegeOnly: true,
    include: rx([
      String.raw`transfer portal`,
      String.raw`\bportal\b`,
      String.raw`\btransfer decision\b`,
      String.raw`\btransfer\b`,
    ]),
    exclude: [],
  },
  {
    key: 'portal_recruiting',
    collegeOnly: true,
    include: rx([
      String.raw`\brecruit(s|ing|ed)?\b`,
      String.raw`\bcommit(s|ted|ment)?\b`,
      String.raw`\boffers?\b`,
      String.raw`\b\d-star\b`,
      String.raw`class of \W?\d\d`,
    ]),
    exclude: rx([String.raw`\bdraft\b`, String.raw`\bmock\b`, String.raw`\bportal\b`]),
  },
  {
    key: 'coaching',
    collegeOnly: false,
    include: rx([
      String.raw`\bhir(e|es|ed|ing)\b`,
      String.raw`\bappoint(s|ed)?\b`,
      String.raw`coaching (carousel|staff|change|decision|target)`,
      String.raw`\bcarousel\b`,
      String.raw`\bfir(ed|ing)\b`,
      String.raw`\bpoach(es|ing)?\b`,
      String.raw`\bnew (OC|DC|head coach|offensive coordinator|defensive coordinator|offensive line coach|OL coach)\b`,
      String.raw`\bnew job\b`,
      String.raw`departs for`,
      String.raw`leaves .* rejoins`,
      String.raw`\bheaded to\b`,
      String.raw`(OC|DC|coordinator|coach)(ed)? headed`,
      String.raw`\b(OC|DC) job\b`,
      String.raw`for \w+( \w+)? job\b`,
      String.raw`coaching target`,
      String.raw`\bconsultancy role\b`,
      String.raw`\bhead coach interest\b`,
    ]),
    exclude: rx([String.raw`\bgameday\b`, String.raw`general manager`]),
  },
  {
    key: 'trade',
    collegeOnly: false,
    include: rx([
      String.raw`\btrad(e|es|ed|ing)\b`,
      String.raw`\bwaivers\b`,
      String.raw`\bclaimed\b`,
      String.raw`\bclaims\b.*\bwaivers\b`,
      String.raw`\btransfers?\b`,
      String.raw`\blinks\b`,
      String.raw`\blinked\b`,
      String.raw`\btarget(s|ing|ed)?\b`,
      String.raw`\binterested in\b`,
      String.raw`\bmove for\b`,
      String.raw`\btransfer news\b`,
      String.raw`\bamong (january|summer) targets\b`,
      String.raw`\bloan\b`,
      String.raw`landing spot`,
      String.raw`\brecall(s|ed)?\b`,
      String.raw`\breassign(s|ed)?\b`,
      String.raw`call-?up`,
    ]),
    exclude: rx([
      String.raw`coaching`,
      String.raw`\bportal\b`,
      String.raw`\bdraft\b`,
      String.raw`morning links`,
      String.raw`news (&|and) links`,
    ]),
  },
  {
    key: 'signing',
    collegeOnly: false,
    include: rx([
      String.raw`\bsign(s|ed|ing|ings)?\b`,
      String.raw`\bre-?sign(s|ed|ing)?\b`,
      String.raw`\bfree agen(cy|t|ts)\b`,
      String.raw`\bcontract (extension|renewal|until|talks)\b`,
      String.raw`\brenew(s|ed)?\b.*\bcontract\b`,
      String.raw`\bnew deal\b`,
      String.raw`\bextension\b`,
      String.raw`\brenew(s|ed)?\b`,
      String.raw`returning to \w+( \w+)? (football|basketball|for)`,
      String.raw`to return to \w+ in \W?20\d\d`,
      String.raw`\bretirement\b`,
      String.raw`\bretires\b`,
    ]),
    exclude: rx([
      String.raw`\bportal\b`,
      String.raw`\bappoint\b`,
      String.raw`\bmanager\b`,
      String.raw`signing off`,
      String.raw`\bsign of\b`,
      String.raw`\breturning to the \w+ (football|basketball) schedule`,
    ]),
  },
  {
    key: 'awards',
    collegeOnly: false,
    include: rx([
      String.raw`player of the (week|month|year)`,
      String.raw`\bMVP\b`,
      String.raw`\bheisman\b`,
      String.raw`all-america`,
      String.raw`\bawards?\b`,
      String.raw`hall of fame`,
      String.raw`rookie of the year`,
      String.raw`athlete of the year`,
      String.raw`\bhonou?rs\b`,
    ]),
    exclude: [],
  },
  {
    key: 'rankings',
    collegeOnly: false,
    include: rx([
      String.raw`\brank(ings?|ed|s)?\b`,
      String.raw`\bAP Top 25\b`,
      String.raw`\bpoll breakdown\b`,
      String.raw`power rankings`,
      String.raw`bracketology`,
      String.raw`playoff (picture|scenarios|contention|spot|berth)`,
      String.raw`clinching`,
      String.raw`\beliminated from\b`,
      String.raw`\bkenpom\b`,
      String.raw`\bBPI\b`,
      String.raw`prospect (list|rankings|vote)`,
      String.raw`mock draft`,
      String.raw`\bmock\b`,
      String.raw`draft lottery`,
      String.raw`\bodds\b`,
      String.raw`\bstandings\b`,
      String.raw`\bpermutations\b`,
      String.raw`\bbubble\b`,
    ]),
    exclude: rx([String.raw`poll:`]),
  },
  {
    key: 'recap',
    collegeOnly: false,
    include: rx([
      String.raw`\bbeat(s|ing)?\b`,
      String.raw`\bwin\b(?! the \w+ (east|west|division|conference))`,
      String.raw`\bwins\b`,
      String.raw`\bwon\b`,
      String.raw`\bloss(es)?\b`,
      String.raw`\blose(s)?\b`,
      String.raw`\blosing\b`,
      String.raw`\brecap\b`,
      String.raw`match report`,
      String.raw`final score`,
      String.raw`\bhighlights\b`,
      String.raw`\bshut ?out\b`,
      String.raw`\bblank(s|ed)?\b`,
      String.raw`\bdefeat(s|ed)?\b`,
      String.raw`\bovertime\b`,
      String.raw`\bOT\b`,
      String.raw`\bshootout\b`,
      String.raw`\bgrades\b`,
      String.raw`report card`,
      String.raw`\btakeaways\b`,
      String.raw`winners,? (and |\d+ )?losers?`,
      String.raw`\bthumps\b`,
      String.raw`player ratings`,
      String.raw`\bcomeback\b`,
      String.raw`\bvictory\b`,
      String.raw`\b\d{1,3}-\d{1,3}\b(?!\d)`,
      String.raw`\bescapes?\b`,
      String.raw`\bgame thread\b`,
      String.raw`\bclose out\b`,
      String.raw`\breach(es)? (the )?[\w ]*(semifinals|finals?)\b`,
      String.raw`\bfilm room\b`,
      String.raw`career high`,
      String.raw`winning streak`,
      String.raw`live updates`,
      String.raw`\bpast [A-Z]`,
    ]),
    exclude: rx([
      String.raw`\bpreview\b`,
      String.raw`how to watch`,
      String.raw`where to watch`,
      String.raw`\bprediction`,
      String.raw`\bpicks\b`,
      String.raw`season in review`,
      String.raw`season review`,
      String.raw`player review`,
      String.raw`year in review`,
      String.raw`offseason winners`,
      String.raw`\bto win\b`,
      String.raw`academy`,
      String.raw`\bwon[’']t\b`,
    ]),
  },
  {
    key: 'preview',
    collegeOnly: false,
    include: rx([
      String.raw`\bpreview\b`,
      String.raw`how to watch`,
      String.raw`where to watch`,
      String.raw`what to watch`,
      String.raw`\bprediction`,
      String.raw`\bpredict(s|ed|ions)?\b`,
      String.raw`\bpicks\b`,
      String.raw`\b\d keys\b`,
      String.raw`things to watch`,
      String.raw`\bline-?ups\b`,
      String.raw`match officials`,
      String.raw`\bgameday\b`,
      String.raw`\bgame plan\b`,
      String.raw`\bbest bets\b`,
      String.raw`\bspreads\b`,
      String.raw`what .* (must|should) (do|accomplish)`,
      String.raw`ahead of`,
      String.raw`kicks off at`,
      String.raw`can .* (win|pull|prove|protect)`,
      String.raw`\bcup draw\b`,
      String.raw`\bneed a quick turnaround\b`,
      String.raw`\btry to end\b`,
    ]),
    exclude: [],
  },
  {
    key: 'business',
    collegeOnly: false,
    include: rx([
      String.raw`\blockout\b`,
      String.raw`\blabor\b`,
      String.raw`salary cap`,
      String.raw`\bMLBPA\b`,
      String.raw`\bcommissioner\b`,
      String.raw`\b(new|build|funding|renovation|plans for).*stadium|stadium (funding|renovation|deal)|plan to build new stadium\b`,
      String.raw`\bownership\b`,
      String.raw`\bowner\b`,
      String.raw`\bsell (the )?club\b`,
      String.raw`will they sell`,
      String.raw`board of governors`,
      String.raw`\bexpansion\b`,
      String.raw`\bFIFA\b`,
      String.raw`\bWorld Cup\b.*\b(2030|quotas|host)`,
      String.raw`protect college sports act`,
      String.raw`\bTV (deal|deadline|contract)\b`,
      String.raw`\bcontract\b.*\bsever\b`,
      String.raw`\blawsuit\b`,
    ]),
    exclude: [],
  },
];

function applies(rule: Rule, sport: Sport | null): boolean {
  if (!rule.collegeOnly) return true;
  return sport != null && COLLEGE.includes(sport);
}

/** The category of a headline, by the classifier's priority. General when nothing matches. */
export function classifyHeadline(headline: string, sport: Sport | null): NewsCategoryKey {
  const text = headline ?? '';
  for (const rule of RULES) {
    if (!applies(rule, sport)) continue;
    if (rule.exclude.some((e) => e.test(text))) continue;
    if (rule.include.some((p) => p.test(text))) return rule.key;
  }
  return 'general';
}

/** Whether a headline names FIFA (a soccer story then may show the FIFA league mark, spec §9). */
export function namesFifa(headline: string): boolean {
  return /\bFIFA\b/i.test(headline ?? '');
}

/** Remembered categories, so a list redrawn every second does not run the patterns again. */
const MEMO_MAX = 2000;
const memo = new Map<string, NewsCategoryKey>();

/** {@link classifyHeadline}, remembered per headline and sport. */
export function categoryOf(headline: string, sport: Sport | null): NewsCategoryKey {
  const key = `${sport ?? ''}|${headline}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const found = classifyHeadline(headline, sport);
  memo.set(key, found);
  if (memo.size > MEMO_MAX) {
    const oldest = memo.keys().next().value;
    if (oldest !== undefined) memo.delete(oldest);
  }
  return found;
}
