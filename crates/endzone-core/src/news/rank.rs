//! Recency with a half-life, then a small boost for a favourite, a tile, or a
//! live game. Ties break by newer `at`, then `id`.

use super::config::NewsConfig;
use crate::model::Millis;

#[derive(Debug, Clone)]
pub struct Ranked<'a> {
    pub id: &'a str,
    pub at: Millis,
    pub score: f64,
    /// Where the story is in the list that was scored.
    pub place: usize,
}

impl Ranked<'_> {
    fn order(&self, other: &Self) -> std::cmp::Ordering {
        other
            .score
            .total_cmp(&self.score)
            .then(other.at.cmp(&self.at))
            .then(self.id.cmp(other.id))
    }
}

pub fn score(
    now: Millis,
    at: Millis,
    your_team: bool,
    on_tile: bool,
    game_live: bool,
    order: usize,
    feeds: usize,
    cfg: &NewsConfig,
) -> f64 {
    let age = now.saturating_sub(at) as f64;
    let half = cfg.half_life_ms.max(1) as f64;
    let decay = 0.5_f64.powf(age / half);
    let fav = if your_team { cfg.w_fav } else { 0.0 };
    let on = if on_tile { cfg.w_on } else { 0.0 };
    let live = if game_live { cfg.w_live } else { 0.0 };
    let place = if feeds == 0 {
        0.0
    } else {
        cfg.w_order * (1.0 - (order as f64 / feeds as f64))
    };
    decay * (1.0 + fav + on + live + place)
}

pub fn sort_by_score(items: &mut [Ranked<'_>]) {
    items.sort_by(Ranked::order);
}

/// The best `n`, best first. Only those are sorted: the snapshot asks every second.
pub fn top_cards(mut items: Vec<Ranked<'_>>, n: usize) -> Vec<Ranked<'_>> {
    if (1..items.len()).contains(&n) {
        items.select_nth_unstable_by(n - 1, Ranked::order);
    }
    items.truncate(n);
    sort_by_score(&mut items);
    items
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sim::Rng;

    fn ranked(id: &str, at: Millis, score: f64) -> Ranked<'_> {
        Ranked {
            id,
            at,
            score,
            place: 0,
        }
    }

    #[test]
    fn rank_is_deterministic_with_ties() {
        let mut items = vec![
            ranked("b", 20, 1.0),
            ranked("a", 20, 1.0),
            ranked("c", 30, 1.0),
            ranked("d", 10, 2.0),
        ];
        sort_by_score(&mut items);
        let ids: Vec<_> = items.iter().map(|i| i.id).collect();
        assert_eq!(ids, ["d", "c", "a", "b"]);
        let mut again = items.clone();
        sort_by_score(&mut again);
        assert_eq!(
            again.iter().map(|i| &i.id).collect::<Vec<_>>(),
            items.iter().map(|i| &i.id).collect::<Vec<_>>()
        );
    }

    #[test]
    fn favourite_and_on_tile_boost() {
        let cfg = NewsConfig::default();
        let now = 100 * cfg.half_life_ms;
        let at = now - 60_000;
        let plain = score(now, at, false, false, false, 0, 1, &cfg);
        let fav = score(now, at, true, false, false, 0, 1, &cfg);
        let tile = score(now, at, false, true, false, 0, 1, &cfg);
        let live = score(now, at, false, false, true, 0, 1, &cfg);
        assert!(fav > plain);
        assert!(tile > plain);
        assert!(live > plain);
        assert!(fav > tile);
        let fresh = score(now, now, false, false, false, 0, 1, &cfg);
        let old = score(now, now - cfg.half_life_ms, false, false, false, 0, 1, &cfg);
        assert!((fresh / old - 2.0).abs() < 1e-9);
    }

    #[test]
    fn rank_is_a_total_order() {
        let mut rng = Rng::new(0x5A4E);
        let mut rows = Vec::new();
        for i in 0..40 {
            let at = rng.next_u64() % 1_000_000;
            let score = (rng.next_u64() % 1000) as f64 / 10.0;
            rows.push((format!("id-{i:02}-{at}"), at, score));
        }
        // Ties on the score, and on the score and the time.
        for i in 0..4 {
            rows.push((format!("tie-{i}"), 500_000 + i % 2, 50.0));
        }
        let mut items: Vec<Ranked<'_>> =
            rows.iter().map(|(id, at, s)| ranked(id, *at, *s)).collect();
        let unsorted = items.clone();
        sort_by_score(&mut items);
        let ids = |of: &[Ranked<'_>]| of.iter().map(|i| i.id.to_string()).collect::<Vec<_>>();
        for n in [0, 1, 2, 24, 43, 44, 100] {
            let best = top_cards(unsorted.clone(), n);
            assert_eq!(ids(&best), ids(&items[..n.min(items.len())]), "best {n}");
        }
        for pair in items.windows(2) {
            let a = &pair[0];
            let b = &pair[1];
            let cmp = a
                .score
                .total_cmp(&b.score)
                .then(a.at.cmp(&b.at))
                .then(b.id.cmp(a.id));
            assert!(cmp.is_ge(), "{} vs {}", a.id, b.id);
        }
    }
}
