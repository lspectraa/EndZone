use super::*;
use crate::engine::MAX_CLIPS;
use crate::media::Clip;
use crate::model::Sport;
use crate::secret::Secret;

const CHANNEL_FEED: &str = include_str!("../../fixtures/clips/channel.xml");
const PICTURES_FEED: &str = include_str!("../../fixtures/clips/pictures.xml");
const NOW: Millis = 1_794_679_200_000;
const MIN: u64 = 60_000;
const NBA: &str = "UCWJ2lWNubArHWmf3FIHbfcQ";

fn no_key() -> Secret {
    Secret::new("")
}
fn key() -> Secret {
    Secret::new("yt-key-not-real")
}
fn src(id: &str) -> ClipSourcePref {
    ClipSourcePref {
        id: id.into(),
        ..Default::default()
    }
}
fn feed_of(entries: &[(&str, u64)]) -> String {
    let rows: String = entries
        .iter()
        .map(|(id, mins_ago)| {
            // Dates count back from noon on 2026-11-14.
            let at = 12 * 60 - mins_ago;
            format!(
                "<entry><id>yt:video:{id}</id><title>{id}</title><author><name>Ch</name></author>\
                 <published>2026-11-14T{:02}:{:02}:00+00:00</published></entry>",
                at / 60,
                at % 60
            )
        })
        .collect();
    format!("<feed xmlns=\"http://www.w3.org/2005/Atom\"><title>Ch</title>{rows}</feed>")
}
fn ids(clips: &[Clip]) -> Vec<&str> {
    clips.iter().map(|c| c.id.as_str()).collect()
}

// ---- the table ----

#[test]
fn every_supported_sport_starts_with_a_channel() {
    for sport in [
        Sport::CollegeFootball,
        Sport::ProFootball,
        Sport::CollegeBasketball,
        Sport::Basketball,
        Sport::Hockey,
        Sport::Soccer,
        Sport::Baseball,
    ] {
        assert!(
            CLIP_PRESETS
                .iter()
                .any(|p| p.starts_on && p.sport == Some(sport)),
            "{sport:?}"
        );
    }
    assert_eq!(default_sources().len(), 7);
    let mut seen = std::collections::BTreeSet::new();
    for p in CLIP_PRESETS {
        assert_eq!(
            read_address(p.id),
            Ok(ClipAddress::Source(p.id.into())),
            "{}",
            p.label
        );
        assert!(p.id.starts_with("UC") && seen.insert(p.id), "{}", p.label);
        assert!(!p.label.is_empty() && p.label.len() <= 40);
    }
    // The NFL's own channel does not let its videos play in an embed.
    assert!(preset("UCDVYQ4Zhbm3S2dlz7P1GBDg").is_none());
}

// ---- addresses ----

#[test]
fn channel_and_playlist_links_give_their_id() {
    for text in [
        NBA,
        "https://www.youtube.com/channel/UCWJ2lWNubArHWmf3FIHbfcQ",
        " http://m.youtube.com/channel/UCWJ2lWNubArHWmf3FIHbfcQ/videos ",
        "youtube.com/channel/UCWJ2lWNubArHWmf3FIHbfcQ?view=0",
        "HTTPS://YouTube.com/channel/UCWJ2lWNubArHWmf3FIHbfcQ#about",
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCWJ2lWNubArHWmf3FIHbfcQ",
        // The uploads playlist is the channel.
        "UUWJ2lWNubArHWmf3FIHbfcQ",
        "https://www.youtube.com/playlist?list=UUWJ2lWNubArHWmf3FIHbfcQ",
    ] {
        assert_eq!(
            read_address(text),
            Ok(ClipAddress::Source(NBA.into())),
            "{text}"
        );
    }
    for text in [
        "PLfictional-one_2",
        "https://www.youtube.com/playlist?list=PLfictional-one_2",
        "https://www.youtube.com/watch?v=abcDEF12345&list=PLfictional-one_2&index=3",
        "https://youtu.be/abcDEF12345?si=x&list=PLfictional-one_2",
        "https://www.youtube.com/feeds/videos.xml?playlist_id=PLfictional-one_2",
    ] {
        assert_eq!(
            read_address(text),
            Ok(ClipAddress::Source("PLfictional-one_2".into())),
            "{text}"
        );
    }
}

