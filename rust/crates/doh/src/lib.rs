//! DNS over HTTPS in RFC 8484's wire format, for the backend's DNS checks:
//! WeldMail's recipient and domain checks, WeldHost's lookups, WeldReach's,
//! SSO domain verification and the custom-domain checks.
//!
//! Those checks were written against the JSON API that Cloudflare's and
//! Google's resolvers offer: a GET of `<resolver>?name=…&type=…`, answered
//! with `{ "Status", "Answer": [{ "name", "type", "TTL", "data" }] }`. The
//! resolver the install asks, DNS4EU, takes only RFC 8484's wire format. So a
//! check still says what it asks as such a URL; [`wire_url`] turns it into
//! the RFC 8484 GET, and [`read_answer`] reads the answer back into the JSON
//! API's shape, with `data` in presentation format.

use std::fmt::Write as _;
use std::net::{Ipv4Addr, Ipv6Addr};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde_json::{Map, Value, json};

/// DNS4EU's unfiltered resolver, of the European Union's DNS4EU initiative,
/// run in the EU. The backend asks it unless the operator names another, so
/// the names it looks up (mail recipients' domains among them) stay in the
/// EU (ADR OPS-026).
pub const DEFAULT_RESOLVER: &str = "https://unfiltered.joindns4.eu/dns-query";

/// The media type of an RFC 8484 answer: the `accept` header of the GET.
pub const ACCEPT: &str = "application/dns-message";

const CLASS_IN: u16 = 1;
/// How many compression pointers one name may follow.
const MAX_POINTERS: usize = 64;

/// The type code of a record type's name (`MX`) or number (`15`).
pub fn type_code(kind: &str) -> Option<u16> {
    let code = match kind.to_ascii_uppercase().as_str() {
        "A" => 1,
        "NS" => 2,
        "CNAME" => 5,
        "SOA" => 6,
        "PTR" => 12,
        "MX" => 15,
        "TXT" => 16,
        "AAAA" => 28,
        "SRV" => 33,
        "CAA" => 257,
        other => return other.parse().ok(),
    };
    Some(code)
}

/// The RFC 8484 GET for the question a JSON API URL asks
/// (`<resolver>?name=…&type=…`; the type defaults to A): the same resolver,
/// with the query in `dns`.
pub fn wire_url(json_url: &str) -> Result<String, String> {
    let (resolver, query) = json_url
        .split_once('?')
        .ok_or_else(|| format!("no question in {json_url}"))?;
    let mut name = None;
    let mut kind = None;
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        match key.as_ref() {
            "name" => name = Some(value.into_owned()),
            "type" => kind = Some(value.into_owned()),
            _ => {}
        }
    }
    let name = name.ok_or_else(|| format!("no name in {json_url}"))?;
    let kind = kind.unwrap_or_else(|| "A".to_owned());
    let code = type_code(&kind).ok_or_else(|| format!("unknown DNS type {kind}"))?;
    let message = query_message(&name, code)?;
    Ok(format!(
        "{resolver}?dns={}",
        URL_SAFE_NO_PAD.encode(message)
    ))
}

/// The name and type an RFC 8484 GET's `dns` parameter asks, for resolvers
/// that tests stand up.
pub fn read_question(wire_url: &str) -> Option<(String, u16)> {
    let (_, query) = wire_url.split_once('?')?;
    let encoded = url::form_urlencoded::parse(query.as_bytes())
        .find(|(key, _)| key == "dns")
        .map(|(_, value)| value.into_owned())?;
    let message = URL_SAFE_NO_PAD.decode(encoded).ok()?;
    let (name, end) = read_name(&message, 12).ok()?;
    let kind = u16::from_be_bytes([*message.get(end)?, *message.get(end + 1)?]);
    Some((owner(&name), kind))
}

