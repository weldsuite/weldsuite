import SwiftUI
import WeldCore

// The workspace choice every app shows after signing in, the pills it shares
// with the sign-in screen, and the list to switch workspace from Settings.

/// The main one of the sign-in pills: black (white in dark mode), the full width.
struct FilledPill: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.inter(.body, weight: .semibold))
            .foregroundStyle(Tokens.Palette.background)
            .frame(maxWidth: .infinity)
            .frame(height: 56)
            .background(Tokens.Palette.foreground, in: Capsule())
            .contentShape(Capsule())
    }
}

/// The quieter pill, to sign out: bordered, the full width.
struct OutlinedPill: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.inter(.body, weight: .semibold))
            .foregroundStyle(Tokens.Palette.foreground)
            .frame(maxWidth: .infinity)
            .frame(height: 56)
            .background(Tokens.Palette.background, in: Capsule())
            .overlay(Capsule().strokeBorder(Tokens.Palette.border, lineWidth: 1))
            .contentShape(Capsule())
    }
}

/// The sign-in pills' press: a little smaller and lighter while held, with a
/// tap to feel as the finger lands (the screen may be gone by the time it lifts).
struct PillPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
            .haptic(trigger: configuration.isPressed) { _, pressed in pressed ? .impact(weight: .medium) : nil }
    }
}

struct WorkspaceChoiceView: View {
    let env: AppEnvironment
    let person: Person
    let loading: Bool
    let workspaces: [WorkspaceRef]

    var body: some View {
        if loading && workspaces.isEmpty {
            VStack(spacing: Tokens.Spacing.m) {
                ProgressView()
                Text(CoreStrings.workspaceLoading).foregroundStyle(.quiet)
            }
        } else if workspaces.isEmpty {
            MessageView(
                title: CoreStrings.workspaceNoneTitle,
                // Not to create one on the web, as on Android: App Store guideline 3.1.1.
                message: CoreStrings.errorsForbidden,
                primary: (CoreStrings.workspaceCheckAgain, { Task { await env.reloadWorkspaces() } }),
                secondary: (CoreStrings.commonSignOut, { Task { await env.signOut() } })
            )
        } else {
            WorkspaceListView(env: env, person: person, workspaces: workspaces)
        }
    }
}

/// The workspace choice after signing in: the title and one plain row per
/// workspace. A tap checks a row (another tap unchecks it), and the pill at
/// the bottom then continues into it. With nothing checked the bottom says who
/// is signed in above a bordered pill to sign out, for someone on the wrong
/// account.
private struct WorkspaceListView: View {
    let env: AppEnvironment
    let person: Person
    let workspaces: [WorkspaceRef]
    @State private var selection: String?
    @State private var signingOut = false

    /// The checked workspace, as long as the list still has it.
    private var selected: WorkspaceRef? { workspaces.first { $0.id == selection } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(CoreStrings.workspaceChoose)
                    .font(.custom(WeldFonts.face(.bold), size: 31, relativeTo: .largeTitle))
                    .tracking(-0.5)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.top, 48)
                    .padding(.bottom, Tokens.Spacing.l)
                ForEach(workspaces) { workspace in
                    let isSelected = workspace.id == selection
                    WorkspaceRow(workspace: workspace, isSelected: isSelected) {
                        withAnimation(.snappy) { selection = isSelected ? nil : workspace.id }
                    }
                }
            }
            .padding(.horizontal, Tokens.Spacing.xl)
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
        .foregroundStyle(Tokens.Palette.foreground)
        .background(Tokens.Palette.background)
        .disabled(signingOut)
    }

    /// The two pills sit on the same spot, so one fades into the other in
    /// place. The old one goes a little ahead, so the labels never overlap.
    private static let swap = AnyTransition.asymmetric(
        insertion: .opacity.animation(.easeInOut(duration: 0.26).delay(0.06)),
        removal: .opacity.animation(.easeOut(duration: 0.14))
    )

    private var footer: some View {
        ZStack(alignment: .bottom) {
            if let selected {
                SwiftUI.Button {
                    env.chooseWorkspace(selected.id)
                } label: {
                    Text(CoreStrings.commonContinue).modifier(FilledPill())
                }
                .buttonStyle(PillPress())
                .accessibilityIdentifier("workspace-continue")
                .transition(Self.swap)
                .zIndex(1)
            } else {
                account.transition(Self.swap)
            }
        }
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.vertical, Tokens.Spacing.m)
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity)
        .background(Tokens.Palette.background)
    }

    private var account: some View {
        VStack(spacing: Tokens.Spacing.l) {
            if let who = person.email ?? person.name {
                Text(CoreStrings.workspaceSignedInAs(email: who))
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            SwiftUI.Button(action: signOut) {
                ZStack {
                    Text(CoreStrings.commonSignOut).opacity(signingOut ? 0 : 1)
                    if signingOut { ProgressView().tint(Tokens.Palette.foreground) }
                }
                .modifier(OutlinedPill())
            }
            .buttonStyle(PillPress())
            .accessibilityIdentifier("sign-out")
        }
    }

    private func signOut() {
        signingOut = true
        Task {
            await env.signOut()
            signingOut = false
        }
    }
}

/// One workspace: its square, its name and the mark when it is the chosen one.
private struct WorkspaceRow: View {
    let workspace: WorkspaceRef
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.m) {
                AvatarView(name: workspace.name, size: 36)
                Text(workspace.name)
                    .font(.inter(.title3, weight: .medium))
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                SelectedMark(isOn: isSelected)
            }
            .padding(.vertical, Tokens.Spacing.m)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPress())
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier("workspace-\(workspace.name)")
    }
}

/// The mark on the chosen row: a filled circle with a check, which fades in
/// almost at its full size.
private struct SelectedMark: View {
    let isOn: Bool

    var body: some View {
        CheckShape()
            .stroke(Tokens.Palette.background, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
            .frame(width: 11, height: 7.5)
            .frame(width: 24, height: 24)
            .background(Tokens.Palette.foreground, in: Circle())
            .scaleEffect(isOn ? 1 : 0.92)
            .opacity(isOn ? 1 : 0)
            .animation(.easeOut(duration: isOn ? 0.2 : 0.14), value: isOn)
    }
}

/// Lucide's check.
private struct CheckShape: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.minY + rect.height * 6 / 11))
            path.addLine(to: CGPoint(x: rect.minX + rect.width * 5 / 16, y: rect.maxY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        }
    }
}

/// A workspace row's press: it gives a little, without the system's dimming.
private struct RowPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

/// The person's workspaces, to switch from an app's settings: the rows of the
/// choice after signing in, with the one they are in checked. A tap switches.
public struct WorkspacePicker: View {
    let workspaces: [WorkspaceRef]
    let current: String?
    let onChoose: (String) -> Void

    public init(workspaces: [WorkspaceRef], current: String?, onChoose: @escaping (String) -> Void) {
        self.workspaces = workspaces
        self.current = current
        self.onChoose = onChoose
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(workspaces) { workspace in
                    WorkspaceRow(workspace: workspace, isSelected: workspace.id == current) { onChoose(workspace.id) }
                }
            }
            // Under the title of the navigation bar.
            .padding(.horizontal, Tokens.Spacing.l)
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(Tokens.Palette.foreground)
        .pageSurface()
        .navigationTitle(CoreStrings.workspaceChoose)
    }
}
