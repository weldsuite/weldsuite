import Foundation

// The charts, figures, tables and record cards an agent's reply can show
// (ADR AGENT-017), read and checked as the platform does
// (`packages/clients/app-api-client/src/schemas/chat-visuals.ts`): a reply
// carries each one inline as `\u{1e}visual:{json}\u{1e}`. The same rules as
// `Visuals.kt`.

/// How numbers are written: `number`, `currency`, `percent` (the value is the percentage) or `compact`.
struct VisualFormat: Equatable {
    let style: String
    var currency: String?
    var decimals: Int?
}

/// One cell of a table, or a value of a figure.
enum VisualCell: Equatable {
    case text(String)
    case number(Double)
    case bool(Bool)
    case empty
}

struct ChartSeries: Equatable {
    let name: String
    let values: [Double?]
}

struct StatItem: Equatable {
    let label: String
    let value: VisualCell
    let format: VisualFormat?
    let change: Double?
    let changeLabel: String?
    let positiveIsGood: Bool?
}

struct TableColumn: Equatable {
    let label: String
    let format: VisualFormat?
    let align: String?
}

struct RecordField: Equatable {
    let label: String
    let value: String
}

struct RecordItem: Equatable {
    let entityType: String
    let id: String
    let label: String
    let subtitle: String?
    let status: String?
    let fields: [RecordField]
}

struct ChartSpec: Equatable {
    let kind: String
    let title: String
    let description: String?
    let caption: String?
    let labels: [String]
    let series: [ChartSeries]
    let stacked: Bool
    let horizontal: Bool
    let format: VisualFormat?
}

struct StatsSpec: Equatable {
    let title: String?
    let items: [StatItem]
}

struct TableSpec: Equatable {
    let title: String?
    let columns: [TableColumn]
    let rows: [[VisualCell]]
}

struct RecordsSpec: Equatable {
    let title: String?
    let items: [RecordItem]
}

enum ChatVisual: Equatable {
    case chart(ChartSpec)
    case stats(StatsSpec)
    case table(TableSpec)
    case records(RecordsSpec)

    var title: String? {
        switch self {
        case let .chart(chart): chart.title
        case let .stats(stats): stats.title
        case let .table(table): table.title
        case let .records(records): records.title
        }
    }
}

/// A piece of a reply, in reply order.
enum ReplyPart: Equatable {
    case text(String)
    case visual(ChatVisual)
    /// A spreadsheet, presentation or whiteboard the agent shows.
    case work(WorkSpec)
    /// Cells the agent changed.
    case change(WorkChange)
    /// A visual still streaming in.
    case pendingVisual
}

struct ReplyParts: Equatable {
    let parts: [ReplyPart]
    let questions: [AgentQuestion]
}

/// The headers of a visual's CSV, in the person's language.
struct CSVHeaders {
    var label = "Label"
    var value = "Value"
    var change = "Change (%)"
    var type = "Type"
    var status = "Status"
    var details = "Details"
    var id = "Id"
}

/// One slice of a pie: `index` into the labels, or -1 for the "Other" slice. Angles in radians from twelve o'clock, clockwise.
struct PieSlice: Equatable {
    let label: String
    let value: Double
    let index: Int
    let startAngle: Double
    let endAngle: Double
}

enum Visuals {
    private static let marker: Character = "\u{1e}"
    private static let visualPrefix = "visual:"
    private static let askPrefix = "ask:"
    private static let kinds: Set<String> = ["bar", "line", "area", "pie", "donut"]
    private static let styles: Set<String> = ["number", "currency", "percent", "compact"]

    // MARK: - Markers

    /// A reply split into its text and the visuals and questions it carries.
    /// A malformed marker is dropped; one that hasn't finished streaming is a
    /// `.pendingVisual` when it is (or may become) a visual.
    static func splitReplyParts(_ raw: String) -> ReplyParts {
        var parts: [ReplyPart] = []
        var questions: [AgentQuestion] = []
        func pushText(_ text: Substring) {
            let clean = collapseBlankLines(String(text)).trimmingCharacters(in: .whitespacesAndNewlines)
            if !clean.isEmpty { parts.append(.text(clean)) }
        }
        var rest = Substring(raw)
        while let start = rest.firstIndex(of: marker) {
            pushText(rest[..<start])
            let afterStart = rest.index(after: start)
            guard let end = rest[afterStart...].firstIndex(of: marker) else {
                let body = String(rest[afterStart...])
                if !body.isEmpty, body.hasPrefix(visualPrefix) || visualPrefix.hasPrefix(body) { parts.append(.pendingVisual) }
                return ReplyParts(parts: parts, questions: questions)
            }
            let body = String(rest[afterStart..<end])
            if body.hasPrefix(visualPrefix) {
                if let part = visualPart(JSON.parse(String(body.dropFirst(visualPrefix.count)))) { parts.append(part) }
            } else if body.hasPrefix(askPrefix) {
                if let question = AgentLogic.parseQuestion(JSON.parse(String(body.dropFirst(askPrefix.count)))) { questions.append(question) }
            }
            rest = rest[rest.index(after: end)...]
        }
        pushText(rest)
        return ReplyParts(parts: parts, questions: questions)
    }

