import SwiftUI
import WeldCore
import WeldUI

// MARK: - Text

func statusLabel(_ status: MeetingStatus) -> String? {
    switch status {
    case .scheduled: MeetStrings.statusScheduled
    case .live: MeetStrings.statusInProgress
    case .completed: MeetStrings.statusCompleted
    case .cancelled: MeetStrings.statusCancelled
    case .failed: MeetStrings.statusFailed
    case .other: nil
    }
}

func statusColor(_ status: MeetingStatus) -> Color {
    switch status {
    case .live: Tokens.Status.success
    case .scheduled: Tokens.Status.info
    case .cancelled, .failed: Tokens.Status.danger
    case .completed, .other: Tokens.Palette.mutedForeground
    }
}

/// A meeting's title; one without a name says so.
func meetingTitle(_ meeting: Meeting) -> String {
    meeting.title.trimmingCharacters(in: .whitespaces).isEmpty ? MeetStrings.listUntitled : meeting.title
}

/// `45 min`, `1 h 5 min`, `1 h`.
func durationText(_ seconds: Int?) -> String? {
    guard let parts = MeetLogic.durationParts(seconds) else { return nil }
    if parts.hours > 0, parts.minutes == 0 {
        return MeetStrings.meetingDurationWholeHours(hours: String(parts.hours))
    }
    return parts.hours > 0
        ? MeetStrings.meetingDurationHours(hours: String(parts.hours), minutes: String(parts.minutes))
        : MeetStrings.meetingDurationMinutes(minutes: String(parts.minutes))
}

/// `10:00 – 10:30`, or the start alone.
func timeRange(_ start: Date, _ end: Date?) -> String {
    let from = start.formatted(date: .omitted, time: .shortened)
    guard let end, end > start else { return from }
    return "\(from) – \(end.formatted(date: .omitted, time: .shortened))"
}

/// `12 Dec 2026, 10:00 – 10:30`.
func dateAndTime(_ start: Date, _ end: Date?) -> String {
    "\(start.formatted(date: .abbreviated, time: .omitted)), \(timeRange(start, end))"
}

/// When a meeting is, as a line under its title.
func whenText(_ meeting: Meeting) -> String {
    guard let start = meeting.start else { return MeetStrings.meetingNotScheduled }
    return dateAndTime(start, meeting.end)
}

/// What a past meeting's row says: when it ran, how long, how many joined.
func historyLine(_ meeting: Meeting) -> String {
    let session = meeting.lastSession
    let at = session?.startedAt ?? meeting.start ?? meeting.createdAt
    var parts: [String] = []
    if let at { parts.append(dateAndTime(at, nil)) }
    if let duration = durationText(session?.durationSeconds) { parts.append(duration) }
    if let count = session?.participantCount, count > 0 { parts.append(MeetStrings.historyParticipants(count)) }
    return parts.joined(separator: " · ")
}

// MARK: - Views

struct MeetingStatusBadge: View {
    let status: MeetingStatus

    var body: some View {
        if let label = statusLabel(status) {
            StatusBadge(label, color: statusColor(status))
        }
    }
}

/// A meeting in a list.
struct MeetingRow<Trailing: View>: View {
    let meeting: Meeting
    let supporting: String
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            VStack(alignment: .leading, spacing: 2) {
                Text(meetingTitle(meeting))
                    .font(.inter(.subheadline, weight: .medium))
                    .lineLimit(1)
                if !supporting.isEmpty {
                    Text(supporting)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            trailing()
        }
        .accessibilityIdentifier("meeting-row")
    }
}

/// A meeting in one of the tabs' lists: tapping opens its page on the tab's
/// stack, as WeldChat's rows (no disclosure arrow). The trailing control
/// (Join) answers its own taps.
struct MeetingListRow<Trailing: View>: View {
    let meeting: Meeting
    let supporting: String
    @ViewBuilder var trailing: () -> Trailing

