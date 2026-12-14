import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// The composer's colours. The field and its buttons copy ChatGPT's composer,
/// measured off its screenshots.
enum ComposerColors {
    /// A notice above the field: `bg-gray-100` (`secondary/60` dark).
    static let notice = ChatColors.dynamic(0xF3F4F6, 0x2E3238, darkOpacity: 0.6)
    /// The reply's quote block: #F2F2F2.
    static let quote = ChatColors.dynamic(0xF2F2F2, 0x2E3238)
    /// The round send button at the end: #4AA5F8.
    static let action = ChatColors.dynamic(0x4AA5F8, 0x4AA5F8)
    /// The caret.
    static let caret = ChatColors.dynamic(0x52B9F8, 0x52B9F8)
    /// The plus, the mic and the typed text.
    static let glyph = ChatColors.dynamic(0x000000, 0xFFFFFF)
    /// The placeholder: #8D8D8D.
    static let placeholder = ChatColors.dynamic(0x8D8D8D, 0x9B9B9B)
}

/// The people and agents a composer offers while `@…` is typed: a glass
/// card as wide as the open composer (12pt in from each side), with its
/// corner and shadow.
struct ChannelMentionPicker: View {
    let candidates: [MentionCandidate]
    let onSelect: (MentionCandidate) -> Void

    var body: some View {
        if !candidates.isEmpty {
            // The 6pt above and below the rows scroll with them, so the
            // list runs to the card's edges rather than stopping short.
            Group {
                if candidates.count > 4 {
                    ScrollView { rows.padding(.vertical, 6) }.frame(height: 228)
                } else {
                    rows.padding(.vertical, 6)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .circular))
            .background { ComposerSurface() }
            .background { ComposerShadow() }
            .padding(.horizontal, 12)
            .accessibilityIdentifier("mention-picker")
        }
    }

    private var rows: some View {
        VStack(spacing: 0) {
            ForEach(candidates) { candidate in
                Button {
                    onSelect(candidate)
                } label: {
                    HStack(spacing: Tokens.Spacing.s) {
                        avatar(candidate)
                        Text(candidate.name).font(.inter(.subheadline, weight: .medium)).lineLimit(1)
                        if !candidate.isAgent, let email = candidate.email, !email.isEmpty {
                            Text(email).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                        if candidate.isAgent { AgentBadge() }
                    }
                    .padding(.horizontal, 17)
                    .padding(.vertical, Tokens.Spacing.s)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("mention-\(candidate.userID)")
            }
        }
    }

    @ViewBuilder
    private func avatar(_ candidate: MentionCandidate) -> some View {
        if candidate.isAgent {
            AgentAvatar(icon: candidate.agentIcon, size: 24)
        } else {
            ChatAvatar(name: candidate.name, url: candidate.picture, size: 24)
        }
    }
}

enum ComposerMotion {
    /// The keyboard's curve (UIKit's curve 7, as a spring), so the composer
    /// opens and closes with the keyboard rather than beside it.
    static let keyboard = Animation.interpolatingSpring(mass: 3, stiffness: 1000, damping: 500)
}

extension View {
    /// Keeps a conversation's bottom where it is relative to the composer
    /// (the list's bottom safe area) while that grows and shrinks.
    ///
    /// SwiftUI's bottom anchor (`defaultScrollAnchor(.bottom, for:
    /// .sizeChanges)`) follows a change of the bottom inset made in one step,
    /// such as the keyboard's, but not one SwiftUI animates frame by frame,
    /// such as the composer opening into its card on the keyboard's curve:
    /// the list kept its offset and the card slid over the last messages.
    /// So while the list rests at the bottom, every step of the inset takes
    /// it to the bottom again, at once, so it rides that same curve.
    /// Scrolled up, or while the person scrolls, it is left alone.
    @ViewBuilder
    func followsComposer() -> some View {
        if #available(iOS 18.0, *) {
            modifier(FollowsComposer())
        } else {
            self
        }
    }
}

@available(iOS 18.0, *)
private struct FollowsComposer: ViewModifier {
    @State private var position = ScrollPosition(edge: .bottom)
    @State private var scroll = Scroll()

    /// Read on every scroll step, so not state the view redraws for.
    private final class Scroll {
        /// The list rested at the bottom when the person last stopped
        /// scrolling, or reached it since without them: the inset's steps
        /// never change it.
        var pinned = true
        var phase = ScrollPhase.idle
        var gap: CGFloat = 0
    }

    private struct Geometry: Equatable {
        var inset: CGFloat
        /// How far the list is above its bottom.
        var gap: CGFloat
    }

