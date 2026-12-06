//! The starter templates a workspace begins from. Names and descriptions are
//! English; the platform translates them by `key`. The placeholder image and
//! button links are meant to be replaced in the editor.

use crate::document::{
    Align, Block, BlockKind, ButtonProps, Column, ColumnsProps, DividerProps, Document,
    FooterProps, HeadingProps, ImageProps, SpacerProps, TextProps,
};

/// A starter document with its identity.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Starter {
    pub key: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub document: Document,
}

fn heading(id: &str, text: &str, level: u8, align: Align) -> Block {
    Block::new(
        id,
        BlockKind::Heading(HeadingProps {
            text: text.to_owned(),
            level,
            align,
            color: None,
        }),
    )
}

fn text(id: &str, html: &str, align: Align) -> Block {
    Block::new(
        id,
        BlockKind::Text(TextProps {
            html: html.to_owned(),
            align,
        }),
    )
}

fn button(id: &str, label: &str) -> Block {
    Block::new(
        id,
        BlockKind::Button(ButtonProps {
            label: label.to_owned(),
            href: "https://example.com".to_owned(),
            ..ButtonProps::default()
        }),
    )
}

fn footer(id: &str) -> Block {
    Block::new(
        id,
        BlockKind::Footer(FooterProps {
            text: None,
            align: Align::Center,
        }),
    )
}

fn simple_newsletter() -> Document {
    Document {
        blocks: vec![
            heading("heading", "Your newsletter title", 1, Align::Left),
            text(
                "intro",
                "<p>Hi {{ contact.first_name | default(\"there\") }},</p><p>Start with a short hello and the one thing you want readers to take away from this issue.</p>",
                Align::Left,
            ),
            Block::new("divider-1", BlockKind::Divider(DividerProps::default())),
            heading("heading-news", "What's new", 2, Align::Left),
            Block::new(
                "columns",
                BlockKind::Columns(ColumnsProps {
                    columns: vec![
                        Column {
                            blocks: vec![
                                heading("col-1-title", "First story", 3, Align::Left),
                                text(
                                    "col-1-text",
                                    "<p>Two or three sentences about the first story.</p>",
                                    Align::Left,
                                ),
                            ],
                        },
                        Column {
                            blocks: vec![
                                heading("col-2-title", "Second story", 3, Align::Left),
                                text(
                                    "col-2-text",
                                    "<p>Two or three sentences about the second story.</p>",
                                    Align::Left,
                                ),
                            ],
                        },
                    ],
                }),
            ),
            Block::new("spacer", BlockKind::Spacer(SpacerProps { height: 16 })),
            button("button", "Read more"),
            text(
                "sign-off",
                "<p>Thanks for reading,<br>{{ workspace.name }}</p>",
                Align::Left,
            ),
            footer("footer"),
        ],
        ..Document::default()
    }
}

fn announcement() -> Document {
    Document {
        blocks: vec![
            Block::new(
                "image",
                BlockKind::Image(ImageProps {
                    src: "https://placehold.co/1200x600/e5e7eb/6b7280?text=Your+image".to_owned(),
                    alt: "Announcement banner".to_owned(),
                    width: None,
                    align: Align::Center,
                    href: None,
                }),
            ),
            heading("heading", "Big news", 1, Align::Center),
            text(
                "body",
                "<p>Hi {{ contact.first_name | default(\"there\") }}, we have something to share. Explain it in a few sentences and say why it matters to the reader.</p>",
                Align::Center,
            ),
            button("button", "See the details"),
            Block::new("spacer", BlockKind::Spacer(SpacerProps { height: 16 })),
            text(
                "note",
                "<p>Questions? Just reply to this email.</p>",
                Align::Center,
            ),
            footer("footer"),
        ],
        ..Document::default()
    }
}

fn plain_letter() -> Document {
    Document {
        settings: crate::document::Settings {
            background_color: "#ffffff".to_owned(),
            ..crate::document::Settings::default()
        },
        blocks: vec![
            text(
                "letter",
                "<p>Hi {{ contact.first_name | default(\"there\") }},</p><p>Write your message here, the way you would write to one person. Keep it short and say what you would like them to do.</p><p>Kind regards,<br>{{ workspace.name }}</p>",
                Align::Left,
            ),
            footer("footer"),
        ],
        ..Document::default()
    }
}

/// The starter templates, in the order they are offered.
#[must_use]
pub fn starters() -> Vec<Starter> {
    vec![
        Starter {
            key: "simple-newsletter",
            name: "Simple newsletter",
            description: "A title, an introduction and two stories side by side.",
            document: simple_newsletter(),
        },
        Starter {
            key: "announcement",
            name: "Announcement",
            description: "A banner image, a headline and one button.",
            document: announcement(),
        },
        Starter {
            key: "plain-letter",
            name: "Plain letter",
            description: "Just text, like a personal email.",
            document: plain_letter(),
        },
    ]
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;
    use crate::document::validate;
    use crate::merge::validate_template;
    use crate::render::{RenderInput, render};

    #[test]
    fn there_are_three_distinct_starters() {
        let all = starters();
        assert_eq!(all.len(), 3);
        let mut keys: Vec<_> = all.iter().map(|s| s.key).collect();
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), 3);
    }

    #[test]
    fn starters_validate_render_and_have_valid_merge_tags() {
        for starter in starters() {
            validate(&starter.document).unwrap_or_else(|e| panic!("{}: {e:?}", starter.key));
            let mut input = RenderInput::new(&starter.document);
            input.footer.postal_address = "Main street 1".to_owned();
            let rendered = render(&input).unwrap_or_else(|e| panic!("{}: {e}", starter.key));
            assert!(rendered.html.contains("{{ links.unsubscribe }}"));
            validate_template(&rendered.html).unwrap_or_else(|e| panic!("{}: {e:?}", starter.key));
            validate_template(&rendered.text).unwrap_or_else(|e| panic!("{}: {e:?}", starter.key));
        }
    }

    #[test]
    fn starters_survive_a_json_round_trip() {
        for starter in starters() {
            let json = serde_json::to_value(&starter.document).unwrap();
            let back: Document = serde_json::from_value(json).unwrap();
            assert_eq!(back, starter.document);
        }
    }
}