#[test]
fn a_handle_leads_to_its_page_on_youtube_only() {
    for (text, page) in [
        ("@NBA", "https://www.youtube.com/@NBA"),
        ("NBA", "https://www.youtube.com/@NBA"),
        (
            "https://www.youtube.com/@NBA/videos?x=1",
            "https://www.youtube.com/@NBA",
        ),
        ("youtube.com/%40NBA", "https://www.youtube.com/@NBA"),
        (
            "youtube.com/c/NBCSports",
            "https://www.youtube.com/c/NBCSports",
        ),
        ("youtube.com/user/NBA", "https://www.youtube.com/user/NBA"),
        ("@équipe", "https://www.youtube.com/@%C3%A9quipe"),
    ] {
        assert_eq!(
            read_address(text),
            Ok(ClipAddress::Page(page.into())),
            "{text}"
        );
    }
}

#[test]
fn anything_else_says_what_to_paste() {
    for (text, says) in [
        ("", "Paste a YouTube"),
        ("https://example.org/@NBA", "isn't a YouTube link"),
        (
            "https://youtube.com.example.org/@NBA",
            "isn't a YouTube link",
        ),
        (
            "https://www.youtube.com@example.org/@NBA",
            "isn't a YouTube link",
        ),
        ("file:///etc/passwd", "isn't a YouTube link"),
        ("two words", "isn't a YouTube link"),
        ("https://www.youtube.com/watch?v=abcDEF12345", "one video"),
        ("https://youtu.be/abcDEF12345", "one video"),
        ("https://www.youtube.com/shorts/abcDEF12345", "one video"),
        ("https://www.youtube.com/", "isn't a channel or a playlist"),
        (
            "https://www.youtube.com/channel/UCshort",
            "isn't a channel or a playlist",
        ),
        ("https://www.youtube.com/@", "isn't a channel or a playlist"),
        ("@a/../b", "isn't a channel or a playlist"),
        (
            "https://www.youtube.com/@%2e%2e%2f",
            "isn't a channel or a playlist",
        ),
    ] {
        let got = read_address(text).expect_err(text);
        assert!(got.contains(says), "{text}: {got}");
    }
}