    func body(content: Content) -> some View {
        content
            .defaultScrollAnchor(.bottom, for: .sizeChanges)
            .scrollPosition($position)
            .onScrollGeometryChange(for: Geometry.self) { geometry in
                let bottom = geometry.contentSize.height - geometry.containerSize.height - geometry.contentInsets.top
                return Geometry(inset: geometry.contentInsets.bottom, gap: max(0, bottom) - geometry.contentOffset.y)
            } action: { old, new in
                scroll.gap = new.gap
                // A jump to the bottom the app makes without animation (the
                // second one after a chat loads) ends no scroll phase, so
                // reaching the bottom while nobody scrolls pins it too.
                if scroll.phase == .idle, new.gap <= 2 { scroll.pinned = true }
                if new.inset != old.inset, scroll.pinned, scroll.phase == .idle {
                    var transaction = Transaction()
                    transaction.disablesAnimations = true
                    withTransaction(transaction) { position.scrollTo(edge: .bottom) }
                }
            }
            .onScrollPhaseChange { _, new in
                scroll.phase = new
                if new == .idle { scroll.pinned = scroll.gap <= 2 }
            }
    }
}

/// The message field, copied from ChatGPT's composer. Closed, it is a 48pt
/// glass pill 38pt in from each side: plus, the field, and at the end the
/// mic, which turns into the blue send button once there is something to
/// send. While the field has focus or holds text, or a notice or a file
/// sits above it, it opens into a glass card 12pt in from each side, with
/// the field on top and the buttons in a 48pt row below. Both shapes have a
/// 24pt corner, every button sits in a 48pt slot, and the text is the system
/// font at 17pt.
///
/// Opening and closing is one motion: `ComposerLayout` slides every part
/// from its closed place to its open place on the keyboard's own curve, so
/// the card shrinks and the buttons glide down with the keyboard.
struct GlassComposer<Notices: View>: View {
    let placeholder: String
    @Binding var text: String
    var focus: FocusState<Bool>.Binding
    let inputID: String
    /// A notice or files sit above the field: it stays open.
    let hasNotices: Bool
    /// The plus; nil leaves it out.
    let onAttach: (() -> Void)?
    /// The mic, in the send button's place while there is nothing to send;
    /// nil leaves it out.
    let onVoice: (() -> Void)?
    let canSend: Bool
    let sending: Bool
    let sendID: String
    let onSend: () -> Void
    @ViewBuilder let notices: () -> Notices

    /// 0 closed, 1 open; animated, so the layout passes through every step.
    @State private var progress: CGFloat
    /// The format bar sits above the composer.
    @State private var formatting = false
    /// The last format button tapped, for the field, which knows the selection.
    @State private var formatCommand: FormatCommand?
    /// The formats at the caret, which the format bar shows as on.
    @State private var activeFormats: Set<TextFormat> = []

    init(
        placeholder: String,
        text: Binding<String>,
        focus: FocusState<Bool>.Binding,
        inputID: String,
        hasNotices: Bool = false,
        onAttach: (() -> Void)? = nil,
        onVoice: (() -> Void)? = nil,
        canSend: Bool,
        sending: Bool,
        sendID: String,
        onSend: @escaping () -> Void,
        @ViewBuilder notices: @escaping () -> Notices
    ) {
        self.placeholder = placeholder
        self._text = text
        self.focus = focus
        self.inputID = inputID
        self.hasNotices = hasNotices
        self.onAttach = onAttach
        self.onVoice = onVoice
        self.canSend = canSend
        self.sending = sending
        self.sendID = sendID
        self.onSend = onSend
        self.notices = notices
        self._progress = State(initialValue: !text.wrappedValue.isEmpty || hasNotices ? 1 : 0)
    }

    private var isOpen: Bool { focus.wrappedValue || !text.isEmpty || hasNotices }

    var body: some View {
        VStack(spacing: 8) {
            if formatting {
                formatBar
                    .transition(.opacity.combined(with: .offset(y: 12)))
            }
            composer
        }
        // 12pt above the keyboard, as ChatGPT's (4 of them under the composer).
        .padding(.bottom, focus.wrappedValue ? 8 : 0)
        .animation(ComposerMotion.keyboard, value: focus.wrappedValue)
        .onChange(of: isOpen) { _, open in
            withAnimation(ComposerMotion.keyboard) { progress = open ? 1 : 0 }
            if !open {
                withAnimation(.snappy(duration: 0.25)) { formatting = false }
            }
        }
    }