/// A recursive query, ID 0 as RFC 8484 recommends so caches can share it.
fn query_message(name: &str, kind: u16) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(18 + name.len());
    out.extend_from_slice(&0u16.to_be_bytes()); // ID
    out.extend_from_slice(&0x0100u16.to_be_bytes()); // RD
    out.extend_from_slice(&1u16.to_be_bytes()); // QDCOUNT
    out.extend_from_slice(&[0; 6]); // ANCOUNT, NSCOUNT, ARCOUNT
    let trimmed = name.strip_suffix('.').unwrap_or(name);
    if !trimmed.is_empty() {
        for label in trimmed.split('.') {
            let length = u8::try_from(label.len())
                .ok()
                .filter(|length| (1..=63).contains(length))
                .ok_or_else(|| format!("{name} is not a valid DNS name"))?;
            out.push(length);
            out.extend_from_slice(label.as_bytes());
        }
    }
    out.push(0);
    if out.len() - 12 > 255 {
        return Err(format!("{name} is longer than a DNS name may be"));
    }
    out.extend_from_slice(&kind.to_be_bytes());
    out.extend_from_slice(&CLASS_IN.to_be_bytes());
    Ok(out)
}

/// A resolver's answer in the JSON API's shape: `Status` (the response
/// code), `TC` and, when there are answers, `Answer` with each one's `name`
/// (without the trailing dot), `type`, `TTL` and `data` in presentation
/// format (host names with the trailing dot, TXT strings quoted), as
/// Cloudflare's JSON API answers. A JSON body, as test resolvers answer, is
/// read as it is.
pub fn read_answer(body: &[u8]) -> Result<Value, String> {
    if body.trim_ascii_start().first() == Some(&b'{') {
        return serde_json::from_slice(body).map_err(|error| error.to_string());
    }
    let header = body.get(..12).ok_or("the DNS answer is too short")?;
    let flags = u16::from_be_bytes([header[2], header[3]]);
    if flags & 0x8000 == 0 {
        return Err("the resolver answered a query, not a response".to_owned());
    }
    let count = |at: usize| usize::from(u16::from_be_bytes([header[at], header[at + 1]]));
    let mut pos = 12;
    for _ in 0..count(4) {
        pos = read_name(body, pos)?.1 + 4;
    }
    let mut answers = Vec::new();
    for _ in 0..count(6) {
        let (name, at) = read_name(body, pos)?;
        let fixed = body.get(at..at + 10).ok_or("the DNS answer ends early")?;
        let kind = u16::from_be_bytes([fixed[0], fixed[1]]);
        let class = u16::from_be_bytes([fixed[2], fixed[3]]);
        let ttl = u32::from_be_bytes([fixed[4], fixed[5], fixed[6], fixed[7]]);
        let length = usize::from(u16::from_be_bytes([fixed[8], fixed[9]]));
        let start = at + 10;
        pos = start + length;
        if body.len() < pos {
            return Err("the DNS answer ends early".to_owned());
        }
        if class != CLASS_IN {
            continue;
        }
        answers.push(json!({
            "name": owner(&name),
            "type": kind,
            "TTL": ttl,
            "data": presentation(body, start, length, kind)?,
        }));
    }
    let mut out = Map::new();
    out.insert("Status".to_owned(), json!(flags & 0x000F));
    out.insert("TC".to_owned(), json!(flags & 0x0200 != 0));
    if !answers.is_empty() {
        out.insert("Answer".to_owned(), Value::Array(answers));
    }
    Ok(Value::Object(out))
}

/// An owner name as the JSON API gives it: no trailing dot, the root as `.`.
fn owner(name: &str) -> String {
    name.strip_suffix('.')
        .filter(|name| !name.is_empty())
        .unwrap_or(name)
        .to_owned()
}

