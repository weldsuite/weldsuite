import Foundation

// What an agent made and shows in its reply: a spreadsheet, a presentation or
// a whiteboard (ADR AGENT-021), with the places it points at, and the links
// in its text to cells of a spreadsheet. The same rules as `Work.kt` and as
// `chat-visuals.ts` on the platform.

/// Cells of a tab, counted from 0.
struct CellRange: Equatable, Hashable {
    let firstRow: Int
    let firstColumn: Int
    let lastRow: Int
    let lastColumn: Int

    func contains(row: Int, column: Int) -> Bool {
        (firstRow...lastRow).contains(row) && (firstColumn...lastColumn).contains(column)
    }

    /// `E3`, or `B2:C9`.
    var name: String {
        let first = Work.columnName(firstColumn) + String(firstRow + 1)
        let last = Work.columnName(lastColumn) + String(lastRow + 1)
        return first == last ? first : "\(first):\(last)"
    }
}

/// Cells on a tab; without one, the first tab.
struct CellPlace: Equatable, Hashable {
    let tab: String?
    let range: CellRange
}

/// A place in the work the agent takes the person to.
struct WorkPoint: Equatable {
    let label: String
    let place: CellPlace?
}

/// Something the agent offers to do next: its button, and what the person says by pressing it.
struct WorkNext: Equatable {
    let label: String
    let prompt: String
}

struct WorkSpec: Equatable {
    let kind: String
    let id: String
    var title: String?
    var finding: String?
    var detail: String?
    var points: [WorkPoint] = []
    var next: [WorkNext] = []
    /// The first cells of a spreadsheet.
    var preview: [[VisualCell]] = []
    /// Rows of a spreadsheet, or slides.
    var size: Int?
}

/// Cells the agent changed; `proposal`: added on its own initiative.
struct WorkChange: Equatable {
    let id: String
    let title: String?
    let place: CellPlace
    let proposal: Bool
}

/// How a piece of an answer is written: agents write Markdown.
enum PieceStyle: Equatable {
    case plain, bold, italic, code
}

/// A piece of text, a link to `place` when it has one.
struct TextPiece: Equatable {
    let text: String
    let place: CellPlace?
    var style = PieceStyle.plain
}

struct SheetCell: Equatable {
    let text: String
    let number: Bool
}

/// Part of a spreadsheet's tab, as it reads on screen.
struct SheetCells: Equatable {
    let name: String
    let tab: String
    let tabs: [String]
    let firstRow: Int
    let rows: [[SheetCell]]
    let more: Bool

    var columns: Int { rows.map(\.count).max() ?? 0 }

    /// Whether these cells hold the place already.
    func holds(_ place: CellPlace?) -> Bool {
        guard let place else { return true }
        return (place.tab ?? tabs.first) == tab && (firstRow..<firstRow + rows.count).contains(place.range.firstRow)
    }
}

enum Work {
    private static let kinds: Set<String> = ["sheet", "presentation", "board"]
    private static let cellPattern = try? NSRegularExpression(pattern: "^([A-Z]{1,3})([1-9][0-9]{0,6})(?::([A-Z]{1,3})([1-9][0-9]{0,6}))?$")
    private static let linkPattern = try? NSRegularExpression(pattern: "\\[([^\\[\\]\\n]{1,500})\\]\\((#[^()\\n]{1,300})\\)")

