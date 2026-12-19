//! Every news tunable, next to the bounds a stored value is clamped into.

use crate::model::MsBounds;

pub const MAX_ITEMS: usize = 500;
pub const MAX_FEED_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_ITEMS_PER_FEED: usize = 200;
pub const RETENTION_MS: u64 = 7 * 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NewsConfig {
    pub interval_ms: u64,
    pub half_life_ms: u64,
    pub retention_ms: u64,
    pub w_fav: f64,
    pub w_on: f64,
    pub w_live: f64,
    pub w_order: f64,
}

impl NewsConfig {
    pub const INTERVAL: MsBounds = MsBounds {
        min: 300_000,
        max: 3_600_000,
        default: 600_000,
    };
    pub const HALF_LIFE: MsBounds = MsBounds {
        min: 60 * 60 * 1000,
        max: 48 * 60 * 60 * 1000,
        default: 6 * 60 * 60 * 1000,
    };
    pub const RETENTION: MsBounds = MsBounds {
        min: RETENTION_MS,
        max: RETENTION_MS,
        default: RETENTION_MS,
    };

    pub fn clamped(self) -> Self {
        Self {
            interval_ms: Self::INTERVAL.clamp(self.interval_ms),
            half_life_ms: Self::HALF_LIFE.clamp(self.half_life_ms),
            retention_ms: Self::RETENTION.clamp(self.retention_ms),
            ..self
        }
    }
}

impl Default for NewsConfig {
    fn default() -> Self {
        Self {
            interval_ms: Self::INTERVAL.default,
            half_life_ms: Self::HALF_LIFE.default,
            retention_ms: Self::RETENTION.default,
            w_fav: 1.0,
            w_on: 0.8,
            w_live: 0.4,
            w_order: 0.2,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_defaults_lie_in_bounds() {
        for bounds in [
            NewsConfig::INTERVAL,
            NewsConfig::HALF_LIFE,
            NewsConfig::RETENTION,
        ] {
            assert!(bounds.default >= bounds.min && bounds.default <= bounds.max);
        }
        let cfg = NewsConfig::default();
        assert_eq!(cfg.interval_ms, NewsConfig::INTERVAL.default);
        assert_eq!(cfg.half_life_ms, NewsConfig::HALF_LIFE.default);
        assert_eq!(cfg.retention_ms, RETENTION_MS);
        assert_eq!(MAX_ITEMS, 500);
        assert_eq!(MAX_ITEMS_PER_FEED, 200);
        assert!(cfg.w_fav >= 0.0 && cfg.w_on >= 0.0 && cfg.w_live >= 0.0 && cfg.w_order >= 0.0);
        let drifted = NewsConfig {
            interval_ms: 1,
            half_life_ms: u64::MAX,
            ..cfg
        }
        .clamped();
        assert_eq!(drifted.interval_ms, NewsConfig::INTERVAL.min);
        assert_eq!(drifted.half_life_ms, NewsConfig::HALF_LIFE.max);
    }
}
