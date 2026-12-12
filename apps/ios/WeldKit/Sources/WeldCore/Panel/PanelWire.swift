import Foundation

/// The wire format of WeldPanel's collector for `lib: "mobile"`, the one
/// `@weldsuite/panel-react-native` sends: `POST {collector}/e` with
/// `{ token, sent_at, lib, lib_version, consent, events, people?, groups? }`.
/// The collector's schema is `packages/domains/panel/src/wire.ts`;
/// `apps/mobile-shared/panel/contract.json` holds the cases and the batches
/// this client and the Android one are both tested against, and the
/// collector's schema is tested against the same file.
enum PanelWire {
    static let lib = "mobile"
    /// At most 32 characters (the collector's limit).
    static let libVersion = "native-1.0.0"

    static let maxEventsPerBatch = 100
    static let maxBatchBytes = 64 * 1024
    static let maxProperties = 50
    static let maxString = 2048
    static let maxTitle = 512
    static let maxID = 64
    static let maxPeopleOpsPerBatch = 50
    static let maxGroupOpsPerBatch = 50
    static let maxGroupKey = 255
    static let maxToken = 64
    /// A screen name, as the collector turns it into a path (`/` + the name), at most this long.
    static let maxScreen = 199

    static let screen = "$screen"
    static let identify = "$identify"
    static let appOpened = "$app_opened"
    static let appBackgrounded = "$app_backgrounded"

    /// The reserved event keys this client sets itself, besides `$group_<type>`.
    private static let reservedEventKeys: Set<String> = [
        "$screen_name", "$os", "$os_version", "$device_type", "$device_model", "$app_id",
        "$app_version", "$app_build", "$screen_width", "$screen_height", "$locale",
    ]
    private static let profileOwnKeys: Set<String> = ["$email", "$name", "$avatar", "$created"]

    // The collector's patterns are JavaScript regexes over ASCII classes; they
    // are checked here scalar by scalar, so nothing depends on how Swift
    // classifies Unicode.

    /// Custom event names: up to 100 characters, starting with a letter or
    /// digit and ending with anything but a space. `$` names are the client's own.
    static func isCustomEventName(_ name: String) -> Bool {
        let scalars = Array(name.unicodeScalars)
        guard let first = scalars.first, let last = scalars.last, scalars.count <= 100 else { return false }
        return isAlphanumeric(first)
            && (isAlphanumeric(last) || "_.:/-".unicodeScalars.contains(last))
            && scalars.allSatisfy { isAlphanumeric($0) || " _.:/-".unicodeScalars.contains($0) }
    }

    /// The keys the app may set: identifiers, up to 64 characters.
    static func isPropertyKey(_ key: String) -> Bool {
        let scalars = Array(key.unicodeScalars)
        guard let first = scalars.first, scalars.count <= 64 else { return false }
        return (isLetter(first) || first == "_") && scalars.allSatisfy { isAlphanumeric($0) || $0 == "_" }
    }

    /// What an event's properties may hold: the app's keys and the client's reserved ones.
    static func isEventKey(_ key: String) -> Bool {
        if isPropertyKey(key) || reservedEventKeys.contains(key) { return true }
        return key.hasPrefix("$group_") && isGroupType(String(key.dropFirst("$group_".count)))
    }

    /// Profile keys (people and groups): identifiers, plus the profile's own `$email`, `$name`, `$avatar`, `$created`.
    static func isProfileKey(_ key: String) -> Bool {
        isPropertyKey(key) || profileOwnKeys.contains(key)
    }

    /// Group types: a lowercase letter, then up to 31 lowercase letters, digits or `_`.
    static func isGroupType(_ type: String) -> Bool {
        let scalars = Array(type.unicodeScalars)
        guard let first = scalars.first, scalars.count <= 32 else { return false }
        return ("a"..."z").contains(first)
            && scalars.allSatisfy { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "_" }
    }

    /// A user id the collector accepts (trimmed): 1 to 255 UTF-16 units, no control characters; else nil.
    static func cleanUserID(_ id: String?) -> String? {
        guard let id = id?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        let length = id.utf16.count
        guard length >= 1, length <= 255 else { return nil }
        let control = id.unicodeScalars.contains { $0.value <= 0x1F || (0x7F...0x9F).contains($0.value) }
        return control ? nil : id
    }

