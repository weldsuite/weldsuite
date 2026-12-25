import SwiftUI
import WeldCore
import WeldUI

// WeldAgent's building blocks, the same as `Components.kt`: a loaded screen,
// list rows, figure tiles, badges and panels in the platform's look.

/// What a screen loads, kept while the screen is on the stack: loaded once,
/// again on pull to refresh, and quietly when the screen comes back (from a
/// pushed screen, or the app from the background).
@MainActor
@Observable
final class Loader<T> {
    private(set) var state = LoadState<T>(loading: true)
    @ObservationIgnored private let fetch: @MainActor () async throws -> T
    @ObservationIgnored private var generation = 0

    init(_ fetch: @escaping @MainActor () async throws -> T) {
        self.fetch = fetch
    }

    /// Load again; what is on screen stays until the answer comes. A failed
    /// reload keeps the data. Called when the screen appears (the first time
    /// with a spinner, later quietly) and on pull to refresh.
    func load() async {
        generation += 1
        let forGeneration = generation
        state.loading = true
        do {
            let data = try await fetch()
            guard forGeneration == generation else { return }
            state = LoadState(data: data, loading: false, error: nil)
        } catch {
            guard forGeneration == generation else { return }
            state.loading = false
            // The screen went away while it loaded: nothing failed.
            if Task.isCancelled { return }
            state.error = APIError.from(error)
        }
    }

    /// Change what is loaded in place (after a save), without asking the server.
    func update(_ transform: (T) -> T) {
        guard let data = state.data else { return }
        state.data = transform(data)
    }
}

extension View {
    /// Loads `loader` when the screen appears, on pull to refresh, and when
    /// the app comes back from the background (from the browser, after a top-up).
    func loads<T>(_ loader: Loader<T>) -> some View {
        modifier(LoadsModifier(loader: loader))
    }
}

private struct LoadsModifier<T>: ViewModifier {
    let loader: Loader<T>
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .task { await loader.load() }
            .refreshable { await loader.load() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await loader.load() } }
            }
    }
}

/// The first load of a `Loader` as list content: a spinner, the error, or `content`.
struct Loaded<T, Content: View>: View {
    let loader: Loader<T>
    @ViewBuilder let content: (T) -> Content

    var body: some View {
        if let data = loader.state.data {
            content(data)
        } else if loader.state.error != nil {
            LoadErrorView(error: loader.state.error) { await loader.load() }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 48)
                .listRowSeparator(.hidden)
                .accessibilityIdentifier("load-error")
        } else {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Tokens.Spacing.xl)
                .listRowSeparator(.hidden)
        }
    }
}

/// A list row that says there is nothing.
struct EmptyRow: View {
    let title: String
    var description: String?
    let identifier: String

    var body: some View {
        ContentUnavailableView {
            Text(title).font(.inter(.headline))
        } description: {
            if let description { Text(description).font(.inter(.subheadline)).foregroundStyle(Color.quiet) }
        }
        .frame(maxWidth: .infinity)
        .listRowSeparator(.hidden)
        .accessibilityIdentifier(identifier)
    }
}

/// A section's title above its rows.
struct SectionLabel: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.inter(.subheadline, weight: .semibold))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .padding(.top, Tokens.Spacing.m)
            .listRowSeparator(.hidden)
    }
}

/// The platform's neutral icon square in front of a row.
struct IconTile: View {
    let systemImage: String

    init(_ systemImage: String) {
        self.systemImage = systemImage
    }

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: 15))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(width: 36, height: 36)
            .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
            .accessibilityHidden(true)
    }
}

/// A list row's content: an icon, a title with a line under it, a figure and a badge on the right.
struct RowContent<Badge: View>: View {
    let title: String
    var subtitle: String?
    var meta: String?
    var trailing: String?
    var icon: String?
    @ViewBuilder var badge: () -> Badge

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            if let icon { IconTile(icon) }
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.inter(.subheadline, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(2)
                }
                if let meta, !meta.isEmpty {
                    Text(meta)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: Tokens.Spacing.xs) {
                badge()
                if let trailing {
                    Text(trailing)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
        }
        .contentShape(Rectangle())
    }
}

