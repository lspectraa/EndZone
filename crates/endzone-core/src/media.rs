//! Highlight clips. Link-out and embedded-player ids only (no video is downloaded or rehosted), and
//! where each video's picture is.
//! Headlines live in `news`.

use crate::http::{CallKind, Header, HttpRequest};
use crate::model::{Game, GameId, Millis, Team};
use crate::news::date;
use crate::news::relevance::{Matcher, TeamDirectory, TitleNames};
use crate::secret::Secret;
use crate::sources::addon::video_id_ok;
use crate::sources::url::parse_http_url;
use serde::{Deserialize, Serialize};
use std::cell::OnceCell;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: String,
    pub title: String,
    pub duration_secs: u32,
    pub game_id: Option<GameId>,
    /// Channel label ("Placeholder channel" in demo mode).
    pub channel: String,
    /// Embedded-player video id, if any.
    pub video_id: Option<String>,
    /// Link-out URL.
    pub url: Option<String>,
    /// The video's picture ([`feed_picture`], [`video_picture`]). The shell swaps the address for
    /// its own `ezimg:` copy, or for nothing until it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// When the clip was published to its playlist, or when it was first seen.
    pub at: Millis,
}

/// The picture every video has: 480×360, for a 16:9 video with black bars above and below, which
/// the cards crop off. The larger sizes are missing for some videos.
const PICTURE_FILE: &str = "hqdefault.jpg";

/// The picture of a video, from its id. `None` for an id that can't go in an address.
pub fn video_picture(video_id: &str) -> Option<String> {
    video_id_ok(video_id).then(|| format!("https://i.ytimg.com/vi/{video_id}/{PICTURE_FILE}"))
}

/// The picture a feed names for a video, when it is that video's own on one of YouTube's image
/// hosts. The address is put together again from the parts that were checked.
pub fn feed_picture(url: &str, video_id: &str) -> Option<String> {
    let at = parse_http_url(url).ok()?;
    let host = at.host.to_ascii_lowercase();
    if at.scheme != "https" || at.port.is_some() || !is_picture_host(&host) {
        return None;
    }
    let (id, file) = at.path.strip_prefix("/vi/")?.split_once('/')?;
    let name_ok = file.strip_suffix(".jpg").is_some_and(video_id_ok);
    (id == video_id && video_id_ok(id) && name_ok).then(|| format!("https://{host}/vi/{id}/{file}"))
}

/// `i.ytimg.com`, `i1.ytimg.com` to `i9.ytimg.com`, `img.youtube.com`.
fn is_picture_host(host: &str) -> bool {
    host == "img.youtube.com"
        || host
            .strip_suffix(".ytimg.com")
            .is_some_and(|sub| matches!(sub.as_bytes(), [b'i'] | [b'i', b'1'..=b'9']))
}

#[derive(Debug, Deserialize)]
struct PlaylistItems {
    #[serde(default)]
    items: Vec<PlaylistItem>,
}

