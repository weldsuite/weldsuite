package com.weldsuite.weldmail

/**
 * Received email HTML as the message screen shows it, in a WebView, as the
 * Expo app (`utils/email-html.ts`) and the web's isolated reader do.
 *
 * Email bodies are written by strangers. The hard guarantees come from the
 * WebView (no file access, links never load in the frame, see
 * `ui/EmailWebView.kt`) and from the Content-Security-Policy put around the
 * body here: no `script-src`, so the mail's own scripts never run;
 * images, fonts and media load over https only (remote images load, as in the
 * Expo app; tracking pixels sized 1×1 are hidden). [sanitize] strips the
 * obvious dangerous nodes as a second layer, not the only one.
 *
 * In light mode the message sits on a white canvas with dark text. In dark
 * mode a plain message (no backgrounds of its own, as most mail between
 * people) sits on the screen's dark background with light text, and
 * [DARK_TEXT] lightens the dark colours it set. A designed message (its own
 * background colours or images, as newsletters) keeps its white canvas:
 * turning it dark would break its layout. Apple Mail does the same.
 */
object EmailHtml {
    private const val CSP =
        "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; media-src https: data:;"

    /** Where the inline document is loaded; links resolve against it and are never followed in the frame. */
    const val BASE_URL = "https://email.local/"

    const val CANVAS_BACKGROUND = "#ffffff"
    const val CANVAS_TEXT = "#1a1a1a"
    const val DARK_CANVAS_TEXT = "#ffffff"

    /** Background values that paint nothing a dark screen can't stand in for. */
    private val BLANK_BACKGROUNDS = setOf(
        "transparent", "none", "inherit", "initial", "unset", "white", "#fff", "#ffffff",
        "rgb(255,255,255)", "rgba(255,255,255,1)", "rgba(0,0,0,0)",
    )
    private val BACKGROUND_IMAGE = Regex("background-image\\s*:\\s*(?!none\\b)", RegexOption.IGNORE_CASE)
    private val BACKGROUND_ATTRIBUTE = Regex("\\sbackground\\s*=\\s*[\"']?[^\\s\"'>]", RegexOption.IGNORE_CASE)
    private val BACKGROUND_VALUE = Regex("background(?:-color)?\\s*:\\s*([^;\"'}<>]+)", RegexOption.IGNORE_CASE)
    private val BGCOLOR_VALUE = Regex("\\sbgcolor\\s*=\\s*[\"']?([^\"'\\s>]+)", RegexOption.IGNORE_CASE)

    /**
     * Whether the mail paints its own backgrounds: a colour other than white,
     * or an image. That makes it a designed layout, which keeps its white
     * canvas in dark mode.
     */
    fun hasOwnBackground(html: String): Boolean {
        if (BACKGROUND_IMAGE.containsMatchIn(html) || BACKGROUND_ATTRIBUTE.containsMatchIn(html)) return true
        val values = BACKGROUND_VALUE.findAll(html).map { it.groupValues[1] } + BGCOLOR_VALUE.findAll(html).map { it.groupValues[1] }
        return values.any { value ->
            value.lowercase().replace("!important", "").filterNot { it.isWhitespace() } !in BLANK_BACKGROUNDS
        }
    }

    /** Whether the message gets the dark canvas: dark mode, and a mail with no backgrounds of its own. */
    fun darkCanvas(html: String, dark: Boolean): Boolean = dark && !hasOwnBackground(html)

    private val INLINE_DOCUMENT = Regex("^https://email\\.local/?(#.*)?$", RegexOption.IGNORE_CASE)
    private val BOOTSTRAP = Regex("^(about|data|applewebdata|file):", RegexOption.IGNORE_CASE)

