import Foundation

/// Received email HTML as the message screen shows it, in a web view, as the
/// Expo app (`utils/email-html.ts`) and the Android app (`EmailHtml.kt`) do.
///
/// Email bodies are written by strangers. The hard guarantees come from the
/// web view (the page's own JavaScript is off, no cookies or storage are
/// kept, links never load in the frame; see `EmailWebView.swift`) and from
/// the Content-Security-Policy put around the body here: no `script-src`;
/// images, fonts and media over https only (tracking pixels sized 1×1 are
/// hidden). `sanitize` strips the obvious dangerous nodes as a second layer,
/// not the only one.
///
/// In light mode the message sits on a white canvas with dark text. In dark
/// mode a plain message (no backgrounds of its own, as most mail between
/// people) sits on the screen's dark background with light text, and
/// `darkText` lightens the dark colours it set. A designed message (its own
/// background colours or images, as newsletters) keeps its white canvas:
/// turning it dark would break its layout. Apple Mail does the same.
public enum EmailHTML {
    private static let csp =
        "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; media-src https: data:;"

    /// Where the inline document is loaded; links resolve against it and are never followed in the frame.
    public static let baseURL = URL(string: "https://email.local/")

    private static func replace(_ text: String, _ pattern: String, _ template: String, dotAll: Bool = false) -> String {
        var options: NSRegularExpression.Options = [.caseInsensitive]
        if dotAll { options.insert(.dotMatchesLineSeparators) }
        guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else { return text }
        return regex.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
    }

    private static func firstMatch(_ text: String, _ pattern: String, dotAll: Bool = false) -> [String]? {
        var options: NSRegularExpression.Options = [.caseInsensitive]
        if dotAll { options.insert(.dotMatchesLineSeparators) }
        guard let regex = try? NSRegularExpression(pattern: pattern, options: options),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
        else { return nil }
        return (0..<match.numberOfRanges).map { index in
            Range(match.range(at: index), in: text).map { String(text[$0]) } ?? ""
        }
    }