extension RowContent where Badge == EmptyView {
    init(title: String, subtitle: String? = nil, meta: String? = nil, trailing: String? = nil, icon: String? = nil) {
        self.init(title: title, subtitle: subtitle, meta: meta, trailing: trailing, icon: icon) { EmptyView() }
    }
}

/// A figure tile: its label, the value, and a line under it.
struct KpiCard: View {
    let label: String
    let value: String
    var sub: String?
    var warn = false
    var identifier: String?
    var action: (() -> Void)?

    var body: some View {
        let tile = VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
            Text(label)
                .font(.inter(.caption))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(1)
            Text(value)
                .font(.inter(.title2, weight: .bold))
                .foregroundStyle(warn ? Tokens.Status.danger : Tokens.Palette.foreground)
                .lineLimit(1)
            // Always there, so tiles without a line keep the same height.
            Text(sub ?? " ")
                .font(.inter(.caption2))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(1)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Tokens.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Tokens.Palette.card, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.large).stroke(Tokens.Palette.border))
        .contentShape(Rectangle())
        if let action {
            Button(action: action) { tile }
                .buttonStyle(.plain)
                .accessibilityIdentifier(identifier ?? "")
        } else {
            tile.accessibilityElement(children: .combine).accessibilityIdentifier(identifier ?? "")
        }
    }
}

/// Two figure tiles a row; an odd last one takes the whole row.
struct KpiGrid<Tile: View>: View {
    let count: Int
    @ViewBuilder let tile: (Int) -> Tile

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            ForEach(Array(stride(from: 0, to: count, by: 2)), id: \.self) { start in
                HStack(spacing: Tokens.Spacing.s) {
                    tile(start)
                    if start + 1 < count { tile(start + 1) }
                }
            }
        }
    }
}

/// Chips that wrap, for permission keys and event names.
struct Chips: View {
    let items: [String]

    var body: some View {
        FlowLayout(spacing: 6) {
            ForEach(items, id: \.self) { StatusBadge($0, color: Tokens.Palette.mutedForeground) }
        }
    }
}

/// A row of views that wraps onto the next line when it runs out of room.
struct FlowLayout: Layout {
    var spacing: CGFloat = Tokens.Spacing.xs
    var alignment: HorizontalAlignment = .leading

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let width = rows.map(\.width).max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: proposal.width.map { min($0, width) } ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = alignment == .center ? bounds.minX + (bounds.width - row.width) / 2 : bounds.minX
            for index in row.indices {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var current = Row()
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            if !current.indices.isEmpty, current.width + spacing + size.width > width {
                rows.append(current)
                current = Row()
            }
            current.width = current.indices.isEmpty ? size.width : current.width + spacing + size.width
            current.height = max(current.height, size.height)
            current.indices.append(index)
        }
        if !current.indices.isEmpty { rows.append(current) }
        return rows
    }
}

/// "5m ago", "Just now", "Never".
func agoText(_ ago: Ago) -> String {
    switch ago {
    case .never: AgentStrings.relativeTimeNever
    case .justNow: AgentStrings.relativeTimeJustNow
    case let .minutes(count): AgentStrings.relativeTimeMinutesAgo(count: count)
    case let .hours(count): AgentStrings.relativeTimeHoursAgo(count: count)
    case let .days(count): AgentStrings.relativeTimeDaysAgo(count: count)
    }
}

func agoText(_ timestamp: String?) -> String {
    agoText(AgentLogic.ago(timestamp))
}

/// The agent's badge, in the platform's colours: amber while setting up, green when active, muted otherwise.
struct AgentBadgeView: View {
    let agent: AgentItem