#[derive(Debug, Deserialize)]
struct PlaylistItem {
    snippet: Snippet,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snippet {
    title: String,
    /// When the item was added to the playlist (RFC 3339).
    #[serde(default)]
    published_at: Option<String>,
    /// Owner of the playlist.
    #[serde(default)]
    channel_title: Option<String>,
    /// Owner of the video. Missing for private and deleted videos.
    #[serde(default)]
    video_owner_channel_title: Option<String>,
    resource_id: ResourceId,
}

impl Snippet {
    /// A playlist keeps a row for a video that was made private or deleted. It can't play.
    fn is_gone(&self) -> bool {
        self.video_owner_channel_title.is_none()
            && matches!(self.title.as_str(), "Private video" | "Deleted video")
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResourceId {
    #[serde(default)]
    video_id: Option<String>,
}

/// Video-platform base URL for playlist polling (one quota unit per call).
pub const PLAYLIST_API: &str = "https://www.googleapis.com/youtube/v3/playlistItems";

/// Request for the newest items in a user-supplied playlist. The API key travels in a
/// sensitive header (never in the URL, so it can't leak into logs).
pub fn playlist_request(playlist_id: &str, api_key: &Secret) -> HttpRequest {
    let url = format!(
        "{PLAYLIST_API}?part=snippet&maxResults=10&playlistId={}",
        crate::http::encode_query(playlist_id)
    );
    HttpRequest::get(CallKind::Clips, url)
        .with_header(Header::sensitive("X-Goog-Api-Key", api_key.clone()))
}

/// Uploads playlist id for a channel id (`UC…` → `UU…`), the 1-unit polling route.
pub fn uploads_playlist_id(channel_id: &str) -> Option<String> {
    channel_id
        .strip_prefix("UC")
        .map(|rest| format!("UU{rest}"))
}

/// Attach each clip to a game on today's board (ez-060). A clip that already names a game
/// still on the board keeps that id when the title does not match, so the demo slate's
/// seeded links stay. See `news::relevance::game_for_title`.
pub fn link_clip_games(clips: &mut [Clip], games: &[Game], now: Millis) {
    let matcher = OnceCell::new();
    for clip in clips.iter_mut().filter(|c| !is_linked(c, games)) {
        let matcher = matcher.get_or_init(|| Matcher::new(games, &[], &TeamDirectory::new()));
        clip.game_id = matcher.title(&clip.title).game(games, now).cloned();
    }
}

fn is_linked<'g>(clip: &Clip, games: impl IntoIterator<Item = &'g Game>) -> bool {
    let on_board = |id: &GameId| games.into_iter().any(|g| g.id == *id);
    clip.game_id.as_ref().is_some_and(on_board)
}

/// [`link_clip_games`] for a caller that asks on every tick (ez-039): what each title names is
/// remembered until the board's names change. Scores, states and the time are applied each time.
#[derive(Debug, Clone, Default)]
pub struct ClipLinks {
    board: Vec<Arc<Game>>,
    titles: HashMap<String, TitleNames>,
}

impl ClipLinks {
    pub fn link(&mut self, clips: &mut [Clip], games: &[Arc<Game>], now: Millis) {
        let all = |same: fn(&Arc<Game>, &Arc<Game>) -> bool| {
            self.board.len() == games.len() && self.board.iter().zip(games).all(|(a, b)| same(a, b))
        };
        if !all(Arc::ptr_eq) {
            if !all(|a, b| Arc::ptr_eq(a, b) || same_names(a, b)) {
                self.titles.clear();
            }
            self.board = games.to_vec();
        }
        if self.titles.len() > clips.len() {
            self.titles
                .retain(|t, _| clips.iter().any(|c| c.title == *t));
        }
        let board = games.iter().map(Arc::as_ref);
        let matcher = OnceCell::new();
        for clip in clips.iter_mut().filter(|c| !is_linked(c, board.clone())) {
            if !self.titles.contains_key(&clip.title) {
                let matcher =
                    matcher.get_or_init(|| Matcher::new(board.clone(), &[], &TeamDirectory::new()));
                let names = matcher.title(&clip.title);
                self.titles.insert(clip.title.clone(), names);
            }
            let names = &self.titles[&clip.title];
            clip.game_id = names.game(board.clone(), now).cloned();
        }
    }
}

/// Everything [`Matcher::title`] reads from a game.
fn same_names(a: &Game, b: &Game) -> bool {
    fn side(t: &Team) -> [&str; 6] {
        [
            &t.id,
            &t.name,
            &t.short_name,
            &t.abbr,
            &t.location,
            &t.mascot,
        ]
        .map(String::as_str)
    }
    let card = |g: &Game| {
        let card = g.fight_card.as_deref();
        card.map(|c| [c.short_name.clone(), c.name.clone()])
    };
    a.id == b.id
        && a.sport == b.sport
        && [(&a.home, &b.home), (&a.away, &b.away)]
            .iter()
            .all(|(x, y)| side(x) == side(y) && x.aliases == y.aliases)
        && card(a) == card(b)
}

/// Parse a video-platform `playlistItems` response into clips (embed + link-out only).
/// Rows without a usable video id are dropped, so every clip can be embedded. `at` is the
/// poll time, used when a row has no usable date. `game_id` stays empty until
/// [`link_clip_games`] sees today's board.
pub fn parse_playlist_items(body: &str, at: Millis) -> Result<Vec<Clip>, serde_json::Error> {
    let p: PlaylistItems = serde_json::from_str(body)?;
    Ok(p.items
        .into_iter()
        .filter_map(|it| {
            let snippet = it.snippet;
            if snippet.is_gone() {
                return None;
            }
            let vid = snippet.resource_id.video_id.filter(|v| video_id_ok(v))?;
            Some(Clip {
                id: vid.clone(),
                title: snippet.title,
                duration_secs: 0,
                game_id: None,
                channel: snippet
                    .video_owner_channel_title
                    .or(snippet.channel_title)
                    .unwrap_or_default(),
                url: Some(format!("https://www.youtube.com/watch?v={vid}")),
                image: video_picture(&vid),
                video_id: Some(vid),
                at: snippet
                    .published_at
                    .and_then(|d| date::resolve(&d, at))
                    .unwrap_or(at),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_builders_validate_and_keep_keys_out_of_urls() {
        let r = playlist_request("UUabc", &Secret::new("yt-key-not-real"));
        assert!(!r.url.contains("yt-key-not-real"));
        assert!(r.headers.iter().any(|h| h.is_sensitive()));
        assert!(!format!("{r:?}").contains("yt-key-not-real"));
    }

    #[test]
    fn playlist_items() {
        assert_eq!(uploads_playlist_id("UCabc").as_deref(), Some("UUabc"));
        assert_eq!(uploads_playlist_id("PLx"), None);
        let body = r#"{"items":[{"snippet":{"title":"Fictional clip","channelTitle":"Placeholder channel","resourceId":{"videoId":"abcDEF12345"}}},{"snippet":{"title":"No id","resourceId":{}}}]}"#;
        let clips = parse_playlist_items(body, 0).unwrap();
        assert_eq!(clips.len(), 1);
        assert_eq!(clips[0].video_id.as_deref(), Some("abcDEF12345"));
        assert_eq!(clips[0].game_id, None);
    }

    #[test]
    fn playlist_clips_link_to_todays_game() {
        let body = r#"{"items":[{"snippet":{"title":"Coldwater Tech highlights","channelTitle":"Placeholder channel","resourceId":{"videoId":"abcDEF12345"}}}]}"#;
        let mut clips = parse_playlist_items(body, 0).unwrap();
        let mut g = crate::model::test_support::game("g1");
        g.starts_at = Some(0);
        link_clip_games(&mut clips, &[g], 1_000);
        assert_eq!(clips[0].game_id.as_deref(), Some("g1"));
    }

    fn clip(id: &str, title: &str) -> Clip {
        let row = format!(r#"{{"title":"{title}","resourceId":{{"videoId":"{id}"}}}}"#);
        one(&row).remove(0)
    }

    fn links(clips: &[Clip]) -> Vec<Option<&str>> {
        clips.iter().map(|c| c.game_id.as_deref()).collect()
    }

    #[test]
    fn remembered_links_say_what_a_fresh_read_says() {
        use crate::model::test_support::{cbb_game, game};
        use crate::model::GameStatus;
        const HOUR: Millis = 60 * 60 * 1000;
        let clips = vec![
            clip("a", "Coldwater Tech highlights"),
            clip("b", "Ember Ridge at Lakeshire: the last minute"),
            clip("c", "Nobody you know"),
            Clip {
                game_id: Some("cbb".into()),
                ..clip("d", "Coldwater Tech, seeded with another game")
            },
        ];
        let mut football = game("cfb");
        football.starts_at = Some(HOUR);
        let mut games = vec![football, cbb_game("cbb")];
        let mut kept = ClipLinks::default();
        let mut asked = 0;
        let mut same = |clips: &[Clip], games: &[Game], now: Millis| {
            let (mut fresh, mut again) = (clips.to_vec(), clips.to_vec());
            link_clip_games(&mut fresh, games, now);
            let shared: Vec<Arc<Game>> = games.iter().cloned().map(Arc::new).collect();
            kept.link(&mut again, &shared, now);
            assert_eq!(again, fresh, "question {asked}");
            asked += 1;
            links(&again)
                .into_iter()
                .map(|l| l.map(str::to_string))
                .collect::<Vec<_>>()
        };
        let says = |l: [Option<&str>; 4]| l.map(|x| x.map(str::to_string)).to_vec();

        let all = says([Some("cfb"), Some("cbb"), None, Some("cbb")]);
        assert_eq!(same(&clips, &games, HOUR), all);
        // A score changes nothing. A final leaves the window after six hours, with no new board.
        games[0].home_score = 7;
        assert_eq!(same(&clips, &games, 2 * HOUR), all);
        games[0].status = GameStatus::Final;
        assert_eq!(same(&clips, &games, 3 * HOUR), all);
        let late = says([None, Some("cbb"), None, Some("cbb")]);
        assert_eq!(same(&clips, &games, 9 * HOUR), late);
        // A board with other names, another order, and one game less.
        games[1].away = crate::model::test_support::team("CWT", "Coldwater Tech");
        let moved = says([Some("cbb"), Some("cbb"), None, Some("cbb")]);
        assert_eq!(same(&clips, &games, 9 * HOUR), moved);
        games.reverse();
        assert_eq!(same(&clips, &games, 9 * HOUR), moved);
        games.remove(0);
        games[0].status = GameStatus::InProgress;
        let seed_gone = says([Some("cfb"), None, None, Some("cfb")]);
        assert_eq!(same(&clips, &games, 9 * HOUR), seed_gone);
        // Other clips, and none.
        assert_eq!(same(&clips[1..2], &games, 9 * HOUR), [None]);
        assert!(same(&[], &games, 9 * HOUR).is_empty());
        assert_eq!(same(&clips, &[], 9 * HOUR), says([None; 4]));
    }

    /// Team ids repeat from one sport to the next (ez-068).
    #[test]
    fn a_clip_links_to_the_named_teams_sport_when_two_teams_share_an_id() {
        use crate::model::test_support::{game, team};
        use crate::model::Sport;
        let side = |sport: Sport, event: &str, name: &str| {
            let mut g = game(event);
            g.sport = sport;
            g.home = team("17", name);
            g.away = team("99", "Nowhere");
            g
        };
        let link = |games: &[Game]| {
            let clips = [clip("a", "New England Patriots highlights")];
            let (mut fresh, mut kept) = (clips.clone(), clips);
            link_clip_games(&mut fresh, games, 1_000);
            let shared: Vec<Arc<Game>> = games.iter().cloned().map(Arc::new).collect();
            ClipLinks::default().link(&mut kept, &shared, 1_000);
            assert_eq!(kept, fresh);
            fresh[0].game_id.clone()
        };
        for (basketball, football) in [("1", "2"), ("2", "1")] {
            let hoops = side(Sport::Basketball, basketball, "Brooklyn Nets");
            let foot = side(Sport::ProFootball, football, "New England Patriots");
            let mut games = vec![hoops.clone(), foot];
            games.sort_by(|a, b| a.id.cmp(&b.id));
            assert_eq!(games[0].home.id, games[1].home.id);
            assert_eq!(link(&games).as_deref(), Some(football));
            assert_eq!(link(&[hoops]), None);
        }
    }

    #[test]
    fn a_title_is_read_again_only_when_the_boards_names_change() {
        let mut kept = ClipLinks::default();
        let mut game = Arc::new(crate::model::test_support::game("g1"));
        let title = "Coldwater Tech highlights";
        let ask = |kept: &mut ClipLinks, game: &Arc<Game>| {
            let mut clips = [clip("a", title)];
            kept.link(&mut clips, std::slice::from_ref(game), 0);
            clips[0].game_id.clone()
        };
        assert_eq!(ask(&mut kept, &game).as_deref(), Some("g1"));
        // A wrong answer in its place shows whether the title was read again.
        kept.titles.insert(title.into(), TitleNames::default());
        Arc::make_mut(&mut game).home_score = 7;
        assert_eq!(ask(&mut kept, &game), None);
        Arc::make_mut(&mut game)
            .home
            .aliases
            .push("The Woods".into());
        assert_eq!(ask(&mut kept, &game).as_deref(), Some("g1"));
        // A title that left the shelf is forgotten.
        kept.link(&mut [], std::slice::from_ref(&game), 0);
        assert!(kept.titles.is_empty());
    }

    const POLLED_AT: Millis = 1_794_679_200_000;

    fn one(snippet: &str) -> Vec<Clip> {
        parse_playlist_items(
            &format!(r#"{{"items":[{{"snippet":{snippet}}}]}}"#),
            POLLED_AT,
        )
        .unwrap()
    }

    #[test]
    fn a_video_id_that_cannot_go_in_an_embed_url_is_dropped() {
        for bad in ["", "abc/../x", "abc?autoplay=1", "a b", "a\\u0022b", "é"] {
            let clips = one(&format!(
                r#"{{"title":"Clip","resourceId":{{"videoId":"{bad}"}}}}"#
            ));
            assert!(clips.is_empty(), "kept {bad:?}");
        }
        let long = "a".repeat(65);
        assert!(one(&format!(
            r#"{{"title":"Clip","resourceId":{{"videoId":"{long}"}}}}"#
        ))
        .is_empty());
        let ok = one(r#"{"title":"Clip","resourceId":{"videoId":"a-B_9"}}"#);
        assert_eq!(ok[0].video_id.as_deref(), Some("a-B_9"));
        assert_eq!(
            ok[0].url.as_deref(),
            Some("https://www.youtube.com/watch?v=a-B_9")
        );
    }

    #[test]
    fn a_picture_address_is_built_only_for_an_id_that_fits_one() {
        assert_eq!(
            video_picture("a-B_9").as_deref(),
            Some("https://i.ytimg.com/vi/a-B_9/hqdefault.jpg")
        );
        for bad in ["", "abc/../x", "abc?x=1", "a b", "é", &"a".repeat(65)] {
            assert_eq!(video_picture(bad), None, "{bad:?}");
        }
        // The API's rows name no picture this app reads, so theirs comes from the id.
        let c = &one(r#"{"title":"Clip","resourceId":{"videoId":"abcDEF12345"}}"#)[0];
        assert_eq!(c.image, video_picture("abcDEF12345"));
    }

    #[test]
    fn a_feed_picture_is_the_videos_own_on_a_youtube_image_host() {
        const ID: &str = "abcDEF12345";
        for host in [
            "i.ytimg.com",
            "i1.ytimg.com",
            "i9.ytimg.com",
            "img.youtube.com",
        ] {
            let url = format!("https://{host}/vi/{ID}/hqdefault.jpg");
            assert_eq!(feed_picture(&url, ID).as_deref(), Some(url.as_str()));
        }
        // Only the checked parts are kept.
        assert_eq!(
            feed_picture(
                " HTTPS://I2.ytimg.com/vi/abcDEF12345/mqdefault.jpg?x=1#y ",
                ID
            )
            .as_deref(),
            Some("https://i2.ytimg.com/vi/abcDEF12345/mqdefault.jpg")
        );
        for bad in [
            "",
            "hqdefault.jpg",
            "http://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg",
            "data:image/jpeg;base64,AAAA",
            "https://i.ytimg.com:8443/vi/abcDEF12345/hqdefault.jpg",
            "https://user:pw@i.ytimg.com/vi/abcDEF12345/hqdefault.jpg",
            "https://i.ytimg.com@example.org/vi/abcDEF12345/hqdefault.jpg",
            "https://i.ytimg.com.example.org/vi/abcDEF12345/hqdefault.jpg",
            "https://evil-i.ytimg.com/vi/abcDEF12345/hqdefault.jpg",
            "https://i0.ytimg.com/vi/abcDEF12345/hqdefault.jpg",
            "https://i10.ytimg.com/vi/abcDEF12345/hqdefault.jpg",
            "https://ytimg.com/vi/abcDEF12345/hqdefault.jpg",
            "https://127.0.0.1/vi/abcDEF12345/hqdefault.jpg",
            "https://i.ytimg.com/vi/otherVIDEO1/hqdefault.jpg",
            "https://i.ytimg.com/vi/abcDEF12345/../../x.jpg",
            "https://i.ytimg.com/vi/abcDEF12345/%2e%2e.jpg",
            "https://i.ytimg.com/vi/abcDEF12345/hqdefault.svg",
            "https://i.ytimg.com/vi/abcDEF12345/.jpg",
            "https://i.ytimg.com/vi/abcDEF12345",
            "https://i.ytimg.com/generate_204",
        ] {
            assert_eq!(feed_picture(bad, ID), None, "{bad}");
        }
        assert_eq!(
            feed_picture("https://i.ytimg.com/vi/a b/hqdefault.jpg", "a b"),
            None
        );
    }

    #[test]
    fn a_clip_without_a_picture_says_nothing_about_one() {
        let mut c = one(r#"{"title":"Clip","resourceId":{"videoId":"abcDEF12345"}}"#).remove(0);
        c.image = None;
        let text = serde_json::to_string(&c).unwrap();
        assert!(!text.contains("image"), "{text}");
        assert_eq!(serde_json::from_str::<Clip>(&text).unwrap(), c);
    }

    #[test]
    fn private_and_deleted_rows_are_dropped() {
        for gone in ["Private video", "Deleted video"] {
            let row = format!(
                r#"{{"title":"{gone}","channelTitle":"Placeholder channel","resourceId":{{"videoId":"abcDEF12345"}}}}"#
            );
            assert!(one(&row).is_empty(), "kept {gone}");
        }
        // A real video can carry that title. It still has an owner.
        let real = one(
            r#"{"title":"Private video","videoOwnerChannelTitle":"Placeholder channel","resourceId":{"videoId":"abcDEF12345"}}"#,
        );
        assert_eq!(real.len(), 1);
    }

    #[test]
    fn a_clip_carries_its_publish_time_and_the_channel_that_made_it() {
        let c = &one(
            r#"{"title":"Clip","publishedAt":"2026-11-14T12:00:00Z","channelTitle":"Playlist owner","videoOwnerChannelTitle":"Placeholder channel","resourceId":{"videoId":"abcDEF12345"}}"#,
        )[0];
        assert_eq!(c.at, 1_794_657_600_000);
        assert_eq!(c.channel, "Placeholder channel");
        // No date, a broken date, or one far in the future: the poll time.
        for date in ["", "yesterday", "2031-01-01T00:00:00Z"] {
            let c = &one(&format!(
                r#"{{"title":"Clip","publishedAt":"{date}","channelTitle":"Playlist owner","resourceId":{{"videoId":"abcDEF12345"}}}}"#
            ))[0];
            assert_eq!(c.at, POLLED_AT, "{date:?}");
            assert_eq!(c.channel, "Playlist owner");
        }
    }
}