    /// Strips script, frames, forms, event handlers and `javascript:` links.
    public static func sanitize(_ html: String) -> String {
        if html.isEmpty { return "" }
        var out = html
        out = replace(out, #"<script\b[^>]*>.*?</script\s*>"#, "", dotAll: true)
        out = replace(out, #"<iframe\b[^>]*>.*?</iframe\s*>"#, "", dotAll: true)
        out = replace(out, #"<noscript\b[^>]*>.*?</noscript\s*>"#, "", dotAll: true)
        out = replace(out, #"<svg\b[^>]*>.*?</svg\s*>"#, "", dotAll: true)
        out = replace(out, #"</?(?:object|embed|frame|frameset|base|form|input|button|meta|link|applet)\b[^>]*>"#, "")
        out = replace(out, #"\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)"#, "")
        out = replace(out, #"((?:href|src|xlink:href|action|formaction)\s*=(?:\s*["'])?)\s*(?:javascript|vbscript)\s*:"#, "$1#")
        out = replace(out, #"((?:href|src|xlink:href)\s*=(?:\s*["'])?)\s*data\s*:\s*text/html"#, "$1#")
        return out
    }

    /// Empty blocks, `<br>`s and spaces at the end: they only add height under the text.
    public static func trimTrailingEmpty(_ html: String) -> String {
        var out = html
        while true {
            let next = stripTrailingUnit(out)
            if next == out { return out }
            out = next
        }
    }

    private static func stripTrailingUnit(_ html: String) -> String {
        var trimmed = html
        while let last = trimmed.last, last.isWhitespace { trimmed.removeLast() }
        if trimmed.count != html.count { return trimmed }
        let tail = html.suffix(6).lowercased()
        if tail == "&nbsp;" || tail == "&#160;" { return String(html.dropLast(6)) }
        let noBreak = replace(html, #"<br\s*/?>$"#, "")
        return replace(noBreak, #"<(p|div|span|o:p)\b[^>]*>(?:\s|&nbsp;|&#160;|<br\s*/?>)*</\1\s*>$"#, "")
    }

    /// A whole HTML document: its `<style>` blocks and body (with the body's
    /// bgcolor and style) kept.
    ///
    /// Only the document's own `<body>` counts: the one nothing but the
    /// doctype, `<html>` and `<head>` comes before. A reply often quotes the
    /// earlier email's whole document (`<html>…<body>…</body></html>` inside
    /// the platform's `<blockquote class="gmail_quote">`); its `<body>` is
    /// part of the reply's text, and taking it for the reply's own would show
    /// the quoted email instead of the reply. The quoted documents' own
    /// `<html>`, `<head>` and `<body>` tags are taken out (their styles kept),
    /// as a browser's parser drops them.
    public static func unwrap(_ html: String) -> String {
        if html.isEmpty { return "" }
        guard let regex = try? NSRegularExpression(pattern: #"<body\b([^>]*)>"#, options: [.caseInsensitive]),
              let match = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let bodyTag = Range(match.range, in: html),
              let attributesRange = Range(match.range(at: 1), in: html)
        else { return flattenDocuments(html) }
        let prologue = String(html[..<bodyTag.lowerBound])
        if !isPrologue(prologue) { return flattenDocuments(html) }
        let styles = styleBlocks(prologue)
        let content = flattenDocuments(String(html[bodyTag.upperBound...]))
        let attributes = String(html[attributesRange])
        let style = firstMatch(attributes, #"\sstyle\s*=\s*("[^"]*"|'[^']*')"#)?[1]
        let background = firstMatch(attributes, #"\sbgcolor\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#)?[1]
        if style == nil && background == nil { return styles + content }
        var open = "<div"
        if let background { open += " bgcolor=\(background)" }
        if let style { open += " style=\(style)" }
        open += ">"
        return "\(styles)\(open)\(content)</div>"
    }

    /// Whether the text before a `<body>` is only a document's start: the
    /// doctype, comments, `<html>` and the head, so the `<body>` is the
    /// document's own and not one inside a quote.
    private static func isPrologue(_ text: String) -> Bool {
        var rest = text
        rest = replace(rest, #"<!--.*?-->"#, "", dotAll: true)
        rest = replace(rest, #"<head\b[^>]*>.*?</head\s*>"#, "", dotAll: true)
        rest = replace(rest, #"<(style|title)\b[^>]*>.*?</\1\s*>"#, "", dotAll: true)
        rest = replace(rest, #"<(?:!doctype|\?xml)[^>]*>"#, "")
        rest = replace(rest, #"</?(?:html|head|meta|link|base)\b[^>]*>"#, "")
        return rest.allSatisfy { $0.isWhitespace || $0 == "\u{FEFF}" }
    }

    /// The `<style>` blocks of some markup, in order.
    private static func styleBlocks(_ text: String) -> String {
        guard let regex = try? NSRegularExpression(pattern: #"<style\b[^>]*>.*?</style\s*>"#, options: [.caseInsensitive, .dotMatchesLineSeparators]) else { return "" }
        return regex.matches(in: text, range: NSRange(text.startIndex..., in: text))
            .compactMap { Range($0.range, in: text).map { String(text[$0]) } }
            .joined()
    }

    /// Markup without document tags: a head keeps only its `<style>` blocks,
    /// and the doctype and `<html>` and `<body>` tags go, their content stays.
    private static func flattenDocuments(_ text: String) -> String {
        var out = ""
        var next = text.startIndex
        if let regex = try? NSRegularExpression(pattern: #"<head\b[^>]*>(.*?)</head\s*>"#, options: [.caseInsensitive, .dotMatchesLineSeparators]) {
            for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                guard let whole = Range(match.range, in: text), let inner = Range(match.range(at: 1), in: text) else { continue }
                out += text[next..<whole.lowerBound]
                out += styleBlocks(String(text[inner]))
                next = whole.upperBound
            }
        }
        out += text[next...]
        out = replace(out, #"<!doctype[^>]*>"#, "")
        return replace(out, #"</?(?:html|head|body)\b[^>]*>"#, "")
    }

    /// Background values that paint nothing a dark screen can't stand in for.
    private static let blankBackgrounds: Set<String> = [
        "transparent", "none", "inherit", "initial", "unset", "white", "#fff", "#ffffff",
        "rgb(255,255,255)", "rgba(255,255,255,1)", "rgba(0,0,0,0)",
    ]

    /// Whether the mail paints its own backgrounds: a colour other than
    /// white, or an image. That makes it a designed layout, which keeps its
    /// white canvas in dark mode.
    public static func hasOwnBackground(_ html: String) -> Bool {
        if html.range(of: #"background-image\s*:\s*(?!none\b)"#, options: [.regularExpression, .caseInsensitive]) != nil { return true }
        if html.range(of: #"\sbackground\s*=\s*["']?[^\s"'>]"#, options: [.regularExpression, .caseInsensitive]) != nil { return true }
        let values = captures(html, #"background(?:-color)?\s*:\s*([^;"'}<>]+)"#)
            + captures(html, #"\sbgcolor\s*=\s*["']?([^"'\s>]+)"#)
        return values.contains { value in
            let plain = value.lowercased().replacingOccurrences(of: "!important", with: "").filter { !$0.isWhitespace }
            return !blankBackgrounds.contains(plain)
        }
    }

    /// Whether the message gets the dark canvas: dark mode, and a mail with no backgrounds of its own.
    public static func darkCanvas(_ html: String, dark: Bool) -> Bool {
        dark && !hasOwnBackground(html)
    }

    private static func captures(_ text: String, _ pattern: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return [] }
        return regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap {
            Range($0.range(at: 1), in: text).map { String(text[$0]) }
        }
    }

    /// Fixed-width email layouts reflow on a phone; quotes can be hidden.
    /// On the dark canvas the page is transparent, so the screen shows through.
    public static func css(fontSize: Int, lineHeight: Double, hideQuotes: Bool, darkCanvas: Bool = false) -> String {
        let quotes = hideQuotes ? ".gmail_quote,.yahoo_quoted{display:none;}blockquote{display:none;}" : ""
        return (darkCanvas ? "html{color-scheme:dark only;supported-color-schemes:dark;}" : "html{color-scheme:light only;supported-color-schemes:light;}")
            + "html,body{width:100% !important;max-width:100% !important;overflow-x:auto !important;"
            + "margin:0;padding:0;-webkit-text-size-adjust:100%;text-size-adjust:100%;"
            + "background:\(darkCanvas ? "transparent" : "#ffffff") !important;}"
            + "body{font-family:system-ui,-apple-system,sans-serif;font-size:\(fontSize)px;line-height:\(lineHeight);"
            + "color:\(darkCanvas ? "#ffffff" : "#1a1a1a");word-wrap:break-word;overflow-wrap:anywhere;}"
            + "table,td,th,div,center,section,article{max-width:100% !important;min-width:0 !important;}"
            + "table{border-collapse:collapse;}"
            + "td,th{word-wrap:break-word !important;overflow-wrap:anywhere !important;}"
            + "img,video{max-width:100% !important;height:auto !important;}"
            + "pre,code{white-space:pre-wrap !important;word-wrap:break-word !important;}"
            + "a{color:\(darkCanvas ? "#709FF5" : "#3B82F6");}"
            + "img[width=\"1\"],img[height=\"1\"]{display:none !important;}"
            + quotes
    }

    /// The sanitized, CSP-protected document the web view loads. On the dark
    /// canvas `<html>` is marked `data-weld-dark` for `darkText`.
    public static func document(_ html: String, fontSize: Int = 15, lineHeight: Double = 1.6, hideQuotes: Bool = false, darkCanvas: Bool = false) -> String {
        let body = trimTrailingEmpty(sanitize(unwrap(html)))
        let scheme = darkCanvas ? "dark" : "light"
        return "<!DOCTYPE html><html\(darkCanvas ? " data-weld-dark=\"1\"" : "")><head>"
            + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no\">"
            + "<meta name=\"color-scheme\" content=\"\(scheme) only\">"
            + "<meta name=\"supported-color-schemes\" content=\"\(scheme)\">"
            + "<meta http-equiv=\"Content-Security-Policy\" content=\"\(csp)\">"
            + "<style>\(css(fontSize: fontSize, lineHeight: lineHeight, hideQuotes: hideQuotes, darkCanvas: darkCanvas))</style>"
            + "</head><body>\(body)</body></html>"
    }

    /// Whether a navigation is the inline document loading (or jumping to an
    /// anchor in it) rather than a link in the mail. The whole URL must match:
    /// `https://email.local@evil.com/` is another host. The bootstrap schemes
    /// pass only until the document has loaded.
    public static func isInlineDocumentLoad(_ url: String, loaded: Bool) -> Bool {
        if url.isEmpty || url == "about:blank" { return true }
        if url.range(of: "^(about|data|applewebdata|file):", options: [.regularExpression, .caseInsensitive]) != nil { return !loaded }
        return url.range(of: "^https://email\\.local/?(#.*)?$", options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// What a tapped link does: open in the browser, hand to the mail app or dialler, or nothing.
    public enum LinkAction: Equatable {
        case browser, system, block
    }

    public static func linkAction(_ url: String) -> LinkAction {
        if url.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil { return .browser }
        if url.range(of: "^(mailto|tel):", options: [.regularExpression, .caseInsensitive]) != nil { return .system }
        return .block
    }

    /// Reports the body's height to the app (the `weldMailHeight` handler in
    /// the app's own script world), so the web view sizes to it.
    public static let heightProbe = """
    (function(){
      function fit(){
        try{
          var max=document.documentElement.clientWidth||window.innerWidth||0;
          if(!(max>=120)||!document.body) return;
          var nodes=document.body.querySelectorAll('table,td,th,div,center,img,section,article');
          for(var i=0;i<nodes.length;i++){
            var el=nodes[i];
            if(el.hasAttribute('width')){var w=el.getAttribute('width');if(w&&w.indexOf('%')===-1&&parseInt(w,10)>max)el.setAttribute('width','100%');}
            if(el.style){
              if(el.style.width&&/px/i.test(el.style.width)&&parseFloat(el.style.width)>max)el.style.setProperty('width','100%','important');
              if(el.style.minWidth&&/px/i.test(el.style.minWidth)&&parseFloat(el.style.minWidth)>max)el.style.setProperty('min-width','0px','important');
            }
          }
        }catch(_){}
      }
      function report(){
        try{
          fit();
          var b=document.body;var h=b?Math.max(b.scrollHeight,b.offsetHeight):0;
          if(h>0){window.webkit.messageHandlers.weldMailHeight.postMessage(String(Math.ceil(h)));}
        }catch(_){}
      }
      report();
      window.addEventListener('load',report);
      window.addEventListener('resize',report);
      var imgs=document.images||[];
      for(var i=0;i<imgs.length;i++){var im=imgs[i];if(im&&!im.complete){im.addEventListener('load',report);im.addEventListener('error',report);}}
      try{if(window.ResizeObserver&&document.body){new ResizeObserver(report).observe(document.body);}}catch(_){}
      setTimeout(report,300);setTimeout(report,1000);
    })();
    """

    /// On the dark canvas (`data-weld-dark`), the colours the mail set itself:
    /// dark text gets light at the same hue (black turns near white, a dark
    /// blue light blue), and white backgrounds turn transparent. It runs in
    /// the app's own script world, like `heightProbe`, and does nothing on
    /// the white canvas. Android's `EmailHtml.DARK_TEXT` is the same script.
    public static let darkText = """
    (function(){
      try{
        var root=document.documentElement;
        if(!root||root.getAttribute('data-weld-dark')!=='1'||!document.body) return;
        function rgb(c){var m=/rgba?\\(([^)]+)\\)/.exec(c||'');if(!m)return null;var p=m[1].split(',');return [parseFloat(p[0]),parseFloat(p[1]),parseFloat(p[2]),p.length>3?parseFloat(p[3]):1];}
        function hsl(c){var r=c[0]/255,g=c[1]/255,b=c[2]/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2,h=0,s=0;
          if(mx!==mn){var d=mx-mn;s=l>0.5?d/(2-mx-mn):d/(mx+mn);h=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;h*=60;}
          return [h,s,l];}
        var nodes=[document.body].concat(Array.prototype.slice.call(document.body.getElementsByTagName('*')));
        for(var i=0;i<nodes.length;i++){
          var el=nodes[i],cs=window.getComputedStyle(el);
          var bg=rgb(cs.backgroundColor);
          if(bg&&bg[3]>0&&hsl(bg)[2]>0.85) el.style.setProperty('background-color','transparent','important');
          var fg=rgb(cs.color);
          if(fg){var c=hsl(fg);if(c[2]<0.55){var l=Math.min(Math.max(1-c[2],0.7),0.96);
            el.style.setProperty('color','hsl('+Math.round(c[0])+','+Math.round(c[1]*100)+'%,'+Math.round(l*100)+'%)','important');}}
        }
      }catch(_){}
    })();
    """
}