    private static func visualPart(_ spec: Any?) -> ReplyPart? {
        if let visual = parse(spec) { return .visual(visual) }
        if let work = Work.parse(spec) { return .work(work) }
        return Work.parseChange(spec).map { .change($0) }
    }

    /// Three or more line breaks in a row become two.
    private static func collapseBlankLines(_ text: String) -> String {
        text.replacingOccurrences(of: "\n{3,}", with: "\n\n", options: .regularExpression)
    }

    // MARK: - Specs

    private struct Invalid: Error {}

    /// A visual spec checked as the platform's schema does, or nil when it doesn't fit.
    static func parse(_ value: Any?) -> ChatVisual? {
        guard let spec = value as? [String: Any] else { return nil }
        do {
            switch JSON.string(spec["type"]) {
            case "chart": return .chart(try chart(spec))
            case "stats": return .stats(try stats(spec))
            case "table": return .table(try table(spec))
            case "records": return .records(try records(spec))
            default: return nil
            }
        } catch {
            return nil
        }
    }

    private static func chart(_ spec: [String: Any]) throws -> ChartSpec {
        guard let kind = JSON.string(spec["kind"]), kinds.contains(kind) else { throw Invalid() }
        guard let rawLabels = spec["labels"] as? [Any] else { throw Invalid() }
        let labels = try rawLabels.map { raw -> String in
            guard let label = JSON.string(raw), label.utf16.count <= 80 else { throw Invalid() }
            return label
        }
        guard (1...200).contains(labels.count) else { throw Invalid() }
        guard let rawSeries = spec["series"] as? [Any] else { throw Invalid() }
        let series = try rawSeries.map { raw -> ChartSeries in
            guard let item = raw as? [String: Any], let name = try trimmed(item, "name", 1, 60), let rawValues = item["values"] as? [Any] else { throw Invalid() }
            let values = try rawValues.map { cell -> Double? in
                if cell is NSNull { return nil }
                guard let number = JSON.number(cell) else { throw Invalid() }
                return number
            }
            guard values.count == labels.count else { throw Invalid() }
            return ChartSeries(name: name, values: values)
        }
        guard (1...8).contains(series.count) else { throw Invalid() }
        guard let title = try trimmed(spec, "title", 1, 120) else { throw Invalid() }
        return ChartSpec(
            kind: kind,
            title: title,
            description: try optionalTrimmed(spec, "description", 300),
            caption: try optionalTrimmed(spec, "caption", 200),
            labels: labels,
            series: series,
            stacked: try optionalFlag(spec, "stacked") ?? false,
            horizontal: try optionalFlag(spec, "horizontal") ?? false,
            format: try format(spec, "format")
        )
    }

    private static func stats(_ spec: [String: Any]) throws -> StatsSpec {
        guard let rawItems = spec["items"] as? [Any] else { throw Invalid() }
        let items = try rawItems.map { raw -> StatItem in
            guard let item = raw as? [String: Any] else { throw Invalid() }
            let value: VisualCell
            if let text = JSON.string(item["value"]) {
                guard text.utf16.count <= 40 else { throw Invalid() }
                value = .text(text)
            } else if let number = JSON.number(item["value"]) {
                value = .number(number)
            } else {
                throw Invalid()
            }
            guard let label = try trimmed(item, "label", 1, 60) else { throw Invalid() }
            return StatItem(
                label: label,
                value: value,
                format: try format(item, "format"),
                change: try number(item, "change"),
                changeLabel: try optionalTrimmed(item, "changeLabel", 60),
                positiveIsGood: try optionalFlag(item, "positiveIsGood")
            )
        }
        guard (1...8).contains(items.count) else { throw Invalid() }
        return StatsSpec(title: try optionalTitle(spec), items: items)
    }

