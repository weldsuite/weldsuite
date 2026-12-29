//! The call worker's internal HTTP API (`rust/bins/call-worker`), as the
//! [`DynCallWorker`] port: `PUT /v1/rooms/{room}`, `POST .../play`,
//! `.../gather`, `.../converse`, `.../stop`, `DELETE /v1/rooms/{room}` and `GET /v1/rooms`,
//! each with `Authorization: Bearer <CALL_WORKER_SECRET>`. The bodies are the
//! wire types of `weldsuite_ports::call_worker`, pinned by the shared JSON
//! fixtures.

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::json;
use weldsuite_ports::call_worker::{
    ConverseRequest, DynCallWorker, GatherRequest, JoinRequest, JoinResponse, PlayRequest,
    RoomsResponse, WorkerRoom,
};
use weldsuite_ports::video_rooms::VideoError;
use weldsuite_ports::{BoxFuture, HttpRequest, HttpResponse, OutboundHttp};

use crate::encode_component;

/// `CALL_WORKER_URL` and `CALL_WORKER_SECRET`.
#[derive(Debug, Clone)]
pub struct CallWorkerConfig {
    /// The worker's base URL, without a trailing slash.
    pub base_url: String,
    pub secret: String,
}

/// The call worker over HTTP.
pub struct HttpCallWorker {
    config: CallWorkerConfig,
    http: OutboundHttp,
}

impl HttpCallWorker {
    pub fn new(config: CallWorkerConfig, http: OutboundHttp) -> Self {
        Self { config, http }
    }

    /// From `CALL_WORKER_URL` and `CALL_WORKER_SECRET`; `None` unless both
    /// are set.
    pub fn from_env(get: impl Fn(&str) -> Option<String>, http: OutboundHttp) -> Option<Self> {
        let value = |name: &str| {
            get(name)
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        };
        let base_url = value("CALL_WORKER_URL")?.trim_end_matches('/').to_owned();
        Some(Self::new(
            CallWorkerConfig {
                base_url,
                secret: value("CALL_WORKER_SECRET")?,
            },
            http,
        ))
    }

    /// A room's URL on `base`: the Service URL for the join, the replica's
    /// own address for everything after it.
    fn room_url(base: &str, room: &str, action: &str) -> String {
        let room = encode_component(room);
        let base = base.trim_end_matches('/');
        if action.is_empty() {
            format!("{base}/v1/rooms/{room}")
        } else {
            format!("{base}/v1/rooms/{room}/{action}")
        }
    }

    async fn send(&self, what: &str, request: HttpRequest) -> Result<HttpResponse, VideoError> {
        let request = request.header("authorization", format!("Bearer {}", self.config.secret));
        let response = self.http.send(request).await.map_err(|error| {
            VideoError::new(
                None,
                format!("Failed to {what}: the call worker is unreachable: {error}"),
            )
        })?;
        Ok(response)
    }

    fn check(what: &str, response: &HttpResponse) -> Result<(), VideoError> {
        if response.ok() {
            return Ok(());
        }
        Err(VideoError::new(
            Some(response.status),
            format!("Failed to {what}: {} {}", response.status, response.text()),
        ))
    }

    async fn call(
        &self,
        what: &str,
        method: &str,
        url: String,
        body: Option<&impl Serialize>,
    ) -> Result<HttpResponse, VideoError> {
        let request = match body {
            Some(body) => {
                let body = serde_json::to_value(body)
                    .map_err(|error| VideoError::new(None, format!("Failed to {what}: {error}")))?;
                HttpRequest::json(method, url, &body)
            }
            None => HttpRequest::empty(method, url),
        };
        let response = self.send(what, request).await?;
        Self::check(what, &response)?;
        Ok(response)
    }

    fn read<T: DeserializeOwned>(what: &str, response: &HttpResponse) -> Result<T, VideoError> {
        serde_json::from_slice(&response.body).map_err(|error| {
            VideoError::new(
                Some(response.status),
                format!("Failed to {what}: the call worker answered something else: {error}"),
            )
        })
    }
}