    /// A group key the collector accepts (trimmed), else nil.
    static func cleanGroupKey(_ key: String?) -> String? {
        guard let clean = cleanUserID(key), clean.utf16.count <= maxGroupKey else { return nil }
        return clean
    }

    /// `2026-01-02T03:04:05.678Z`: always with milliseconds, so both platforms write the same.
    static func isoTime(_ epochMillis: Int64) -> String {
        let seconds = epochMillis >= 0 ? epochMillis / 1000 : (epochMillis - 999) / 1000
        let millis = Int(epochMillis - seconds * 1000)
        let parts = utcCalendar.dateComponents(
            [.year, .month, .day, .hour, .minute, .second],
            from: Date(timeIntervalSince1970: TimeInterval(seconds))
        )
        return String(
            format: "%04ld-%02ld-%02ldT%02ld:%02ld:%02ld.%03ldZ",
            parts.year ?? 1970, parts.month ?? 1, parts.day ?? 1,
            parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0, millis
        )
    }

    private static let utcCalendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    /// The flat properties the collector accepts: strings (cut to
    /// `maxString`), finite numbers, booleans and null, under keys `keyOK`
    /// accepts, at most `maxProperties`, in key order.
    static func cleanProps(_ props: [String: PanelProperty?], keyOK: (String) -> Bool = PanelWire.isPropertyKey) -> PanelObject {
        var out = PanelObject()
        for key in props.keys.sorted() {
            if out.count >= maxProperties { break }
            guard keyOK(key), let value = props[key].map(json) ?? nil else { continue }
            out[key] = value
        }
        return out
    }

    /// `email` and `name` are a profile's own `$email` and `$name`.
    static func profileProps(_ props: [String: PanelProperty?]) -> PanelObject {
        var renamed: [String: PanelProperty?] = [:]
        for (key, value) in props {
            renamed[key == "email" || key == "name" ? "$\(key)" : key] = value
        }
        return cleanProps(renamed, keyOK: isProfileKey)
    }

    private static func json(_ value: PanelProperty?) -> PanelJSON? {
        switch value {
        case .none, .null?: return .null
        case let .string(text)?: return .string(cut(text, to: maxString))
        case let .bool(flag)?: return .bool(flag)
        case let .int(number)?: return .int(Int64(number))
        case let .double(number)?: return number.isFinite ? .double(number) : nil
        }
    }

    /// Layers of properties in order of precedence: a key keeps the value of
    /// the first layer that has it, and only the first `maxProperties` keys
    /// are kept.
    static func mergeProps(_ layers: [PanelObject]) -> PanelObject {
        var out = PanelObject()
        for layer in layers {
            for (key, value) in layer.fields where out[key] == nil {
                if out.count >= maxProperties { return out }
                out[key] = value
            }
        }
        return out
    }

    /// The URL host for an app id: what a URL host may hold, `app` when there is nothing.
    static func appHost(_ appID: String?) -> String {
        var out = ""
        var inRun = false
        for scalar in (appID ?? "").unicodeScalars {
            if isAlphanumeric(scalar) || "._-".unicodeScalars.contains(scalar) {
                out.unicodeScalars.append(scalar)
                inRun = false
            } else if !inRun {
                out += "-"
                inRun = true
            }
        }
        let host = String(out.prefix(253))
        return host.isEmpty ? "app" : host
    }

    /// `app://<app id>/<screen>`, as the React Native SDK writes it. The
    /// collector takes the place from `$app_id` and `$screen_name`; the URL
    /// only has to be valid.
    static func screenURL(appID: String?, screen: String?) -> String {
        let base = "app://\(appHost(appID))/"
        let slug = (screen ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: "-")
        let name = cut(slug, to: maxScreen)
        if name.isEmpty { return base }
        let url = base + encodeURI(name)
        return url.utf16.count <= maxString ? url : base
    }

    /// JavaScript's `encodeURI`, then `#` and `?` encoded too: what the React Native SDK does to a screen.
    private static func encodeURI(_ text: String) -> String {
        var out = ""
        for byte in text.utf8 {
            let scalar = Unicode.Scalar(byte)
            if byte < 0x80, isAlphanumeric(scalar) || ";,/:@&=+$-_.!~*'()".unicodeScalars.contains(scalar) {
                out.unicodeScalars.append(scalar)
            } else {
                out += String(format: "%%%02X", byte)
            }
        }
        return out
    }