    private var composer: some View {
        ComposerLayout(progress: progress, hasNotices: hasNotices, hasPlus: onAttach != nil) {
            ComposerShadow()
                .layoutValue(key: ComposerPart.self, value: .shadow)
            ComposerSurface()
                .contentShape(RoundedRectangle(cornerRadius: 24, style: .circular))
                .onTapGesture { focus.wrappedValue = true }
                .layoutValue(key: ComposerPart.self, value: .surface)
            if hasNotices {
                notices()
                    .layoutValue(key: ComposerPart.self, value: .notices)
            }
            if onAttach != nil {
                plus.layoutValue(key: ComposerPart.self, value: .plus)
            }
            tools
                .opacity(progress)
                .allowsHitTesting(isOpen)
                .layoutValue(key: ComposerPart.self, value: .tools)
            ComposerField(placeholder: placeholder, text: $text, focus: focus, inputID: inputID, command: formatCommand, active: $activeFormats)
                .layoutValue(key: ComposerPart.self, value: .field)
            actionButton.layoutValue(key: ComposerPart.self, value: .action)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composer")
    }

    /// The open row's buttons after plus: @ and the format toggle, which
    /// shows the format bar while it is on.
    private var tools: some View {
        HStack(spacing: 0) {
            ComposerToolButton(icon: "lucide-at-sign", label: ChatStrings.composerMentionSomeone, identifier: "composer-mention", action: mention)
            ComposerToolButton(icon: "lucide-baseline", label: ChatStrings.composerFormatting, identifier: "composer-format", selected: formatting) {
                withAnimation(.snappy(duration: 0.25)) { formatting.toggle() }
            }
        }
        .padding(.leading, onAttach == nil ? 0 : ComposerToolButton.width)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Bold, italic, underline, strike and code, as the platform's format
    /// toolbar: a 48pt glass row just above the composer, from its leading
    /// edge to the last button.
    private var formatBar: some View {
        HStack(spacing: 0) {
            ForEach(TextFormat.allCases, id: \.self) { format in
                ComposerToolButton(
                    icon: format.icon,
                    label: format.label,
                    identifier: "composer-format-\(format.identifier)",
                    selected: activeFormats.contains(format)
                ) {
                    focus.wrappedValue = true
                    formatCommand = FormatCommand(format: format)
                }
            }
        }
        .padding(.horizontal, 4)
        .frame(height: 48)
        .background { ComposerSurface() }
        .background { ComposerShadow() }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composer-format-bar")
    }

    /// Starts a mention at the end of the text, where the picker reads it.
    private func mention() {
        if MentionText.mentionQuery(text) == nil {
            let spaced = text.last.map(\.isWhitespace) ?? true
            text += spaced ? "@" : " @"
        }
        focus.wrappedValue = true
    }

    private var plus: some View {
        Button {
            onAttach?()
        } label: {
            PlusGlyph()
                .stroke(ComposerColors.glyph, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .frame(width: 18, height: 18)
                .frame(width: 48, height: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(ChatStrings.composerAttach)
        .accessibilityIdentifier("composer-attach")
    }

    /// The button at the end: send, a 32pt blue circle, once there is
    /// something to send; before that the mic, where there is one, or
    /// nothing.
    private var actionButton: some View {
        let send = canSend || sending
        return ZStack {
            if send {
                Button(action: onSend) {
                    ZStack {
                        Circle().fill(ComposerColors.action)
                        if sending {
                            ProgressView().controlSize(.small).tint(.white)
                        } else {
                            Image(systemName: "arrow.up")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(.white)
                        }
                    }
                    .frame(width: 32, height: 32)
                    .frame(width: 48, height: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(sending)
                .accessibilityLabel(ChatStrings.composerSend)
                .accessibilityIdentifier(sendID)
                .transition(.scale(scale: 0.6).combined(with: .opacity))
            } else if let onVoice {
                Button(action: onVoice) {
                    MicGlyph()
                        .stroke(ComposerColors.glyph, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                        .frame(width: 17, height: 22)
                        .frame(width: 48, height: 48)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(ChatStrings.composerRecordVoice)
                .accessibilityIdentifier("composer-mic")
                .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
        }
        .frame(width: 48, height: 48)
        .animation(.snappy(duration: 0.2), value: send)
    }
}

extension GlassComposer where Notices == EmptyView {
    init(
        placeholder: String,
        text: Binding<String>,
        focus: FocusState<Bool>.Binding,
        inputID: String,
        onAttach: (() -> Void)? = nil,
        onVoice: (() -> Void)? = nil,
        canSend: Bool,
        sending: Bool,
        sendID: String,
        onSend: @escaping () -> Void
    ) {
        self.init(
            placeholder: placeholder, text: text, focus: focus, inputID: inputID,
            onAttach: onAttach, onVoice: onVoice, canSend: canSend, sending: sending,
            sendID: sendID, onSend: onSend, notices: { EmptyView() }
        )
    }
}

/// A format button's request to the field, which alone knows the selection.
struct FormatCommand: Equatable {
    let id = UUID()
    let format: TextFormat
}

extension TextFormat {
    var icon: String {
        switch self {
        case .bold: "lucide-bold"
        case .italic: "lucide-italic"
        case .underline: "lucide-underline"
        case .strikethrough: "lucide-strikethrough"
        case .code: "lucide-code"
        }
    }

    var label: String {
        switch self {
        case .bold: ChatStrings.composerBold
        case .italic: ChatStrings.composerItalic
        case .underline: ChatStrings.composerUnderline
        case .strikethrough: ChatStrings.composerStrikethrough
        case .code: ChatStrings.composerCode
        }
    }

    var identifier: String {
        switch self {
        case .bold: "bold"
        case .italic: "italic"
        case .underline: "underline"
        case .strikethrough: "strikethrough"
        case .code: "code"
        }
    }
}

/// A Lucide icon in a 40pt slot of the composer's row; selected, it sits
/// on a grey circle, as the platform's active format toggle.
private struct ComposerToolButton: View {
    static let width: CGFloat = 40

    let icon: String
    let label: String
    let identifier: String
    var selected = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(icon)
                .renderingMode(.template)
                .resizable()
                .frame(width: 20, height: 20)
                .foregroundStyle(ComposerColors.glyph)
                .frame(width: 34, height: 34)
                .background(selected ? Color.primary.opacity(0.08) : .clear, in: Circle())
                .frame(width: Self.width, height: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }
}

/// The message field. From iOS 26 it is rich text: a format button turns
/// its format on or off for the selection, or for what is typed next, and
/// the text shows it as it is typed. Before that the field holds the
/// markers: from iOS 18 they go around the selection or at the caret,
/// before that at the end.
private struct ComposerField: View {
    let placeholder: String
    @Binding var text: String
    var focus: FocusState<Bool>.Binding
    let inputID: String
    let command: FormatCommand?
    @Binding var active: Set<TextFormat>

    var body: some View {
        if #available(iOS 26.0, *) {
            RichComposerField(placeholder: placeholder, text: $text, focus: focus, inputID: inputID, command: command, active: $active)
        } else if #available(iOS 18.0, *) {
            SelectingComposerField(placeholder: placeholder, text: $text, focus: focus, inputID: inputID, command: command)
        } else {
            TextField("", text: $text, prompt: ComposerFieldStyle.prompt(placeholder), axis: .vertical)
                .modifier(ComposerFieldStyle(focus: focus, inputID: inputID))
                .onChange(of: command) { _, command in
                    guard let command else { return }
                    let end = text.count
                    text = ComposerFormatting.apply(command.format, to: text, selection: end..<end).text
                }
        }
    }
}

@available(iOS 18.0, *)
private struct SelectingComposerField: View {
    let placeholder: String
    @Binding var text: String
    var focus: FocusState<Bool>.Binding
    let inputID: String
    let command: FormatCommand?

    @State private var selection: TextSelection?

    var body: some View {
        TextField("", text: $text, selection: $selection, prompt: ComposerFieldStyle.prompt(placeholder), axis: .vertical)
            .modifier(ComposerFieldStyle(focus: focus, inputID: inputID))
            .onChange(of: command) { _, command in
                guard let command else { return }
                let result = ComposerFormatting.apply(command.format, to: text, selection: selected)
                text = result.text
                let lower = result.text.index(result.text.startIndex, offsetBy: result.selection.lowerBound)
                let upper = result.text.index(result.text.startIndex, offsetBy: result.selection.upperBound)
                selection = lower == upper ? TextSelection(insertionPoint: lower) : TextSelection(range: lower..<upper)
            }
    }

    /// The selection as character offsets; the end of the text when there is none.
    private var selected: Range<Int> {
        let end = text.count
        guard let selection else { return end..<end }
        let range: Range<String.Index>
        switch selection.indices {
        case let .selection(value): range = value
        case let .multiSelection(set): guard let first = set.ranges.first else { return end..<end }; range = first
        @unknown default: return end..<end
        }
        guard range.lowerBound >= text.startIndex, range.upperBound <= text.endIndex else { return end..<end }
        return text.distance(from: text.startIndex, to: range.lowerBound)..<text.distance(from: text.startIndex, to: range.upperBound)
    }
}

/// The formats a run of the composer's rich text is in; the font, lines
/// and fill only show them.
enum ComposerFormatsKey: CodableAttributedStringKey {
    typealias Value = Set<TextFormat>
    static let name = "weldComposerFormats"
}

/// The composer's rich text and the message text (the platform's markers)
/// it stands for.
enum ComposerRichText {
    static let size: CGFloat = 17
    private static let order: [TextFormat] = [.bold, .italic, .underline, .strikethrough, .code]

    /// How a run in `formats` looks.
    static func font(_ formats: Set<TextFormat>) -> Font? {
        if formats.contains(.code) { return .system(size: size - 1, design: .monospaced) }
        guard formats.contains(.bold) || formats.contains(.italic) else { return nil }
        let font = Font.system(size: size, weight: formats.contains(.bold) ? .semibold : .regular)
        return formats.contains(.italic) ? font.italic() : font
    }

    static func line(_ formats: Set<TextFormat>, _ format: TextFormat) -> Text.LineStyle? {
        formats.contains(format) ? .single : nil
    }

    static func fill(_ formats: Set<TextFormat>) -> Color? {
        formats.contains(.code) ? Color.primary.opacity(0.08) : nil
    }

    /// A run's attributes for `formats`: the key, and how it looks.
    static func style(_ container: inout AttributeContainer, _ formats: Set<TextFormat>) {
        typealias SwiftUIKeys = AttributeScopes.SwiftUIAttributes
        container[ComposerFormatsKey.self] = formats.isEmpty ? nil : formats
        container[SwiftUIKeys.FontAttribute.self] = font(formats)
        container[SwiftUIKeys.UnderlineStyleAttribute.self] = line(formats, .underline)
        container[SwiftUIKeys.StrikethroughStyleAttribute.self] = line(formats, .strikethrough)
        container[SwiftUIKeys.BackgroundColorAttribute.self] = fill(formats)
    }

    /// The message text as rich text.
    static func attributed(_ markdown: String) -> AttributedString {
        var result = AttributedString()
        for run in MessageMarkup.runs(markdown) {
            var part = AttributedString(run.text)
            var container = AttributeContainer()
            style(&container, run.formats)
            part.setAttributes(container)
            result += part
        }
        return result
    }

    /// The rich text as message text. Formats open and close as a stack
    /// (code innermost, being literal), and a marker never sits against a
    /// space on its inner side: edge spaces move outside it.
    static func markdown(_ text: AttributedString) -> String {
        var out = ""
        var open: [TextFormat] = []

        func close(_ count: Int) {
            guard count > 0 else { return }
            var trailing = ""
            while let last = out.last, last.isWhitespace { trailing.insert(out.removeLast(), at: trailing.startIndex) }
            for format in open.suffix(count).reversed() { out += format.marker }
            open.removeLast(count)
            out += trailing
        }

        for run in text.runs {
            let value = String(text.characters[run.range])
            let formats = run[ComposerFormatsKey.self] ?? []
            // Spaces alone change nothing: they take the formats around them.
            if value.allSatisfy(\.isWhitespace) {
                out += value
                continue
            }
            let kept = open.prefix { formats.contains($0) }.count
            close(open.count - kept)
            let opening = order.filter { formats.contains($0) && !open.contains($0) }
            var body = Substring(value)
            if !opening.isEmpty {
                while let first = body.first, first.isWhitespace { out.append(first); body.removeFirst() }
                for format in opening { out += format.marker }
                open += opening
            }
            out += body
        }
        close(open.count)
        return out
    }

    /// The formats in force at the selection: at a caret, what is typed
    /// next gets; over a range, what every part of it has.
    @available(iOS 26.0, *)
    static func formats(_ selection: AttributedTextSelection, in text: AttributedString) -> Set<TextFormat> {
        if case .insertionPoint = selection.indices(in: text) {
            return selection.typingAttributes(in: text)[ComposerFormatsKey.self] ?? []
        }
        var common: Set<TextFormat>?
        for formats in selection.attributes(in: text)[ComposerFormatsKey.self] {
            common = common.map { $0.intersection(formats ?? []) } ?? (formats ?? [])
        }
        return common ?? []
    }
}

/// What the rich field keeps: the formats, and the looks that follow from
/// them, so the editor neither drops the formats nor takes in fonts or
/// colours pasted from elsewhere.
@available(iOS 26.0, *)
struct ComposerFormattingDefinition: AttributedTextFormattingDefinition {
    struct Scope: AttributeScope {
        let formats: ComposerFormatsKey
        let font: AttributeScopes.SwiftUIAttributes.FontAttribute
        let underlineStyle: AttributeScopes.SwiftUIAttributes.UnderlineStyleAttribute
        let strikethroughStyle: AttributeScopes.SwiftUIAttributes.StrikethroughStyleAttribute
        let backgroundColor: AttributeScopes.SwiftUIAttributes.BackgroundColorAttribute
    }

    var body: some AttributedTextFormattingDefinition<Scope> {
        FontFollowsFormats()
        UnderlineFollowsFormats()
        StrikethroughFollowsFormats()
        FillFollowsFormats()
    }

    struct FontFollowsFormats: AttributedTextValueConstraint {
        typealias Scope = ComposerFormattingDefinition.Scope
        typealias AttributeKey = AttributeScopes.SwiftUIAttributes.FontAttribute
        func constrain(_ container: inout Attributes) {
            container[AttributeKey.self] = ComposerRichText.font(container[ComposerFormatsKey.self] ?? [])
        }
    }

    struct UnderlineFollowsFormats: AttributedTextValueConstraint {
        typealias Scope = ComposerFormattingDefinition.Scope
        typealias AttributeKey = AttributeScopes.SwiftUIAttributes.UnderlineStyleAttribute
        func constrain(_ container: inout Attributes) {
            container[AttributeKey.self] = ComposerRichText.line(container[ComposerFormatsKey.self] ?? [], .underline)
        }
    }

    struct StrikethroughFollowsFormats: AttributedTextValueConstraint {
        typealias Scope = ComposerFormattingDefinition.Scope
        typealias AttributeKey = AttributeScopes.SwiftUIAttributes.StrikethroughStyleAttribute
        func constrain(_ container: inout Attributes) {
            container[AttributeKey.self] = ComposerRichText.line(container[ComposerFormatsKey.self] ?? [], .strikethrough)
        }
    }

    struct FillFollowsFormats: AttributedTextValueConstraint {
        typealias Scope = ComposerFormattingDefinition.Scope
        typealias AttributeKey = AttributeScopes.SwiftUIAttributes.BackgroundColorAttribute
        func constrain(_ container: inout Attributes) {
            container[AttributeKey.self] = ComposerRichText.fill(container[ComposerFormatsKey.self] ?? [])
        }
    }
}

/// The rich message field. A hidden `Text` of the same content gives it
/// its height, one line up to six, and the editor fills that, scrolling
/// past six lines.
@available(iOS 26.0, *)
private struct RichComposerField: View {
    let placeholder: String
    @Binding var text: String
    var focus: FocusState<Bool>.Binding
    let inputID: String
    let command: FormatCommand?
    @Binding var active: Set<TextFormat>

    @State private var rich: AttributedString
    @State private var selection = AttributedTextSelection()
    /// The message text `rich` last stood for, so each side only follows
    /// the other's changes.
    @State private var synced: String

    init(placeholder: String, text: Binding<String>, focus: FocusState<Bool>.Binding, inputID: String, command: FormatCommand?, active: Binding<Set<TextFormat>>) {
        self.placeholder = placeholder
        self._text = text
        self.focus = focus
        self.inputID = inputID
        self.command = command
        self._active = active
        self._rich = State(initialValue: ComposerRichText.attributed(text.wrappedValue))
        self._synced = State(initialValue: text.wrappedValue)
    }

    var body: some View {
        Text(measure)
            .font(.system(size: ComposerRichText.size))
            .lineLimit(1...6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .hidden()
            .overlay(alignment: .topLeading) {
                if rich.characters.isEmpty {
                    ComposerFieldStyle.prompt(placeholder)
                        .font(.system(size: ComposerRichText.size))
                        .lineLimit(1)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .overlay {
                TextEditor(text: $rich, selection: $selection)
                    .attributedTextFormattingDefinition(ComposerFormattingDefinition())
                    .font(.system(size: ComposerRichText.size))
                    .foregroundStyle(ComposerColors.glyph)
                    .tint(ComposerColors.caret)
                    .scrollContentBackground(.hidden)
                    // UITextView's own insets, so the text sits where the hidden copy does.
                    .padding(.horizontal, -5)
                    .padding(.vertical, -8)
                    .focused(focus)
                    .accessibilityLabel(placeholder)
                    .accessibilityIdentifier(inputID)
            }
            .onChange(of: rich) { _, rich in
                let markdown = ComposerRichText.markdown(rich)
                if markdown != synced {
                    synced = markdown
                    text = markdown
                }
                // Emptied, the editor types plain again; so do the buttons.
                if rich.characters.isEmpty {
                    selection = AttributedTextSelection(insertionPoint: rich.startIndex)
                }
                active = ComposerRichText.formats(selection, in: rich)
            }
            .onChange(of: text) { _, text in
                guard text != synced else { return }
                synced = text
                rich = ComposerRichText.attributed(text)
                selection = AttributedTextSelection(insertionPoint: rich.endIndex)
            }
            .onChange(of: selection) { _, selection in
                active = ComposerRichText.formats(selection, in: rich)
            }
            .onChange(of: command) { _, command in
                guard let command else { return }
                toggle(command.format)
            }
    }

    /// The hidden copy: the text, or one line while it is empty, with a
    /// space after a final line break so that line counts.
    private var measure: AttributedString {
        if rich.characters.isEmpty { return AttributedString(" ") }
        if rich.characters.last?.isNewline == true { return rich + AttributedString(" ") }
        return rich
    }

    /// On for the selection, or the caret's next typing, unless all of it
    /// has it already; then off.
    private func toggle(_ format: TextFormat) {
        let on = !ComposerRichText.formats(selection, in: rich).contains(format)
        rich.transformAttributes(in: &selection) { container in
            var formats = container[ComposerFormatsKey.self] ?? []
            if on { formats.insert(format) } else { formats.remove(format) }
            ComposerRichText.style(&container, formats)
        }
        active = ComposerRichText.formats(selection, in: rich)
    }
}

/// The field's look: the system font at 17pt, ChatGPT's colours, up to six lines.
private struct ComposerFieldStyle: ViewModifier {
    var focus: FocusState<Bool>.Binding
    let inputID: String

    static func prompt(_ placeholder: String) -> Text {
        Text(placeholder).foregroundStyle(ComposerColors.placeholder)
    }

    func body(content: Content) -> some View {
        content
            .font(.system(size: 17))
            .foregroundStyle(ComposerColors.glyph)
            .tint(ComposerColors.caret)
            .lineLimit(1...6)
            .focused(focus)
            .submitLabel(.return)
            .accessibilityIdentifier(inputID)
    }
}

/// What a view is in `ComposerLayout`.
private enum ComposerPart: LayoutValueKey {
    static let defaultValue = Role.field

    enum Role { case shadow, surface, notices, plus, tools, field, action }
}

/// Places the composer's parts for a step between closed (0) and open (1).
/// Each part has a closed frame and an open frame, measured off ChatGPT's
/// screenshots, and sits on the straight line between them, so the glass
/// grows, the field rises and the buttons drop in one movement. It takes
/// the full width and draws the glass inside it.
private struct ComposerLayout: Layout {
    var progress: CGFloat
    let hasNotices: Bool
    let hasPlus: Bool

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    private struct Frames {
        var surface: CGRect
        var notices: CGRect
        var plus: CGRect
        var tools: CGRect
        var field: CGRect
        var action: CGRect
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 402
        return CGSize(width: width, height: frames(width: width, subviews: subviews).surface.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let frames = frames(width: bounds.width, subviews: subviews)
        for subview in subviews {
            let frame: CGRect
            switch subview[ComposerPart.self] {
            case .shadow, .surface: frame = frames.surface
            case .notices: frame = frames.notices
            case .plus: frame = frames.plus
            case .tools: frame = frames.tools
            case .field: frame = frames.field
            case .action: frame = frames.action
            }
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                proposal: ProposedViewSize(width: frame.width, height: frame.height)
            )
        }
    }

    private func frames(width: CGFloat, subviews: Subviews) -> Frames {
        let field = subviews.first { $0[ComposerPart.self] == .field }
        let notices = subviews.first { $0[ComposerPart.self] == .notices }
        let slot: CGFloat = 48

        // Closed: a 48pt pill 38pt in from each side.
        let closedWidth = max(0, width - 76)
        let closedFieldX: CGFloat = hasPlus ? 49.5 : 17
        let closedFieldWidth = max(0, closedWidth - closedFieldX - slot - 6)
        let closedFieldHeight = field?.sizeThatFits(ProposedViewSize(width: closedFieldWidth, height: nil)).height ?? 20.33
        let closedSurface = CGRect(x: 38, y: 0, width: closedWidth, height: slot)
        let closedField = CGRect(x: 38 + closedFieldX, y: (slot - closedFieldHeight) / 2, width: closedFieldWidth, height: closedFieldHeight)

        // Open: a card 12pt in from each side; the notices, the field with
        // its first baseline 33pt down, and the buttons' row.
        let openWidth = max(0, width - 24)
        let noticesHeight = notices?.sizeThatFits(ProposedViewSize(width: openWidth, height: nil)).height ?? 0
        let openFieldTop: CGFloat = hasNotices ? 12 + noticesHeight + 8 : 17.33
        let openFieldWidth = max(0, openWidth - 34)
        let openFieldHeight = field?.sizeThatFits(ProposedViewSize(width: openFieldWidth, height: nil)).height ?? 20.33
        let openHeight = openFieldTop + openFieldHeight + 6.33 + slot
        let openSurface = CGRect(x: 12, y: 0, width: openWidth, height: openHeight)
        let openField = CGRect(x: 12 + 17, y: openFieldTop, width: openFieldWidth, height: openFieldHeight)

        let t = min(max(progress, 0), 1)
        func mix(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * t }
        func mix(_ a: CGRect, _ b: CGRect) -> CGRect {
            CGRect(x: mix(a.minX, b.minX), y: mix(a.minY, b.minY), width: mix(a.width, b.width), height: mix(a.height, b.height))
        }
        /// A 48pt slot centred `inset` in from the surface's leading or trailing edge, mid-pill closed, mid-row open.
        func button(fromLeading inset: CGFloat) -> CGRect {
            let x = mix(closedSurface.minX + inset, openSurface.minX + inset)
            let y = mix(slot / 2, openHeight - slot / 2)
            return CGRect(x: x - slot / 2, y: y - slot / 2, width: slot, height: slot)
        }
        func button(fromTrailing inset: CGFloat) -> CGRect {
            let x = mix(closedSurface.maxX - inset, openSurface.maxX - inset)
            let y = mix(slot / 2, openHeight - slot / 2)
            return CGRect(x: x - slot / 2, y: y - slot / 2, width: slot, height: slot)
        }

        let surface = mix(closedSurface, openSurface)
        let plus = button(fromLeading: 24)
        // From 4pt in, so a 40pt tool sits where the plus does, to the send slot.
        let tools = CGRect(x: surface.minX + 4, y: plus.minY, width: max(0, surface.width - 4 - slot), height: slot)
        return Frames(
            surface: surface,
            notices: CGRect(x: surface.minX, y: 12, width: surface.width, height: noticesHeight),
            plus: plus,
            tools: tools,
            field: mix(closedField, openField),
            action: button(fromTrailing: 24)
        )
    }
}

/// The composer's surface: Liquid Glass, or a white card before iOS 26.
/// The recording bar wears it too.
struct ComposerSurface: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .circular)
        if #available(iOS 26.0, *) {
            Color.clear.glassEffect(.regular, in: shape)
        } else {
            shape.fill(Tokens.Palette.background)
                .overlay(shape.stroke(Tokens.Palette.border, lineWidth: 1))
        }
    }
}

/// ChatGPT's shadow under the composer, fitted to its screenshot: black at
/// 6.2%, blurred 15pt, 5pt down. Drawn only outside the shape, so the glass
/// shows the messages behind it rather than a shadow.
struct ComposerShadow: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .circular)
        // The caster sits 1pt inside the cut-out, so no edge of it shows.
        shape.inset(by: 1)
            .fill(.black)
            .shadow(color: .black.opacity(0.062), radius: 15, y: 5)
            .mask {
                Rectangle()
                    .padding(-80)
                    .overlay { shape.blendMode(.destinationOut) }
                    .compositingGroup()
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// ChatGPT's plus: two 16pt strokes crossing in an 18pt square.
private struct PlusGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY + 1))
        path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY - 1))
        path.move(to: CGPoint(x: rect.minX + 1, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.maxX - 1, y: rect.midY))
        return path
    }
}

/// ChatGPT's mic, measured in its 17 × 22pt box: an 8pt-wide capsule, an
/// arc of radius 8 under it that starts 23° below level, and a stem.
private struct MicGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 17
        let sy = rect.height / 22
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy)
        }
        var path = Path()
        path.addRoundedRect(
            in: CGRect(origin: point(4.5, 1), size: CGSize(width: 8 * sx, height: 12.67 * sy)),
            cornerSize: CGSize(width: 4 * sx, height: 4 * sx),
            style: .circular
        )
        let center = point(8.5, 9.67)
        let radius = 8 * sx
        let start = Angle.degrees(23)
        path.move(to: CGPoint(x: center.x + radius * cos(start.radians), y: center.y + radius * sin(start.radians)))
        path.addArc(center: center, radius: radius, startAngle: start, endAngle: .degrees(157), clockwise: false)
        path.move(to: point(8.5, 17.67))
        path.addLine(to: point(8.5, 21))
        return path
    }
}

