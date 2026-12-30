//! Outbound HTTP to third parties (APNs, FCM, a video provider's REST
//! API) with a plain HTTP client: the `fetch` a Worker calls. It offers
//! HTTP/2 as well as HTTP/1.1 (reqwest's `http2` feature), which APNs
//! requires: it answers an HTTP/1.1 request with HTTP/2 frames.

use std::error::Error as StdError;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use reqwest::{Client, Identity, Method};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpBodyStream, HttpRequest, HttpResponse, HttpStreamResponse,
    PortError, is_public_ip,
};

/// [`DynOutboundHttp`] over `reqwest`, with a request timeout.
#[derive(Clone)]
pub struct ReqwestOutbound {
    client: Client,
    /// Refuse a URL whose host is a non-public IP literal (names go through
    /// [`PublicOnlyResolver`]).
    public_only: bool,
    /// The most of an answer [`DynOutboundHttp::send`] reads.
    max_answer: usize,
}

/// What [`DynOutboundHttp::send`] reads of an answer unless the client says
/// otherwise: the largest it is used for is a mail threat feed. A larger
/// download is streamed ([`DynOutboundHttp::send_streaming`]).
const ANSWER_LIMIT: usize = 64 * 1024 * 1024;

/// Refuses names that resolve only to non-public addresses, and drops the
/// non-public ones from a mixed answer.
struct PublicOnlyResolver;

impl reqwest::dns::Resolve for PublicOnlyResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await?
                .filter(|address| is_public_ip(address.ip()))
                .collect();
            if addresses.is_empty() {
                return Err(BlockedAddress.into());
            }
            Ok(Box::new(addresses.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

#[derive(Debug)]
struct BlockedAddress;

impl std::fmt::Display for BlockedAddress {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the host resolves to a private or reserved address")
    }
}

impl StdError for BlockedAddress {}

/// Is `url`'s host an IP literal that is not public?
fn literal_is_blocked(url: &reqwest::Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    host.parse::<IpAddr>().is_ok_and(|ip| !is_public_ip(ip))
}

impl ReqwestOutbound {
    /// A client whose requests give up after `timeout`.
    pub fn new(timeout: Duration) -> Result<Self, PortError> {
        let client = Client::builder()
            .timeout(timeout)
            .build()
            .map_err(PortError::backend)?;
        Ok(Self {
            client,
            public_only: false,
            max_answer: ANSWER_LIMIT,
        })
    }

    /// A client that follows no redirect (`fetch` with `redirect: 'manual'`):
    /// a 3xx comes back as the answer, so a bearer token is never carried to
    /// the host a redirect names. Requests give up after `timeout`.
    pub fn without_redirects(timeout: Duration) -> Result<Self, PortError> {
        let client = Client::builder()
            .timeout(timeout)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(PortError::backend)?;
        Ok(Self {
            client,
            public_only: false,
            max_answer: ANSWER_LIMIT,
        })
    }

    /// A client for URLs a user chose (a self-managed GitLab host): it
    /// connects only to public addresses, on every redirect too, so a host
    /// cannot point it at the cluster's own services. Requests give up after
    /// `timeout`.
    pub fn public_only(timeout: Duration) -> Result<Self, PortError> {
        let client = Client::builder()
            .timeout(timeout)
            .dns_resolver(Arc::new(PublicOnlyResolver))
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if literal_is_blocked(attempt.url()) {
                    attempt.error(BlockedAddress)
                } else if attempt.previous().len() >= 10 {
                    attempt.error("too many redirects")
                } else {
                    attempt.follow()
                }
            }))
            .build()
            .map_err(PortError::backend)?;
        Ok(Self {
            client,
            public_only: true,
            max_answer: ANSWER_LIMIT,
        })
    }

    /// A client that gives up connecting after `connect` and on a whole
    /// request after `total`: the AI providers' client (`weldsuite-ai`, 10 s
    /// and 300 s; the crate cuts each call shorter where it must).
    pub fn with_timeouts(connect: Duration, total: Duration) -> Result<Self, PortError> {
        let client = Client::builder()
            .connect_timeout(connect)
            .timeout(total)
            .build()
            .map_err(PortError::backend)?;
        Ok(Self {
            client,
            public_only: false,
            max_answer: ANSWER_LIMIT,
        })
    }

    /// A client that presents a TLS client certificate (mutual TLS, as
    /// Ponto's API requires): `pem` holds the certificate chain and its
    /// private key.
    pub fn with_client_certificate(timeout: Duration, pem: &[u8]) -> Result<Self, PortError> {
        Self::with_client_certificate_and_roots(timeout, pem, None)
    }

    /// [`ReqwestOutbound::with_client_certificate`] that also trusts the CA
    /// certificates in `roots` (PEM) besides the system's, for a server whose
    /// chain ends in a root no public store carries: Digipoort's, under the
    /// Staat der Nederlanden Private Root CA – G1.
    pub fn with_client_certificate_and_roots(
        timeout: Duration,
        pem: &[u8],
        roots: Option<&[u8]>,
    ) -> Result<Self, PortError> {
        let identity = Identity::from_pem(pem).map_err(PortError::backend)?;
        let mut builder = Client::builder().timeout(timeout).identity(identity);
        if let Some(roots) = roots {
            let certificates =
                reqwest::Certificate::from_pem_bundle(roots).map_err(PortError::backend)?;
            if certificates.is_empty() {
                return Err(PortError::backend(NoCertificates));
            }
            builder = builder.tls_certs_merge(certificates);
        }
        let client = builder.build().map_err(PortError::backend)?;
        Ok(Self {
            client,
            public_only: false,
            max_answer: ANSWER_LIMIT,
        })
    }
}

