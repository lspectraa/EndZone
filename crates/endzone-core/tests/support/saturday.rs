//! A busy Saturday, made up: the slate, playlist, headlines and clips the ez-039 timing harnesses
//! run on. Shared by `tests/perf_ez039.rs` and the shell's `runtime/perf_tests.rs`. Every name is
//! fictional and nothing here uses the network or the clock.
#![allow(dead_code)]

use endzone_core::model::{Broadcast, Game, GameStatus, Millis, Side, Sport, Team};
use endzone_core::replay::eval::Suite;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::time::{Duration, Instant};

/// Counts what the current thread allocates, so a run reports allocations per tick.
pub struct Counting;

thread_local! {
    static COUNT: Cell<(u64, u64)> = const { Cell::new((0, 0)) };
    static LIVE: Cell<i64> = const { Cell::new(0) };
}

fn hold(size: i64) {
    let _ = LIVE.try_with(|c| c.set(c.get() + size));
}

fn note(size: usize) {
    let _ = COUNT.try_with(|c| {
        let (n, bytes) = c.get();
        c.set((n + 1, bytes + size as u64));
    });
}

// SAFETY: every call goes to the system allocator unchanged; only a thread-local count is added.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        note(l.size());
        hold(l.size() as i64);
        unsafe { System.alloc(l) }
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        hold(-(l.size() as i64));
        unsafe { System.dealloc(p, l) }
    }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, size: usize) -> *mut u8 {
        note(size);
        hold(size as i64 - l.size() as i64);
        unsafe { System.realloc(p, l, size) }
    }
}

/// Allocations and bytes this thread has asked for so far.
pub fn allocated() -> (u64, u64) {
    COUNT.with(Cell::get)
}

/// Bytes this thread holds now: allocated and not freed yet.
pub fn held() -> i64 {
    LIVE.with(Cell::get)
}

/// Time, allocations and allocated bytes of repeated runs of one step.
#[derive(Default)]
pub struct Cost {
    pub n: u32,
    pub total: Duration,
    pub max: Duration,
    pub allocs: u64,
    pub bytes: u64,
}

impl Cost {
    pub fn run<T>(&mut self, f: impl FnOnce() -> T) -> T {
        let before = allocated();
        let t = Instant::now();
        let out = f();
        let d = t.elapsed();
        let after = allocated();
        self.n += 1;
        self.total += d;
        self.max = self.max.max(d);
        self.allocs += after.0 - before.0;
        self.bytes += after.1 - before.1;
        out
    }
    pub fn mean_us(&self) -> f64 {
        self.total.as_secs_f64() * 1e6 / f64::from(self.n.max(1))
    }
    pub fn line(&self, name: &str) {
        let n = f64::from(self.n.max(1));
        println!(
            "{name:<34} n={:>4} mean {:>11.1} us  max {:>11.1} us  allocs {:>9.0}  {:>9.1} KB",
            self.n,
            self.mean_us(),
            self.max.as_secs_f64() * 1e6,
            self.allocs as f64 / n,
            self.bytes as f64 / n / 1024.0
        );
    }
}

