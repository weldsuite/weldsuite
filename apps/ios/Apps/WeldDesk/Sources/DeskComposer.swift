import SwiftUI
import WeldCore
import WeldUI

// WeldChat's glass composer (Channel/ChannelComposer.swift on its redesign
// branch), without its format bar, mentions and mic: the reply box copies
// ChatGPT's composer as WeldChat's does. In place of WeldChat's @ and format
// buttons the open row has the Note switch.

/// The composer's colours, WeldChat's, measured off ChatGPT's screenshots.
enum ComposerColors {
    /// The round send button at the end: #4AA5F8.
    static let action = Color(desk: 0x4AA5F8)
    /// The caret.
    static let caret = Color(desk: 0x52B9F8)
    /// The plus and the typed text.
    static let glyph = Color.desk(light: Color(desk: 0x000000), dark: Color(desk: 0xFFFFFF))
    /// The placeholder: #8D8D8D.
    static let placeholder = Color.desk(light: Color(desk: 0x8D8D8D), dark: Color(desk: 0x9B9B9B))
    /// A note's tint on the glass, so it never reads as a reply (`amber-200`).
    static let noteTint = Color.desk(light: Color(desk: 0xFDE68A, opacity: 0.35), dark: Color(desk: 0x78350F, opacity: 0.35))
    /// The Note switch while on: `amber-100` with `amber-800` text.
    static let notePill = Color.desk(light: Color(desk: 0xFEF3C7), dark: Color(desk: 0x451A03))
    static let noteText = Color.desk(light: Color(desk: 0x92400E), dark: Color(desk: 0xFCD34D))
}

enum ComposerMotion {
    /// The keyboard's curve (UIKit's curve 7, as a spring), so the composer
    /// opens and closes with the keyboard rather than beside it.
    static let keyboard = Animation.interpolatingSpring(mass: 3, stiffness: 1000, damping: 500)
}

extension View {
    /// Keeps the thread's bottom where it is relative to the composer (the
    /// list's bottom safe area) while that grows and shrinks, as WeldChat's
    /// message list: while the list rests at the bottom, every step of the
    /// inset takes it to the bottom again, so it rides the composer's curve.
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

/// WeldChat's message field. Closed, it is a 48pt glass pill 38pt in from
/// each side: plus, the field, and at the end the blue send button once
/// there is something to send. While the field has focus or holds text, or
/// files sit above it, it opens into a glass card 12pt in from each side,
/// with the field on top and the buttons in a 48pt row below: plus, Note,
/// and send. A note tints the glass amber.
struct GlassComposer<AttachMenu: View, Notices: View>: View {
    let placeholder: String
    @Binding var text: String
    var focus: FocusState<Bool>.Binding
    /// Files sit above the field: it stays open.
    let hasNotices: Bool
    let isNote: Bool
    let canSend: Bool
    let sending: Bool
    let sendLabel: String
    let onToggleNote: () -> Void
    let onSend: () -> Void
    /// The plus's menu.
    @ViewBuilder let attachMenu: () -> AttachMenu
    @ViewBuilder let notices: () -> Notices

    /// 0 closed, 1 open; animated, so the layout passes through every step.
    @State private var progress: CGFloat = 0

    private var isOpen: Bool { focus.wrappedValue || !text.isEmpty || hasNotices }

    var body: some View {
        composer
            // 12pt above the keyboard, as WeldChat's (4 of them under the composer).
            .padding(.bottom, focus.wrappedValue ? 8 : 0)
            .animation(ComposerMotion.keyboard, value: focus.wrappedValue)
            .onAppear { progress = isOpen ? 1 : 0 }
            .onChange(of: isOpen) { _, open in
                withAnimation(ComposerMotion.keyboard) { progress = open ? 1 : 0 }
            }
    }