#[test]
fn a_channel_page_gives_its_id() {
    let rss = format!(
        r#"<head><link rel="stylesheet" href="x"><link rel="alternate" type="application/rss+xml" title="RSS" href="https://www.youtube.com/feeds/videos.xml?channel_id={NBA}"><title>x</title>"#
    );
    assert_eq!(channel_in_page(&rss).as_deref(), Some(NBA));
    let canonical =
        format!(r#"<link rel="canonical" href="https://www.youtube.com/channel/{NBA}">"#);
    assert_eq!(channel_in_page(&canonical).as_deref(), Some(NBA));
    for none in [
        "",
        "<html>consent</html>",
        r#"<link rel="alternate" type="application/rss+xml" href="?channel_id=UC">"#,
        r#"<link rel="alternate" type="application/rss+xml" href="?channel_id=UC/../../../../etc/passwd">"#,
        r#"<link rel="alternate" type="application/rss+xml" href="?channel_id=UCéééééééééééé">"#,
    ] {
        assert_eq!(channel_in_page(none), None, "{none}");
    }
}

// ---- the feed ----

#[test]
fn a_public_feed_becomes_clips_without_a_key() {
    let feed = parse_feed(CHANNEL_FEED.as_bytes(), NOW).unwrap();
    assert_eq!(feed.title, "Placeholder Sports");
    assert_eq!(
        ids(&feed.clips),
        ["full0000001", "full-_00002"],
        "no Short, no bad id"
    );
    let c = &feed.clips[0];
    assert_eq!(
        c.title, "Lakeshire vs. Old Mill: Q&A \"of the week\" 🏈",
        "entities decoded, and never the media:title"
    );
    assert_eq!(c.channel, "Placeholder Sports");
    assert_eq!(c.video_id.as_deref(), Some("full0000001"));
    assert_eq!(
        c.url.as_deref(),
        Some("https://www.youtube.com/watch?v=full0000001")
    );
    assert_eq!(c.at, 1_794_657_600_000, "published, not updated");
    assert_eq!(c.game_id, None, "the feed has no board yet");
}

#[test]
fn a_feed_clip_links_to_todays_game() {
    let mut clips = parse_feed(CHANNEL_FEED.as_bytes(), NOW).unwrap().clips;
    let mut g = crate::model::test_support::game("g1");
    g.home = crate::model::test_support::team("OMU", "Old Mill");
    g.away = crate::model::test_support::team("LKS", "Lakeshire");
    g.starts_at = Some(NOW);
    g.status = crate::model::GameStatus::InProgress;
    link_games(&mut clips, &[g], NOW);
    assert_eq!(clips[0].game_id.as_deref(), Some("g1"));
    assert!(clips[1].game_id.is_none());
}

#[test]
fn a_clip_has_the_picture_its_entry_names() {
    let clips = parse_feed(CHANNEL_FEED.as_bytes(), NOW).unwrap().clips;
    let images: Vec<_> = clips.iter().map(|c| c.image.as_deref()).collect();
    assert_eq!(
        images,
        [
            Some("https://i1.ytimg.com/vi/full0000001/hqdefault.jpg"),
            Some("https://i1.ytimg.com/vi/full-_00002/hqdefault.jpg"),
        ]
    );
}

#[test]
fn a_clip_without_a_usable_picture_gets_the_one_every_video_has() {
    let clips = parse_feed(PICTURES_FEED.as_bytes(), NOW).unwrap().clips;
    let images: Vec<_> = clips
        .iter()
        .map(|c| (c.id.as_str(), c.image.as_deref().unwrap()))
        .collect();
    assert_eq!(
        images,
        [
            (
                "own00000001",
                "https://i3.ytimg.com/vi/own00000001/hqdefault.jpg"
            ),
            // None named, another site, no https, another video's picture.
            (
                "none0000002",
                "https://i.ytimg.com/vi/none0000002/hqdefault.jpg"
            ),
            (
                "host0000003",
                "https://i.ytimg.com/vi/host0000003/hqdefault.jpg"
            ),
            (
                "http0000004",
                "https://i.ytimg.com/vi/http0000004/hqdefault.jpg"
            ),
            (
                "other000005",
                "https://i.ytimg.com/vi/other000005/hqdefault.jpg"
            ),
            // The first usable one of several.
            (
                "second00006",
                "https://i2.ytimg.com/vi/second00006/mqdefault.jpg"
            ),
        ]
    );
}

#[test]
fn a_channel_with_only_shorts_shows_them() {
    let only = CHANNEL_FEED.replace("watch?v=", "shorts/");
    assert_eq!(
        parse_feed(only.as_bytes(), NOW).unwrap().clips.len(),
        3,
        "three with a usable id"
    );
}

#[test]
fn a_body_that_is_not_a_feed_is_refused() {
    for body in [
        "",
        "{}",
        "<html><body>Sorry</body></html>",
        "<!DOCTYPE feed [<!ENTITY a \"b\">]><feed xmlns=\"http://www.w3.org/2005/Atom\"/>",
    ] {
        assert!(parse_feed(body.as_bytes(), NOW).is_none(), "{body}");
    }
    let empty = parse_feed(feed_of(&[]).as_bytes(), NOW).unwrap();
    assert!(empty.clips.is_empty());
}

#[test]
fn feed_requests_name_a_channel_or_a_playlist_and_carry_no_key() {
    let c = feed_request(NBA);
    assert_eq!(
        c.url,
        format!("https://www.youtube.com/feeds/videos.xml?channel_id={NBA}")
    );
    let p = feed_request("PLfictional-one");
    assert_eq!(
        p.url,
        "https://www.youtube.com/feeds/videos.xml?playlist_id=PLfictional-one"
    );
    assert!(!c.headers.iter().chain(&p.headers).any(|h| h.is_sensitive()));
}

// ---- the book ----

#[test]
fn without_a_key_every_source_is_read_from_its_feed_a_few_at_a_time() {
    let mut book = ClipBook::default();
    book.sync(&default_sources());
    let first = book.due(NOW, &no_key());
    let second = book.due(NOW + 1_000, &no_key());
    assert_eq!((first.len(), second.len()), (4, 3));
    assert!(book.due(NOW + 2_000, &no_key()).is_empty(), "all are out");
    for j in first.iter().chain(&second) {
        assert!(!j.keyed);
        assert!(j.request.url.starts_with("https://www.youtube.com/feeds/"));
    }
    assert!(book.due(NOW + CLIPS_EVERY_MS - 1, &no_key()).is_empty());
    assert_eq!(book.due(NOW + CLIPS_EVERY_MS, &no_key()).len(), 4);
}

#[test]
fn a_key_goes_through_the_api_and_a_refusal_falls_back_to_the_feed() {
    let mut book = ClipBook::default();
    book.sync(&[src(NBA)]);
    let j = book.due(NOW, &key()).remove(0);
    assert!(j.keyed);
    assert!(j.request.url.starts_with(media_api()), "{}", j.request.url);
    assert!(j
        .request
        .url
        .contains("playlistId=UUWJ2lWNubArHWmf3FIHbfcQ"));
    assert!(!format!("{j:?}").contains("yt-key-not-real"));

    let refused = FetchFailure::Unauthorized {
        host: "www.googleapis.com".into(),
        status: 403,
    };
    let said = book.ingest(NOW, NBA, true, Err(&refused)).unwrap_err();
    assert!(said.contains("public feed"), "{said}");
    let j = book.due(NOW, &key()).remove(0);
    assert!(!j.keyed, "the feed right after");
    book.ingest(NOW, NBA, false, Ok(CHANNEL_FEED)).unwrap();
    assert_eq!(book.clips().len(), 2);
    // The next round tries the key again.
    assert!(book.due(NOW + CLIPS_EVERY_MS, &key())[0].keyed);
}

fn media_api() -> &'static str {
    crate::media::PLAYLIST_API
}

