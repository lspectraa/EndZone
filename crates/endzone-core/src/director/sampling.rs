//! Picture sampling ranked by director score (ez-006; Spectra's decision of 2026-12-13).
//!
//! Every tick the decoded tiles that sample the picture are ranked by their FeatureScore. The
//! upper half (rounded up) samples at the commercial-check interval; the lower half samples at
//! [`SamplingConfig::slow_factor`] times it, which roughly halves the capture, base64, IPC and
//! read cost of those tiles. A commercial call there needs the same count of missing samples, so
//! it takes about twice as long (≈ 8 s → ≈ 16 s at the default 1 s check; measured 8 s → 15 s).
//! A game in a commercial scores low, so unless it is featured or heard it usually samples at
//! the reduced rate until it is back: its return is seen in about 4 s instead of 2 s.
//!
//! - The featured, pinned and heard tiles always sample at the full rate. They are extra: they
//!   do not push a higher-scoring game into the lower half.
//! - Hysteresis: a tile keeps its half unless another beats it by more than
//!   [`SamplingConfig::margin`] points, so a game near the cut line does not flip each tick.
//! - A tile with no FeatureScore (no game matched yet) is not ranked and samples at full rate.
//!
//! Pure and deterministic: no clock, the same scores give the same split.

use std::collections::BTreeSet;

use crate::director::config::SamplingConfig;

/// Which ranked tiles sample at the reduced rate, carried from tick to tick for the hysteresis.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SampleRates {
    /// Tiles ranked on the last tick.
    ranked: BTreeSet<u8>,
    /// Of those, the ones in the lower half.
    slow: BTreeSet<u8>,
}

impl SampleRates {
    /// Re-rank. `scores` holds each ranked tile's FeatureScore; `full` the tiles that always
    /// sample at the full rate (featured, pinned, heard).
    pub fn tick(&mut self, scores: &[(u8, f32)], full: &BTreeSet<u8>, cfg: &SamplingConfig) {
        if !cfg.enabled || cfg.slow_factor <= 1 {
            self.ranked.clear();
            self.slow.clear();
            return;
        }
        let margin = if cfg.margin.is_finite() {
            cfg.margin.max(0.0)
        } else {
            0.0
        };
        let mut order: Vec<(u8, f32)> = scores
            .iter()
            .map(|&(tile, score)| {
                let score = if score.is_finite() { score } else { 0.0 };
                let held = self.ranked.contains(&tile) && !self.slow.contains(&tile);
                (tile, if held { score + margin } else { score })
            })
            .collect();
        order.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        order.dedup_by_key(|(tile, _)| *tile);
        let upper = order.len().div_ceil(2);
        self.slow = order
            .iter()
            .skip(upper)
            .map(|(tile, _)| *tile)
            .filter(|tile| !full.contains(tile))
            .collect();
        self.ranked = order.iter().map(|(tile, _)| *tile).collect();
    }

    /// The tile samples at the reduced rate.
    pub fn is_slow(&self, tile: u8) -> bool {
        self.slow.contains(&tile)
    }

