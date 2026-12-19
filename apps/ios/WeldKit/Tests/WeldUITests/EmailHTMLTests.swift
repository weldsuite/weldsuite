import WeldUI
import XCTest

/// Received email HTML: what the sanitizer strips, what may load in the
/// frame, and when a message gets the dark canvas.
final class EmailHTMLTests: XCTestCase {
    func testScriptsHandlersAndScriptLinksAreStripped() {
        let dirty = #"<p onclick="x()">Hi</p><script>alert(1)</script><a href=" javascript:alert(1)">x</a><iframe src="https://e"></iframe><form><input></form>"#
        let clean = EmailHTML.sanitize(dirty)
        XCTAssertFalse(clean.lowercased().contains("<script"))
        XCTAssertFalse(clean.contains("onclick"))
        XCTAssertFalse(clean.contains("iframe"))
        XCTAssertFalse(clean.contains("<form"))
        XCTAssertTrue(clean.contains("href=\"#"))
        XCTAssertTrue(EmailHTML.document("<p>x</p>").contains("Content-Security-Policy"))
    }

    func testAWholeDocumentKeepsItsStylesAndBody() {
        let html = ##"<html><head><style>p{}</style><title>t</title></head><body bgcolor="#eee" style="margin:0"><p>Body</p></body></html>"##
        XCTAssertEqual(EmailHTML.unwrap(html), ##"<style>p{}</style><div bgcolor="#eee" style="margin:0"><p>Body</p></div>"##)
        XCTAssertEqual(EmailHTML.unwrap("<p>plain</p>"), "<p>plain</p>")
        XCTAssertEqual(EmailHTML.trimTrailingEmpty("<p>Hi</p><div><br></div><br>&nbsp; "), "<p>Hi</p>")
    }

    /// A reply quoting the earlier email's whole document keeps its own text:
    /// the quoted `<body>` is not the reply's.
    func testAReplyQuotingAWholeDocumentKeepsItsOwnText() {
        let reply = ##"<div>Try it again now.</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On 17 Dec, Patrick wrote:<br></div><blockquote class="gmail_quote"><html><head><style>.sig{color:gray}</style><title>t</title></head><body style="word-wrap:break-word"><div>Hey Daniel,</div></body></html></blockquote></div>"##
        XCTAssertEqual(
            EmailHTML.unwrap(reply),
            ##"<div>Try it again now.</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On 17 Dec, Patrick wrote:<br></div><blockquote class="gmail_quote"><style>.sig{color:gray}</style><div>Hey Daniel,</div></blockquote></div>"##
        )
        let document = ##"<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><p>Reply</p><blockquote><html><body bgcolor="#000"><p>Original</p></body></html></blockquote><p>After</p></body></html>"##
        XCTAssertEqual(EmailHTML.unwrap(document), "<p>Reply</p><blockquote><p>Original</p></blockquote><p>After</p>")
        XCTAssertEqual(EmailHTML.unwrap("<html><head><style>p{}</style></head><p>No body</p></html>"), "<style>p{}</style><p>No body</p>")
    }

    func testLinksNeverLoadInTheFrame() {
        XCTAssertTrue(EmailHTML.isInlineDocumentLoad("https://email.local/", loaded: true))
        XCTAssertTrue(EmailHTML.isInlineDocumentLoad("https://email.local/#top", loaded: true))
        XCTAssertFalse(EmailHTML.isInlineDocumentLoad("https://email.local@evil.com/", loaded: true))
        XCTAssertTrue(EmailHTML.isInlineDocumentLoad("about:blank", loaded: true))
        XCTAssertTrue(EmailHTML.isInlineDocumentLoad("data:text/html,x", loaded: false))
        XCTAssertFalse(EmailHTML.isInlineDocumentLoad("data:text/html,x", loaded: true))
        XCTAssertEqual(EmailHTML.linkAction("HTTPS://example.com"), .browser)
        XCTAssertEqual(EmailHTML.linkAction("mailto:a@b.com"), .system)
        XCTAssertEqual(EmailHTML.linkAction("intent://x"), .block)
    }

    func testAPlainMailGetsTheDarkCanvasInDarkModeAndADesignedOneKeepsItsWhite() {
        let plain = #"<div dir="ltr">Hoi Mila,<br><span style="color:#000">Groet</span></div>"#
        XCTAssertTrue(EmailHTML.darkCanvas(plain, dark: true))
        XCTAssertFalse(EmailHTML.darkCanvas(plain, dark: false))
        // White and transparent backgrounds paint nothing a dark screen can't replace.
        XCTAssertFalse(EmailHTML.hasOwnBackground(#"<p style="background: #FFF !important">x</p><td bgcolor="white">"#))
        XCTAssertTrue(EmailHTML.hasOwnBackground(##"<table bgcolor="#f4f4f4"><tr><td>x</td></tr></table>"##))
        XCTAssertTrue(EmailHTML.hasOwnBackground("<style>body{background-color:#0b1d3a}</style><p>x</p>"))
        XCTAssertTrue(EmailHTML.hasOwnBackground(#"<div style="background-image:url(https://e/x.png)">x</div>"#))
        XCTAssertTrue(EmailHTML.hasOwnBackground(#"<td background="https://e/x.png">x</td>"#))

        let dark = EmailHTML.document(plain, darkCanvas: true)
        XCTAssertTrue(dark.contains(#"data-weld-dark="1""#))
        XCTAssertTrue(dark.contains("color-scheme:dark only"))
        XCTAssertFalse(EmailHTML.document(plain).contains("data-weld-dark"))
    }
}