#[test]
fn a_failed_read_keeps_the_clips_and_tries_again_soon() {
    let mut book = ClipBook::default();
    let list = [src(NBA)];
    book.sync(&list);
    book.due(NOW, &no_key());
    book.ingest(NOW, NBA, false, Ok(CHANNEL_FEED)).unwrap();
    let offline = FetchFailure::Offline {
        host: "www.youtube.com".into(),
    };
    let mut t = NOW + CLIPS_EVERY_MS;
    for wait in [MIN, 2 * MIN, 4 * MIN, 8 * MIN, 15 * MIN, 15 * MIN] {
        assert_eq!(book.due(t, &no_key()).len(), 1);
        book.ingest(t, NBA, false, Err(&offline)).unwrap();
        assert!(book.due(t + wait - 1, &no_key()).is_empty(), "{wait}");
        t += wait;
    }
    let s = &book.statuses(&list)[0];
    assert_eq!(s.state, FeedRun::Failing);
    assert!(s.reason.as_deref().unwrap().contains("www.youtube.com"));
    assert_eq!((s.clips, s.last_ok_at), (2, Some(NOW)));
    book.ingest(t, NBA, false, Ok(CHANNEL_FEED)).unwrap();
    assert_eq!(book.statuses(&list)[0].state, FeedRun::Working);
}

#[test]
fn being_offline_with_a_key_waits_instead_of_asking_the_feed() {
    let mut book = ClipBook::default();
    book.sync(&[src(NBA)]);
    book.due(NOW, &key());
    let offline = FetchFailure::Offline {
        host: "www.googleapis.com".into(),
    };
    assert!(book.ingest(NOW, NBA, true, Err(&offline)).is_ok());
    assert!(book.due(NOW + MIN - 1, &key()).is_empty());
    assert!(book.due(NOW + MIN, &key())[0].keyed);
}

#[test]
fn a_rate_limit_is_waited_out_and_a_missing_feed_is_explained() {
    let mut book = ClipBook::default();
    let list = [src(NBA)];
    book.sync(&list);
    book.due(NOW, &no_key());
    let slow = FetchFailure::RateLimited {
        host: "www.youtube.com".into(),
        retry_after_s: Some(1_800),
    };
    book.ingest(NOW, NBA, false, Err(&slow)).unwrap();
    assert!(book.due(NOW + 29 * MIN, &no_key()).is_empty());
    assert_eq!(book.due(NOW + 30 * MIN, &no_key()).len(), 1);
    let gone = FetchFailure::Http {
        host: "www.youtube.com".into(),
        status: 404,
    };
    book.ingest(NOW, NBA, false, Err(&gone)).unwrap();
    assert_eq!(
        book.statuses(&list)[0].reason.as_deref(),
        Some("YouTube has no public feed for this channel or playlist")
    );
}