/// A strip above the field about the next message (what it replies to,
/// that it edits one, a suggestion): `rounded-[10px]` on `gray-100`, 13pt,
/// a grey icon, and a close button.
struct ComposerNotice<Content: View, Actions: View>: View {
    let symbol: String
    let dismissLabel: String
    let dismissID: String
    let onDismiss: () -> Void
    @ViewBuilder var actions: () -> Actions
    @ViewBuilder var content: () -> Content

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(Tokens.Palette.mutedForeground)
            content()
                .font(.inter(size: 13))
                .foregroundStyle(Tokens.Palette.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
            actions()
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(dismissLabel)
            .accessibilityIdentifier(dismissID)
        }
        .padding(.leading, Tokens.Spacing.m)
        .padding(.trailing, 4)
        .padding(.vertical, 4)
        .frame(minHeight: 36)
        .background(ComposerColors.notice, in: RoundedRectangle(cornerRadius: 10))
        .padding(.bottom, 4)
    }
}

extension ComposerNotice where Actions == EmptyView {
    init(symbol: String, dismissLabel: String, dismissID: String, onDismiss: @escaping () -> Void, @ViewBuilder content: @escaping () -> Content) {
        self.init(symbol: symbol, dismissLabel: dismissLabel, dismissID: dismissID, onDismiss: onDismiss, actions: { EmptyView() }, content: content)
    }
}

