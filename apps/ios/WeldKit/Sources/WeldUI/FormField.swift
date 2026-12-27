import SwiftUI

// The form of a page that adds or edits a record: outlined boxes with the
// field's name inside, under headings, and dashed rows for what can be added.
// The icons (`lucide-info`, `lucide-plus`) come from the app's own catalog.

private enum FormMetrics {
    /// Every one-line box is as high, empty or filled, so typing moves nothing.
    static let height: CGFloat = 60
    static let inset: CGFloat = 16
    static let shape = RoundedRectangle(cornerRadius: Tokens.Radius.xlarge, style: .continuous)
    static let line = Tokens.Palette.mutedForeground.opacity(0.5)
}

/// The outlined box around one thing that is typed or picked, darker while it
/// is typed in and red with an `error`. The error stands in the `hint`'s place.
public struct FormBox<Content: View>: View {
    private let focused: Bool
    private let hint: String?
    private let error: String?
    private let content: Content

    public init(focused: Bool = false, hint: String? = nil, error: String? = nil, @ViewBuilder content: () -> Content) {
        self.focused = focused
        self.hint = hint
        self.error = error
        self.content = content()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            content
                .frame(maxWidth: .infinity, minHeight: FormMetrics.height, alignment: .leading)
                .background(Tokens.Palette.secondary, in: FormMetrics.shape)
                .overlay { FormMetrics.shape.strokeBorder(line, lineWidth: 1.5) }
                .contentShape(FormMetrics.shape)
            if let note = error ?? hint {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(decorative: "lucide-info")
                        .resizable()
                        .frame(width: 14, height: 14)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                    Text(note)
                        .font(.inter(size: 13))
                        .fixedSize(horizontal: false, vertical: true)
                }
                .foregroundStyle(error == nil ? Tokens.Palette.mutedForeground : Tokens.Status.danger)
                .padding(.horizontal, FormMetrics.inset)
            }
        }
    }

    private var line: Color {
        if error != nil { return Tokens.Status.danger }
        return focused ? Tokens.Palette.foreground : FormMetrics.line
    }
}

/// How a form's value is typed.
public enum FormInputStyle: Equatable, Sendable {
    case line
    /// Dots.
    case secure
    /// Grows with its text, from this many lines.
    case lines(Int)
}

/// The typing part of a box, for a `FormBox` an app fills itself.
public struct FormInput: View {
    private let name: String
    private let tag: String
    @Binding private var text: String
    private let placeholder: String
    private let style: FormInputStyle
    private let monospaced: Bool
    private let focus: FocusState<Bool>.Binding

    /// `name` is what VoiceOver calls it.
    public init(
        name: String,
        tag: String,
        text: Binding<String>,
        placeholder: String = "",
        style: FormInputStyle = .line,
        monospaced: Bool = false,
        focus: FocusState<Bool>.Binding
    ) {
        self.name = name
        self.tag = tag
        _text = text
        self.placeholder = placeholder
        self.style = style
        self.monospaced = monospaced
        self.focus = focus
    }

    public var body: some View {
        Group {
            switch style {
            case .line: TextField(name, text: $text, prompt: prompt)
            case .secure: SecureField(name, text: $text, prompt: prompt)
            case let .lines(count): TextField(name, text: $text, prompt: prompt, axis: .vertical).lineLimit(count...)
            }
        }
        .font(monospaced && !text.isEmpty ? .system(size: 17, weight: .medium, design: .monospaced) : .inter(size: 17))
        .foregroundStyle(Tokens.Palette.foreground)
        .focused(focus)
        // Dots, a monospaced value and a placeholder are as high.
        .frame(minHeight: 22, alignment: .leading)
        .accessibilityLabel(name)
        .accessibilityIdentifier(tag)
    }

    private var prompt: Text {
        Text(placeholder).foregroundStyle(Tokens.Palette.mutedForeground.opacity(0.7))
    }
}

/// The small name at the top of a box that holds something.
public struct FormLabel: View {
    private let text: String

    public init(_ text: String) { self.text = text }

    public var body: some View {
        Text(text)
            .font(.inter(size: 13))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .lineLimit(1)
    }
}

/// A box that is typed in. Empty, its label fills it; typed in or filled, the
/// label stands small above the value. A tap anywhere in the box starts
/// typing. `leading` is a mark before the text, `note` stands behind the small
/// label (a password's strength) and `trailing` holds buttons (show).
public struct FormField<Leading: View, Note: View, Trailing: View>: View {
    private let label: String
    private let required: Bool
    private let tag: String
    @Binding private var text: String
    private let placeholder: String
    private let style: FormInputStyle
    private let monospaced: Bool
    private let hint: String?
    private let error: String?
    private let startsFocused: Bool
    private let focusRequest: Int
    private let leading: Leading
    private let note: Note
    private let trailing: Trailing

