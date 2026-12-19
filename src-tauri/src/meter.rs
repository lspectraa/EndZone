//! Phone network policy. The Android plugin reports the values; this decides
//! when to ask again and whether a news picture may be downloaded.

use endzone_core::model::Millis;

/// How long a metered/background reading is reused.
#[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
pub const METER_TTL_MS: Millis = 60_000;

/// True when the last reading is missing or older than [`METER_TTL_MS`].
#[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
pub fn refresh_due(checked_at: Millis, now: Millis) -> bool {
    checked_at == 0 || now.saturating_sub(checked_at) >= METER_TTL_MS
}

/// Metered links skip new picture downloads unless the user allowed them.
pub fn queue_images(metered: bool, allow_on_metered: bool) -> bool {
    !metered || allow_on_metered
}

#[cfg(test)]
mod tests {
    use super::*;
    use endzone_core::news::config::NewsConfig;
    use endzone_core::news::schedule::{interval_ms, SchedulePolicy};

    #[test]
    fn metered_triples_interval_and_skips_images() {
        let cfg = NewsConfig::default();
        let desk = interval_ms(&cfg, SchedulePolicy::DESKTOP);
        let cell = interval_ms(
            &cfg,
            SchedulePolicy {
                metered: true,
                background: false,
            },
        );
        assert!(desk > 0);
        assert_eq!(cell, desk.saturating_mul(3));
        assert!(!queue_images(true, false));
        assert!(queue_images(true, true));
        assert!(queue_images(false, false));
        assert!(refresh_due(0, 1));
        assert!(!refresh_due(1_000, 60_999));
        assert!(refresh_due(1_000, 61_000));
    }
}
