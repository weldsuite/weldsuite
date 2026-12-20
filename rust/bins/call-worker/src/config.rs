//! Configuration from the environment.

use std::net::SocketAddr;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Config {
    pub(crate) listen: SocketAddr,
    pub(crate) secret: String,
    pub(crate) server_url: String,
    pub(crate) worker_id: String,
    /// Where the server reaches this replica directly (not through the
    /// Service): `CALL_WORKER_ADVERTISE_URL`, else `http://$POD_IP:port`, else
    /// `http://127.0.0.1:port` for local development.
    pub(crate) advertise_url: String,
}

impl Config {
    pub(crate) fn from_env() -> Result<Self, String> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    pub(crate) fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let present = |key: &str| {
            get(key)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };
        let port = match present("CALL_WORKER_PORT") {
            None => 8090,
            Some(raw) => raw
                .parse::<u16>()
                .map_err(|_| format!("CALL_WORKER_PORT is not a port: {raw}"))?,
        };
        let secret = present("CALL_WORKER_SECRET").ok_or("CALL_WORKER_SECRET is required")?;
        let server_url = present("CALL_SERVER_URL").ok_or("CALL_SERVER_URL is required")?;
        if !(server_url.starts_with("http://") || server_url.starts_with("https://")) {
            return Err("CALL_SERVER_URL must start with http:// or https://".into());
        }
        let worker_id = present("CALL_WORKER_ID")
            .or_else(|| present("HOSTNAME"))
            .or_else(|| present("COMPUTERNAME"))
            .unwrap_or_else(|| "call-worker".to_owned());
        let advertise_url = match present("CALL_WORKER_ADVERTISE_URL") {
            Some(url) => {
                if !(url.starts_with("http://") || url.starts_with("https://")) {
                    return Err(
                        "CALL_WORKER_ADVERTISE_URL must start with http:// or https://".into(),
                    );
                }
                url.trim_end_matches('/').to_owned()
            }
            None => match present("POD_IP") {
                Some(ip) if ip.contains(':') => format!("http://[{ip}]:{port}"),
                Some(ip) => format!("http://{ip}:{port}"),
                None => format!("http://127.0.0.1:{port}"),
            },
        };
        Ok(Self {
            listen: SocketAddr::from(([0, 0, 0, 0], port)),
            secret,
            server_url,
            worker_id,
            advertise_url,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn lookup(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |key| map.get(key).cloned()
    }

    #[test]
    fn defaults_and_required() {
        let c = Config::from_lookup(lookup(&[
            ("CALL_WORKER_SECRET", "s"),
            ("CALL_SERVER_URL", "http://weldsuite.svc"),
            ("HOSTNAME", "pod-1"),
        ]))
        .expect("config");
        assert_eq!(c.listen.port(), 8090);
        assert_eq!(c.worker_id, "pod-1");
        assert_eq!(c.advertise_url, "http://127.0.0.1:8090", "local default");
        assert!(Config::from_lookup(lookup(&[("CALL_SERVER_URL", "http://x")])).is_err());
        assert!(Config::from_lookup(lookup(&[("CALL_WORKER_SECRET", "s")])).is_err());
        assert!(
            Config::from_lookup(lookup(&[
                ("CALL_WORKER_SECRET", "s"),
                ("CALL_SERVER_URL", "ftp://x")
            ]))
            .is_err()
        );
    }

    #[test]
    fn advertise_url_comes_from_the_env_then_the_pod_ip() {
        let base = [
            ("CALL_WORKER_SECRET", "s"),
            ("CALL_SERVER_URL", "https://x"),
        ];
        let with = |extra: &[(&str, &str)]| {
            let all: Vec<(&str, &str)> = base.iter().chain(extra.iter()).copied().collect();
            Config::from_lookup(lookup(&all))
        };
        assert_eq!(
            with(&[("POD_IP", "10.0.3.4"), ("CALL_WORKER_PORT", "9000")])
                .expect("ok")
                .advertise_url,
            "http://10.0.3.4:9000"
        );
        assert_eq!(
            with(&[("POD_IP", "fd00::4")]).expect("ok").advertise_url,
            "http://[fd00::4]:8090"
        );
        let explicit = with(&[
            ("POD_IP", "10.0.3.4"),
            (
                "CALL_WORKER_ADVERTISE_URL",
                "http://worker-0.calls.svc:8090/",
            ),
        ])
        .expect("ok");
        assert_eq!(explicit.advertise_url, "http://worker-0.calls.svc:8090");
        assert!(with(&[("CALL_WORKER_ADVERTISE_URL", "worker:8090")]).is_err());
    }

    #[test]
    fn port_and_id_override() {
        let c = Config::from_lookup(lookup(&[
            ("CALL_WORKER_SECRET", "s"),
            ("CALL_SERVER_URL", "https://x"),
            ("CALL_WORKER_PORT", "9000"),
            ("CALL_WORKER_ID", "w1"),
            ("HOSTNAME", "ignored"),
        ]))
        .expect("config");
        assert_eq!((c.listen.port(), c.worker_id.as_str()), (9000, "w1"));
        assert!(
            Config::from_lookup(lookup(&[
                ("CALL_WORKER_SECRET", "s"),
                ("CALL_SERVER_URL", "https://x"),
                ("CALL_WORKER_PORT", "nope"),
            ]))
            .is_err()
        );
    }
}