impl ReqwestOutbound {
    /// The same client, whose [`DynOutboundHttp::send`] reads at most `bytes`
    /// of an answer and fails on a longer one.
    #[must_use]
    pub fn max_answer(mut self, bytes: usize) -> Self {
        self.max_answer = bytes;
        self
    }
}

/// A root bundle without a certificate in it.
#[derive(Debug)]
struct NoCertificates;

impl std::fmt::Display for NoCertificates {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("no PEM certificate in the CA bundle")
    }
}

impl std::error::Error for NoCertificates {}

impl ReqwestOutbound {
    /// Sends `request` and returns the answer once its head has arrived.
    async fn start(&self, request: HttpRequest) -> Result<reqwest::Response, PortError> {
        self.start_with_body(request, None).await
    }

    /// [`Self::start`] with `body` (a streamed one) in place of
    /// `request.body`.
    async fn start_with_body(
        &self,
        request: HttpRequest,
        body: Option<reqwest::Body>,
    ) -> Result<reqwest::Response, PortError> {
        let method = Method::from_bytes(request.method.as_bytes()).map_err(PortError::backend)?;
        if self.public_only {
            let url = reqwest::Url::parse(&request.url).map_err(PortError::backend)?;
            if literal_is_blocked(&url) {
                return Err(PortError::backend(BlockedAddress));
            }
        }
        let mut call = self.client.request(method, &request.url);
        for (name, value) in &request.headers {
            call = call.header(name.as_str(), value.as_str());
        }
        if let Some(body) = body {
            call = call.body(body);
        } else if let Some(body) = request.body {
            call = call.body(body);
        }
        call.send().await.map_err(transport)
    }
}

/// A transport error, its URL without query, fragment or password: a
/// redirect to a signed URL (GitHub's archive host, a presigned download)
/// carries its token there, and the error ends up in logs and messages.
fn transport(mut error: reqwest::Error) -> PortError {
    if let Some(url) = error.url_mut() {
        url.set_query(None);
        url.set_fragment(None);
        let _ = url.set_password(None);
    }
    PortError::backend(error)
}

fn response_headers(response: &reqwest::Response) -> Vec<(String, String)> {
    response
        .headers()
        .iter()
        .filter_map(|(name, value)| {
            value
                .to_str()
                .ok()
                .map(|value| (name.as_str().to_owned(), value.to_owned()))
        })
        .collect()
}

/// A `reqwest` body read chunk by chunk.
struct ReqwestBody(reqwest::Response);

impl HttpBodyStream for ReqwestBody {
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, PortError>> {
        Box::pin(async move {
            let chunk = self.0.chunk().await.map_err(transport)?;
            Ok(chunk.map(|bytes| bytes.to_vec()))
        })
    }
}

/// The most of an answer [`DynOutboundHttp::send_body_stream`] reads.
const UPLOAD_ANSWER_LIMIT: usize = 16 * 1024 * 1024;

/// An answer longer than the caller reads.
#[derive(Debug)]
struct AnswerTooLarge(usize);