    @Environment(MeetNavigator.self) private var nav

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            Button {
                nav.push(.meeting(meeting.id))
            } label: {
                HStack(spacing: Tokens.Spacing.m) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(meetingTitle(meeting))
                            .font(.inter(.subheadline, weight: .medium))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .lineLimit(1)
                        if !supporting.isEmpty {
                            Text(supporting)
                                .font(.inter(.footnote))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            trailing()
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 14)
        .accessibilityIdentifier("meeting-row")
    }
}

extension MeetingRow where Trailing == EmptyView {
    init(meeting: Meeting, supporting: String) {
        self.init(meeting: meeting, supporting: supporting) { EmptyView() }
    }
}

/// Join, at the end of a live meeting's row: a small black button, sized to
/// the row's two lines. On the meeting the person is in (minimized), Return
/// instead, in the band's colours: dark, a green camera and green text.
struct JoinPill: View {
    var returning = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if returning {
                    Image("lucide-video")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: 13, height: 13)
                        .accessibilityHidden(true)
                }
                Text(returning ? MeetStrings.upcomingReturn : MeetStrings.meetingJoin)
                    .font(.inter(size: 13, weight: .semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(returning ? MeetBandStyle.text : Tokens.Palette.background)
            .padding(.horizontal, 13)
            .frame(height: 30)
            .background(returning ? MeetBandStyle.band : Tokens.Palette.foreground, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(JoinPillStyle())
        .fixedSize()
    }
}

private struct JoinPillStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.75 : 1)
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// What a list shows when there is nothing in it.
struct EmptyStateView<Actions: View>: View {
    let systemImage: String
    let title: String
    let description: String?
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            Image(systemName: systemImage)
                .font(.system(size: 18))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 44, height: 44)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
                .accessibilityHidden(true)
            Text(title)
                .font(.inter(.subheadline, weight: .semibold))
                .multilineTextAlignment(.center)
                .padding(.top, Tokens.Spacing.xs)
            if let description {
                Text(description)
                    .font(.inter(.footnote))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
            }
            actions()
                .padding(.top, Tokens.Spacing.s)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.vertical, 48)
    }
}

extension EmptyStateView where Actions == EmptyView {
    init(systemImage: String, title: String, description: String? = nil) {
        self.init(systemImage: systemImage, title: title, description: description) { EmptyView() }
    }
}

/// A toggle chip: a meeting's length.
struct Chip: View {
    let title: String
    let selected: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.inter(.caption, weight: .medium))
                .lineLimit(1)
                .padding(.horizontal, 10)
                .frame(height: 30)
                .foregroundStyle(selected ? Tokens.Palette.primaryForeground : Tokens.Palette.foreground)
                .background(selected ? Tokens.Palette.primary : Color.clear, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(selected ? Tokens.Palette.primary : Tokens.Palette.input, lineWidth: 1))
                .contentShape(RoundedRectangle(cornerRadius: Tokens.Radius.medium))
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.selection, trigger: selected)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }
}

/// A message in the meeting chat: who, when, what. `mine` sits on the right, without a name.
struct ChatBubble: View {
    let message: ChatMessage
    let mine: Bool

    var body: some View {
        HStack(alignment: .top, spacing: Tokens.Spacing.s) {
            if mine { Spacer(minLength: 48) } else {
                AvatarView(name: message.authorName, url: message.authorAvatar.flatMap(URL.init(string:)), size: 28)
            }
            VStack(alignment: .leading, spacing: 2) {
                let header = [mine ? nil : message.authorName, message.createdAt.map { timeRange($0, nil) }]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: " · ")
                if !header.isEmpty {
                    Text(header)
                        .font(.inter(.caption2))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                Text(message.content)
                    .font(.inter(.subheadline))
            }
            .padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, Tokens.Spacing.s)
            .background(mine ? Tokens.Palette.secondary : Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
            if !mine { Spacer(minLength: 48) }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.xs)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chat-message")
    }
}

// MARK: - Pages

/// One page of a list: what it holds, whether there is more, and where the next page starts.
struct Page<Item> {
    let items: [Item]
    let hasMore: Bool
    let cursor: String?
}

