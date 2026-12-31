//! The little XML reading a received e-invoice needs: elements by their local
//! name, attributes and text. Senders choose their own prefixes, so those are
//! dropped; a DOCTYPE is refused, so no entity is ever expanded.

/// Deeper than any invoice nests; a document past it is refused.
const MAX_DEPTH: usize = 64;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Node {
    pub name: String,
    pub attributes: Vec<(String, String)>,
    pub children: Vec<Node>,
    pub text: String,
}

fn local(name: &str) -> String {
    name.rsplit_once(':').map_or(name, |(_, l)| l).to_owned()
}

fn unescape(text: &str) -> Option<String> {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let end = rest[at..].find(';')? + at;
        let entity = &rest[at + 1..end];
        let c = match entity {
            "amp" => '&',
            "lt" => '<',
            "gt" => '>',
            "quot" => '"',
            "apos" => '\'',
            _ => {
                let number = entity.strip_prefix('#')?;
                let code = match number.strip_prefix(['x', 'X']) {
                    Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                    None => number.parse().ok()?,
                };
                char::from_u32(code)?
            }
        };
        out.push(c);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

/// The end of the tag that starts at the front of `rest` (its `>`): a `>`
/// inside a quoted attribute doesn't close it.
fn tag_end(rest: &str) -> Option<usize> {
    let mut quote: Option<u8> = None;
    for (index, byte) in rest.bytes().enumerate() {
        match quote {
            Some(open) => {
                if byte == open {
                    quote = None;
                }
            }
            None if matches!(byte, b'"' | b'\'') => quote = Some(byte),
            None if byte == b'>' => return Some(index),
            None => {}
        }
    }
    None
}

fn attributes(mut rest: &str) -> Option<Vec<(String, String)>> {
    let mut out = Vec::new();
    loop {
        rest = rest.trim_start();
        if rest.is_empty() {
            return Some(out);
        }
        let (name, after) = rest.split_once('=')?;
        let after = after.trim_start();
        let quote = after.chars().next().filter(|c| matches!(c, '"' | '\''))?;
        let value_end = after[1..].find(quote)? + 1;
        out.push((local(name.trim()), unescape(&after[1..value_end])?));
        rest = &after[value_end + 1..];
    }
}

/// The root element. `None` when it isn't well-formed XML.
pub(super) fn parse(xml: &str) -> Option<Node> {
    let mut rest = xml.trim_start_matches('\u{feff}');
    let mut stack: Vec<Node> = vec![Node::default()];
    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix("<![CDATA[") {
            let end = after.find("]]>")?;
            stack.last_mut()?.text.push_str(&after[..end]);
            rest = &after[end + 3..];
        } else if let Some(after) = rest.strip_prefix("<!--") {
            rest = &after[after.find("-->")? + 3..];
        } else if let Some(after) = rest.strip_prefix("<?") {
            rest = &after[after.find("?>")? + 2..];
        } else if rest.starts_with("<!") {
            return None;
        } else if let Some(after) = rest.strip_prefix("</") {
            let end = after.find('>')?;
            if stack.len() < 2 || stack.last()?.name != local(after[..end].trim()) {
                return None;
            }
            let node = stack.pop()?;
            stack.last_mut()?.children.push(node);
            rest = &after[end + 1..];
        } else if let Some(after) = rest.strip_prefix('<') {
            let end = tag_end(after)?;
            let inner = &after[..end];
            let (inner, empty) = match inner.strip_suffix('/') {
                Some(inner) => (inner, true),
                None => (inner, false),
            };
            let name_end = inner.find(char::is_whitespace).unwrap_or(inner.len());
            if name_end == 0 || stack.len() > MAX_DEPTH {
                return None;
            }
            let node = Node {
                name: local(&inner[..name_end]),
                attributes: attributes(&inner[name_end..])?,
                ..Node::default()
            };
            if empty {
                stack.last_mut()?.children.push(node);
            } else {
                stack.push(node);
            }
            rest = &after[end + 1..];
        } else {
            let end = rest.find('<').unwrap_or(rest.len());
            stack.last_mut()?.text.push_str(&unescape(&rest[..end])?);
            rest = &rest[end..];
        }
    }
    let mut document = stack.pop().filter(|_| stack.is_empty())?;
    (document.children.len() == 1 && document.text.trim().is_empty())
        .then(|| document.children.remove(0))
}

impl Node {
    pub(super) fn child(&self, name: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.name == name)
    }

    pub(super) fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Node> {
        self.children.iter().filter(move |c| c.name == name)
    }

    /// The element down `path` (`a/b/c`), the first of each.
    pub(super) fn at(&self, path: &str) -> Option<&Node> {
        path.split('/')
            .try_fold(self, |node, name| node.child(name))
    }

    pub(super) fn attribute(&self, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }

    /// Its text without the spaces around it, `None` when empty.
    pub(super) fn value(&self) -> Option<&str> {
        Some(self.text.trim()).filter(|t| !t.is_empty())
    }

    /// The text down `path`.
    pub(super) fn text_at(&self, path: &str) -> Option<String> {
        self.at(path)?.value().map(str::to_owned)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn reads_elements_attributes_and_text() {
        let root = parse(
            "\u{feff}<?xml version=\"1.0\"?><!-- x --><a:Root xmlns:a='u'><b t=\"1 &gt; 0\">A &amp; B&#x21;</b><c/><b><![CDATA[<raw>]]></b></a:Root>\n",
        )
        .unwrap();
        assert_eq!(root.name, "Root");
        assert_eq!(root.text_at("b").as_deref(), Some("A & B!"));
        assert_eq!(root.child("b").unwrap().attribute("t"), Some("1 > 0"));
        assert_eq!(root.all("b").nth(1).unwrap().value(), Some("<raw>"));
        assert!(root.child("c").is_some());
    }

    #[test]
    fn refuses_what_is_not_well_formed() {
        for wrong in [
            "",
            "text",
            "<a>",
            "<a></b>",
            "<a/><b/>",
            "<a>&nope;</a>",
            "<a>& </a>",
            "<!DOCTYPE a [<!ENTITY x \"y\">]><a>&x;</a>",
            "<a b=c/>",
        ] {
            assert!(parse(wrong).is_none(), "{wrong}");
        }
        assert!(parse(&"<a>".repeat(10_000)).is_none());
    }
}
