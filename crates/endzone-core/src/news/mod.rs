//! News feeds (ADR-015). Parsing, the store and the schedule arrive in later commits.
//! The built-in table is the only place a publisher feed URL is written down.

mod builtin;
pub mod date;
pub mod parse;

pub use builtin::{by_id, feed_key, user_feed_id, BuiltinFeed, BUILTIN_FEEDS};
pub use parse::{parse, ParseError, RawFeed, RawItem, MAX_FEED_BYTES, MAX_ITEMS_PER_FEED};