    var body: some View {
        switch AgentLogic.badge(agent) {
        case .setup: StatusBadge(AgentStrings.statusSetup, color: Tokens.Status.warning)
        case .active: StatusBadge(AgentStrings.statusActive, color: Tokens.Status.success)
        case .paused: StatusBadge(AgentStrings.statusPaused, color: Tokens.Palette.mutedForeground)
        case .draft: StatusBadge(AgentStrings.statusDraft, color: Tokens.Palette.mutedForeground)
        }
    }
}

/// A run's status badge.
struct RunBadge: View {
    let status: String

    var body: some View {
        StatusBadge(shown.label, color: shown.color)
    }

    private var shown: (label: String, color: Color) {
        switch status {
        case "queued": (AgentStrings.statusQueued, Tokens.Status.warning)
        case "running": (AgentStrings.statusRunning, Tokens.Status.info)
        case "completed": (AgentStrings.statusCompleted, Tokens.Status.success)
        case "success": (AgentStrings.statusSuccess, Tokens.Status.success)
        case "failed": (AgentStrings.statusFailed, Tokens.Status.danger)
        case "cancelled": (AgentStrings.statusCancelled, Tokens.Palette.mutedForeground)
        case "deferred": (AgentStrings.statusDeferred, Tokens.Palette.mutedForeground)
        default: (status, Tokens.Palette.mutedForeground)
        }
    }
}

/// What started a run, in words.
func triggerText(_ type: String?) -> String {
    switch AgentLogic.trigger(type) {
    case .manual: AgentStrings.activityTriggerManual
    case .event: AgentStrings.activityTriggerEvent
    case .chat: AgentStrings.activityTriggerChat
    case .routine: AgentStrings.activityTriggerRoutine
    }
}

/// What a run said it did, its error, or a dash.
func runSummary(_ run: RunItem) -> String {
    run.summary ?? run.error ?? AgentStrings.commonDash
}

/// A run in a list: the agent, what it did, when and what started it, and how it went.
struct RunRow: View {
    let run: RunItem
    let showTrigger: Bool
    var title: String?

    var body: some View {
        let time = agoText(run.createdAt)
        RowContent(
            title: title ?? run.agentName,
            subtitle: runSummary(run),
            meta: showTrigger ? "\(triggerText(run.triggerType)) · \(time)" : time,
            icon: AgentLogic.trigger(run.triggerType) == .chat ? "sparkles" : "cpu"
        ) {
            RunBadge(status: run.status)
        }
    }
}

/// An agent in a list, as the platform's: its name, its description (or
/// "Ready to chat"), when it last ran and how often, and its badge.
struct AgentRow: View {
    let agent: AgentItem

    var body: some View {
        RowContent(
            title: agent.name.trimmingCharacters(in: .whitespaces).isEmpty ? AgentStrings.agentsUntitled : agent.name,
            subtitle: agent.description ?? AgentStrings.agentsReadyPreview,
            meta: AgentStrings.agentsLastRun(time: agoText(agent.lastRunAt)),
            trailing: AgentStrings.agentsRuns(agent.totalRuns),
            icon: "cpu"
        ) {
            AgentBadgeView(agent: agent)
        }
    }
}

/// A label and its value, on one line.
struct DetailRow: View {
    let label: String
    let value: String
    var strong = false

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            Text(label)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            Spacer(minLength: 0)
            Text(value)
                .font(.inter(.subheadline, weight: strong ? .semibold : .regular))
        }
        .accessibilityElement(children: .combine)
    }
}

/// A muted note.
struct Hint: View {
    let text: String
    var color: Color = Tokens.Palette.mutedForeground

    init(_ text: String, color: Color = Tokens.Palette.mutedForeground) {
        self.text = text
        self.color = color
    }

    var body: some View {
        Text(text)
            .font(.inter(.footnote))
            .foregroundStyle(color)
    }
}