impl DynCallWorker for HttpCallWorker {
    fn join<'a>(
        &'a self,
        room: &'a str,
        request: &'a JoinRequest,
    ) -> BoxFuture<'a, Result<JoinResponse, VideoError>> {
        Box::pin(async move {
            let what = "make the call worker join a room";
            let response = self
                .call(
                    what,
                    "PUT",
                    Self::room_url(&self.config.base_url, room, ""),
                    Some(request),
                )
                .await?;
            Self::read(what, &response)
        })
    }

    fn play<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a PlayRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            self.call(
                "make the call worker play audio",
                "POST",
                Self::room_url(worker_url, room, "play"),
                Some(request),
            )
            .await
            .map(|_| ())
        })
    }

    fn gather<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a GatherRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            self.call(
                "make the call worker gather digits",
                "POST",
                Self::room_url(worker_url, room, "gather"),
                Some(request),
            )
            .await
            .map(|_| ())
        })
    }

    fn converse<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
        request: &'a ConverseRequest,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            self.call(
                "make the call worker converse with the caller",
                "POST",
                Self::room_url(worker_url, room, "converse"),
                Some(request),
            )
            .await
            .map(|_| ())
        })
    }

    fn stop<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            self.call(
                "make the call worker stop its audio",
                "POST",
                Self::room_url(worker_url, room, "stop"),
                Some(&json!({})),
            )
            .await
            .map(|_| ())
        })
    }

    /// A room the worker is not in (404) is left.
    fn leave<'a>(
        &'a self,
        worker_url: &'a str,
        room: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async move {
            let what = "make the call worker leave a room";
            let response = self
                .send(
                    what,
                    HttpRequest::empty("DELETE", Self::room_url(worker_url, room, "")),
                )
                .await?;
            if response.status == 404 {
                return Ok(());
            }
            Self::check(what, &response)
        })
    }

    fn rooms<'a>(
        &'a self,
        worker_url: &'a str,
    ) -> BoxFuture<'a, Result<Vec<WorkerRoom>, VideoError>> {
        Box::pin(async move {
            let what = "list the call worker's rooms";
            let url = format!("{}/v1/rooms", worker_url.trim_end_matches('/'));
            let response = self.call(what, "GET", url, None::<&()>).await?;
            Ok(Self::read::<RoomsResponse>(what, &response)?.rooms)
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;
    use weldsuite_ports::call_worker::{AudioSource, JoinState, Tone};

    use super::*;
    use crate::tests::{Fake, json as answer};

    macro_rules! fixture {
        ($name:literal) => {
            include_str!(concat!(
                "../../../modules/call/tests/fixtures/call-worker/",
                $name
            ))
        };
    }

    const REPLICA: &str = "http://10.0.0.7:8090";

    fn worker(fake: &std::sync::Arc<Fake>) -> HttpCallWorker {
        HttpCallWorker::new(
            CallWorkerConfig {
                base_url: "http://worker.svc:8090".to_owned(),
                secret: "s3cret".to_owned(),
            },
            OutboundHttp(fake.clone()),
        )
    }

    fn body_of(request: &HttpRequest) -> Value {
        serde_json::from_slice(request.body.as_deref().expect("body")).expect("json")
    }

    fn bearer(request: &HttpRequest) -> &str {
        request
            .headers
            .iter()
            .find(|(name, _)| name == "authorization")
            .map(|(_, value)| value.as_str())
            .expect("authorization")
    }

    fn fixture_json(text: &str) -> Value {
        serde_json::from_str(text).expect("a JSON fixture")
    }

    #[tokio::test]
    async fn joins_with_the_fixture_body_and_the_secret() {
        let fake = Fake::new(|_| answer(200, &fixture_json(fixture!("join-response.json"))));
        let join: JoinRequest = serde_json::from_str(fixture!("join.json")).expect("join");
        let answered = worker(&fake)
            .join("in-31201234567-abc123", &join)
            .await
            .expect("joined");
        assert_eq!(answered.state, JoinState::Joining);
        let sent = fake.requests();
        assert_eq!(sent[0].method, "PUT");
        assert_eq!(
            sent[0].url,
            "http://worker.svc:8090/v1/rooms/in-31201234567-abc123"
        );
        assert_eq!(bearer(&sent[0]), "Bearer s3cret");
        assert_eq!(body_of(&sent[0]), fixture_json(fixture!("join.json")));
    }

    #[tokio::test]
    async fn play_and_gather_send_the_fixture_bodies() {
        let fake = Fake::new(|_| answer(200, &serde_json::json!({})));
        let client = worker(&fake);
        for name in [
            fixture!("play-tone-ringback.json"),
            fixture!("play-tone-beep.json"),
            fixture!("play-audio.json"),
        ] {
            let request: PlayRequest = serde_json::from_str(name).expect("play");
            client
                .play(REPLICA, "in-r", &request)
                .await
                .expect("played");
        }
        for name in [fixture!("gather.json"), fixture!("gather-silent.json")] {
            let request: GatherRequest = serde_json::from_str(name).expect("gather");
            client
                .gather(REPLICA, "in-r", &request)
                .await
                .expect("gathering");
        }
        for name in [fixture!("converse.json"), fixture!("converse-silent.json")] {
            let request: ConverseRequest = serde_json::from_str(name).expect("converse");
            client
                .converse(REPLICA, "in-r", &request)
                .await
                .expect("conversing");
        }
        client.stop(REPLICA, "in-r").await.expect("stopped");
        let sent = fake.requests();
        let urls: Vec<_> = sent
            .iter()
            .map(|r| (r.method.as_str(), r.url.as_str()))
            .collect();
        assert_eq!(
            urls,
            vec![
                ("POST", "http://10.0.0.7:8090/v1/rooms/in-r/play"),
                ("POST", "http://10.0.0.7:8090/v1/rooms/in-r/play"),
                ("POST", "http://10.0.0.7:8090/v1/rooms/in-r/play"),
                ("POST", "http://10.0.0.7:8090/v1/rooms/in-r/gather"),
                ("POST", "http://10.0.0.7:8090/v1/rooms/in-r/gather"),
                ("POST", "http://10.0.0.7:8090/v1/rooms/in-r/converse"),
                ("POST", "http://10.0.0.7:8090/v1/rooms/in-r/converse"),
                ("POST", "http://10.0.0.7:8090/v1/rooms/in-r/stop"),
            ]
        );
        let fixtures = [
            fixture!("play-tone-ringback.json"),
            fixture!("play-tone-beep.json"),
            fixture!("play-audio.json"),
            fixture!("gather.json"),
            fixture!("gather-silent.json"),
            fixture!("converse.json"),
            fixture!("converse-silent.json"),
            fixture!("stop.json"),
        ];
        for (request, fixture) in sent.iter().zip(fixtures) {
            assert_eq!(body_of(request), fixture_json(fixture));
            assert_eq!(bearer(request), "Bearer s3cret");
        }
        // The typed values are what the fixtures say.
        let ringback: PlayRequest =
            serde_json::from_str(fixture!("play-tone-ringback.json")).expect("play");
        assert_eq!(
            ringback.source,
            AudioSource::Tone {
                name: Tone::Ringback
            }
        );
    }

    #[tokio::test]
    async fn leaves_a_room_it_is_not_in_and_reports_other_failures() {
        let gone = Fake::new(|_| answer(404, &serde_json::json!({ "error": "no such room" })));
        worker(&gone).leave(REPLICA, "in-r").await.expect("left");
        let sent = gone.requests();
        assert_eq!(sent[0].method, "DELETE");
        assert!(sent[0].body.is_none());
        assert_eq!(bearer(&sent[0]), "Bearer s3cret");

        let down = Fake::new(|_| answer(503, &serde_json::json!({ "error": "busy" })));
        let error = worker(&down)
            .leave(REPLICA, "in-r")
            .await
            .expect_err("refused");
        assert_eq!(error.status, Some(503));
        let error = worker(&down)
            .stop(REPLICA, "in-r")
            .await
            .expect_err("refused");
        assert_eq!(error.status, Some(503));
        assert!(error.message.contains("busy"), "{error}");
    }

    #[tokio::test]
    async fn lists_the_rooms_it_holds() {
        let fake = Fake::new(|_| answer(200, &fixture_json(fixture!("rooms-response.json"))));
        let rooms = worker(&fake).rooms(REPLICA).await.expect("rooms");
        assert_eq!(rooms.len(), 1);
        assert_eq!(rooms[0].call_id, "vcall_01HXTEST0001");
        let sent = fake.requests();
        assert_eq!(sent[0].method, "GET");
        assert_eq!(sent[0].url, "http://10.0.0.7:8090/v1/rooms");

        let odd = Fake::new(|_| answer(200, &serde_json::json!({ "nope": true })));
        assert!(worker(&odd).rooms(REPLICA).await.is_err());
    }

    #[test]
    fn reads_its_env() {
        let fake = Fake::new(|_| answer(200, &serde_json::json!({})));
        let env = |name: &str| match name {
            "CALL_WORKER_URL" => Some(" http://w:8090/ ".to_owned()),
            "CALL_WORKER_SECRET" => Some("x".to_owned()),
            _ => None,
        };
        let client = HttpCallWorker::from_env(env, OutboundHttp(fake.clone())).expect("set");
        assert_eq!(client.config.base_url, "http://w:8090");
        assert!(HttpCallWorker::from_env(|_| None, OutboundHttp(fake.clone())).is_none());
        let no_secret = |name: &str| (name == "CALL_WORKER_URL").then(|| "http://w".to_owned());
        assert!(HttpCallWorker::from_env(no_secret, OutboundHttp(fake)).is_none());
    }
}