/// FNV-1a, to show a faster step gives the same output.
pub fn digest(seed: u64, text: &str) -> u64 {
    text.bytes().fold(seed, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}

pub const DIGEST_START: u64 = 0xcbf2_9ce4_8422_2325;

const FIRST: [&str; 16] = [
    "North", "East", "Iron", "Cold", "Ember", "Lake", "Stone", "Silver", "Oak", "Raven", "Summit",
    "Harbor", "Cedar", "Granite", "Maple", "Winter",
];
const LAST: [&str; 8] = [
    "ridge", "water", "shire", "port", "field", "vale", "mont", "brook",
];
const MASCOTS: [&str; 24] = [
    "Tigers", "Hawks", "Bears", "Wolves", "Comets", "Miners", "Pilots", "Rams", "Chargers", "Owls",
    "Knights", "Foxes", "Raiders", "Storm", "Bison", "Otters", "Falcons", "Rockets", "Marlins",
    "Badgers", "Pioneers", "Lancers", "Ravens", "Stags",
];
const NETWORKS: [&str; 6] = ["ESPN", "ABC", "FOX", "CBS", "NBC", "FS1"];

pub const TEAMS: usize = FIRST.len() * LAST.len();

pub fn place(i: usize) -> String {
    format!(
        "{}{}",
        FIRST[i / LAST.len() % FIRST.len()],
        LAST[i % LAST.len()]
    )
}

pub fn team(i: usize) -> Team {
    let place = place(i);
    let mascot = MASCOTS[i % MASCOTS.len()];
    let abbr = format!(
        "{}{}",
        &FIRST[i / LAST.len() % FIRST.len()][..2],
        &LAST[i % LAST.len()][..2]
    )
    .to_uppercase();
    Team {
        id: format!("{}", 1000 + i),
        abbr,
        name: format!("{place} {mascot}"),
        color: format!("#{:06x}", (i * 0x1f3d5b) & 0xff_ffff),
        rank: i.is_multiple_of(5).then_some((i % 25 + 1) as u8),
        short_name: place.clone(),
        aliases: vec![format!("{place} State")],
        logo: Some(format!(
            "https://a.espncdn.example/i/teamlogos/{}/500/{}.png",
            i % 7,
            1000 + i
        )),
        conference: None,
        alternate_color: Some(format!("#{:06x}", (i * 0x2b4d17) & 0xff_ffff)),
        color_missing: false,
        location: place,
        mascot: mascot.to_string(),
    }
}

/// Which sport game `i` is: 26 college football, 8 pro football, 10 pro basketball, 8 hockey,
/// 8 soccer and 4 college basketball in every 64.
pub fn sport(i: usize) -> Sport {
    match i % 64 {
        0..=25 => Sport::CollegeFootball,
        26..=33 => Sport::ProFootball,
        34..=43 => Sport::Basketball,
        44..=51 => Sport::Hockey,
        52..=59 => Sport::Soccer,
        _ => Sport::CollegeBasketball,
    }
}

pub const SPORTS: [Sport; 6] = [
    Sport::CollegeFootball,
    Sport::ProFootball,
    Sport::Basketball,
    Sport::Hockey,
    Sport::Soccer,
    Sport::CollegeBasketball,
];

/// The board at `poll` (one every 15 s): 40 of 64 games are on, 12 are still to come and 12 are
/// over. Clocks run, and a few games score or move the ball on each poll.
pub fn board(games: usize, poll: u32, now: Millis) -> Vec<Game> {
    let base = Suite::Football.fixture(11).games[0].clone();
    (0..games)
        .map(|i| {
            let mut g = base.clone();
            g.id = format!("40{:07}", 1_500_000 + i);
            g.sport = sport(i);
            g.home = team((2 * i) % TEAMS);
            g.away = team((2 * i + 1) % TEAMS);
            g.league = Some(["NCAAF", "NFL", "NBA", "NHL", "EPL", "NCAAM"][i % 6].to_string());
            g.broadcasts = vec![Broadcast {
                name: NETWORKS[i % NETWORKS.len()].to_string(),
            }];
            let slot = i % 16;
            g.status = match slot {
                0..=9 => GameStatus::InProgress,
                10..=12 => GameStatus::Scheduled,
                _ => GameStatus::Final,
            };
            let on = g.status == GameStatus::InProgress;
            g.starts_at = Some(if g.status == GameStatus::Scheduled {
                now + 2 * 3_600_000 + (i as u64) * 60_000
            } else {
                now - 90 * 60_000 - (i as u64) * 30_000
            });
            g.period = match g.status {
                GameStatus::Scheduled => 0,
                GameStatus::Final => g.sport.periods(),
                _ => 2,
            };
            let ran = poll * 9 + (i as u32) * 7;
            g.clock_secs = if on { 700 - ran % 600 } else { 0 };
            let scored = if on { (poll + i as u32) / 9 } else { 6 };
            g.home_score = (3 * (i as u32 % 9) + scored) as u16;
            g.away_score =
                (2 * (i as u32 % 11) + (poll + 2 * i as u32) / 14 * u32::from(on)) as u16;
            if on && g.sport.is_football() {
                g.situation.possession = Some(if (poll as usize + i).is_multiple_of(5) {
                    Side::Home
                } else {
                    Side::Away
                });
                g.situation.down = Some((poll as usize + i) as u8 % 4 + 1);
                g.situation.distance = Some((poll as usize * 3 + i) as u8 % 10 + 1);
                g.situation.yards_to_goal = Some(((poll as usize * 5 + i * 11) % 80 + 5) as u8);
            } else {
                g.situation = Default::default();
            }
            g.last_play_text = on.then(|| format!("Play {} of game {i}", poll / 2));
            g
        })
        .collect()
}

/// An M3U playlist: one matchup title in `every`, the rest linear networks.
pub fn playlist(channels: usize, every: usize) -> String {
    let mut out = String::from("#EXTM3U\n");
    for c in 0..channels {
        let title = if c % every == 0 {
            let g = c / every;
            format!(
                "{} vs {} HD",
                place((2 * g) % TEAMS),
                place((2 * g + 1) % TEAMS)
            )
        } else {
            format!("Example Network {c} HD")
        };
        out.push_str(&format!(
            "#EXTINF:-1 tvg-id=\"ch{c}\" group-title=\"Group {}\",{title}\nhttps://stream.example.org/live/{c}/index.m3u8?token=abcdef{c}\n",
            c % 12
        ));
    }
    out
}

/// A headline that names a team most of the time.
pub fn headline(i: usize) -> String {
    let a = place((i * 7) % TEAMS);
    let b = place((i * 13 + 5) % TEAMS);
    match i % 5 {
        0 => format!("{a} holds off {b} in a late thriller"),
        1 => format!("Injury report: what {a} loses for the stretch run"),
        2 => format!("Five things to know about this weekend, number {i}"),
        3 => format!("{b} coach on the final drive: 'We believed'"),
        _ => format!("Rankings: {a} climbs, {b} slips after week {}", i % 14),
    }
}

/// An RSS feed of `n` items starting at `from`, one every 7 minutes back from `now_text`'s day.
pub fn rss(from: usize, n: usize) -> String {
    let mut out = String::from(
        "<?xml version=\"1.0\"?><rss version=\"2.0\" xmlns:media=\"http://search.yahoo.com/mrss/\"><channel><title>Example Sports</title><link>https://news.example.org/</link>",
    );
    for i in from..from + n {
        let minute = i * 7 % 1440;
        out.push_str(&format!(
            "<item><title>{}</title><link>https://news.example.org/story/{i}</link><guid>story-{i}</guid><description>Placeholder teaser for story {i}, with a second clause that names {}.</description><pubDate>Sat, 14 Nov 2026 {:02}:{:02}:00 GMT</pubDate><category>Sports</category><media:thumbnail url=\"https://img.example.org/{i}.jpg\"/></item>",
            headline(i),
            place((i * 3) % TEAMS),
            minute / 60,
            minute % 60
        ));
    }
    out.push_str("</channel></rss>");
    out
}

/// A clip channel's public feed of `n` videos.
pub fn clip_feed(channel: usize, n: usize) -> String {
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><feed xmlns:yt=\"http://www.youtube.com/xml/schemas/2015\" xmlns:media=\"http://search.yahoo.com/mrss/\" xmlns=\"http://www.w3.org/2005/Atom\"><title>Example Clips</title>",
    );
    for i in 0..n {
        let id = format!("vid{channel:03}{i:05}");
        let g = (channel * 5 + i * 3) % 64;
        let title = if i % 3 == 2 {
            format!("Best plays of the week, part {i}")
        } else {
            format!(
                "{} vs. {}: full highlights",
                place((2 * g) % TEAMS),
                place((2 * g + 1) % TEAMS)
            )
        };
        out.push_str(&format!(
            "<entry><id>yt:video:{id}</id><yt:videoId>{id}</yt:videoId><title>{title}</title><link rel=\"alternate\" href=\"https://www.youtube.com/watch?v={id}\"/><author><name>Example Clips</name></author><published>2026-11-14T{:02}:{:02}:00+00:00</published><media:group><media:title>{title}</media:title><media:thumbnail url=\"https://i1.ytimg.com/vi/{id}/hqdefault.jpg\" width=\"480\" height=\"360\"/></media:group></entry>",
            (channel + i) % 18,
            (i * 11) % 60
        ));
    }
    out.push_str("</feed>");
    out
}