    private static func table(_ spec: [String: Any]) throws -> TableSpec {
        guard let rawColumns = spec["columns"] as? [Any] else { throw Invalid() }
        let columns = try rawColumns.map { raw -> TableColumn in
            guard let item = raw as? [String: Any] else { throw Invalid() }
            var align: String?
            if let value = item["align"] {
                guard let text = JSON.string(value), ["left", "right", "center"].contains(text) else { throw Invalid() }
                align = text
            }
            guard let label = try trimmed(item, "label", 1, 60) else { throw Invalid() }
            return TableColumn(label: label, format: try format(item, "format"), align: align)
        }
        guard (1...12).contains(columns.count) else { throw Invalid() }
        guard let rawRows = spec["rows"] as? [Any] else { throw Invalid() }
        let rows = try rawRows.map { raw -> [VisualCell] in
            guard let cells = raw as? [Any] else { throw Invalid() }
            let row = try cells.map { try cell($0) }
            guard row.count == columns.count else { throw Invalid() }
            return row
        }
        guard (1...100).contains(rows.count) else { throw Invalid() }
        return TableSpec(title: try optionalTitle(spec), columns: columns, rows: rows)
    }

    private static func cell(_ value: Any) throws -> VisualCell {
        if value is NSNull { return .empty }
        if let text = JSON.string(value) {
            guard text.utf16.count <= 300 else { throw Invalid() }
            return .text(text)
        }
        if let flag = JSON.bool(value) { return .bool(flag) }
        if let number = JSON.number(value) { return .number(number) }
        throw Invalid()
    }

    private static func records(_ spec: [String: Any]) throws -> RecordsSpec {
        guard let rawItems = spec["items"] as? [Any] else { throw Invalid() }
        let items = try rawItems.map { raw -> RecordItem in
            guard let item = raw as? [String: Any] else { throw Invalid() }
            var fields: [RecordField] = []
            if let value = item["fields"] {
                guard let rawFields = value as? [Any] else { throw Invalid() }
                fields = try rawFields.map { f -> RecordField in
                    guard let field = f as? [String: Any],
                          let label = try trimmed(field, "label", 1, 40),
                          let text = try trimmed(field, "value", 0, 80)
                    else { throw Invalid() }
                    return RecordField(label: label, value: text)
                }
            }
            guard fields.count <= 4 else { throw Invalid() }
            // Any record type the server sends: one this app has no page for just isn't a link.
            guard let entityType = try trimmed(item, "entityType", 1, 40),
                  let id = try trimmed(item, "id", 1, 64),
                  let label = try trimmed(item, "label", 1, 160)
            else { throw Invalid() }
            return RecordItem(
                entityType: entityType,
                id: id,
                label: label,
                subtitle: try optionalTrimmed(item, "subtitle", 160),
                status: try optionalTrimmed(item, "status", 40),
                fields: fields
            )
        }
        guard (1...20).contains(items.count) else { throw Invalid() }
        return RecordsSpec(title: try optionalTitle(spec), items: items)
    }

    /// A required string, trimmed, of `min` to `max` characters; nil when absent.
    private static func trimmed(_ object: [String: Any], _ key: String, _ min: Int, _ max: Int) throws -> String? {
        guard let value = object[key] else { return nil }
        guard let text = JSON.string(value)?.trimmingCharacters(in: .whitespacesAndNewlines), (min...max).contains(text.utf16.count) else { throw Invalid() }
        return text
    }

    /// An optional string, trimmed, at most `max` characters.
    private static func optionalTrimmed(_ object: [String: Any], _ key: String, _ max: Int) throws -> String? {
        guard let value = object[key] else { return nil }
        guard let text = JSON.string(value)?.trimmingCharacters(in: .whitespacesAndNewlines), text.utf16.count <= max else { throw Invalid() }
        return text.isEmpty ? nil : text
    }

    private static func optionalTitle(_ object: [String: Any]) throws -> String? {
        guard object["title"] != nil else { return nil }
        return try trimmed(object, "title", 1, 120)
    }

    private static func optionalFlag(_ object: [String: Any], _ key: String) throws -> Bool? {
        guard let value = object[key] else { return nil }
        guard let flag = JSON.bool(value) else { throw Invalid() }
        return flag
    }

    private static func number(_ object: [String: Any], _ key: String) throws -> Double? {
        guard let value = object[key] else { return nil }
        guard let number = JSON.number(value) else { throw Invalid() }
        return number
    }

