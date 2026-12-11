//! News feeds (ADR-015). Parsing, the store and the schedule arrive in later commits.
//! The built-in table is the only place a publisher feed URL is written down.

mod builtin;

pub use builtin::{by_id, feed_key, user_feed_id, BuiltinFeed, BUILTIN_FEEDS};
