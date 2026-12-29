import SwiftUI

// The form of a page that adds or edits a record: outlined boxes under their
// names, grouped under headings, and dashed rows for what can be added.
// The icons (`lucide-info`, `lucide-plus`, `lucide-check`) come from the app's
// own catalog.

/// Every one-line box is as high, empty or filled, so typing moves nothing.
public let formBoxHeight: CGFloat = 52

private enum FormMetrics {
    static let inset: CGFloat = 16
    static let shape = RoundedRectangle(cornerRadius: Tokens.Radius.xlarge, style: .continuous)
    static let line = Tokens.Palette.mutedForeground.opacity(0.35)
}

/// The outlined box around one thing that is typed or picked, darker while it
/// is typed in and red with an `error`. `heading` is its name above it; the
/// error stands in the `hint`'s place under it, and an empty one only turns
/// the box red.
public struct FormBox<Heading: View, Content: View>: View {
    private let focused: Bool
    private let hint: String?
    private let error: String?
    private let heading: Heading
    private let content: Content

    public init(
        focused: Bool = false,
        hint: String? = nil,
        error: String? = nil,
        @ViewBuilder heading: () -> Heading,
        @ViewBuilder content: () -> Content
    ) {
        self.focused = focused
        self.hint = hint
        self.error = error
        self.heading = heading()
        self.content = content()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            heading
            content
                .frame(maxWidth: .infinity, minHeight: formBoxHeight, alignment: .leading)
                .background(Tokens.Palette.card, in: FormMetrics.shape)
                .overlay { FormMetrics.shape.strokeBorder(line, lineWidth: focused || error != nil ? 1.5 : 1) }
                .contentShape(FormMetrics.shape)
            if let note = error?.isEmpty == false ? error : hint {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(decorative: "lucide-info")
                        .resizable()
                        .frame(width: 14, height: 14)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                    Text(note)
                        .font(.inter(size: 13))
                        .fixedSize(horizontal: false, vertical: true)
                }
                .foregroundStyle(error?.isEmpty == false ? Tokens.Status.danger : Tokens.Palette.mutedForeground)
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

/// The typing part of a box, for a `FormBox` an app fills itself. A tap
/// anywhere in it starts typing.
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
        .padding(.vertical, (formBoxHeight - 22) / 2)
        .padding(.horizontal, FormMetrics.inset)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .onTapGesture { focus.wrappedValue = true }
        .accessibilityLabel(name)
        .accessibilityIdentifier(tag)
    }

    private var prompt: Text {
        Text(placeholder).foregroundStyle(Tokens.Palette.mutedForeground.opacity(0.7))
    }
}

/// The name above a box.
public struct FormLabel: View {
    /// Also for a name that is typed itself.
    public static let font = Font.inter(size: 15, weight: .medium)

    private let text: String

    public init(_ text: String) { self.text = text }

    public var body: some View {
        Text(text)
            .font(Self.font)
            .foregroundStyle(Tokens.Palette.foreground)
            .lineLimit(1)
            // The field is called by its name already.
            .accessibilityHidden(true)
    }
}

/// A box that is typed in, with its label above it. `note` stands behind the
/// label once something is typed (a password's strength) and `trailing` holds
/// buttons (show).
public struct FormField<Note: View, Trailing: View>: View {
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
        self.note = note()
        self.trailing = trailing()
    }

    public var body: some View {
        FormBox(focused: focused, hint: hint, error: error) {
            HStack(spacing: Tokens.Spacing.s) {
                FormLabel(required ? "\(label)*" : label)
                if !text.isEmpty { note }
            }
            .onTapGesture { focused = true }
        } content: {
            HStack(alignment: .top, spacing: 0) {
                FormInput(
                    name: label, tag: tag, text: $text, placeholder: placeholder,
                    style: style, monospaced: monospaced, focus: $focused
                )
                trailing.frame(height: formBoxHeight)
            }
        }
        .onAppear { if startsFocused { focused = true } }
        .onChange(of: focusRequest) { focused = true }
    }
}

/// "Save" in the bar over a form: a check in black glass, as the apps' other main buttons.
public struct FormSaveButton: View {
    private let label: String
    private let tag: String
    private let saving: Bool
    private let action: () -> Void

    /// `label` is what VoiceOver calls it.
    public init(label: String, tag: String, saving: Bool, action: @escaping () -> Void) {
        self.label = label
        self.tag = tag
        self.saving = saving
        self.action = action
    }

    public var body: some View {
        Group {
            if #available(iOS 26.0, *) {
                Button(action: action) { mark }
                    .buttonStyle(.glassProminent)
                    .tint(PlatformColors.primaryGlass)
            } else {
                Button(action: action) { mark }
            }
        }
        .accessibilityLabel(label)
        .accessibilityIdentifier(tag)
    }

    @ViewBuilder private var mark: some View {
        if saving {
            ProgressView()
        } else if #available(iOS 26.0, *) {
            Image("lucide-check").foregroundStyle(Tokens.Palette.primaryForeground)
        } else {
            Image("lucide-check")
        }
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
        .frame(maxWidth: .infinity, minHeight: formBoxHeight)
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
            .background(Tokens.Palette.card, in: shape)
            .overlay { shape.strokeBorder(FormMetrics.line, lineWidth: 1) }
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