/// The record's data in presentation format (RFC 1035 §5.1), or RFC 3597's
/// `\# <length> <hex>` for a type not read here.
fn presentation(message: &[u8], start: usize, length: usize, kind: u16) -> Result<String, String> {
    let rdata = &message[start..start + length];
    let short = || format!("a type {kind} record is too short");
    let u16_at = |at: usize| {
        rdata
            .get(at..at + 2)
            .map(|b| u16::from_be_bytes([b[0], b[1]]))
            .ok_or_else(short)
    };
    let name_at = |offset: usize| read_name(message, start + offset).map(|(name, _)| name);
    Ok(match kind {
        1 if length == 4 => Ipv4Addr::new(rdata[0], rdata[1], rdata[2], rdata[3]).to_string(),
        28 if length == 16 => {
            let mut octets = [0u8; 16];
            octets.copy_from_slice(rdata);
            Ipv6Addr::from(octets).to_string()
        }
        2 | 5 | 12 => name_at(0)?,
        15 => format!("{} {}", u16_at(0)?, name_at(2)?),
        16 => {
            let mut strings = Vec::new();
            let mut pos = 0;
            while pos < length {
                let size = usize::from(rdata[pos]);
                let text = rdata.get(pos + 1..pos + 1 + size).ok_or_else(short)?;
                strings.push(quoted(text));
                pos += 1 + size;
            }
            strings.join(" ")
        }
        33 => format!(
            "{} {} {} {}",
            u16_at(0)?,
            u16_at(2)?,
            u16_at(4)?,
            name_at(6)?
        ),
        257 => {
            let flags = *rdata.first().ok_or_else(short)?;
            let tag_length = usize::from(*rdata.get(1).ok_or_else(short)?);
            let tag = rdata.get(2..2 + tag_length).ok_or_else(short)?;
            let value = &rdata[2 + tag_length..];
            format!("{flags} {} {}", String::from_utf8_lossy(tag), quoted(value))
        }
        6 => {
            let (mname, at) = read_name(message, start)?;
            let (rname, at) = read_name(message, at)?;
            let numbers = message.get(at..at + 20).ok_or_else(short)?;
            let number = |i: usize| {
                u32::from_be_bytes([
                    numbers[i * 4],
                    numbers[i * 4 + 1],
                    numbers[i * 4 + 2],
                    numbers[i * 4 + 3],
                ])
            };
            format!(
                "{mname} {rname} {} {} {} {} {}",
                number(0),
                number(1),
                number(2),
                number(3),
                number(4)
            )
        }
        _ => {
            let mut out = format!("\\# {length}");
            if length > 0 {
                out.push(' ');
                for byte in rdata {
                    let _ = write!(out, "{byte:02x}");
                }
            }
            out
        }
    })
}

/// A character-string quoted, `"` and `\` escaped and bytes outside
/// printable ASCII as `\DDD`.
fn quoted(text: &[u8]) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for &byte in text {
        match byte {
            b'"' | b'\\' => {
                out.push('\\');
                out.push(char::from(byte));
            }
            0x20..=0x7E => out.push(char::from(byte)),
            _ => {
                let _ = write!(out, "\\{byte:03}");
            }
        }
    }
    out.push('"');
    out
}