#[test]
fn turning_a_source_off_or_removing_it_takes_only_its_clips() {
    let mut book = ClipBook::default();
    let mut list = vec![src("PLone"), src("PLtwo")];
    book.sync(&list);
    book.due(NOW, &no_key());
    book.ingest(NOW, "PLone", false, Ok(&feed_of(&[("one", 1)])))
        .unwrap();
    book.ingest(NOW, "PLtwo", false, Ok(&feed_of(&[("two", 2)])))
        .unwrap();
    assert_eq!(ids(&book.clips()), ["one", "two"]);

    list[0].enabled = false;
    book.sync(&list);
    assert_eq!(ids(&book.clips()), ["two"]);
    assert_eq!(book.statuses(&list)[0].state, FeedRun::Paused);
    // An answer that arrives late does not bring it back.
    book.ingest(NOW, "PLone", false, Ok(&feed_of(&[("late", 1)])))
        .unwrap();
    assert_eq!(ids(&book.clips()), ["two"]);

    // On again: read at once, without reading the other one again.
    list[0].enabled = true;
    book.sync(&list);
    let due = book.due(NOW + 1_000, &no_key());
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].source_id, "PLone");
    book.refetch();
    assert_eq!(book.due(NOW + 2_000, &no_key()).len(), 2);
}

#[test]
fn a_channel_that_posts_all_day_leaves_room_for_the_others() {
    let mut book = ClipBook::default();
    book.sync(&[src("PLbusy"), src("PLquiet"), src("PLslow")]);
    book.due(NOW, &no_key());
    let names: Vec<String> = (0..15).map(|i| format!("busy{i:02}")).collect();
    let busy: Vec<(&str, u64)> = names
        .iter()
        .zip(1..)
        .map(|(n, m)| (n.as_str(), m))
        .collect();
    book.ingest(NOW, "PLbusy", false, Ok(&feed_of(&busy)))
        .unwrap();
    assert_eq!(book.clips().len(), MAX_CLIPS, "alone it fills the row");

    book.ingest(
        NOW,
        "PLquiet",
        false,
        Ok(&feed_of(&[
            ("q1", 100),
            ("q2", 200),
            ("q3", 300),
            ("q4", 400),
        ])),
    )
    .unwrap();
    // The same video in two lists shows once.
    book.ingest(
        NOW,
        "PLslow",
        false,
        Ok(&feed_of(&[("q1", 100), ("s1", 500)])),
    )
    .unwrap();
    let clips = book.clips();
    let got = ids(&clips);
    assert_eq!(clips.len(), MAX_CLIPS);
    assert!(clips.windows(2).all(|w| w[0].at >= w[1].at), "newest first");
    for id in ["busy00", "q1", "q2", "q3", "s1"] {
        assert_eq!(got.iter().filter(|g| **g == id).count(), 1, "{id}: {got:?}");
    }
    assert_eq!(got.iter().filter(|g| g.starts_with("busy")).count(), 8);
    assert!(
        !got.contains(&"q4"),
        "newer ones fill the room that is left"
    );
}

// ---- looking at an address before it is saved ----

#[test]
fn a_check_names_the_source_or_says_what_is_wrong() {
    let ok = ClipSourceCheck::of_feed(NBA.into(), Ok(CHANNEL_FEED), NOW);
    assert_eq!(ok.id.as_deref(), Some(NBA));
    assert_eq!((ok.title.as_str(), ok.clips), ("Placeholder Sports", 2));
    assert_eq!(ok.problem, None);
    let gone = FetchFailure::Http {
        host: "www.youtube.com".into(),
        status: 404,
    };
    let bad = ClipSourceCheck::of_feed("PLgone".into(), Err(&gone), NOW);
    assert_eq!(bad.id.as_deref(), Some("PLgone"), "it can still be saved");
    assert!(bad.problem.unwrap().contains("no public feed"));
}