    private static func format(_ object: [String: Any], _ key: String) throws -> VisualFormat? {
        guard let value = object[key] else { return nil }
        guard let spec = value as? [String: Any], let style = JSON.string(spec["style"]), styles.contains(style) else { throw Invalid() }
        var currency: String?
        if let raw = spec["currency"] {
            guard let code = JSON.string(raw), code.count == 3, code.allSatisfy({ $0.isASCII && $0.isUppercase }) else { throw Invalid() }
            currency = code
        }
        var decimals: Int?
        if let raw = spec["decimals"] {
            guard let d = JSON.number(raw), d == d.rounded(.down), d >= 0, d <= 4 else { throw Invalid() }
            decimals = Int(d)
        }
        return VisualFormat(style: style, currency: currency, decimals: decimals)
    }

    // MARK: - Titles

    /// A visual's title, or its labels when it has none.
    static func title(_ visual: ChatVisual) -> String {
        if let title = visual.title { return title }
        switch visual {
        case let .stats(stats): return stats.items.map(\.label).joined(separator: ", ")
        case let .table(table): return table.columns.map(\.label).joined(separator: ", ")
        case let .records(records): return records.items.map(\.label).joined(separator: ", ")
        case .chart: return ""
        }
    }

    // MARK: - Numbers

    /// A number the way its spec asks, in `locale`; `compact` shortens it for axis ticks.
    static func formatNumber(_ value: Double, format: VisualFormat?, locale: Locale, compact: Bool = false) -> String {
        let decimals = format?.decimals
        let text: String
        switch format?.style {
        case "currency":
            let code = format?.currency.flatMap { code in Locale.Currency.isoCurrencies.contains { $0.identifier == code } ? code : nil }
            if let code {
                let formatter = NumberFormatter()
                formatter.locale = locale
                formatter.numberStyle = .currency
                formatter.currencyCode = code
                if compact {
                    text = formatter.currencySymbol + compactNumber(value, locale: locale)
                } else {
                    if let decimals {
                        formatter.minimumFractionDigits = decimals
                        formatter.maximumFractionDigits = decimals
                    }
                    text = formatter.string(from: NSNumber(value: value)) ?? plain(value, locale: locale, min: 0, max: 2)
                }
            } else {
                text = plain(value, locale: locale, min: decimals ?? 0, max: decimals ?? 2)
            }
        case "percent":
            text = plain(value, locale: locale, min: decimals ?? 0, max: decimals ?? 1)
        case "compact":
            text = compactNumber(value, locale: locale)
        default:
            text = compact ? compactNumber(value, locale: locale) : plain(value, locale: locale, min: decimals ?? 0, max: decimals ?? 2)
        }
        return format?.style == "percent" ? "\(text)%" : text
    }

    private static func plain(_ value: Double, locale: Locale, min: Int, max: Int) -> String {
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .decimal
        formatter.minimumFractionDigits = min
        formatter.maximumFractionDigits = max
        formatter.roundingMode = .halfEven
        return formatter.string(from: NSNumber(value: value)) ?? String(value)
    }

    /// 1234 → "1.2K", 3500000 → "3.5M", in the locale's digits.
    static func compactNumber(_ value: Double, locale: Locale) -> String {
        let size = abs(value)
        let steps: [(divisor: Double, suffix: String)] = [(1e12, "T"), (1e9, "B"), (1e6, "M"), (1e3, "K")]
        let step = steps.first { size >= $0.divisor } ?? (divisor: 1, suffix: "")
        return plain(value / step.divisor, locale: locale, min: 0, max: 1) + step.suffix
    }

    /// A figure or cell: numbers through `formatNumber`, text as is, empty as "".
    static func formatValue(_ value: VisualCell, format: VisualFormat?, locale: Locale) -> String {
        switch value {
        case let .number(number): formatNumber(number, format: format, locale: locale)
        case let .bool(flag): flag ? "✓" : "–"
        case let .text(text): text
        case .empty: ""
        }
    }

    /// A change as a signed percentage: "+12.5%", "-3%", "0%".
    static func formatChange(_ change: Double, locale: Locale) -> String {
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .decimal
        formatter.usesGroupingSeparator = false
        formatter.minimumFractionDigits = 0
        formatter.maximumFractionDigits = 1
        formatter.roundingMode = .halfEven
        let text = formatter.string(from: NSNumber(value: abs(change))) ?? "0"
        let zero = formatter.string(from: 0) ?? "0"
        let sign = text == zero ? "" : change > 0 ? "+" : "-"
        return "\(sign)\(text)%"
    }

