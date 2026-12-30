//! The phones a test pushes to: Apple's gateway, which takes everything and
//! keeps it for the test to read.

use std::sync::{Arc, Mutex, PoisonError};

use aws_lc_rs::rand::SystemRandom;
use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::Value;
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

/// A push as Apple got it.
#[derive(Debug, Clone, PartialEq)]
pub struct Pushed {
    /// The device token it went to.
    pub token: String,
    /// `apns-push-type`.
    pub push_type: String,
    pub payload: Value,
}

/// Records every push and answers 200.
#[derive(Default)]
pub struct Phones(Mutex<Vec<Pushed>>);

impl Phones {
    #[must_use]
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// The client that pushes to these phones.
    #[must_use]
    pub fn http(self: &Arc<Self>) -> OutboundHttp {
        OutboundHttp(Arc::clone(self) as Arc<dyn DynOutboundHttp>)
    }

    /// The pushes since the last call.
    pub fn take(&self) -> Vec<Pushed> {
        std::mem::take(&mut *self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

impl DynOutboundHttp for Phones {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let push_type = request
            .headers
            .iter()
            .find(|(name, _)| name == "apns-push-type")
            .map(|(_, value)| value.clone())
            .unwrap_or_default();
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(Pushed {
                token: request
                    .url
                    .rsplit('/')
                    .next()
                    .unwrap_or_default()
                    .to_owned(),
                push_type,
                payload: request
                    .body
                    .as_deref()
                    .and_then(|body| serde_json::from_slice(body).ok())
                    .unwrap_or_default(),
            });
        Box::pin(std::future::ready(Ok(HttpResponse::new(
            200,
            b"{}".to_vec(),
        ))))
    }
}

/// A fresh key as `APNS_PRIVATE_KEY` holds one: P-256, PKCS#8, PEM.
#[must_use]
pub fn apns_private_key() -> String {
    let key = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new())
        .expect("a P-256 key");
    format!(
        "-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n",
        STANDARD.encode(key.as_ref())
    )
}
