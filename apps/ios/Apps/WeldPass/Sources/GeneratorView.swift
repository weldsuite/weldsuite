import SwiftUI
import WeldCore
import WeldUI

/// The generator's choices, as the platform's (`GeneratePasswordOptions`).
struct GeneratorOptions: Equatable {
    static let lengths = 8...64

    var length = 20
    var uppercase = true
    var digits = true
    var symbols = true

    func generate() -> String {
        PassForms.generatePassword(length: length, uppercase: uppercase, digits: digits, symbols: symbols)
    }
}

/// The password generator tab, on the system's secure random generator: the
/// password alone in the middle, the settings in one card below it, and "Copy
/// password" above the tabs. Nothing here is stored or sent; a copy is cleared
/// from the clipboard after 30 s, and the password on screen is replaced when
/// the app goes to the background.
struct GeneratorView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var options = GeneratorOptions()
    @State private var password = ""

    var body: some View {
        GeometryReader { space in
            ScrollView {
                VStack(spacing: 0) {
                    Spacer(minLength: Tokens.Spacing.xl)
                    PasswordGrid(password: password)
                    StrengthLabel(password: password)
                        .padding(.top, 22)
                    Spacer(minLength: Tokens.Spacing.xl)
                    GeneratorCard(options: $options)
                    HStack(spacing: 10) {
                        RegenerateButton { password = options.generate() }
                        CopyPasswordButton(password: password)
                    }
                    .padding(.top, 18)
                    .padding(.bottom, 20)
                }
                .padding(.horizontal, 20)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity, minHeight: space.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(Tokens.Palette.background)
        .haptic(.selection, trigger: options)
        .onAppear { if password.isEmpty { password = options.generate() } }
        .onChange(of: options) { _, next in password = next.generate() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { password = options.generate() }
        }
    }
}

/// How a password of some length is set: characters in a row and in a group,
/// the type size, and the room for a character, between groups and between
/// rows. The longest still fits a small phone.
struct PasswordLayout: Equatable {
    let row: Int
    let group: Int
    let size: CGFloat
    let cell: CGFloat
    let gap: CGFloat
    let line: CGFloat

    init(length: Int) {
        (row, group, size, cell, gap, line) = switch length {
        case ...12: (12, 4, 36, 23, 14, 10)
        case ...20: (10, 5, 38, 25, 20, 10)
        case ...36: (12, 4, 30, 20, 17, 9)
        default: (16, 4, 23, 15.5, 14, 8)
        }
    }

    /// Where each row starts and ends.
    func rows(_ count: Int) -> [Range<Int>] {
        stride(from: 0, to: count, by: row).map { $0..<min($0 + row, count) }
    }

    /// A new group starts here, not at the start of a row.
    func startsGroup(_ index: Int) -> Bool {
        index % row != 0 && (index % row) % group == 0
    }
}

/// The password in large type, in groups that are easy to read out or type
/// over, with digits in blue and symbols in amber.
private struct PasswordGrid: View {
    let password: String

    var body: some View {
        let characters = Array(password)
        let layout = PasswordLayout(length: characters.count)
        VStack(alignment: .leading, spacing: layout.line) {
            ForEach(layout.rows(characters.count), id: \.lowerBound) { row in
                HStack(spacing: 0) {
                    ForEach(row, id: \.self) { index in
                        Text(String(characters[index]))
                            .font(.system(size: layout.size, weight: .medium, design: .monospaced))
                            .foregroundStyle(color(characters[index]))
                            .fixedSize()
                            .frame(width: layout.cell)
                            .padding(.leading, layout.startsGroup(index) ? layout.gap : 0)
                            .contentTransition(.opacity)
                    }
                }
            }
        }
        .animation(.easeOut(duration: 0.18), value: password)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(password).speechSpellsOutCharacters())
        .accessibilityIdentifier("generated-password")
    }

    private func color(_ character: Character) -> Color {
        character.isNumber ? PassColors.digit : character.isLetter ? Tokens.Palette.foreground : PassColors.symbol
    }
}

/// How strong the password is, in a word with a shield or a warning before it.
struct StrengthLabel: View {
    let password: String
    /// The word's size; the icon is a point larger.
    var size: CGFloat = 15

    var body: some View {
        let (icon, color, label): (String, Color, String) = switch PassForms.strength(password) {
        case .weak: ("lucide-triangle-alert", PassColors.weakText, PassStrings.strengthWeak)
        case .fair: ("lucide-triangle-alert", PassColors.fairText, PassStrings.strengthFair)
        case .strong: ("lucide-shield-check", PassColors.strongText, PassStrings.strengthStrong)
        }
        HStack(spacing: size * 0.4) {
            LucideIcon(name: icon, size: size + 1)
            Text(label).font(.inter(size: size, weight: .semibold))
        }
        .foregroundStyle(color)
        .accessibilityElement(children: .combine)
    }
}