    /// Whether a figure's change is bad news (a fall, or a rise where rising is bad).
    static func isWorse(_ item: StatItem) -> Bool {
        guard let change = item.change else { return false }
        return item.positiveIsGood == false ? change > 0 : change < 0
    }

    /// Whether every cell of a table column is a number (or empty), so it is right-aligned.
    static func isNumericColumn(_ table: TableSpec, column: Int) -> Bool {
        table.rows.allSatisfy { row in
            guard row.indices.contains(column) else { return true }
            switch row[column] {
            case .empty, .number: return true
            default: return false
            }
        }
    }

    /// A table row named by its first three filled cells, for the follow-up a tap writes.
    static func rowLabel(_ row: [VisualCell]) -> String {
        row.filter { $0 != .empty && $0 != .text("") }.prefix(3).map { cellText($0) }.joined(separator: " · ")
    }

    // MARK: - CSV

    /// The rows of a visual's data, header first (raw values, not formatted).
    static func rows(_ visual: ChatVisual, headers: CSVHeaders = CSVHeaders()) -> [[VisualCell]] {
        func n(_ value: Double?) -> VisualCell { value.map { .number($0) } ?? .empty }
        switch visual {
        case let .chart(chart):
            let header: [VisualCell] = [VisualCell.text(headers.label)] + chart.series.map { VisualCell.text($0.name) }
            let body: [[VisualCell]] = chart.labels.enumerated().map { i, label -> [VisualCell] in
                let values: [VisualCell] = chart.series.map { n($0.values.indices.contains(i) ? $0.values[i] : nil) }
                return [VisualCell.text(label)] + values
            }
            return [header] + body
        case let .stats(stats):
            let header: [VisualCell] = [.text(headers.label), .text(headers.value), .text(headers.change)]
            let body: [[VisualCell]] = stats.items.map { item -> [VisualCell] in [.text(item.label), item.value, n(item.change)] }
            return [header] + body
        case let .table(table):
            let header: [VisualCell] = table.columns.map { VisualCell.text($0.label) }
            return [header] + table.rows
        case let .records(records):
            let header: [VisualCell] = [.text(headers.label), .text(headers.type), .text(headers.status), .text(headers.details), .text(headers.id)]
            let body: [[VisualCell]] = records.items.map { item -> [VisualCell] in
                var parts: [String] = []
                if let subtitle = item.subtitle { parts.append(subtitle) }
                parts += item.fields.map { "\($0.label): \($0.value)" }
                let details = parts.filter { !$0.isEmpty }.joined(separator: " · ")
                let status: VisualCell = item.status.map { VisualCell.text($0) } ?? .empty
                return [.text(item.label), .text(item.entityType), status, .text(details), .text(item.id)]
            }
            return [header] + body
        }
    }

    /// A visual's data as CSV (RFC 4180 quoting, CRLF line ends), safe to open in a spreadsheet.
    static func csv(_ visual: ChatVisual, headers: CSVHeaders = CSVHeaders()) -> String {
        rows(visual, headers: headers).map { row in row.map { csvCell($0) }.joined(separator: ",") }.joined(separator: "\r\n")
    }