    /** Strips script, frames, forms, event handlers and `javascript:` links. */
    fun sanitize(html: String): String {
        if (html.isEmpty()) return ""
        val ci = setOf(RegexOption.IGNORE_CASE)
        val block = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)
        return html
            .replace(Regex("<script\\b[^>]*>.*?</script\\s*>", block), "")
            .replace(Regex("<iframe\\b[^>]*>.*?</iframe\\s*>", block), "")
            .replace(Regex("<noscript\\b[^>]*>.*?</noscript\\s*>", block), "")
            .replace(Regex("<svg\\b[^>]*>.*?</svg\\s*>", block), "")
            .replace(Regex("</?(?:object|embed|frame|frameset|base|form|input|button|meta|link|applet)\\b[^>]*>", ci), "")
            .replace(Regex("\\son[a-z]+\\s*=\\s*(?:\"[^\"]*\"|'[^']*'|[^\\s>]+)", ci), "")
            .replace(Regex("((?:href|src|xlink:href|action|formaction)\\s*=(?:\\s*[\"'])?)\\s*(?:javascript|vbscript)\\s*:", ci), "$1#")
            .replace(Regex("((?:href|src|xlink:href)\\s*=(?:\\s*[\"'])?)\\s*data\\s*:\\s*text/html", ci), "$1#")
    }

    private val TRAILING_BR = Regex("<br\\s*/?>$", RegexOption.IGNORE_CASE)
    private val TRAILING_EMPTY_BLOCK =
        Regex("<(p|div|span|o:p)\\b[^>]*>(?:\\s|&nbsp;|&#160;|<br\\s*/?>)*</\\1\\s*>$", RegexOption.IGNORE_CASE)

    /** Empty blocks, `<br>`s and spaces at the end: they only add height under the text. */
    fun trimTrailingEmpty(html: String): String {
        var out = html
        while (true) {
            val next = stripTrailingUnit(out)
            if (next == out) return out
            out = next
        }
    }

    private fun stripTrailingUnit(html: String): String {
        val trimmed = html.trimEnd()
        if (trimmed.length != html.length) return trimmed
        val tail = html.takeLast(6).lowercase()
        if (tail == "&nbsp;" || tail == "&#160;") return html.dropLast(6)
        return html.replace(TRAILING_BR, "").replace(TRAILING_EMPTY_BLOCK, "")
    }

    private val ACROSS_LINES = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)
    private val BODY_TAG = Regex("<body\\b([^>]*)>", RegexOption.IGNORE_CASE)
    private val HEAD_BLOCK = Regex("<head\\b[^>]*>(.*?)</head\\s*>", ACROSS_LINES)
    private val STYLE_BLOCK = Regex("<style\\b[^>]*>.*?</style\\s*>", ACROSS_LINES)
    private val COMMENT = Regex("<!--.*?-->", ACROSS_LINES)
    private val STYLE_OR_TITLE = Regex("<(style|title)\\b[^>]*>.*?</\\1\\s*>", ACROSS_LINES)
    private val DOCTYPE_OR_XML = Regex("<(?:!doctype|\\?xml)[^>]*>", RegexOption.IGNORE_CASE)
    private val PROLOGUE_TAG = Regex("</?(?:html|head|meta|link|base)\\b[^>]*>", RegexOption.IGNORE_CASE)
    private val DOCTYPE = Regex("<!doctype[^>]*>", RegexOption.IGNORE_CASE)
    private val DOCUMENT_TAG = Regex("</?(?:html|head|body)\\b[^>]*>", RegexOption.IGNORE_CASE)

    /**
     * A whole HTML document: its `<style>` blocks and body (with the body's
     * bgcolor and style) kept.
     *
     * Only the document's own `<body>` counts: the one nothing but the
     * doctype, `<html>` and `<head>` comes before. A reply often quotes the
     * earlier email's whole document (`<html>…<body>…</body></html>` inside
     * the platform's `<blockquote class="gmail_quote">`); its `<body>` is part
     * of the reply's text, and taking it for the reply's own would show the
     * quoted email instead of the reply. The quoted documents' own `<html>`,
     * `<head>` and `<body>` tags are taken out (their styles kept), as a
     * browser's parser drops them.
     */
    fun unwrap(html: String): String {
        if (html.isEmpty()) return ""
        val body = BODY_TAG.find(html) ?: return flattenDocuments(html)
        val prologue = html.substring(0, body.range.first)
        if (!isPrologue(prologue)) return flattenDocuments(html)
        val styles = styleBlocks(prologue)
        val content = flattenDocuments(html.substring(body.range.last + 1))
        val attrs = body.groupValues[1]
        val style = Regex("\\sstyle\\s*=\\s*(\"[^\"]*\"|'[^']*')", RegexOption.IGNORE_CASE).find(attrs)?.groupValues?.get(1)
        val bg = Regex("\\sbgcolor\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)", RegexOption.IGNORE_CASE).find(attrs)?.groupValues?.get(1)
        if (style == null && bg == null) return styles + content
        val open = "<div" + (bg?.let { " bgcolor=$it" } ?: "") + (style?.let { " style=$it" } ?: "") + ">"
        return "$styles$open$content</div>"
    }

    /**
     * Whether the text before a `<body>` is only a document's start: the
     * doctype, comments, `<html>` and the head, so the `<body>` is the
     * document's own and not one inside a quote.
     */
    private fun isPrologue(text: String): Boolean = text
        .replace(COMMENT, "")
        .replace(HEAD_BLOCK, "")
        .replace(STYLE_OR_TITLE, "")
        .replace(DOCTYPE_OR_XML, "")
        .replace(PROLOGUE_TAG, "")
        .all { it.isWhitespace() || it == '\uFEFF' }

    /** The `<style>` blocks of some markup, in order. */
    private fun styleBlocks(text: String): String = STYLE_BLOCK.findAll(text).joinToString("") { it.value }

    /**
     * Markup without document tags: a head keeps only its `<style>` blocks,
     * and the doctype and `<html>` and `<body>` tags go, their content stays.
     */
    private fun flattenDocuments(text: String): String = text
        .replace(HEAD_BLOCK) { styleBlocks(it.groupValues[1]) }
        .replace(DOCTYPE, "")
        .replace(DOCUMENT_TAG, "")

    /**
     * Fixed-width email layouts reflow on a phone; quotes can be hidden. On
     * the dark canvas the page is transparent, so the screen shows through.
     */
    fun css(fontSize: Int, lineHeight: Double, hideQuotes: Boolean, darkCanvas: Boolean = false): String {
        val quotes = if (hideQuotes) ".gmail_quote,.yahoo_quoted{display:none;}blockquote{display:none;}" else ""
        val scheme = if (darkCanvas) "dark" else "light"
        return "html{color-scheme:$scheme only;supported-color-schemes:$scheme;}" +
            "html,body{width:100% !important;max-width:100% !important;overflow-x:auto !important;" +
            "margin:0;padding:0;-webkit-text-size-adjust:100%;text-size-adjust:100%;" +
            "background:${if (darkCanvas) "transparent" else CANVAS_BACKGROUND} !important;}" +
            "body{font-family:system-ui,-apple-system,sans-serif;font-size:${fontSize}px;line-height:$lineHeight;" +
            "color:${if (darkCanvas) DARK_CANVAS_TEXT else CANVAS_TEXT};word-wrap:break-word;overflow-wrap:anywhere;}" +
            "table,td,th,div,center,section,article{max-width:100% !important;min-width:0 !important;}" +
            "table{border-collapse:collapse;}" +
            "td,th{word-wrap:break-word !important;overflow-wrap:anywhere !important;}" +
            "img,video{max-width:100% !important;height:auto !important;}" +
            "pre,code{white-space:pre-wrap !important;word-wrap:break-word !important;}" +
            "a{color:${if (darkCanvas) "#709FF5" else "#3B82F6"};}" +
            "img[width=\"1\"],img[height=\"1\"]{display:none !important;}" +
            quotes
    }

    /**
     * The sanitized, CSP-protected document the WebView loads. On the dark
     * canvas `<html>` is marked `data-weld-dark` for [DARK_TEXT].
     */
    fun document(html: String, fontSize: Int = 15, lineHeight: Double = 1.6, hideQuotes: Boolean = false, darkCanvas: Boolean = false): String {
        val body = trimTrailingEmpty(sanitize(unwrap(html)))
        val scheme = if (darkCanvas) "dark" else "light"
        return "<!DOCTYPE html><html${if (darkCanvas) " data-weld-dark=\"1\"" else ""}><head>" +
            "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no\">" +
            "<meta name=\"color-scheme\" content=\"$scheme only\">" +
            "<meta name=\"supported-color-schemes\" content=\"$scheme\">" +
            "<meta http-equiv=\"Content-Security-Policy\" content=\"$CSP\">" +
            "<style>${css(fontSize, lineHeight, hideQuotes, darkCanvas)}</style>" +
            "</head><body>$body</body></html>"
    }

    /** Plain text as a document of its own, so a text-only message reads the same way. */
    fun plainDocument(text: String, fontSize: Int = 15): String =
        document("<div style=\"white-space:pre-wrap\">${MailLogic.escapeHtml(text)}</div>", fontSize)

    /**
     * Whether a navigation is the inline document loading (or jumping to an
     * anchor in it) rather than a link in the mail. The whole URL must match:
     * `https://email.local@evil.com/` is another host. The bootstrap schemes
     * pass only until the document has loaded.
     */
    fun isInlineDocumentLoad(url: String, loaded: Boolean): Boolean {
        if (url.isEmpty() || url == "about:blank") return true
        if (BOOTSTRAP.containsMatchIn(url)) return !loaded
        return INLINE_DOCUMENT.matches(url)
    }

    /** What a tapped link does: open in the browser, hand to the mail app or dialler, or nothing. */
    enum class LinkAction { BROWSER, SYSTEM, BLOCK }

    fun linkAction(url: String): LinkAction = when {
        Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(url) -> LinkAction.BROWSER
        Regex("^(mailto|tel):", RegexOption.IGNORE_CASE).containsMatchIn(url) -> LinkAction.SYSTEM
        else -> LinkAction.BLOCK
    }

    /** Reports the body's height to the app (`WeldMailHeight.report`), so the WebView sizes to it. */
    const val HEIGHT_PROBE = """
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
      if(h>0&&window.WeldMailHeight){window.WeldMailHeight.report(String(Math.ceil(h)));}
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

    /**
     * On the dark canvas (`data-weld-dark`), the colours the mail set itself:
     * dark text gets light at the same hue (black turns near white, a dark
     * blue light blue), and white backgrounds turn transparent. Run before
     * [HEIGHT_PROBE]; it does nothing on the white canvas. iOS's
     * `EmailHTML.darkText` is the same script.
     */
    const val DARK_TEXT = """
(function(){
  try{
    var root=document.documentElement;
    if(!root||root.getAttribute('data-weld-dark')!=='1'||!document.body) return;
    function rgb(c){var m=/rgba?\(([^)]+)\)/.exec(c||'');if(!m)return null;var p=m[1].split(',');return [parseFloat(p[0]),parseFloat(p[1]),parseFloat(p[2]),p.length>3?parseFloat(p[3]):1];}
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
