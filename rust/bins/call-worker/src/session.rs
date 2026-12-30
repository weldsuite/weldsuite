//! One room: connects, then runs a 10 ms loop that pushes audio frames,
//! feeds keypresses to the engine, executes the server's commands and reports
//! what happened. It ends when the room does.

use std::{
    collections::VecDeque,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use tokio::{
    sync::mpsc,
    time::{Instant, MissedTickBehavior, interval, sleep_until, timeout},
};
use tracing::{debug, info, warn};

use crate::{
    audio::{self, AudioCache, FRAME_SAMPLES, Pcm},
    engine::{Engine, Out},
    gather::GatherSpec,
    listen::{INPUT_RATE, ListenSpec},
    media::{AudioFetcher, BoxFuture, MediaEvent, RoomConnector, RoomHandle},
    protocol::{
        ConverseRequest, EventBody, GatherRequest, JoinRequest, LeftReason, PlayRequest, RoomInfo,
        Source, ToneName, UtteranceReason,
    },
    reporter::EventSink,
};

/// The frame cadence.
const TICK: Duration = Duration::from_millis(10);
/// How long a room connection may take.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// How long a call may take to be picked up once the worker is in the room.
/// The SIP side gives up sooner, which ends the room; after this the call is
/// taken to be picked up without having said so.
const PICKUP_TIMEOUT: Duration = Duration::from_secs(30);
/// After a member joins, how long the worker stays so the hand-over has no gap.
const MEMBER_GRACE: Duration = Duration::from_secs(1);

#[derive(Clone)]
pub(crate) struct Deps {
    pub(crate) connector: Arc<dyn RoomConnector>,
    pub(crate) fetcher: Arc<dyn AudioFetcher>,
    pub(crate) cache: Arc<Mutex<AudioCache>>,
    pub(crate) sink: Arc<dyn EventSink>,
}

#[derive(Debug)]
pub(crate) enum Command {
    Play(PlayRequest),
    Gather(GatherRequest),
    Converse(ConverseRequest),
    Stop,
    Leave(LeftReason),
}

/// The outside of a running session.
pub(crate) struct SessionHandle {
    pub(crate) info: RoomInfo,
    tx: mpsc::UnboundedSender<Command>,
    joined: Arc<AtomicBool>,
}

impl SessionHandle {
    pub(crate) fn send(&self, command: Command) -> bool {
        self.tx.send(command).is_ok()
    }

    pub(crate) fn is_joined(&self) -> bool {
        self.joined.load(Ordering::SeqCst)
    }
}

/// Starts a session: it connects in the background and reports `joined`.
/// `on_end` runs when the session is over (the room map drops it there).
pub(crate) fn spawn(
    room: String,
    request: JoinRequest,
    deps: Deps,
    on_end: impl FnOnce() + Send + 'static,
) -> SessionHandle {
    let (tx, rx) = mpsc::unbounded_channel();
    let joined = Arc::new(AtomicBool::new(false));
    let info = RoomInfo {
        room: room.clone(),
        call_id: request.call_id.clone(),
        workspace_id: request.workspace_id.clone(),
    };
    let flag = Arc::clone(&joined);
    tokio::spawn(async move {
        run(&room, request, &deps, rx, &flag).await;
        flag.store(false, Ordering::SeqCst);
        on_end();
    });
    SessionHandle { info, tx, joined }
}

async fn run(
    room: &str,
    request: JoinRequest,
    deps: &Deps,
    mut commands: mpsc::UnboundedReceiver<Command>,
    joined: &AtomicBool,
) {
    let connect = deps
        .connector
        .connect(request.url.clone(), request.token.clone());
    let mut early = VecDeque::new();
    let connected = tokio::select! {
        result = timeout(CONNECT_TIMEOUT, connect) => {
            result.unwrap_or_else(|_| Err("connecting to the room timed out".to_owned()))
        }
        // A leave while connecting wins: nothing joined, nothing to leave.
        reason = wait_for_leave(&mut commands, &mut early) => {
            deps.sink.emit(room, EventBody::Left { reason });
            return;
        }
    };
    let (handle, mut media) = match connected {
        Ok(joined) => joined,
        Err(message) => {
            warn!(room, call_id = %request.call_id, %message, "joining the room failed");
            deps.sink.emit(
                room,
                EventBody::Error {
                    command_id: None,
                    message,
                },
            );
            deps.sink.emit(
                room,
                EventBody::Left {
                    reason: LeftReason::Disconnected,
                },
            );
            return;
        }
    };
    info!(room, call_id = %request.call_id, workspace_id = %request.workspace_id, "joined");
    joined.store(true, Ordering::SeqCst);

    let reason = pump(
        room,
        deps,
        handle.as_ref(),
        &mut media,
        &mut early,
        &mut commands,
    )
    .await;
    handle.close().await;
    info!(room, call_id = %request.call_id, ?reason, "left");
    deps.sink.emit(room, EventBody::Left { reason });
}

/// Reads the commands that come in while connecting. The server sends the
/// greeting without waiting for the join, so they are kept for [`pump`].
async fn wait_for_leave(
    commands: &mut mpsc::UnboundedReceiver<Command>,
    early: &mut VecDeque<Command>,
) -> LeftReason {
    loop {
        match commands.recv().await {
            Some(Command::Leave(reason)) => return reason,
            Some(command) => early.push_back(command),
            // The map dropped the handle: treat as a request to leave.
            None => return LeftReason::Requested,
        }
    }
}

/// The next command, those from before the join first. Safe to cancel.
async fn next_command(
    early: &mut VecDeque<Command>,
    commands: &mut mpsc::UnboundedReceiver<Command>,
) -> Option<Command> {
    match early.pop_front() {
        Some(command) => Some(command),
        None => commands.recv().await,
    }
}

/// The 10 ms loop. Returns why the worker is leaving.
///
/// The caller hears nothing until their call is picked up, which the published
/// track brings about. Until then only silence is pushed and the engine stands
/// still, so a greeting starts at its first word.
async fn pump(
    room: &str,
    deps: &Deps,
    handle: &dyn RoomHandle,
    media: &mut mpsc::UnboundedReceiver<MediaEvent>,
    early: &mut VecDeque<Command>,
    commands: &mut mpsc::UnboundedReceiver<Command>,
) -> LeftReason {
    let mut engine = Engine::default();
    let mut ticker = interval(TICK);
    // After a stall the missed frames are pushed back to back: the source buffers.
    ticker.set_missed_tick_behavior(MissedTickBehavior::Burst);
    let mut frame = [0_i16; FRAME_SAMPLES];
    let mut leave_at: Option<Instant> = None;
    let mut push_failures = 0_u32;
    let mut picked_up = false;
    let pickup_deadline = Instant::now() + PICKUP_TIMEOUT;
    loop {
        let grace = async {
            match leave_at {
                Some(at) => sleep_until(at).await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            _ = ticker.tick() => {
                if picked_up {
                    let outs = engine.next_frame(&mut frame);
                    report(deps, room, outs);
                }
                match handle.push_frame(&frame).await {
                    Ok(()) => push_failures = 0,
                    Err(error) => {
                        push_failures += 1;
                        // Said once, then every thousandth frame (10 s).
                        if push_failures == 1 || push_failures.is_multiple_of(1000) {
                            warn!(room, %error, push_failures, "pushing audio failed");
                        }
                    }
                }
            }
            event = media.recv() => match event {
                Some(MediaEvent::Dtmf(digit)) => {
                    debug!(room, "dtmf");
                    report(deps, room, engine.digit(&digit));
                }
                Some(MediaEvent::Audio(frame)) => {
                    if picked_up {
                        report(deps, room, engine.heard(&frame));
                    }
                }
                Some(MediaEvent::PickedUp) => {
                    if !picked_up {
                        picked_up = true;
                        info!(room, "picked up");
                        deps.sink.emit(room, EventBody::Joined);
                    }
                }
                Some(MediaEvent::CallerLeft) => return LeftReason::SipLeft,
                Some(MediaEvent::MemberJoined) => {
                    if leave_at.is_none() {
                        engine.stop();
                        leave_at = Some(Instant::now() + MEMBER_GRACE);
                    }
                }
                Some(MediaEvent::Disconnected) | None => return LeftReason::Disconnected,
            },
            command = next_command(early, commands) => match command {
                Some(Command::Play(request)) => play(room, deps, &mut engine, request).await,
                Some(Command::Gather(request)) => gather(room, deps, &mut engine, request).await,
                Some(Command::Converse(request)) => converse(room, deps, &mut engine, request).await,
                Some(Command::Stop) => engine.stop(),
                Some(Command::Leave(reason)) => return reason,
                None => return LeftReason::Requested,
            },
            () = sleep_until(pickup_deadline), if !picked_up => {
                warn!(room, "the call did not say it was picked up");
                picked_up = true;
                deps.sink.emit(room, EventBody::Joined);
            }
            () = grace => return LeftReason::MemberJoined,
        }
    }
}

fn report(deps: &Deps, room: &str, outs: Vec<Out>) {
    for out in outs {
        let body = match out {
            Out::PlayEnded { command_id } => EventBody::PlayEnded { command_id },
            Out::GatherDone {
                command_id,
                digits,
                reason,
            } => EventBody::GatherDone {
                command_id,
                digits,
                reason,
            },
            Out::Utterance {
                command_id,
                samples,
                interrupted,
            } => utterance(command_id, samples, interrupted),
        };
        deps.sink.emit(room, body);
    }
}

/// The event of a finished converse. Audio that cannot be written is told as
/// silence: the server asks again.
fn utterance(command_id: String, samples: Option<Vec<i16>>, interrupted: bool) -> EventBody {
    let duration_ms = samples
        .as_ref()
        .map_or(0, |s| s.len() as u64 * 1000 / u64::from(INPUT_RATE));
    let audio = samples
        .and_then(|s| audio::encode_wav(&s, INPUT_RATE).ok())
        .map(|wav| STANDARD.encode(wav));
    EventBody::Utterance {
        command_id,
        reason: if audio.is_some() {
            UtteranceReason::Speech
        } else {
            UtteranceReason::Silence
        },
        audio,
        duration_ms,
        interrupted,
    }
}

async fn play(room: &str, deps: &Deps, engine: &mut Engine, request: PlayRequest) {
    info!(room, command_id = %request.command_id, "play");
    match resolve(deps, &request.source).await {
        Ok(pcm) => engine.play(
            request.command_id,
            pcm,
            request.looping,
            request.interrupt_on_digit,
        ),
        Err(message) => {
            warn!(room, command_id = %request.command_id, %message, "play failed");
            deps.sink.emit(
                room,
                EventBody::Error {
                    command_id: Some(request.command_id),
                    message,
                },
            );
        }
    }
}

async fn gather(room: &str, deps: &Deps, engine: &mut Engine, request: GatherRequest) {
    info!(room, command_id = %request.command_id, "gather");
    let prompt = match &request.prompt {
        None => None,
        Some(source) => match resolve(deps, source).await {
            Ok(pcm) => Some(pcm),
            Err(message) => {
                // The digits are still collected, without the prompt.
                warn!(room, command_id = %request.command_id, %message, "gather prompt failed");
                deps.sink.emit(
                    room,
                    EventBody::Error {
                        command_id: Some(request.command_id.clone()),
                        message,
                    },
                );
                None
            }
        },
    };
    let spec = GatherSpec {
        valid_digits: request.valid_digits,
        max_digits: request.max_digits as usize,
        timeout_ticks: request.timeout_ms.div_ceil(10).max(1),
        tries: request.tries,
        has_prompt: prompt.is_some(),
    };
    engine.start_gather(request.command_id, spec, prompt);
}

async fn converse(room: &str, deps: &Deps, engine: &mut Engine, request: ConverseRequest) {
    info!(room, command_id = %request.command_id, "converse");
    let prompt = match &request.prompt {
        None => None,
        Some(source) => match resolve(deps, source).await {
            Ok(pcm) => Some(pcm),
            Err(message) => {
                // Nothing was said, so there is nothing to listen for.
                warn!(room, command_id = %request.command_id, %message, "converse prompt failed");
                engine.stop();
                deps.sink.emit(
                    room,
                    EventBody::Error {
                        command_id: Some(request.command_id),
                        message,
                    },
                );
                return;
            }
        },
    };
    let spec = ListenSpec {
        end_silence: request.end_silence_ms.div_ceil(10),
        max_utterance: request.max_utterance_ms.div_ceil(10),
        no_speech: request.no_speech_ms.div_ceil(10),
    };
    engine.start_converse(request.command_id, spec, prompt);
}

/// The PCM of a source: a tone, audio that came with the command, or recorded
/// audio from the cache or the server.
async fn resolve(deps: &Deps, source: &Source) -> Result<Pcm, String> {
    match source {
        Source::Tone {
            name: ToneName::Ringback,
        } => Ok(audio::ringback()),
        Source::Tone {
            name: ToneName::Beep,
        } => Ok(audio::beep()),
        Source::Inline { wav } => {
            let bytes = STANDARD
                .decode(wav)
                .map_err(|_| "inline audio is not base64".to_owned())?;
            audio::decode_wav(&bytes).map_err(|e| e.to_string())
        }
        Source::Audio { url } => {
            let key = audio::cache_key(url);
            let cached = deps
                .cache
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .get(&key);
            if let Some(pcm) = cached {
                return Ok(pcm);
            }
            let bytes = deps.fetcher.fetch(url).await?;
            let pcm = audio::decode_wav(&bytes).map_err(|e| e.to_string())?;
            deps.cache
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .put(&key, Arc::clone(&pcm));
            Ok(pcm)
        }
    }
}

/// The server fetcher: `GET source.url` with the bearer.
pub(crate) struct HttpFetcher {
    client: reqwest::Client,
    secret: String,
}

impl HttpFetcher {
    pub(crate) fn new(client: reqwest::Client, secret: String) -> Self {
        Self { client, secret }
    }
}

impl AudioFetcher for HttpFetcher {
    fn fetch<'a>(&'a self, url: &'a str) -> BoxFuture<'a, Result<Vec<u8>, String>> {
        Box::pin(async move {
            // The URL carries a grant token: it never reaches a log line.
            let response = self
                .client
                .get(url)
                .bearer_auth(&self.secret)
                .timeout(Duration::from_secs(10))
                .send()
                .await
                .map_err(|e| format!("audio fetch failed: {}", e.without_url()))?;
            if !response.status().is_success() {
                return Err(format!(
                    "audio fetch failed: status {}",
                    response.status().as_u16()
                ));
            }
            response
                .bytes()
                .await
                .map(|b| b.to_vec())
                .map_err(|e| format!("audio fetch failed: {}", e.without_url()))
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicUsize;

    use super::*;
    use crate::{media::Joined, protocol::GatherReason};

    #[derive(Default)]
    struct Recorder(Mutex<Vec<(String, EventBody)>>);

    impl EventSink for Recorder {
        fn emit(&self, room: &str, body: EventBody) {
            self.0.lock().expect("lock").push((room.to_owned(), body));
        }
    }

    impl Recorder {
        fn bodies(&self) -> Vec<EventBody> {
            self.0
                .lock()
                .expect("lock")
                .iter()
                .map(|(_, b)| b.clone())
                .collect()
        }
    }

    #[derive(Default)]
    struct FakeRoom {
        frames: AtomicUsize,
        loud_frames: AtomicUsize,
        closed: AtomicBool,
    }

    struct FakeHandle(Arc<FakeRoom>);

    impl RoomHandle for FakeHandle {
        fn push_frame<'a>(&'a self, samples: &'a [i16]) -> BoxFuture<'a, Result<(), String>> {
            self.0.frames.fetch_add(1, Ordering::SeqCst);
            if samples.iter().any(|s| *s != 0) {
                self.0.loud_frames.fetch_add(1, Ordering::SeqCst);
            }
            Box::pin(async { Ok(()) })
        }
        fn close(&self) -> BoxFuture<'_, ()> {
            self.0.closed.store(true, Ordering::SeqCst);
            Box::pin(async {})
        }
    }

    struct FakeConnector {
        room: Arc<FakeRoom>,
        media: Mutex<Option<mpsc::UnboundedReceiver<MediaEvent>>>,
        fail: bool,
        takes: Duration,
    }

    impl RoomConnector for FakeConnector {
        fn connect(
            &self,
            _url: String,
            _token: String,
        ) -> BoxFuture<'static, Result<Joined, String>> {
            if self.fail {
                return Box::pin(async { Err("no route to livekit".to_owned()) });
            }
            let rx = self
                .media
                .lock()
                .expect("lock")
                .take()
                .expect("connect once");
            let joined: Joined = (Box::new(FakeHandle(Arc::clone(&self.room))), rx);
            let takes = self.takes;
            Box::pin(async move {
                tokio::time::sleep(takes).await;
                Ok(joined)
            })
        }
    }

    struct FakeFetcher {
        body: Result<Vec<u8>, String>,
        calls: AtomicUsize,
    }

    impl AudioFetcher for FakeFetcher {
        fn fetch<'a>(&'a self, _url: &'a str) -> BoxFuture<'a, Result<Vec<u8>, String>> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let body = self.body.clone();
            Box::pin(async move { body })
        }
    }

    struct Fixture {
        handle: SessionHandle,
        room: Arc<FakeRoom>,
        media: mpsc::UnboundedSender<MediaEvent>,
        sink: Arc<Recorder>,
        fetcher: Arc<FakeFetcher>,
        ended: Arc<AtomicBool>,
    }

    fn wav_bytes(samples: usize) -> Vec<u8> {
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 16_000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut cursor = std::io::Cursor::new(Vec::new());
        {
            let mut writer = hound::WavWriter::new(&mut cursor, spec).expect("writer");
            for _ in 0..samples {
                writer.write_sample(1000_i16).expect("sample");
            }
            writer.finalize().expect("finalize");
        }
        cursor.into_inner()
    }

    /// A session whose call is picked up as soon as it is in the room.
    fn start(fail: bool, body: Result<Vec<u8>, String>) -> Fixture {
        let f = start_ringing(fail, body);
        let _ = f.media.send(MediaEvent::PickedUp);
        f
    }

    fn start_ringing(fail: bool, body: Result<Vec<u8>, String>) -> Fixture {
        start_slowly(fail, body, Duration::ZERO)
    }

    fn start_slowly(fail: bool, body: Result<Vec<u8>, String>, takes: Duration) -> Fixture {
        let room = Arc::new(FakeRoom::default());
        let (media_tx, media_rx) = mpsc::unbounded_channel();
        let sink = Arc::new(Recorder::default());
        let fetcher = Arc::new(FakeFetcher {
            body,
            calls: AtomicUsize::new(0),
        });
        let deps = Deps {
            connector: Arc::new(FakeConnector {
                room: Arc::clone(&room),
                media: Mutex::new(Some(media_rx)),
                fail,
                takes,
            }),
            fetcher: Arc::clone(&fetcher) as Arc<dyn AudioFetcher>,
            cache: Arc::new(Mutex::new(AudioCache::new(4))),
            sink: Arc::clone(&sink) as Arc<dyn EventSink>,
        };
        let ended = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&ended);
        let handle = spawn(
            "in-room".into(),
            JoinRequest {
                url: "wss://x".into(),
                token: "tok".into(),
                call_id: "vcall_1".into(),
                workspace_id: "ws_1".into(),
            },
            deps,
            move || flag.store(true, Ordering::SeqCst),
        );
        Fixture {
            handle,
            room,
            media: media_tx,
            sink,
            fetcher,
            ended,
        }
    }

    /// Lets the paused clock run for `ms` and the tasks settle.
    async fn advance(ms: u64) {
        tokio::time::sleep(Duration::from_millis(ms)).await;
    }

    fn play_request(
        command_id: &str,
        source: Source,
        looping: bool,
        interrupt: bool,
    ) -> PlayRequest {
        PlayRequest {
            command_id: command_id.into(),
            source,
            looping,
            interrupt_on_digit: interrupt,
        }
    }

    fn gather_request(prompt: Option<Source>, tries: u32) -> GatherRequest {
        GatherRequest {
            command_id: "g1".into(),
            prompt,
            valid_digits: "123".into(),
            max_digits: 1,
            timeout_ms: 1000,
            tries,
        }
    }

    #[tokio::test(start_paused = true)]
    async fn joining_reports_joined_and_publishes_silence() {
        let f = start(false, Ok(vec![]));
        advance(105).await;
        assert!(f.handle.is_joined());
        assert_eq!(f.sink.bodies(), vec![EventBody::Joined]);
        let frames = f.room.frames.load(Ordering::SeqCst);
        assert!((10..=12).contains(&frames), "{frames} frames in 105 ms");
        assert_eq!(
            f.room.loud_frames.load(Ordering::SeqCst),
            0,
            "silence until a play"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_greeting_waits_until_the_call_is_picked_up() {
        let f = start_ringing(false, Ok(vec![]));
        advance(20).await;
        f.handle.send(Command::Play(play_request(
            "c1",
            Source::Tone {
                name: ToneName::Beep,
            },
            false,
            false,
        )));
        advance(2_000).await;
        assert!(f.handle.is_joined());
        assert_eq!(f.sink.bodies(), vec![], "nobody hears it yet");
        assert!(f.room.frames.load(Ordering::SeqCst) >= 200, "silence");
        assert_eq!(f.room.loud_frames.load(Ordering::SeqCst), 0);
        f.media.send(MediaEvent::PickedUp).expect("send");
        // Said again (another attribute of the call changed): once is enough.
        f.media.send(MediaEvent::PickedUp).expect("send");
        advance(450).await;
        assert_eq!(
            f.sink.bodies(),
            vec![
                EventBody::Joined,
                EventBody::PlayEnded {
                    command_id: "c1".into()
                }
            ]
        );
        let loud = f.room.loud_frames.load(Ordering::SeqCst);
        assert!((38..=42).contains(&loud), "{loud} loud frames: all of it");
    }

    /// The server doesn't wait for the join: what it sends meanwhile is
    /// carried out afterwards, in order.
    #[tokio::test(start_paused = true)]
    async fn commands_sent_while_connecting_are_carried_out() {
        let f = start_slowly(false, Ok(vec![]), Duration::from_millis(1_600));
        for id in ["first", "greeting"] {
            f.handle.send(Command::Play(play_request(
                id,
                Source::Tone {
                    name: ToneName::Beep,
                },
                false,
                false,
            )));
        }
        advance(1_000).await;
        assert!(!f.handle.is_joined());
        f.media.send(MediaEvent::PickedUp).expect("send");
        advance(1_100).await;
        assert_eq!(
            f.sink.bodies(),
            vec![
                EventBody::Joined,
                EventBody::PlayEnded {
                    command_id: "greeting".into()
                }
            ],
            "a later play replaces the earlier one"
        );
        let loud = f.room.loud_frames.load(Ordering::SeqCst);
        assert!((38..=42).contains(&loud), "{loud} loud frames");
    }

    #[tokio::test(start_paused = true)]
    async fn a_call_that_never_says_it_is_picked_up_is_spoken_to_after_a_while() {
        let f = start_ringing(false, Ok(vec![]));
        advance(29_000).await;
        assert_eq!(f.sink.bodies(), vec![]);
        advance(1_500).await;
        assert_eq!(f.sink.bodies(), vec![EventBody::Joined]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_beep_plays_for_400_ms_and_reports_the_command() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        f.handle.send(Command::Play(play_request(
            "c1",
            Source::Tone {
                name: ToneName::Beep,
            },
            false,
            false,
        )));
        advance(300).await;
        assert_eq!(f.sink.bodies(), vec![EventBody::Joined], "still playing");
        advance(150).await;
        assert!(f.sink.bodies().contains(&EventBody::PlayEnded {
            command_id: "c1".into()
        }));
        let loud = f.room.loud_frames.load(Ordering::SeqCst);
        assert!((38..=42).contains(&loud), "{loud} loud frames");
    }

    #[tokio::test(start_paused = true)]
    async fn ringback_loops_until_stopped() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        f.handle.send(Command::Play(play_request(
            "c1",
            Source::Tone {
                name: ToneName::Ringback,
            },
            true,
            false,
        )));
        advance(11_000).await;
        assert!(f.room.loud_frames.load(Ordering::SeqCst) >= 200);
        assert_eq!(f.sink.bodies(), vec![EventBody::Joined]);
        f.handle.send(Command::Stop);
        advance(50).await;
        let loud = f.room.loud_frames.load(Ordering::SeqCst);
        advance(2_000).await;
        assert_eq!(
            f.room.loud_frames.load(Ordering::SeqCst),
            loud,
            "silent after stop"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_digit_interrupts_a_prompt_and_answers_the_gather() {
        let f = start(false, Ok(wav_bytes(16_000 * 5)));
        advance(20).await;
        let prompt = Source::Audio {
            url: "http://s/internal/call-worker/audio/t1".into(),
        };
        f.handle
            .send(Command::Gather(gather_request(Some(prompt), 2)));
        advance(500).await;
        f.media.send(MediaEvent::Dtmf("2".into())).expect("send");
        advance(50).await;
        assert!(f.sink.bodies().contains(&EventBody::GatherDone {
            command_id: "g1".into(),
            digits: Some("2".into()),
            reason: GatherReason::Valid
        }));
        let loud = f.room.loud_frames.load(Ordering::SeqCst);
        advance(500).await;
        assert_eq!(
            f.room.loud_frames.load(Ordering::SeqCst),
            loud,
            "the prompt stopped"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn silence_times_out_after_the_tries() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        f.handle.send(Command::Gather(gather_request(None, 2)));
        advance(1_900).await;
        assert!(
            !f.sink
                .bodies()
                .iter()
                .any(|b| matches!(b, EventBody::GatherDone { .. }))
        );
        advance(300).await;
        let done: Vec<_> = f
            .sink
            .bodies()
            .into_iter()
            .filter(|b| matches!(b, EventBody::GatherDone { .. }))
            .collect();
        assert_eq!(
            done,
            vec![EventBody::GatherDone {
                command_id: "g1".into(),
                digits: None,
                reason: GatherReason::Timeout
            }]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn recorded_audio_is_fetched_once_and_cached() {
        let f = start(false, Ok(wav_bytes(1600)));
        advance(20).await;
        for id in ["a", "b"] {
            let source = Source::Audio {
                url: format!("http://s/audio/greeting?sig={id}"),
            };
            f.handle
                .send(Command::Play(play_request(id, source, false, false)));
            advance(300).await;
        }
        assert_eq!(
            f.fetcher.calls.load(Ordering::SeqCst),
            1,
            "same path, one fetch"
        );
        let ended = f
            .sink
            .bodies()
            .iter()
            .filter(|b| matches!(b, EventBody::PlayEnded { .. }))
            .count();
        assert_eq!(ended, 2);
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_fetch_reports_an_error_for_the_command() {
        let f = start(false, Err("audio fetch failed: status 404".into()));
        advance(20).await;
        let source = Source::Audio {
            url: "http://s/audio/missing".into(),
        };
        f.handle
            .send(Command::Play(play_request("c9", source, false, false)));
        advance(50).await;
        assert!(f.sink.bodies().contains(&EventBody::Error {
            command_id: Some("c9".into()),
            message: "audio fetch failed: status 404".into()
        }));
        assert!(f.handle.is_joined(), "the room stays joined");
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_prompt_still_gathers_digits() {
        let f = start(false, Err("boom".into()));
        advance(20).await;
        let prompt = Source::Audio {
            url: "http://s/audio/missing".into(),
        };
        f.handle
            .send(Command::Gather(gather_request(Some(prompt), 1)));
        advance(50).await;
        f.media.send(MediaEvent::Dtmf("1".into())).expect("send");
        advance(50).await;
        let bodies = f.sink.bodies();
        assert!(bodies.iter().any(|b| matches!(
            b,
            EventBody::Error {
                command_id: Some(_),
                ..
            }
        )));
        assert!(bodies.iter().any(|b| matches!(
            b,
            EventBody::GatherDone {
                reason: GatherReason::Valid,
                ..
            }
        )));
    }

    fn converse_request(prompt: Option<Source>) -> ConverseRequest {
        ConverseRequest {
            command_id: "v1".into(),
            prompt,
            end_silence_ms: 300,
            max_utterance_ms: 5_000,
            no_speech_ms: 1_000,
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_converse_speaks_inline_audio_and_reports_what_the_caller_said() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        let prompt = Source::Inline {
            wav: STANDARD.encode(wav_bytes(1_600)),
        };
        f.handle
            .send(Command::Converse(converse_request(Some(prompt))));
        advance(150).await;
        let loud = f.room.loud_frames.load(Ordering::SeqCst);
        assert!((9..=11).contains(&loud), "{loud} loud frames");
        for _ in 0..50 {
            f.media
                .send(MediaEvent::Audio(vec![4_000; 160]))
                .expect("send");
            advance(10).await;
        }
        advance(500).await;
        let Some(EventBody::Utterance {
            command_id,
            reason,
            audio: Some(audio),
            duration_ms,
            interrupted,
        }) = f.sink.bodies().pop()
        else {
            panic!("{:?}", f.sink.bodies());
        };
        assert_eq!((command_id.as_str(), interrupted), ("v1", false));
        assert_eq!(reason, UtteranceReason::Speech);
        assert!((500..=900).contains(&duration_ms), "{duration_ms} ms");
        let wav = STANDARD.decode(audio).expect("base64");
        let reader = hound::WavReader::new(std::io::Cursor::new(wav)).expect("wav");
        assert_eq!(reader.spec().sample_rate, 16_000);
    }

    #[tokio::test(start_paused = true)]
    async fn a_silent_caller_is_reported_without_audio() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        f.handle.send(Command::Converse(converse_request(None)));
        advance(1_100).await;
        assert!(f.sink.bodies().contains(&EventBody::Utterance {
            command_id: "v1".into(),
            reason: UtteranceReason::Silence,
            audio: None,
            duration_ms: 0,
            interrupted: false,
        }));
    }

    #[tokio::test(start_paused = true)]
    async fn a_broken_reply_reports_an_error_for_the_command() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        let prompt = Source::Inline { wav: "%%%".into() };
        f.handle
            .send(Command::Converse(converse_request(Some(prompt))));
        advance(2_000).await;
        assert!(matches!(
            f.sink.bodies().last(),
            Some(EventBody::Error { command_id: Some(id), .. }) if id == "v1"
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn the_caller_hanging_up_ends_the_session() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        f.media.send(MediaEvent::CallerLeft).expect("send");
        advance(50).await;
        assert_eq!(
            f.sink.bodies().last(),
            Some(&EventBody::Left {
                reason: LeftReason::SipLeft
            })
        );
        assert!(f.room.closed.load(Ordering::SeqCst));
        assert!(f.ended.load(Ordering::SeqCst), "on_end ran");
        assert!(!f.handle.is_joined());
    }

    #[tokio::test(start_paused = true)]
    async fn a_room_disconnect_is_reported() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        f.media.send(MediaEvent::Disconnected).expect("send");
        advance(50).await;
        assert_eq!(
            f.sink.bodies().last(),
            Some(&EventBody::Left {
                reason: LeftReason::Disconnected
            })
        );
    }

    #[tokio::test(start_paused = true)]
    async fn leave_reports_the_reason_given() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        f.handle.send(Command::Leave(LeftReason::Requested));
        advance(50).await;
        assert_eq!(
            f.sink.bodies().last(),
            Some(&EventBody::Left {
                reason: LeftReason::Requested
            })
        );
        assert!(f.room.closed.load(Ordering::SeqCst));
    }

    #[tokio::test(start_paused = true)]
    async fn a_member_joining_hands_the_call_over_after_a_second() {
        let f = start(false, Ok(vec![]));
        advance(20).await;
        f.handle.send(Command::Play(play_request(
            "c1",
            Source::Tone {
                name: ToneName::Ringback,
            },
            true,
            false,
        )));
        advance(50).await;
        f.media.send(MediaEvent::MemberJoined).expect("send");
        advance(900).await;
        assert!(f.handle.is_joined(), "still there for the grace period");
        advance(200).await;
        assert_eq!(
            f.sink.bodies().last(),
            Some(&EventBody::Left {
                reason: LeftReason::MemberJoined
            })
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_join_reports_error_then_left() {
        let f = start(true, Ok(vec![]));
        advance(50).await;
        let bodies = f.sink.bodies();
        assert_eq!(bodies.len(), 2);
        assert!(
            matches!(&bodies[0], EventBody::Error { command_id: None, message } if message.contains("livekit"))
        );
        assert_eq!(
            bodies[1],
            EventBody::Left {
                reason: LeftReason::Disconnected
            }
        );
        assert!(f.ended.load(Ordering::SeqCst));
        assert!(!f.handle.is_joined());
    }
}