impl std::fmt::Display for AnswerTooLarge {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "the answer is larger than {} bytes", self.0)
    }
}

impl StdError for AnswerTooLarge {}

/// The answer's body, stopping once it passes `limit` bytes.
async fn read_answer(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, PortError> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(PortError::backend(AnswerTooLarge(limit)));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport)? {
        if body.len() + chunk.len() > limit {
            return Err(PortError::backend(AnswerTooLarge(limit)));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// A request body read from an [`HttpBodyStream`] as the connection takes it:
/// one chunk at a time, so nothing holds the whole body.
fn streamed_body(body: Box<dyn HttpBodyStream>) -> reqwest::Body {
    let chunks = futures_util::stream::unfold(body, |mut body| async move {
        match body.next_chunk().await {
            Ok(Some(chunk)) => Some((Ok(bytes::Bytes::from(chunk)), body)),
            Ok(None) => None,
            Err(error) => Some((Err(std::io::Error::other(error.to_string())), body)),
        }
    });
    reqwest::Body::wrap_stream(chunks)
}

impl DynOutboundHttp for ReqwestOutbound {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(async move {
            let response = self.start(request).await?;
            let status = response.status().as_u16();
            let headers = response_headers(&response);
            let body = read_answer(response, self.max_answer).await?;
            Ok(HttpResponse {
                status,
                body,
                headers,
            })
        })
    }

    fn send_body_stream(
        &self,
        mut request: HttpRequest,
        body: Box<dyn HttpBodyStream>,
        length: Option<u64>,
    ) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(async move {
            if let Some(length) = length
                && !request
                    .headers
                    .iter()
                    .any(|(name, _)| name.eq_ignore_ascii_case("content-length"))
            {
                request
                    .headers
                    .push(("content-length".to_owned(), length.to_string()));
            }
            let response = self
                .start_with_body(request, Some(streamed_body(body)))
                .await?;
            let status = response.status().as_u16();
            let headers = response_headers(&response);
            // The answer to an upload is small; a peer that answers more is
            // not read to the end.
            let body = read_answer(response, UPLOAD_ANSWER_LIMIT).await?;
            Ok(HttpResponse {
                status,
                body,
                headers,
            })
        })
    }

    fn send_streaming(
        &self,
        request: HttpRequest,
    ) -> BoxFuture<'_, Result<HttpStreamResponse, PortError>> {
        Box::pin(async move {
            let response = self.start(request).await?;
            Ok(HttpStreamResponse {
                status: response.status().as_u16(),
                headers: response_headers(&response),
                body: Box::new(ReqwestBody(response)),
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_literals_are_blocked() {
        for blocked in [
            "https://10.0.0.12:8443/api/v4/user",
            "https://127.0.0.1/",
            "https://169.254.169.254/latest/meta-data",
            "https://[::1]/",
            "https://[fd00::1]:8443/",
        ] {
            let url = reqwest::Url::parse(blocked).expect("url");
            assert!(literal_is_blocked(&url), "{blocked}");
        }
        for open in [
            "https://gitlab.example.com/api/v4/user",
            "https://93.184.216.34/",
            "https://[2606:4700::1111]/",
        ] {
            let url = reqwest::Url::parse(open).expect("url");
            assert!(!literal_is_blocked(&url), "{open}");
        }
    }

    #[tokio::test]
    async fn a_streamed_answer_reads_the_whole_body() {
        let app = axum::Router::new().route(
            "/events",
            axum::routing::post(|| async {
                (
                    [("content-type", "text/event-stream")],
                    "data: one\n\ndata: two\n\n",
                )
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let address = listener.local_addr().expect("address");
        tokio::spawn(async move { axum::serve(listener, app).await });

        let http = ReqwestOutbound::with_timeouts(Duration::from_secs(5), Duration::from_secs(10))
            .expect("client");
        let mut streamed = http
            .send_streaming(HttpRequest::empty(
                "POST",
                format!("http://{address}/events"),
            ))
            .await
            .expect("answer");
        assert_eq!(streamed.status, 200);
        assert_eq!(streamed.header("content-type"), Some("text/event-stream"));
        let mut body = Vec::new();
        while let Some(chunk) = streamed.body.next_chunk().await.expect("chunk") {
            body.extend_from_slice(&chunk);
        }
        assert_eq!(body, b"data: one\n\ndata: two\n\n");
    }

    async fn serve(app: axum::Router) -> SocketAddr {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let address = listener.local_addr().expect("address");
        tokio::spawn(async move { axum::serve(listener, app).await });
        address
    }

    /// A request body whose second chunk exists only once the server has
    /// read the first.
    struct GatedBody {
        sent: u8,
        server_has_first: Arc<tokio::sync::Notify>,
    }

    impl HttpBodyStream for GatedBody {
        fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, PortError>> {
            Box::pin(async move {
                self.sent += 1;
                match self.sent {
                    1 => Ok(Some(vec![b'a'; 1024])),
                    2 => {
                        // A client that held the whole body before sending
                        // would wait here for ever.
                        self.server_has_first.notified().await;
                        Ok(Some(vec![b'b'; 2048]))
                    }
                    _ => Ok(None),
                }
            })
        }
    }

    #[tokio::test]
    async fn a_request_body_is_streamed_not_buffered() {
        use futures_util::StreamExt;

        let first_seen = Arc::new(tokio::sync::Notify::new());
        let server_signal = Arc::clone(&first_seen);
        let app = axum::Router::new().route(
            "/snapshot",
            axum::routing::put(
                move |headers: axum::http::HeaderMap, body: axum::body::Body| {
                    let signal = Arc::clone(&server_signal);
                    async move {
                        let mut stream = body.into_data_stream();
                        let mut total = 0usize;
                        let mut chunks = 0usize;
                        while let Some(chunk) = stream.next().await {
                            total += chunk.expect("chunk").len();
                            chunks += 1;
                            signal.notify_one();
                        }
                        let length = headers
                            .get("content-length")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("none")
                            .to_owned();
                        format!("{total} {length} {}", chunks >= 2)
                    }
                },
            ),
        );
        let address = serve(app).await;

        let http = ReqwestOutbound::with_timeouts(Duration::from_secs(5), Duration::from_secs(20))
            .expect("client");
        let body = Box::new(GatedBody {
            sent: 0,
            server_has_first: first_seen,
        });
        let answer = tokio::time::timeout(
            Duration::from_secs(10),
            http.send_body_stream(
                HttpRequest::empty("PUT", format!("http://{address}/snapshot")),
                body,
                Some(3072),
            ),
        )
        .await
        .expect("the body was held back instead of streamed")
        .expect("answer");
        assert_eq!(answer.status, 200);
        assert_eq!(answer.text(), "3072 3072 true");

        // Without a length it goes chunked, with no content-length.
        let body = Box::new(GatedBody {
            sent: 0,
            server_has_first: Arc::new(tokio::sync::Notify::new()),
        });
        body.server_has_first.notify_one();
        let answer = http
            .send_body_stream(
                HttpRequest::empty("PUT", format!("http://{address}/snapshot")),
                body,
                None,
            )
            .await
            .expect("answer");
        assert!(answer.text().starts_with("3072 none"), "{}", answer.text());
    }

    #[tokio::test]
    async fn a_broken_request_body_fails_the_call() {
        struct Broken;
        impl HttpBodyStream for Broken {
            fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, PortError>> {
                Box::pin(std::future::ready(Err(PortError::backend(NoCertificates))))
            }
        }
        let app = axum::Router::new().route(
            "/snapshot",
            axum::routing::put(|body: axum::body::Body| async move {
                let _ = axum::body::to_bytes(body, usize::MAX).await;
                "ok"
            }),
        );
        let address = serve(app).await;
        let http = ReqwestOutbound::with_timeouts(Duration::from_secs(5), Duration::from_secs(10))
            .expect("client");
        let result = http
            .send_body_stream(
                HttpRequest::empty("PUT", format!("http://{address}/snapshot")),
                Box::new(Broken),
                None,
            )
            .await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn a_response_body_is_streamed_not_buffered() {
        let first_read = Arc::new(tokio::sync::Notify::new());
        let server_gate = Arc::clone(&first_read);
        let app = axum::Router::new().route(
            "/archive",
            axum::routing::get(move || {
                let gate = Arc::clone(&server_gate);
                async move {
                    let chunks = futures_util::stream::unfold(0u8, move |step| {
                        let gate = Arc::clone(&gate);
                        async move {
                            match step {
                                0 => Some((
                                    Ok::<_, std::io::Error>(bytes::Bytes::from_static(b"first")),
                                    1,
                                )),
                                1 => {
                                    // A client that read the whole answer
                                    // before returning would wait here for ever.
                                    gate.notified().await;
                                    Some((Ok(bytes::Bytes::from_static(b"second")), 2))
                                }
                                _ => None,
                            }
                        }
                    });
                    axum::body::Body::from_stream(chunks)
                }
            }),
        );
        let address = serve(app).await;
        let http = ReqwestOutbound::with_timeouts(Duration::from_secs(5), Duration::from_secs(20))
            .expect("client");
        let mut streamed = tokio::time::timeout(
            Duration::from_secs(10),
            http.send_streaming(HttpRequest::empty(
                "GET",
                format!("http://{address}/archive"),
            )),
        )
        .await
        .expect("the answer was buffered whole")
        .expect("answer");
        let first = streamed.body.next_chunk().await.expect("chunk");
        assert_eq!(first, Some(b"first".to_vec()));
        first_read.notify_one();
        let second = streamed.body.next_chunk().await.expect("chunk");
        assert_eq!(second, Some(b"second".to_vec()));
        assert_eq!(streamed.body.next_chunk().await.expect("end"), None);
    }

    /// APNs only speaks HTTP/2, which a TLS client asks for in its hello
    /// (ALPN). The server here reads that hello and nothing more.
    #[tokio::test]
    async fn the_client_offers_http2() {
        use tokio::io::AsyncReadExt;

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let address = listener.local_addr().expect("address");
        let hello = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("accept");
            let mut acceptor = rustls::server::Acceptor::default();
            let mut buffer = [0u8; 4096];
            loop {
                let read = socket.read(&mut buffer).await.expect("read");
                assert!(read > 0, "the client closed before its hello");
                acceptor.read_tls(&mut &buffer[..read]).expect("buffer");
                match acceptor.accept() {
                    Ok(Some(accepted)) => {
                        let hello = accepted.client_hello();
                        let protocols = hello.alpn().into_iter().flatten();
                        return protocols.map(<[u8]>::to_vec).collect::<Vec<_>>();
                    }
                    Ok(None) => {}
                    Err((error, _)) => return vec![error.to_string().into_bytes()],
                }
            }
        });

        let http = ReqwestOutbound::new(Duration::from_secs(5)).expect("client");
        // The handshake never completes; only the hello matters.
        let _ = http
            .send(HttpRequest::empty(
                "POST",
                format!("https://{address}/3/device/00"),
            ))
            .await;
        let protocols = hello.await.expect("hello");
        assert!(
            protocols.iter().any(|protocol| protocol == b"h2"),
            "ALPN offered {protocols:?}"
        );
    }

    #[tokio::test]
    async fn an_answer_past_the_bound_is_not_read() {
        let app = axum::Router::new()
            .route("/whole", axum::routing::get(|| async { "abcdefgh" }))
            .route(
                "/chunked",
                axum::routing::get(|| async {
                    let chunks = ["abcd", "efgh"].map(Ok::<_, std::io::Error>);
                    axum::body::Body::from_stream(futures_util::stream::iter(chunks))
                }),
            );
        let address = serve(app).await;
        let http = ReqwestOutbound::new(Duration::from_secs(5))
            .expect("client")
            .max_answer(7);
        for path in ["whole", "chunked"] {
            let result = http
                .send(HttpRequest::empty(
                    "GET",
                    format!("http://{address}/{path}"),
                ))
                .await;
            assert!(result.is_err(), "{path}");
        }
        let head = http
            .send(HttpRequest::empty(
                "HEAD",
                format!("http://{address}/whole"),
            ))
            .await
            .expect("a head has no body");
        assert_eq!(head.status, 200);
        let answer = http
            .max_answer(8)
            .send(HttpRequest::empty(
                "GET",
                format!("http://{address}/chunked"),
            ))
            .await
            .expect("within the bound");
        assert_eq!(answer.text(), "abcdefgh");
    }

    #[tokio::test]
    async fn a_public_only_client_refuses_a_private_host() {
        let http = ReqwestOutbound::public_only(Duration::from_secs(5)).expect("client");
        for url in ["https://10.0.0.12:8443/api/v4/user", "http://localhost:9/"] {
            let result = http.send(HttpRequest::empty("GET", url)).await;
            assert!(result.is_err(), "{url}");
        }
    }
}
