//! EndZone core library.
//!
//! Pure Rust: no Tauri, webview or network dependencies. Everything that makes
//! a decision (director, top-game ranking, break detector, source parsing, polling
//! budget) lives here so it can be unit tested and replayed deterministically.

pub mod breaks;
pub mod championship;
pub mod clips;
pub mod data;
pub mod demo;
pub mod detail;
pub mod director;
pub mod display;
pub mod engine;
pub mod fight;
pub mod gamepad;
pub mod health;
pub mod http;
pub mod matchup;
pub mod media;
pub mod model;
pub mod news;
pub mod ranking;
pub mod replay;
pub mod secret;
pub mod session;
pub mod sim;
pub mod sources;
pub mod update;

#[cfg(test)]
mod perf_tests;

/// Crate version, surfaced in the UI "about" line.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