    /// `**bold**`, `*italic*` (or with `_`) or `` `code` ``, within a line. A `*` or `_` between words or numbers is itself.
    private static let emphasisPattern = try? NSRegularExpression(
        pattern: #"\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])|`([^`\n]+)`"#
            + #"|(?<!\w)__(?=[^\s_])(.+?)(?<=\S)__(?!\w)|(?<!\w)_(?=[^\s_])([^\n]+?)(?<=[^\s_])_(?!\w)"#
    )
    /// Links to cells whose whole label is marked. The marks go around the link, or the link would fall apart.
    private static let markedLabelPattern = try? NSRegularExpression(
        pattern: #"\[(\*\*|\*|__|_)([^\[\]\n*`]+)\1\](\(#[^()\n]{1,300}\))"#
    )
    private static let codeLabelPattern = try? NSRegularExpression(pattern: #"\[`([^\[\]\n`]+)`\](\(#[^()\n]{1,300}\))"#)
    private static let headingPattern = try? NSRegularExpression(pattern: #"^ {0,3}#{1,6}\s+(.+?)\s*#*$"#)
    private static let bulletPattern = try? NSRegularExpression(pattern: #"^(\s*)[*-]\s+(?=\S)"#)

    // MARK: - Cells

    /// 0 → `A`, 26 → `AA`.
    static func columnName(_ column: Int) -> String {
        var rest = column
        var name = ""
        repeat {
            name = String(UnicodeScalar(UInt8(65 + rest % 26))) + name
            rest = rest / 26 - 1
        } while rest >= 0
        return name
    }

    private static func column(_ name: String) -> Int {
        name.unicodeScalars.reduce(0) { $0 * 26 + Int($1.value) - 64 } - 1
    }

    private static func groups(_ match: NSTextCheckingResult, in text: String) -> [String] {
        (0..<match.numberOfRanges).map { i in Range(match.range(at: i), in: text).map { String(text[$0]) } ?? "" }
    }

    /// `E3` or `B2:C9`, or nil for anything else.
    static func range(_ text: String) -> CellRange? {
        guard let match = cellPattern?.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        let parts = groups(match, in: text)
        guard let row = Int(parts[2]) else { return nil }
        let first = (row: row - 1, column: column(parts[1]))
        let last = Int(parts[4]).map { (row: $0 - 1, column: column(parts[3])) } ?? first
        return CellRange(
            firstRow: min(first.row, last.row),
            firstColumn: min(first.column, last.column),
            lastRow: max(first.row, last.row),
            lastColumn: max(first.column, last.column)
        )
    }

    /// The cells a link in an answer points at: `#E3`, or `#Renewals!B2:C9` on a named tab.
    static func place(href: String) -> CellPlace? {
        guard href.hasPrefix("#"), let target = String(href.dropFirst()).removingPercentEncoding else { return nil }
        guard let split = target.lastIndex(of: "!") else { return range(target).map { CellPlace(tab: nil, range: $0) } }
        let tab = String(target[..<split])
        return range(String(target[target.index(after: split)...])).map { CellPlace(tab: tab.isEmpty ? nil : tab, range: $0) }
    }

    /// An answer's text with its bold, italic and code words, headings and links to cells apart from the rest.
    /// Other links stay as they are written.
    static func pieces(_ text: String) -> [TextPiece] {
        var marked = replace(markedLabelPattern, in: text, with: "$1[$2]$3$1")
        // A link can't be inside code: there it loses the marks.
        marked = replace(codeLabelPattern, in: marked, with: "[$1]$2")
        return styled(marked).flatMap { run in
            run.style == .code ? [run] : linked(run.text).map { TextPiece(text: $0.text, place: $0.place, style: run.style) }
        }
    }

    private static func replace(_ pattern: NSRegularExpression?, in text: String, with template: String) -> String {
        pattern?.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template) ?? text
    }

    /// The text by how it is written, without the marks. A heading is a bold line, a list item starts with a dot.
    private static func styled(_ text: String) -> [TextPiece] {
        var runs: [TextPiece] = []
        func add(_ text: String, _ style: PieceStyle) {
            guard !text.isEmpty else { return }
            if let last = runs.last, last.style == style {
                runs[runs.count - 1] = TextPiece(text: last.text + text, place: nil, style: style)
            } else {
                runs.append(TextPiece(text: text, place: nil, style: style))
            }
        }
        for (index, line) in text.components(separatedBy: "\n").enumerated() {
            if index > 0 { add("\n", .plain) }
            let whole = NSRange(line.startIndex..., in: line)
            if let heading = headingPattern?.firstMatch(in: line, range: whole) {
                add(groups(heading, in: line)[1].replacingOccurrences(of: "**", with: ""), .bold)
                continue
            }
            let item = bulletPattern?.stringByReplacingMatches(in: line, range: whole, withTemplate: "$1• ") ?? line
            var from = item.startIndex
            for match in emphasisPattern?.matches(in: item, range: NSRange(item.startIndex..., in: item)) ?? [] {
                guard let marked = Range(match.range, in: item) else { continue }
                add(String(item[from..<marked.lowerBound]), .plain)
                let parts = groups(match, in: item)
                let bold = parts[1] + parts[4], italic = parts[2] + parts[5]
                if !bold.isEmpty { add(bold, .bold) } else if !italic.isEmpty { add(italic, .italic) } else { add(parts[3], .code) }
                from = marked.upperBound
            }
            add(String(item[from...]), .plain)
        }
        return runs
    }

    /// Text with its links to cells apart from the rest.
    private static func linked(_ text: String) -> [TextPiece] {
        var pieces: [TextPiece] = []
        var from = text.startIndex
        for match in linkPattern?.matches(in: text, range: NSRange(text.startIndex..., in: text)) ?? [] {
            let parts = groups(match, in: text)
            guard let place = place(href: parts[2]), let whole = Range(match.range, in: text) else { continue }
            if whole.lowerBound > from { pieces.append(TextPiece(text: String(text[from..<whole.lowerBound]), place: nil)) }
            pieces.append(TextPiece(text: parts[1], place: place))
            from = whole.upperBound
        }
        if from < text.endIndex { pieces.append(TextPiece(text: String(text[from...]), place: nil)) }
        return pieces
    }

    // MARK: - Specs

    /// A `work` spec, or nil when it doesn't fit. A place that can't be read is left out.
    static func parse(_ value: Any?) -> WorkSpec? {
        guard let spec = value as? [String: Any], text(spec, "type") == "work",
              let kind = text(spec, "kind"), kinds.contains(kind),
              let id = text(spec, "id"), id.utf16.count <= 64
        else { return nil }
        return WorkSpec(
            kind: kind,
            id: id,
            title: text(spec, "title"),
            finding: text(spec, "finding"),
            detail: text(spec, "detail"),
            points: objects(spec, "points").compactMap { point in
                text(point, "label").map { WorkPoint(label: $0, place: place(point)) }
            },
            next: objects(spec, "next").compactMap { next in
                guard let label = text(next, "label"), let prompt = text(next, "prompt") else { return nil }
                return WorkNext(label: label, prompt: prompt)
            },
            preview: (spec["preview"] as? [Any] ?? []).map { row in (row as? [Any] ?? []).map { cell($0) } },
            size: JSON.number(spec["size"]).flatMap { Int(exactly: $0) }
        )
    }

    /// A `work-change` spec, or nil when it doesn't fit.
    static func parseChange(_ value: Any?) -> WorkChange? {
        guard let spec = value as? [String: Any], text(spec, "type") == "work-change", text(spec, "kind") == "sheet",
              let id = text(spec, "id"), let place = place(spec)
        else { return nil }
        return WorkChange(id: id, title: text(spec, "title"), place: place, proposal: JSON.bool(spec["proposal"]) ?? false)
    }

    private static func place(_ spec: [String: Any]) -> CellPlace? {
        text(spec, "range").flatMap { range($0) }.map { CellPlace(tab: text(spec, "tab"), range: $0) }
    }

    private static func cell(_ value: Any) -> VisualCell {
        if let text = JSON.string(value) { return .text(text) }
        if let flag = JSON.bool(value) { return .bool(flag) }
        if let number = JSON.number(value) { return .number(number) }
        return .empty
    }

    private static func text(_ spec: [String: Any], _ key: String) -> String? {
        guard let text = JSON.string(spec[key])?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }

    private static func objects(_ spec: [String: Any], _ key: String) -> [[String: Any]] {
        (spec[key] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
    }

    // MARK: - Replies

    /// A reply's parts with each piece of work once: where it was shown last, with its latest finding.
    static func once(_ parts: [ReplyPart]) -> [ReplyPart] {
        parts.enumerated().filter { index, part in
            guard case let .work(work) = part else { return true }
            return !parts[(index + 1)...].contains { later in
                guard case let .work(other) = later else { return false }
                return other.kind == work.kind && other.id == work.id
            }
        }.map(\.element)
    }

    /// Whether any of the replies shows work, which the person then saw.
    static func shown(_ messages: some Sequence<ChatMessage>) -> Bool {
        messages.contains { message in
            guard !message.isUser, message.content.contains("\"work\"") else { return false }
            return Visuals.splitReplyParts(message.content).parts.contains { part in
                if case .work = part { return true }
                return false
            }
        }
    }

    /// The spreadsheet the cell links of each message belong to: the one it shows, else the last one shown before it.
    static func sheets(_ messages: [ChatMessage]) -> [String: WorkSpec] {
        var sheets: [String: WorkSpec] = [:]
        var last: WorkSpec?
        for message in messages where !message.isUser {
            if message.content.contains("\"sheet\"") {
                for case let .work(work) in Visuals.splitReplyParts(message.content).parts where work.kind == "sheet" { last = work }
            }
            if let last { sheets[message.id] = last }
        }
        return sheets
    }
}