    /// The tile's sampling interval for a commercial check of `check_ms`.
    pub fn interval_ms(&self, tile: u8, check_ms: u64, cfg: &SamplingConfig) -> u64 {
        if self.is_slow(tile) {
            check_ms.saturating_mul(u64::from(cfg.slow_factor.max(1)))
        } else {
            check_ms
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slow_after(rates: &mut SampleRates, scores: &[(u8, f32)], full: &[u8]) -> Vec<u8> {
        let full: BTreeSet<u8> = full.iter().copied().collect();
        rates.tick(scores, &full, &SamplingConfig::default());
        let mut slow: Vec<u8> = scores
            .iter()
            .map(|(t, _)| *t)
            .filter(|t| rates.is_slow(*t))
            .collect();
        slow.sort_unstable();
        slow
    }

    #[test]
    fn the_lower_scoring_half_samples_at_half_rate() {
        let mut r = SampleRates::default();
        let four = [(0, 20.0), (1, 50.0), (2, 35.0), (3, 41.0)];
        assert_eq!(slow_after(&mut r, &four, &[]), vec![0, 2]);
        let cfg = SamplingConfig::default();
        assert_eq!(r.interval_ms(0, 1_000, &cfg), 2_000);
        assert_eq!(r.interval_ms(1, 1_000, &cfg), 1_000);
        // An odd count keeps the middle game at full rate.
        let mut r = SampleRates::default();
        let five = [(0, 10.0), (1, 20.0), (2, 30.0), (3, 40.0), (4, 50.0)];
        assert_eq!(slow_after(&mut r, &five, &[]), vec![0, 1]);
        // One game is never slowed.
        let mut r = SampleRates::default();
        assert!(slow_after(&mut r, &[(3, 1.0)], &[]).is_empty());
    }

    #[test]
    fn featured_pinned_and_heard_tiles_stay_at_full_rate_without_displacing_others() {
        let mut r = SampleRates::default();
        let four = [(0, 20.0), (1, 50.0), (2, 35.0), (3, 41.0)];
        // Tile 0 is pinned with the lowest score: it stays full, and the upper half (1 and 3)
        // stays full too.
        assert_eq!(slow_after(&mut r, &four, &[0]), vec![2]);
    }

    #[test]
    fn a_game_near_the_cut_line_does_not_flip_back_and_forth() {
        let mut r = SampleRates::default();
        // 1 is in the upper half, 0 in the lower.
        assert_eq!(slow_after(&mut r, &[(0, 38.0), (1, 40.0)], &[]), vec![0]);
        // 0 passes 1 by less than the 5-point margin: nothing moves.
        assert_eq!(slow_after(&mut r, &[(0, 44.0), (1, 40.0)], &[]), vec![0]);
        assert_eq!(slow_after(&mut r, &[(0, 39.0), (1, 41.0)], &[]), vec![0]);
        // By more than the margin: they swap.
        assert_eq!(slow_after(&mut r, &[(0, 46.0), (1, 40.0)], &[]), vec![1]);
        // Swinging back inside the margin keeps the new order.
        assert_eq!(slow_after(&mut r, &[(0, 43.0), (1, 47.0)], &[]), vec![1]);
        assert_eq!(slow_after(&mut r, &[(0, 40.0), (1, 46.0)], &[]), vec![0]);
    }

    #[test]
    fn re_ranks_as_tiles_come_and_go_and_can_be_turned_off() {
        let mut r = SampleRates::default();
        assert_eq!(
            slow_after(&mut r, &[(0, 10.0), (1, 20.0), (2, 30.0), (3, 40.0)], &[]),
            vec![0, 1]
        );
        // Two tiles leave: the two left split one and one.
        assert_eq!(slow_after(&mut r, &[(0, 10.0), (1, 20.0)], &[]), vec![0]);
        // A new tile has no hold on a half.
        assert_eq!(
            slow_after(&mut r, &[(0, 10.0), (1, 20.0), (5, 22.0)], &[]),
            vec![0]
        );
        let off = SamplingConfig {
            enabled: false,
            ..SamplingConfig::default()
        };
        r.tick(&[(0, 10.0), (1, 20.0)], &BTreeSet::new(), &off);
        assert!(!r.is_slow(0) && !r.is_slow(1));
        assert_eq!(r.interval_ms(0, 1_000, &off), 1_000);
    }

    #[test]
    fn ties_and_bad_scores_rank_the_same_way_every_time() {
        let mut a = SampleRates::default();
        let mut b = SampleRates::default();
        let scores = [(2, 30.0), (0, 30.0), (1, f32::NAN), (3, 30.0)];
        assert_eq!(slow_after(&mut a, &scores, &[]), vec![1, 3]);
        assert_eq!(slow_after(&mut b, &scores, &[]), vec![1, 3]);
    }
}