/// The generator's settings in one card: the length over a slider, and a
/// switch for each kind of character.
private struct GeneratorCard: View {
    @Binding var options: GeneratorOptions

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 6) {
                HStack {
                    Text(PassStrings.generatorLengthLabel)
                    Spacer()
                    Text(options.length, format: .number)
                        .fontWeight(.semibold)
                        .monospacedDigit()
                }
                .accessibilityHidden(true)
                LengthSlider(length: $options.length)
            }
            .padding(.top, 15)
            .padding(.bottom, 10)
            row(PassStrings.generatorUppercase, $options.uppercase)
            row(PassStrings.generatorDigits, $options.digits)
            row(PassStrings.generatorSymbols, $options.symbols)
        }
        .font(.inter(.callout, weight: .medium))
        .foregroundStyle(Tokens.Palette.foreground)
        .padding(.horizontal, 18)
        .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    }

    @ViewBuilder
    private func row(_ label: String, _ isOn: Binding<Bool>) -> some View {
        RowLine()
        Toggle(label, isOn: isOn)
            // In a sheet the form's ink would colour it, and a white switch hides its white knob in dark.
            .toggleStyle(SwitchToggleStyle(tint: Tokens.Palette.primary))
            // The system's switch reaches past its frame; this ends it where the slider ends.
            .padding(.trailing, 2)
            .padding(.vertical, 6)
            .frame(minHeight: 54)
    }
}

private struct LengthSlider: View {
    @Binding var length: Int

    var body: some View {
        Slider(
            value: Binding(
                get: { Double(length) },
                set: { length = min(GeneratorOptions.lengths.upperBound, max(GeneratorOptions.lengths.lowerBound, Int($0.rounded()))) }
            ),
            in: Double(GeneratorOptions.lengths.lowerBound)...Double(GeneratorOptions.lengths.upperBound),
            step: 1
        )
        .accessibilityLabel(PassStrings.generatorLengthLabel)
        .accessibilityValue(Text(length, format: .number))
        .accessibilityIdentifier("generator-length")
    }
}

/// "Generate another": a round glass button, as those in the header.
private struct RegenerateButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            LucideIcon(name: "lucide-refresh-cw", size: 21)
                .foregroundStyle(Tokens.Palette.foreground)
                .frame(width: 54, height: 54)
                .modifier(ButtonGlass(shape: Circle()))
        }
        .buttonStyle(DimWhenPressed())
        .accessibilityLabel(PassStrings.generatorRegenerate)
        .accessibilityIdentifier("regenerate")
    }
}

/// The glass of the two buttons under the card: clear, or black for the main one.
private struct ButtonGlass<Outline: Shape>: ViewModifier {
    let shape: Outline
    var primary = false

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(primary ? .regular.tint(PassColors.primaryGlass).interactive() : .regular.interactive(), in: shape)
        } else {
            content.background(primary ? Tokens.Palette.primary : Tokens.Palette.muted, in: shape)
        }
    }
}

/// "Copy password" in black glass, which says "Copied" for a moment. It has no toast: that would cover the button.
private struct CopyPasswordButton: View {
    let password: String
    @State private var copied = false

    var body: some View {
        Button {
            PassClipboard.copySecret(password)
            copied = true
            AccessibilityNotification.Announcement(PassStrings.itemCopiedSecret(field: PassStrings.itemPassword)).post()
        } label: {
            MainButtonLabel(
                icon: copied ? "lucide-check" : "lucide-copy",
                title: copied ? PassStrings.generatorCopied : PassStrings.generatorCopy
            )
        }
        .buttonStyle(DimWhenPressed())
        .animation(.easeOut(duration: 0.15), value: copied)
        .accessibilityIdentifier("copy-generated")
        .onChange(of: password) { copied = false }
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(1.6))
            if !Task.isCancelled { copied = false }
        }
    }
}

/// The words of the main button under the card, in black glass.
private struct MainButtonLabel: View {
    let icon: String
    let title: String

    var body: some View {
        HStack(spacing: 9) {
            LucideIcon(name: icon, size: 18)
            Text(title)
                .font(.inter(.callout, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .contentTransition(.opacity)
        .foregroundStyle(Tokens.Palette.primaryForeground)
        .padding(.horizontal, Tokens.Spacing.l)
        .frame(maxWidth: .infinity, minHeight: 54)
        .modifier(ButtonGlass(shape: Capsule(), primary: true))
    }
}

private struct DimWhenPressed: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.75 : 1)
            .contentShape(Rectangle())
    }
}