/// The bottom of a conversation: the mention picker, who is typing, the
/// archived notice, and the glass composer (the edit, thread and reply
/// notices, the files about to be sent, the field, and attach, record and
/// send), or the recording bar. Nothing behind it: the messages scroll
/// under the glass.
struct ChannelComposer: View {
    @Bindable var model: ChannelModel
    let kind: ConversationKind
    let name: String
    let candidates: [MentionCandidate]
    let isArchived: Bool
    var focus: FocusState<Bool>.Binding
    let onSend: () -> Void
    let onStartRecording: () -> Void
    let onSendVoice: () -> Void
    let onContinueInThread: () -> Void
    let onUnarchive: () -> Void

    @State private var showAttach = false

    var body: some View {
        VStack(spacing: Tokens.Spacing.xs) {
            if model.mentionQuery != nil, !model.isRecording {
                ChannelMentionPicker(candidates: candidates) { candidate in
                    model.insertMention(userID: candidate.userID)
                }
            }
            Group {
                if let room = model.room, let typing = ChatLogic.typingLabel(room.typingUserIDs, names: model.names) {
                    Text(typing)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, Tokens.Spacing.m)
                        .accessibilityIdentifier("typing-indicator")
                }
                if isArchived { archivedBanner }
            }
            .padding(.horizontal, Tokens.Spacing.s)
            if model.isRecording {
                RecordingBar(
                    recorder: model.recorder,
                    sending: model.sendingVoiceDuration != nil,
                    frozenDuration: model.sendingVoiceDuration,
                    onCancel: { model.recorder.cancel() },
                    onSend: onSendVoice
                )
                // Where the closed composer's pill is, so it swaps in place.
                .padding(.horizontal, 38)
            } else {
                composer
            }
        }
        // Just above the home bar; the composer adds 8 above the keyboard.
        .padding(.bottom, 4)
        // Typing: the draft, the room's "typing", the mention picker.
        .onChange(of: model.input) { _, text in model.inputChanged(text) }
        .attachmentPicker(isPresented: $showAttach) { files in
            model.pendingFiles.append(contentsOf: files)
        }
    }

    private var composer: some View {
        let editing = model.editing != nil
        let reply = editing ? nil : model.replyTo
        let hasNotices = editing || model.showThreadSuggestion || reply != nil || !model.pendingFiles.isEmpty
        return GlassComposer(
            placeholder: ChannelRules.placeholder(kind: kind, name: name),
            text: $model.input,
            focus: focus,
            inputID: "composer-input",
            hasNotices: hasNotices,
            onAttach: editing ? nil : {
                focus.wrappedValue = false
                showAttach = true
            },
            onVoice: editing ? nil : onStartRecording,
            canSend: (model.canSend || editing) && !model.uploading,
            sending: model.uploading,
            sendID: "composer-send",
            onSend: onSend
        ) {
            VStack(spacing: 0) {
                Group {
                    if editing {
                        ComposerNotice(symbol: "pencil", dismissLabel: CoreStrings.commonCancel, dismissID: "edit-cancel", onDismiss: { model.cancelEdit() }) {
                            Text(ChatStrings.channelEditingMessage).lineLimit(1)
                        }
                    }
                    if model.showThreadSuggestion {
                        ComposerNotice(
                            symbol: "bubble.left.and.bubble.right",
                            dismissLabel: ChatStrings.channelDismissThreadSuggestion,
                            dismissID: "thread-suggestion-dismiss",
                            onDismiss: { model.dismissThreadSuggestion() },
                            actions: {
                                Button(action: onContinueInThread) {
                                    Text(ChatStrings.channelCreateThread).font(.inter(size: 12, weight: .medium))
                                }
                                .buttonStyle(.borderedProminent)
                                .controlSize(.mini)
                                .accessibilityIdentifier("thread-suggestion-create")
                            }
                        ) {
                            Text(ChatStrings.channelThreadSuggestion).lineLimit(2)
                        }
                    }
                    if let reply {
                        replyNotice(reply, first: !editing && !model.showThreadSuggestion)
                    }
                }
                .padding(.horizontal, 12)
                PendingFilesBar(files: model.pendingFiles) { file in
                    model.pendingFiles.removeAll { $0.id == file.id }
                }
            }
        }
    }

    /// What the next message answers, quoted as ChatGPT and Grok do: a
    /// 40pt grey block with 14pt corners, a turn arrow, the author's first name, the start of
    /// their message, and close. The author is still mentioned, as before.
    private func replyNotice(_ reply: ReplyReference, first: Bool) -> some View {
        HStack(spacing: 6) {
            Image("lucide-corner-down-right")
                .renderingMode(.template)
                .resizable()
                .frame(width: 15, height: 15)
                .foregroundStyle(Tokens.Palette.mutedForeground)
            Text(reply.authorName.split(separator: " ").first.map(String.init) ?? reply.authorName)
                .font(.inter(size: 13, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .lineLimit(1)
                .layoutPriority(1)
            Text("· " + ChatLogic.replyQuoteText(reply, names: model.names))
                .font(.inter(size: 13))
                .foregroundStyle(Tokens.Palette.foreground.opacity(0.75))
                .lineLimit(1)
            Button(action: model.cancelReply) {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(width: 24, height: 24)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ChatStrings.channelCancelReply)
            .accessibilityIdentifier("reply-cancel")
        }
        .padding(.leading, 10)
        .padding(.trailing, 6)
        .padding(.vertical, 8)
        .background(ComposerColors.quote, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(ChatStrings.channelReplyingTo(name: reply.authorName))
        .frame(maxWidth: .infinity, alignment: .leading)
        // 8pt from the composer's sides, not the notices' 12, and from its
        // top when nothing is above it.
        .padding(.horizontal, -4)
        .padding(.top, first ? -4 : 0)
        .padding(.bottom, 4)
    }

    private var archivedBanner: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "archivebox").foregroundStyle(Tokens.Palette.mutedForeground)
            Text(ChatStrings.channelArchivedNotice).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.mutedForeground)
            Spacer(minLength: 0)
            Button(ChatStrings.channelUnarchive, action: onUnarchive)
                .font(.inter(.subheadline, weight: .semibold))
                .accessibilityIdentifier("channel-unarchive")
        }
        .padding(.horizontal, Tokens.Spacing.s)
        .padding(.vertical, Tokens.Spacing.xs)
        .overlay(alignment: .top) { Rectangle().fill(Tokens.Palette.border).frame(height: 1) }
    }
}