    @FocusState private var focused: Bool

    /// `required` puts a star behind the label. `startsFocused` is for a field
    /// that was just added; every change of `focusRequest` starts typing in it.
    public init(
        _ label: String,
        required: Bool = false,
        tag: String,
        text: Binding<String>,
        placeholder: String = "",
        style: FormInputStyle = .line,
        monospaced: Bool = false,
        hint: String? = nil,
        error: String? = nil,
        startsFocused: Bool = false,
        focusRequest: Int = 0,
        @ViewBuilder leading: () -> Leading = { EmptyView() },
        @ViewBuilder note: () -> Note = { EmptyView() },
        @ViewBuilder trailing: () -> Trailing = { EmptyView() }
    ) {
        self.label = label
        self.required = required
        self.tag = tag
        _text = text
        self.placeholder = placeholder
        self.style = style
        self.monospaced = monospaced
        self.hint = hint
        self.error = error
        self.startsFocused = startsFocused
        self.focusRequest = focusRequest
        self.leading = leading()
        self.note = note()
        self.trailing = trailing()
    }

    public var body: some View {
        FormBox(focused: focused, hint: hint, error: error) {
            HStack(alignment: .top, spacing: 0) {
                leading.frame(height: FormMetrics.height)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Tokens.Spacing.s) {
                        FormLabel(shownLabel).accessibilityHidden(true)
                        if !text.isEmpty { note }
                    }
                    .opacity(raised ? 1 : 0)
                    FormInput(
                        name: label, tag: tag, text: $text, placeholder: raised ? placeholder : "",
                        style: style, monospaced: monospaced, focus: $focused
                    )
                }
                .padding(.vertical, 9)
                .frame(maxWidth: .infinity, minHeight: FormMetrics.height, alignment: .leading)
                .overlay(alignment: tall ? .topLeading : .leading) {
                    Text(shownLabel)
                        .font(.inter(size: 17))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                        .padding(.top, tall ? 19 : 0)
                        .opacity(raised ? 0 : 1)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, FormMetrics.inset)
                .contentShape(Rectangle())
                .onTapGesture { focused = true }
                trailing.frame(height: FormMetrics.height)
            }
        }
        .animation(.easeOut(duration: 0.15), value: raised)
        .onAppear { if startsFocused { focused = true } }
        .onChange(of: focusRequest) { focused = true }
    }

    private var shownLabel: String { required ? "\(label)*" : label }
    private var raised: Bool { focused || !text.isEmpty }

    /// A box of several lines has its label where the text starts.
    private var tall: Bool {
        if case let .lines(count) = style { return count > 1 }
        return false
    }
}

/// The name over a group of boxes.
public struct FormHeading: View {
    private let title: String

    public init(_ title: String) { self.title = title }

    public var body: some View {
        Text(title)
            .font(.inter(size: 17, weight: .semibold))
            .foregroundStyle(Tokens.Palette.foreground)
            .padding(.top, Tokens.Spacing.m)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The dashed box that adds something to the form, as a button's or menu's
/// label with `FormPressStyle`.
public struct FormAddLabel: View {
    private let title: String

    public init(_ title: String) { self.title = title }

    public var body: some View {
        HStack(spacing: 14) {
            Image(decorative: "lucide-plus").resizable().frame(width: 22, height: 22)
            Text(title).font(.inter(size: 16, weight: .medium))
            Spacer(minLength: 0)
        }
        .foregroundStyle(Tokens.Palette.foreground)
        .padding(.horizontal, FormMetrics.inset)
        .frame(maxWidth: .infinity, minHeight: FormMetrics.height)
        .overlay { FormMetrics.shape.strokeBorder(FormMetrics.line, style: StrokeStyle(lineWidth: 1.2, dash: [6, 5])) }
        .contentShape(FormMetrics.shape)
    }
}

/// A button over the form's whole width that belongs to the box above it, as a
/// button's label with `FormPressStyle`.
public struct FormButtonLabel: View {
    private let title: String

    public init(_ title: String) { self.title = title }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        Text(title)
            .font(.inter(size: 15, weight: .semibold))
            .foregroundStyle(Tokens.Palette.foreground)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Tokens.Palette.secondary, in: shape)
            .overlay { shape.strokeBorder(Tokens.Palette.input, lineWidth: 1) }
            .contentShape(shape)
    }
}

/// Dims the form's buttons under the finger.
public struct FormPressStyle: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.6 : 1)
    }
}
