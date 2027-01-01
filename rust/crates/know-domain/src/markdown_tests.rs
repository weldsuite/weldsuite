use super::*;

const PAGE: &str = "\
## Retention

Keep **every `event` for** 90 days, see [the ADR](/weldknow/page/kpag_1) and snake_case.

- One
  - Under one

    More about it
- [ ] To do
- [x] Done

3. Three
4. Four

| Table | Days |
| --- | ---: |
| `a\\|b` | 90<br>or **more** |

> Mind the *cost*
>
> - of storage

```sql
select '|' from t
```

---

#### Smaller";

fn kinds(blocks: &[Value]) -> Vec<&str> {
    blocks.iter().map(kind).collect()
}

#[test]
fn a_page_reads_as_the_editors_blocks() {
    let blocks = parse(PAGE);
    assert_eq!(
        kinds(&blocks),
        [
            "heading",
            "paragraph",
            "bulletListItem",
            "checkListItem",
            "checkListItem",
            "numberedListItem",
            "numberedListItem",
            "table",
            "quote",
            "codeBlock",
            "divider",
            "heading",
        ]
    );
    assert_eq!(blocks[1]["content"][1]["styles"], json!({ "bold": true }));
    assert_eq!(blocks[1]["content"][2]["styles"], json!({ "code": true }));
    assert_eq!(blocks[2]["children"][0]["children"][0]["type"], "paragraph");
    assert_eq!(blocks[4]["props"]["checked"], true);
    assert_eq!(blocks[5]["props"]["start"], 3);
    let cells = &blocks[7]["content"]["rows"][1]["cells"];
    assert_eq!(cells[0]["content"][0]["text"], "a|b");
    assert_eq!(cells[1]["content"][0]["text"], "90\nor ");
    assert_eq!(cells[1]["props"]["textAlignment"], "right");
    assert_eq!(blocks[9]["props"]["language"], "sql");
}

#[test]
fn a_page_survives_both_ways() {
    let blocks = Value::Array(parse(PAGE));
    let text = render(&blocks);
    assert_eq!(Value::Array(parse(&text)), blocks, "{text}");
    for line in [
        "| `a\\|b` | 90<br>or **more** |",
        "3. Three\n4. Four",
        "- [x] Done",
        "snake_case.",
    ] {
        assert!(text.contains(line), "{line} in {text}");
    }
}

#[test]
fn text_that_looks_like_markdown_stays_text() {
    for text in [
        "# not a heading",
        "1. not a list",
        "- nor this",
        "a * b * c and *stars*",
        "_under_ and <b>html</b> &amp;",
        "back`tick and \\* slash",
        "[a](b)",
        "~~no~~ about ~5",
    ] {
        let page = json!([{ "type": "paragraph", "props": {}, "children": [],
            "content": [{ "type": "text", "text": text, "styles": {} }] }]);
        let markdown = render(&page);
        assert_eq!(Value::Array(parse(&markdown)), page, "{markdown}");
    }
}

#[test]
fn marks_close_before_a_space() {
    let page = json!([{ "type": "paragraph", "content": [
        { "type": "text", "text": "Mind ", "styles": { "bold": true } },
        { "type": "text", "text": "this", "styles": { "bold": true, "italic": true } },
        { "type": "text", "text": " now", "styles": {} },
    ] }]);
    assert_eq!(render(&page), "**Mind *this*** now");
}

#[test]
fn code_in_a_link_keeps_the_link() {
    let blocks = parse("See [`adr/X.md`](../adr/X.md).");
    assert_eq!(blocks[0]["content"][1]["href"], "../adr/X.md");
    assert_eq!(blocks[0]["content"][1]["content"][0]["text"], "adr/X.md");
}

#[test]
fn an_edit_leaves_the_rest_of_the_page_alone() {
    let live = json!({ "type": "live", "props": { "type": "crmList", "source": "{}" } });
    let mut blocks = parse(PAGE);
    blocks.insert(2, live.clone());
    let before = blocks.clone();
    edit(&mut blocks, "| 90<br>or **more** |", "| 30 |").expect("the cell is there once");
    assert_eq!(
        blocks[8]["content"]["rows"][1]["cells"][1]["content"][0]["text"],
        "30"
    );
    assert_eq!(blocks[2], live);
    assert_eq!(blocks[..8], before[..8]);
    assert_eq!(blocks[9..], before[9..]);

    // A new item, and a passage over several blocks.
    edit(&mut blocks, "4. Four", "4. Four\n5. Five").expect("once");
    assert_eq!(blocks[8]["props"], json!({}));
    edit(&mut blocks, "---\n\n#### Smaller", "The end.").expect("once");
    assert_eq!(blocks.last().map(kind), Some("paragraph"));
}

#[test]
fn an_edit_that_is_not_clear_changes_nothing() {
    let mut blocks = parse("One day.\n\nOne week.");
    blocks.push(json!({ "type": "live", "props": { "type": "crmList" } }));
    let before = blocks.clone();
    assert_eq!(
        edit(&mut blocks, "One", "Two"),
        Err(EditError::Ambiguous(2))
    );
    assert_eq!(edit(&mut blocks, "Three", "Two"), Err(EditError::NotFound));
    assert_eq!(edit(&mut blocks, " ", "Two"), Err(EditError::NotFound));
    assert_eq!(
        edit(&mut blocks, "live block: crmList", "x"),
        Err(EditError::Fixed("live".into()))
    );
    assert_eq!(blocks, before);
}

#[test]
fn a_section_runs_to_the_next_heading_of_its_level() {
    let page = Value::Array(parse(
        "# A\n\none\n\n## B `x`\n\ntwo\n\n### C\n\nthree\n\n## D\n\nfour",
    ));
    let text = |title| section(&page, title).map(|blocks| render(&blocks));
    assert_eq!(
        text("b x").as_deref(),
        Some("## B `x`\n\ntwo\n\n### C\n\nthree")
    );
    assert_eq!(text("## D").as_deref(), Some("## D\n\nfour"));
    assert_eq!(text("E"), None);
    assert_eq!(headings(&page), ["# A", "## B `x`", "### C", "## D"]);
}