    private var composer: some View {
        ComposerLayout(progress: progress, hasNotices: hasNotices) {
            ComposerShadow()
                .layoutValue(key: ComposerPart.self, value: .shadow)
            ComposerSurface(tint: isNote ? ComposerColors.noteTint : nil)
                .contentShape(RoundedRectangle(cornerRadius: 24, style: .circular))
                .onTapGesture { focus.wrappedValue = true }
                .layoutValue(key: ComposerPart.self, value: .surface)
            if hasNotices {
                notices()
                    .layoutValue(key: ComposerPart.self, value: .notices)
            }
            plus.layoutValue(key: ComposerPart.self, value: .plus)
            tools
                .opacity(progress)
                .allowsHitTesting(isOpen)
                .layoutValue(key: ComposerPart.self, value: .tools)
            TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(ComposerColors.placeholder), axis: .vertical)
                .font(.system(size: 17))
                .foregroundStyle(ComposerColors.glyph)
                .tint(ComposerColors.caret)
                .lineLimit(1...6)
                .focused(focus)
                .accessibilityIdentifier("composer-input")
                .layoutValue(key: ComposerPart.self, value: .field)
            actionButton.layoutValue(key: ComposerPart.self, value: .action)
        }
        .animation(.snappy(duration: 0.2), value: isNote)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composer")
    }

    /// The open row's switch after plus: Note, on while the message is an
    /// internal note (amber, as the glass), off for a reply to the customer.
    private var tools: some View {
        Button(action: onToggleNote) {
            HStack(spacing: 5) {
                Image("lucide-lock")
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: 15, height: 15)
                Text(DeskStrings.conversationNote)
                    .font(.system(size: 15, weight: .medium))
            }
            .foregroundStyle(isNote ? ComposerColors.noteText : ComposerColors.glyph)
            .padding(.horizontal, 11)
            .frame(height: 34)
            .background(isNote ? ComposerColors.notePill : .clear, in: Capsule())
            .frame(height: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isNote ? .isSelected : [])
        .accessibilityIdentifier("mode-note")
        // After the plus's 48pt slot, less the row's 4pt start.
        .padding(.leading, 44)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var plus: some View {
        Menu {
            attachMenu()
        } label: {
            PlusGlyph()
                .stroke(ComposerColors.glyph, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .frame(width: 18, height: 18)
                .frame(width: 48, height: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(DeskStrings.conversationAttach)
        .accessibilityIdentifier("composer-attach")
    }

    /// The button at the end: send, a 32pt blue circle, once there is
    /// something to send; nothing before that.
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
                .accessibilityLabel(sendLabel)
                .accessibilityIdentifier("composer-send")
                .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
        }
        .frame(width: 48, height: 48)
        .animation(.snappy(duration: 0.2), value: send)
    }
}

/// What a view is in `ComposerLayout`.
private enum ComposerPart: LayoutValueKey {
    static let defaultValue = Role.field

    enum Role { case shadow, surface, notices, plus, tools, field, action }
}

/// WeldChat's composer layout: places the parts for a step between closed
/// (0) and open (1). Each part has a closed frame and an open frame and
/// sits on the straight line between them, so the glass grows, the field
/// rises and the buttons drop in one movement.
private struct ComposerLayout: Layout {
    var progress: CGFloat
    let hasNotices: Bool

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
        let closedFieldX: CGFloat = 49.5
        let closedFieldWidth = max(0, closedWidth - closedFieldX - slot - 6)
        let closedFieldHeight = field?.sizeThatFits(ProposedViewSize(width: closedFieldWidth, height: nil)).height ?? 20.33
        let closedSurface = CGRect(x: 38, y: 0, width: closedWidth, height: slot)
        let closedField = CGRect(x: 38 + closedFieldX, y: (slot - closedFieldHeight) / 2, width: closedFieldWidth, height: closedFieldHeight)

        // Open: a card 12pt in from each side; the files, the field with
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
        // From 4pt in to the send slot.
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

/// The composer's surface: Liquid Glass (tinted for a note), or a white
/// card before iOS 26.
private struct ComposerSurface: View {
    let tint: Color?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .circular)
        if #available(iOS 26.0, *) {
            Color.clear.glassEffect(.regular.tint(tint), in: shape)
        } else {
            shape.fill(Tokens.Palette.background)
                .overlay(shape.fill(tint ?? .clear))
                .overlay(shape.stroke(tint == nil ? Tokens.Palette.border : DeskColors.noteBorder, lineWidth: 1))
        }
    }
}

/// WeldChat's shadow under the composer: black at 6.2%, blurred 15pt, 5pt
/// down, drawn only outside the shape so the glass shows the thread behind it.
private struct ComposerShadow: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .circular)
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