    /// At most `max` UTF-16 units (what the collector counts), without splitting a character's scalars apart.
    static func cut(_ text: String, to max: Int) -> String {
        if text.utf16.count <= max { return text }
        var out = String.UnicodeScalarView()
        var units = 0
        for scalar in text.unicodeScalars {
            units += scalar.utf16.count
            if units > max { break }
            out.append(scalar)
        }
        return String(out)
    }

    private static func isLetter(_ scalar: Unicode.Scalar) -> Bool {
        ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar)
    }

    private static func isAlphanumeric(_ scalar: Unicode.Scalar) -> Bool {
        isLetter(scalar) || ("0"..."9").contains(scalar)
    }
}

/// A property value an app sends with an event: `["channel": "email", "lines": 3, "draft": false, "note": nil]`.
public enum PanelProperty: Equatable, Sendable, ExpressibleByStringLiteral, ExpressibleByIntegerLiteral,
    ExpressibleByFloatLiteral, ExpressibleByBooleanLiteral, ExpressibleByNilLiteral
{
    case string(String)
    case int(Int)
    case double(Double)
    case bool(Bool)
    case null

    public init(stringLiteral value: String) { self = .string(value) }
    public init(integerLiteral value: Int) { self = .int(value) }
    public init(floatLiteral value: Double) { self = .double(value) }
    public init(booleanLiteral value: Bool) { self = .bool(value) }
    public init(nilLiteral: ()) { self = .null }
}

/// A JSON value, written in a fixed order: the bytes counted for a batch are the bytes sent.
indirect enum PanelJSON: Equatable, Sendable {
    case null
    case bool(Bool)
    case int(Int64)
    case double(Double)
    case string(String)
    case array([PanelJSON])
    case object(PanelObject)

    /// The JSON text, as JavaScript's `JSON.stringify` writes it.
    var text: String {
        var out = ""
        write(to: &out)
        return out
    }

    func write(to out: inout String) {
        switch self {
        case .null:
            out += "null"
        case let .bool(flag):
            out += flag ? "true" : "false"
        case let .int(number):
            out += String(number)
        case let .double(number):
            if number == number.rounded(), abs(number) < 1e15 {
                out += String(Int64(number))
            } else {
                out += "\(number)"
            }
        case let .string(text):
            PanelJSON.writeString(text, to: &out)
        case let .array(items):
            out += "["
            for (index, item) in items.enumerated() {
                if index > 0 { out += "," }
                item.write(to: &out)
            }
            out += "]"
        case let .object(object):
            object.write(to: &out)
        }
    }

    static func writeString(_ text: String, to out: inout String) {
        out += "\""
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            default:
                if scalar.value < 0x20 {
                    out += String(format: "\\u%04x", scalar.value)
                } else {
                    out.unicodeScalars.append(scalar)
                }
            }
        }
        out += "\""
    }
}

/// A JSON object that keeps its keys in the order they were set.
struct PanelObject: Equatable, Sendable {
    private(set) var keys: [String] = []
    private var values: [String: PanelJSON] = [:]

    init() {}

    init(_ fields: [(String, PanelJSON)]) {
        for (key, value) in fields { self[key] = value }
    }

    var count: Int { keys.count }
    var isEmpty: Bool { keys.isEmpty }
    var fields: [(key: String, value: PanelJSON)] { keys.map { (key: $0, value: values[$0]!) } }

    subscript(key: String) -> PanelJSON? {
        get { values[key] }
        set {
            if let newValue {
                if values.updateValue(newValue, forKey: key) == nil { keys.append(key) }
            } else if values.removeValue(forKey: key) != nil {
                keys.removeAll { $0 == key }
            }
        }
    }

    var text: String {
        var out = ""
        write(to: &out)
        return out
    }

    func write(to out: inout String) {
        out += "{"
        for (index, key) in keys.enumerated() {
            if index > 0 { out += "," }
            PanelJSON.writeString(key, to: &out)
            out += ":"
            values[key]!.write(to: &out)
        }
        out += "}"
    }
}
