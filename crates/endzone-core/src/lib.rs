//! EndZone core library.
//!
//! Pure Rust: no Tauri, webview or network dependencies. Everything that makes
//! a decision (director, break detector, source parsing, polling budget) lives
//! here so it can be unit tested and replayed deterministically.

pub mod breaks;
pub mod data;
pub mod director;
pub mod http;
pub mod model;
pub mod secret;
pub mod sources;

/// Crate version, surfaced in the UI "about" line.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