/// The name at `start`, with the trailing dot, and where the bytes after it
/// begin (compression pointers followed, at most [`MAX_POINTERS`]).
fn read_name(message: &[u8], start: usize) -> Result<(String, usize), String> {
    let mut name = String::new();
    let mut pos = start;
    let mut end = None;
    let mut pointers = 0;
    loop {
        let length = *message.get(pos).ok_or("a DNS name runs past the answer")?;
        match length {
            0 => {
                if name.is_empty() {
                    name.push('.');
                }
                return Ok((name, end.unwrap_or(pos + 1)));
            }
            0xC0..=0xFF => {
                let low = *message
                    .get(pos + 1)
                    .ok_or("a DNS name runs past the answer")?;
                pointers += 1;
                if pointers > MAX_POINTERS {
                    return Err("a DNS name loops".to_owned());
                }
                end.get_or_insert(pos + 2);
                pos = usize::from(u16::from_be_bytes([length & 0x3F, low]));
            }
            1..=63 => {
                let label = message
                    .get(pos + 1..pos + 1 + usize::from(length))
                    .ok_or("a DNS name runs past the answer")?;
                for &byte in label {
                    match byte {
                        b'.' | b'\\' => {
                            name.push('\\');
                            name.push(char::from(byte));
                        }
                        0x21..=0x7E => name.push(char::from(byte)),
                        _ => {
                            let _ = write!(name, "\\{byte:03}");
                        }
                    }
                }
                name.push('.');
                if name.len() > 1024 {
                    return Err("a DNS name is too long".to_owned());
                }
                pos += 1 + usize::from(length);
            }
            _ => return Err("a DNS name has an unknown label type".to_owned()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(text: &str) -> Vec<u8> {
        (0..text.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&text[i..i + 2], 16).expect("hex"))
            .collect()
    }

    /// A response to `name`/`kind` with `answers` (type, TTL, rdata), each
    /// owned by the question's name through a pointer.
    fn response(rcode: u16, name: &str, kind: u16, answers: &[(u16, u32, Vec<u8>)]) -> Vec<u8> {
        let mut out = query_message(name, kind).expect("a query");
        out[2..4].copy_from_slice(&(0x8180 | rcode).to_be_bytes());
        out[6..8].copy_from_slice(&u16::try_from(answers.len()).expect("few").to_be_bytes());
        for (kind, ttl, rdata) in answers {
            out.extend_from_slice(&[0xC0, 12]);
            out.extend_from_slice(&kind.to_be_bytes());
            out.extend_from_slice(&CLASS_IN.to_be_bytes());
            out.extend_from_slice(&ttl.to_be_bytes());
            out.extend_from_slice(&u16::try_from(rdata.len()).expect("short").to_be_bytes());
            out.extend_from_slice(rdata);
        }
        out
    }

    fn wire_name(name: &str) -> Vec<u8> {
        let mut out = Vec::new();
        for label in name.trim_end_matches('.').split('.') {
            out.push(u8::try_from(label.len()).expect("short"));
            out.extend_from_slice(label.as_bytes());
        }
        out.push(0);
        out
    }

    #[test]
    fn a_json_api_url_becomes_the_rfc_8484_get() {
        assert_eq!(
            wire_url("https://resolver.test/dns-query?name=example.com&type=MX").as_deref(),
            Ok("https://resolver.test/dns-query?dns=AAABAAABAAAAAAAAB2V4YW1wbGUDY29tAAAPAAE"),
        );
        let url = wire_url("https://resolver.test/dns-query?name=_dmarc.Acme.test.&type=TXT")
            .expect("a wire URL");
        assert_eq!(
            read_question(&url),
            Some(("_dmarc.Acme.test".to_owned(), 16))
        );
        let url = wire_url("https://r.test/q?name=caf%C3%A9.test").expect("a wire URL");
        assert_eq!(
            read_question(&url),
            Some(("caf\\195\\169.test".to_owned(), 1))
        );
    }

    #[test]
    fn a_question_that_cannot_be_asked_is_an_error() {
        assert!(wire_url("https://r.test/dns-query").is_err());
        assert!(wire_url("https://r.test/dns-query?type=MX").is_err());
        assert!(wire_url("https://r.test/dns-query?name=a..b&type=A").is_err());
        assert!(wire_url("https://r.test/dns-query?name=a.test&type=BOGUS").is_err());
        let long = format!("{}.test", "a".repeat(64));
        assert!(wire_url(&format!("https://r.test/q?name={long}")).is_err());
    }

    #[test]
    fn reads_dns4eus_answer_for_a_null_mx() {
        // DNS4EU's answer to example.com MX, 2026-12-15.
        let body = hex(
            "000081800001000100000000076578616d706c6503636f6d00000f0001c00c000f00010000012c0003000000",
        );
        assert_eq!(
            read_answer(&body),
            Ok(json!({
                "Status": 0,
                "TC": false,
                "Answer": [{ "name": "example.com", "type": 15, "TTL": 300, "data": "0 ." }],
            })),
        );
    }

    #[test]
    fn reads_a_cname_chain_and_addresses() {
        let mut v6 = [0u8; 16];
        v6[0] = 0x20;
        v6[1] = 0x01;
        v6[2] = 0x0d;
        v6[3] = 0xb8;
        v6[15] = 1;
        let body = response(
            0,
            "www.acme.test",
            1,
            &[
                (5, 60, wire_name("edge.weldsuite.test")),
                (1, 60, vec![203, 0, 113, 7]),
                (28, 60, v6.to_vec()),
            ],
        );
        let answer = read_answer(&body).expect("an answer");
        let data: Vec<&str> = answer["Answer"]
            .as_array()
            .expect("answers")
            .iter()
            .map(|a| a["data"].as_str().expect("data"))
            .collect();
        assert_eq!(data, ["edge.weldsuite.test.", "203.0.113.7", "2001:db8::1"]);
        assert_eq!(answer["Answer"][0]["name"], "www.acme.test");
        assert_eq!(answer["Answer"][0]["type"], 5);
    }

    #[test]
    fn reads_txt_strings_quoted_as_the_json_api_does() {
        let mut rdata = vec![9];
        rdata.extend_from_slice(b"v=spf1 -a");
        rdata.push(8);
        rdata.extend_from_slice(b"ll \"x\" \\");
        let body = response(0, "acme.test", 16, &[(16, 300, rdata), (16, 300, vec![0])]);
        let answer = read_answer(&body).expect("an answer");
        assert_eq!(answer["Answer"][0]["data"], r#""v=spf1 -a" "ll \"x\" \\""#);
        assert_eq!(answer["Answer"][1]["data"], r#""""#);
    }

    #[test]
    fn reads_mx_srv_caa_and_unknown_types() {
        let mut mx = vec![0, 10];
        mx.extend(wire_name("mx.acme.test"));
        let mut srv = vec![0, 5, 0, 10, 0x13, 0xC4];
        srv.extend(wire_name("sip.acme.test"));
        let mut caa = vec![0, 5];
        caa.extend_from_slice(b"issueletsencrypt.org");
        let body = response(
            0,
            "acme.test",
            255,
            &[
                (15, 1, mx),
                (33, 1, srv),
                (257, 1, caa),
                (99, 1, vec![0xAB, 0x01]),
            ],
        );
        let answer = read_answer(&body).expect("an answer");
        let data: Vec<&str> = answer["Answer"]
            .as_array()
            .expect("answers")
            .iter()
            .map(|a| a["data"].as_str().expect("data"))
            .collect();
        assert_eq!(
            data,
            [
                "10 mx.acme.test.",
                "5 10 5060 sip.acme.test.",
                "0 issue \"letsencrypt.org\"",
                "\\# 2 ab01",
            ],
        );
    }

    #[test]
    fn an_nxdomain_has_its_status_and_no_answer() {
        let body = response(3, "gone.test", 15, &[]);
        assert_eq!(read_answer(&body), Ok(json!({ "Status": 3, "TC": false })));
    }

    #[test]
    fn a_json_answer_is_read_as_it_is() {
        let body = br#" {"Status":0,"Answer":[{"data":"10 mx.test."}]}"#;
        assert_eq!(
            read_answer(body),
            Ok(json!({ "Status": 0, "Answer": [{ "data": "10 mx.test." }] })),
        );
    }

    #[test]
    fn a_broken_answer_is_an_error() {
        assert!(read_answer(b"").is_err());
        assert!(read_answer(&[0; 12]).is_err(), "a query, not a response");
        let mut body = response(0, "acme.test", 1, &[(1, 60, vec![1, 2, 3, 4])]);
        body.truncate(body.len() - 2);
        assert!(read_answer(&body).is_err(), "rdata cut short");
        // An answer whose owner name points at itself.
        let mut looping = response(0, "acme.test", 1, &[]);
        looping[6..8].copy_from_slice(&1u16.to_be_bytes());
        let at = u8::try_from(looping.len()).expect("short");
        looping.extend_from_slice(&[0xC0, at, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0]);
        assert_eq!(read_answer(&looping), Err("a DNS name loops".to_owned()));
    }
}