/// A list loaded a page at a time, as the screens show it. A failed reload keeps what was loaded.
@MainActor
@Observable
final class Paged<Item: Identifiable> {
    private(set) var items: [Item]?
    private(set) var error: APIError?
    private(set) var loadingMore = false
    private(set) var loadMoreFailed = false
    /// What the list is searched for, passed to every load.
    @ObservationIgnored var query = ""
    @ObservationIgnored private var hasMore = false
    @ObservationIgnored private var cursor: String?
    @ObservationIgnored private var generation = 0
    private let load: @MainActor (String, String?) async throws -> Page<Item>

    init(load: @escaping @MainActor (_ query: String, _ cursor: String?) async throws -> Page<Item>) {
        self.load = load
    }

    /// The first page again; the list stays while it loads.
    func refresh() async {
        generation += 1
        let current = generation
        do {
            let page = try await load(query, nil)
            guard current == generation else { return }
            items = page.items
            hasMore = page.hasMore
            cursor = page.cursor
            error = nil
            loadMoreFailed = false
        } catch {
            // A screen that went away cancels its load: not an error to show.
            guard current == generation, !Task.isCancelled else { return }
            self.error = APIError.from(error)
        }
        loadingMore = false
    }

    /// A row came on screen: the last one asks for the next page.
    func reached(_ item: Item) {
        guard item.id == items?.last?.id else { return }
        Task { await loadMore() }
    }

    /// The last row a filtered list shows came on screen: the next page, if there is one.
    func reachedEnd() {
        Task { await loadMore() }
    }

    /// A filtered list showing fewer than `enough` of the loaded rows: the
    /// next page, until it shows enough or the list is whole. A filter that
    /// matches nothing loaded so far shows no row whose appearing would ask.
    func fill(showing shown: Int, enough: Int = 20) async {
        guard shown < enough, !loadMoreFailed else { return }
        await loadMore()
    }

    func loadMore() async {
        guard let current = items, hasMore, !loadingMore, let cursor else { return }
        loadingMore = true
        loadMoreFailed = false
        let forGeneration = generation
        let page = try? await load(query, cursor)
        guard forGeneration == generation else { return }
        loadingMore = false
        guard let page else {
            loadMoreFailed = true
            return
        }
        let known = Set(current.map(\.id))
        items = current + page.items.filter { !known.contains($0.id) }
        hasMore = page.hasMore
        self.cursor = page.cursor
    }
}

/// An empty row under a filtered `PagedList`: while the filter shows fewer
/// than a screen of the loaded rows, it asks for the next page, again after
/// each page, so a filter that matches little still finds what later pages hold.
struct PagedFill<Item: Identifiable>: View {
    let paged: Paged<Item>
    let shown: Int

    var body: some View {
        Color.clear
            .frame(height: 0)
            .listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
            .accessibilityHidden(true)
            .task(id: "\(paged.items?.count ?? 0)-\(shown)") { await paged.fill(showing: shown) }
    }
}

/// A `Paged` list: a spinner first, the error with a retry, pull to refresh, the next page near the end.
struct PagedList<Item: Identifiable, Content: View, Empty: View>: View {
    let paged: Paged<Item>
    let identifier: String
    @ViewBuilder var empty: () -> Empty
    @ViewBuilder var content: ([Item]) -> Content

    var body: some View {
        List {
            if let items = paged.items {
                if items.isEmpty {
                    empty().listRowSeparator(.hidden)
                } else {
                    content(items)
                    if paged.loadMoreFailed {
                        Button(MeetStrings.listLoadMoreError) { Task { await paged.loadMore() } }
                            .font(.inter(.footnote))
                            .frame(maxWidth: .infinity)
                            .listRowSeparator(.hidden)
                            .accessibilityIdentifier("load-more")
                    }
                    if paged.loadingMore {
                        ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
                    }
                }
            } else if paged.error != nil {
                LoadErrorView(error: paged.error) { await paged.refresh() }
                    .listRowSeparator(.hidden)
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 56)
                    .listRowSeparator(.hidden)
            }
        }
        .listStyle(.plain)
        .refreshable { await paged.refresh() }
        .accessibilityIdentifier(identifier)
    }
}