    /// One CSV cell. Cell text comes from the model, which copies workspace
    /// data outsiders can write: text a spreadsheet would run as a formula
    /// gets a leading `'`. Numbers stay numbers.
    static func csvCell(_ value: VisualCell) -> String {
        let raw = cellText(value)
        var text = raw
        if case .text = value, let first = raw.unicodeScalars.first, "=+-@\t\r".unicodeScalars.contains(first) { text = "'\(raw)" }
        let needsQuotes = text.unicodeScalars.contains { "\",\n\r;".unicodeScalars.contains($0) }
        return needsQuotes ? "\"\(text.replacingOccurrences(of: "\"", with: "\"\""))\"" : text
    }

    /// A cell as JavaScript's `String()` writes it: 12, 12.5, true.
    static func cellText(_ value: VisualCell) -> String {
        switch value {
        case let .text(text): text
        case let .number(number): jsNumber(number)
        case let .bool(flag): flag ? "true" : "false"
        case .empty: ""
        }
    }

    private static func jsNumber(_ value: Double) -> String {
        if value.isNaN { return "NaN" }
        if value.isInfinite { return value > 0 ? "Infinity" : "-Infinity" }
        if value == value.rounded(.down), abs(value) < 1e15 { return String(Int64(value)) }
        let shortest = String(value)
        return Decimal(string: shortest, locale: Locale(identifier: "en_US_POSIX")).map { "\($0)" } ?? shortest
    }

    // MARK: - Charts

    /// A round step (1, 2, 5 × 10ⁿ) that splits `span` into about `count` parts.
    static func niceStep(_ span: Double, count: Int) -> Double {
        guard span > 0, span.isFinite, count >= 1 else { return 1 }
        let raw = span / Double(count)
        let magnitude = pow(10, (log10(raw)).rounded(.down))
        let residual = raw / magnitude
        let nice: Double = residual < 1.5 ? 1 : residual < 3 ? 2 : residual < 7 ? 5 : 10
        return nice * magnitude
    }

    /// Axis ticks from at or below `low` to at or above `high`, 0 included when in range.
    static func niceTicks(_ low: Double, _ high: Double, count: Int = 4) -> [Double] {
        if low == high {
            if low == 0 { return [0, 1] }
            return low > 0 ? [0, low] : [low, 0]
        }
        let step = niceStep(high - low, count: count)
        let start = (low / step).rounded(.down) * step
        let end = (high / step).rounded(.up) * step
        var ticks: [Double] = []
        var v = start
        while v <= end + step / 2 {
            ticks.append(Double(String(format: "%.12g", v)) ?? v)
            v += step
        }
        return ticks
    }

    /// The value range a chart needs: 0 included, stacked series added up per label.
    static func valueRange(_ chart: ChartSpec) -> (low: Double, high: Double) {
        var low = 0.0
        var high = 0.0
        for i in chart.labels.indices {
            if chart.stacked {
                var positive = 0.0
                var negative = 0.0
                for series in chart.series {
                    let v = (series.values.indices.contains(i) ? series.values[i] : nil) ?? 0
                    if v >= 0 { positive += v } else { negative += v }
                }
                high = max(high, positive)
                low = min(low, negative)
            } else {
                for series in chart.series {
                    guard series.values.indices.contains(i), let v = series.values[i] else { continue }
                    high = max(high, v)
                    low = min(low, v)
                }
            }
        }
        return (low, high)
    }

    /// Every how many labels one is written under the x axis, so about one fits per 56 points.
    static func labelEvery(_ count: Int, plotWidth: Double) -> Int {
        max(1, Int((Double(count) / max(1, (plotWidth / 56).rounded(.down))).rounded(.up)))
    }

    /// An x-axis label cut to ten characters.
    static func shortLabel(_ label: String) -> String {
        label.count > 10 ? String(label.prefix(9)) + "…" : label
    }

    /// Pie slices from the first series: positive values, the largest seven kept and the rest as "Other".
    static func pieSlices(_ chart: ChartSpec, otherLabel: String, maxSlices: Int = 8) -> [PieSlice] {
        let values = chart.series.first?.values ?? []
        struct Raw {
            let label: String
            let value: Double
            let index: Int
        }
        var slices = chart.labels.enumerated()
            .map { index, label in Raw(label: label, value: (values.indices.contains(index) ? values[index] : nil) ?? 0, index: index) }
            .filter { $0.value > 0 }
        if slices.count > maxSlices {
            // A stable sort, largest first, as the platform's.
            let sorted = slices.enumerated().sorted { a, b in
                a.element.value != b.element.value ? a.element.value > b.element.value : a.offset < b.offset
            }.map(\.element)
            let rest = sorted.dropFirst(maxSlices - 1).reduce(0) { $0 + $1.value }
            slices = sorted.prefix(maxSlices - 1).sorted { $0.index < $1.index } + [Raw(label: otherLabel, value: rest, index: -1)]
        }
        let sum = slices.reduce(0) { $0 + $1.value }
        let total = sum > 0 ? sum : 1
        var angle = 0.0
        return slices.map { slice in
            let start = angle
            angle += slice.value / total * .pi * 2
            return PieSlice(label: slice.label, value: slice.value, index: slice.index, startAngle: start, endAngle: angle)
        }
    }

    /// The slice under an angle (radians from twelve o'clock, clockwise), or nil.
    static func slice(at angle: Double, in slices: [PieSlice]) -> PieSlice? {
        slices.first { angle >= $0.startAngle && angle < $0.endAngle }
    }
}