/// The generator over the item form, as high as what it holds: the tab's own
/// parts, with "Use this password" in place of the copy.
struct GeneratorSheet: View {
    let onUse: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var options = GeneratorOptions()
    @State private var password = GeneratorOptions().generate()
    @State private var height: CGFloat = 560

    var body: some View {
        VStack(spacing: 0) {
            PasswordGrid(password: password)
                // Room for the longest: the card stays put while the length changes.
                .frame(height: 140)
            StrengthLabel(password: password)
                .padding(.top, 14)
            GeneratorCard(options: $options)
                .padding(.top, 26)
            HStack(spacing: 10) {
                RegenerateButton { password = options.generate() }
                Button {
                    onUse(password)
                    dismiss()
                } label: {
                    MainButtonLabel(icon: "lucide-check", title: PassStrings.generatorUse)
                }
                .buttonStyle(DimWhenPressed())
                .accessibilityIdentifier("use-generated")
            }
            .padding(.top, 18)
        }
        .padding(.horizontal, 20)
        .padding(.top, 36)
        .padding(.bottom, Tokens.Spacing.m)
        .frame(maxWidth: 520)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .haptic(.selection, trigger: options)
        .onChange(of: options) { _, next in password = next.generate() }
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
        .presentationBackground(Tokens.Palette.background)
        .preventsScreenCapture()
    }
}

/// Weak, reused and old passwords in the vaults the person can open, as the
/// platform's health page: one group per issue, worst first, each login
/// under its worst one. The server works it out without sending a password.
struct HealthView: View {
    let store: PassStore

    @State private var report: PassHealthReport?
    @State private var problem: String?
    @State private var attempt = 0

    var body: some View {
        Group {
            if let problem {
                EmptyMessage(
                    icon: "lucide-triangle-alert",
                    title: problem,
                    action: (label: PassStrings.commonTryAgain, id: "retry", run: { attempt += 1 })
                )
            } else if let report {
                content(report)
            } else {
                ProgressView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Tokens.Palette.background)
        .navigationTitle(PassStrings.healthTitle)
        .task(id: attempt) {
            problem = nil
            do {
                report = try await store.health()
            } catch {
                problem = passErrorMessage(error as? APIError)
            }
        }
    }

    @ViewBuilder private func content(_ report: PassHealthReport) -> some View {
        if report.entries.isEmpty {
            // Nothing checked yet reads differently from everything checked and fine.
            ScrollView {
                EmptyMessage(
                    icon: "lucide-shield-check",
                    title: PassStrings.healthAttentionTitle,
                    description: report.checked > 0 ? PassStrings.healthAllHealthy : PassStrings.healthEmptyDescription
                )
            }
        } else {
            List {
                ForEach(PassLogic.groupByWorstIssue(report.entries)) { group in
                    Section {
                        ForEach(group.entries) { entry in
                            NavigationLink(value: PassScreen.item(ItemRoute(vaultID: entry.item.vaultID, itemID: entry.item.id))) {
                                HealthRow(entry: entry)
                            }
                            .platformRow(last: entry.id == group.entries.last?.id)
                        }
                    } header: {
                        GroupHeader(label: issueTitle(group.issue), count: group.entries.count)
                    }
                }
                Text(PassStrings.healthFixHint)
                    .font(.inter(.footnote))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .plainListRow()
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
    }

    private func issueTitle(_ issue: PassHealthEntry.Issue) -> String {
        switch issue {
        case .weak: PassStrings.healthWeak
        case .reused: PassStrings.healthReused
        case .old: PassStrings.healthOld
        }
    }
}

/// A login with its site and its issues as badges: weak in red, reused in amber, old neutral.
private struct HealthRow: View {
    let entry: PassHealthEntry

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            ItemMark(item: entry.item)
            VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                Text(entry.item.title)
                    .font(.inter(.callout, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                if let host = entry.item.host, !host.isEmpty {
                    Text(host)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
                HStack(spacing: 6) {
                    ForEach(PassLogic.issueOrder.filter { entry.issues.contains($0) }, id: \.self) { issue in
                        switch issue {
                        case .weak: StatusBadge(PassStrings.healthWeak, color: Tokens.Status.danger)
                        case .reused: StatusBadge(PassStrings.healthReusedOn(entry.reuseCount), color: Tokens.Status.warning)
                        case .old: NeutralBadge(PassStrings.healthOld)
                        }
                    }
                }
            }
        }
        .padding(.vertical, 2)
    }
}
