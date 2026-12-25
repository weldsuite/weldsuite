import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// The inbox: a folder of one mailbox or of all of them, with the folders and
/// labels in a sheet (Android's drawer) behind ☰, and the mailboxes in a sheet
/// of the same kind behind the avatar.
struct InboxView: View {
    let env: AppEnvironment
    let store: MailStore
    let person: Person
    let workspace: WorkspaceRef

    @Environment(MailNavigator.self) private var nav
    @Environment(MailNotifier.self) private var notifier
    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme
    @State private var filter = InboxFilter.all
    @State private var snoozing: MailMessage?
    @State private var showingMailboxes = false
    @State private var showingAccounts = false

    var body: some View {
        let visible = MailLogic.filter(store.inbox.messages, filter)
        let sections = MailLogic.sections(visible)
        let tail = Set(visible.suffix(10).map(\.id))
        let system = SystemLabel.of(store.label)
        let labelColors = Dictionary(store.labels.custom.map { ($0.name, $0.color) }, uniquingKeysWith: { first, _ in first })
        let outgoing = MailLogic.isOutgoingFolder(store.label)

        ScrollViewReader { scroller in
            List {
                if store.inbox.loading && store.inbox.messages.isEmpty {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .padding(48)
                        .listRowSeparator(.hidden)
                } else if store.accountsLoaded && store.sendableAccounts.isEmpty && store.inbox.messages.isEmpty {
                    MailEmptyView(title: MailStrings.emptyNoMailboxTitle, description: MailStrings.emptyNoMailboxDescription, systemImage: "envelope")
                        .listRowSeparator(.hidden)
                } else if sections.isEmpty {
                    let empty = emptyText(system)
                    MailEmptyView(title: empty.title, description: empty.description, systemImage: system?.systemImage ?? "tray")
                        .listRowSeparator(.hidden)
                } else {
                    ForEach(Array(sections.enumerated()), id: \.element.id) { index, section in
                        // As on the platform, today's mail at the top of the list has no header.
                        if index > 0 || section.group.kind != .today {
                            GroupHeader(title: groupTitle(section.group), count: section.messages.count)
                                .id(section.id)
                                .listRowInsets(EdgeInsets())
                                // The line under it is the list's own, as between the emails.
                                .listRowSeparator(.hidden, edges: .top)
                                .listRowSeparatorTint(MailColors.rowLine)
                                .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
                                .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] }
                        }
                        ForEach(section.messages) { message in
                            row(message, outgoing: outgoing, labelColors: labelColors)
                                // No line above the first email, under the filters.
                                .listRowSeparator(index == 0 && message.id == section.messages.first?.id ? .hidden : .automatic, edges: .top)
                                .onAppear { if tail.contains(message.id) { store.loadMore() } }
                        }
                    }
                }
                if store.inbox.loadingMore {
                    ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
                }
                Color.clear.frame(height: 72).listRowSeparator(.hidden)
            }
            .listStyle(.plain)
            .pageSurface()
            // Rows as short as their content: at the default 44pt the 32pt date
            // headers leave a white strip above and below their band.
            .environment(\.defaultMinListRowHeight, 0)
            .accessibilityIdentifier("inbox-list")
            .refreshable { await store.refresh() }
            .onChange(of: nav.newestRequests) { _, _ in
                guard let first = sections.first else { return }
                if first.group.kind == .today, let newest = first.messages.first {
                    scroller.scrollTo(newest.id, anchor: .top)
                } else {
                    scroller.scrollTo(first.id, anchor: .top)
                }
            }
        }
        // The quick filters float over the list, as the header's glass buttons do.
        .topBar {
            VStack(spacing: 0) {
                if !store.connectivity.online { OfflineBanner() }
                controls
            }
        }
        .overlay(alignment: .bottomTrailing) {
            Button {
                nav.compose(ComposePrefill())
            } label: {
                // Lucide's square and pen, in the header icons' stroke.
                Label {
                    Text(MailStrings.inboxCompose)
                } icon: {
                    Image("lucide-square-pen")
                }
                    .font(.inter(.body, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .padding(.horizontal, Tokens.Spacing.l + Tokens.Spacing.xs)
                    .frame(height: GlassControl.compose)
                    .floatingGlass()
            }
            .buttonStyle(.plain)
            .padding(Tokens.Spacing.l)
            .accessibilityIdentifier("compose")
        }
        .navigationTitle(system?.title ?? store.labels.custom.first { $0.slug == store.label }?.name ?? store.label)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    showingMailboxes = true
                } label: {
                    // Three lines of different lengths, in the chips' Lucide stroke.
                    Image("menu-staggered")
                }
                .accessibilityLabel(MailStrings.inboxOpenMailboxes)
                .accessibilityIdentifier("open-mailboxes")
            }
            // Search and the signed-in person's avatar, each its own toolbar
            // item in the toolbar's own glass, as ☰ is: the avatar's menu then
            // grows out of the avatar alone, and folds back into it.
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    nav.open(.search)
                } label: {
                    // Lucide's search, in the menu icon's stroke.
                    Image("lucide-search")
                }
                .accessibilityLabel(MailStrings.inboxSearchMail)
                .accessibilityIdentifier("search-mail")
            }
            trailingGap
            ToolbarItem(placement: .topBarTrailing) {
                // The mailboxes to switch between, adding one, and settings,
                // where their profile is: a sheet, as ☰'s.
                Button {
                    showingAccounts = true
                } label: {
                    avatarImage
                }
                .accessibilityLabel(CoreStrings.settingsAccount)
                .accessibilityIdentifier("open-accounts")
            }
        }
        .onChange(of: sections.flatMap { $0.messages.map(\.id) }, initial: true) { _, ids in
            store.visibleIDs = ids
        }
        .sheet(isPresented: $showingMailboxes) {
            MailboxMenuView(env: env, store: store)
        }
        .sheet(isPresented: $showingAccounts) {
            AccountsSheetView(env: env, store: store, workspace: workspace)
        }
        .sheet(item: $snoozing) { message in
            TimeChoiceSheet(title: MailStrings.snoozeTitle, choices: TimeChoice.snooze(), tint: MailColors.snooze) { at in
                snoozing = nil
                store.snooze(message, until: WeldDate.timestampString(at))
                notifier.show(MailStrings.inboxSnoozed(time: momentText(at)), action: MailStrings.commonUndo) {
                    store.unsnooze(message)
                }
            }
        }
    }

    /// The avatar drawn as an image: the toolbar sets an image in a round glass
    /// button, as search's, where it gives a view a wider capsule. A little
    /// rounder than the platform's avatars, inside the circle.
    private var avatarImage: Image {
        let renderer = ImageRenderer(content:
            AvatarView(name: person.name ?? person.email, size: 32)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .environment(\.colorScheme, colorScheme)
        )
        renderer.scale = displayScale
        guard let image = renderer.uiImage else { return Image(systemName: "person.crop.circle") }
        return Image(uiImage: image).renderingMode(.original)
    }

    /// Keeps search and the avatar in two glass circles on iOS 26 and later,
    /// rather than one capsule.
    @ToolbarContentBuilder private var trailingGap: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }

    /// Above the list: the quick filters, as Proton Mail's category chips.
    /// Search is the glass button in the header.
    private var controls: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) {
                ForEach(InboxFilter.allCases) { option in
                    QuickFilter(
                        title: filterTitle(option),
                        icon: filterIcon(option),
                        selected: filter == option
                    ) { filter = option }
                        .accessibilityIdentifier("filter-\(option.rawValue)")
                }
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.s)
        }
        // The glass's edge and its press reach past the row.
        .scrollClipDisabled()
    }

    private func filterIcon(_ option: InboxFilter) -> String {
        switch option {
        case .all: return "lucide-inbox"
        case .unread: return "lucide-mail"
        case .starred: return "lucide-star"
        case .attachments: return "lucide-paperclip"
        }
    }

    private func filterTitle(_ option: InboxFilter) -> String {
        switch option {
        case .all: return MailStrings.inboxFilterAll
        case .unread: return MailStrings.inboxFilterUnread
        case .starred: return MailStrings.inboxFilterStarred
        case .attachments: return MailStrings.inboxFilterAttachments
        }
    }

    private func row(_ message: MailMessage, outgoing: Bool, labelColors: [String: String?]) -> some View {
        let pinned = MailLogic.isPinned(message)
        return Button {
            if !message.isRead { store.setRead(message.id, true) }
            nav.open(.message(message.id))
        } label: {
            MessageRow(message: message, pinned: pinned, outgoing: outgoing, labelColors: labelColors)
        }
        .buttonStyle(.plain)
        .listRowInsets(EdgeInsets())
        .listRowSeparatorTint(MailColors.rowLine)
        // The line under a row runs the full width of the screen.
        .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
        .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] }
        .accessibilityIdentifier("inbox-email-row")
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            Button {
                store.setRead(message.id, !message.isRead)
            } label: {
                Label(message.isRead ? MailStrings.swipeUnread : MailStrings.swipeRead, systemImage: message.isRead ? "envelope.badge" : "envelope.open")
            }
            .tint(MailColors.neutral)
            Button {
                Task {
                    do {
                        try await store.setPinned(message.id, labels: message.labels, on: !pinned)
                    } catch {
                        notifier.show(error)
                    }
                }
            } label: {
                Label(pinned ? MailStrings.swipeUnpin : MailStrings.swipePin, systemImage: pinned ? "pin.slash" : "pin")
            }
            .tint(MailColors.pin)
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button(role: .destructive) {
                Haptics.action()
                store.delete(message.id)
            } label: {
                Label(MailStrings.swipeDelete, systemImage: "trash")
            }
            .tint(Tokens.Status.danger)
            Button {
                Haptics.action()
                store.archive(message.id)
            } label: {
                Label(MailStrings.swipeArchive, systemImage: "archivebox")
            }
            .tint(MailColors.neutral)
            Button {
                snoozing = message
            } label: {
                Label(MailStrings.swipeSnooze, systemImage: "clock")
            }
            .tint(MailColors.snooze)
        }
    }
}

/// The mailbox menu, as the platform's mail sidebar in a sheet: the folders
/// (more behind More) under the sheet's "Mailboxes" title, and the "Labels"
/// group with each label's colour and count. The mailboxes to switch between are
/// behind the avatar.
struct MailboxMenuView: View {
    let env: AppEnvironment
    let store: MailStore

    @Environment(MailNavigator.self) private var nav
    @Environment(\.dismiss) private var dismiss
    @State private var more = false
    @State private var creating = false

    var body: some View {
        let selected = store.selectedAccount
        NavigationStack {
            List {
                Section {
                    ForEach(SystemLabel.main) { folder($0) }
                    if more {
                        ForEach(SystemLabel.secondary) { folder($0) }
                        Button {
                            dismiss()
                            nav.open(.subscriptions)
                        } label: {
                            MailboxRow(title: MailStrings.drawerSubscriptions) {
                                Image(systemName: "envelope.badge.shield.half.filled").font(.system(size: 17))
                            }
                        }
                        .buttonStyle(.plain)
                        .menuRowStyle()
                        .accessibilityIdentifier("open-subscriptions")
                    }
                    Button {
                        withAnimation(.snappy) { more.toggle() }
                    } label: {
                        MailboxRow(title: more ? MailStrings.drawerLess : MailStrings.drawerMore, muted: true) {
                            Image(systemName: more ? "chevron.up" : "chevron.down").font(.system(size: 14, weight: .semibold))
                        }
                    }
                    .buttonStyle(.plain)
                    .menuRowStyle()
                    .accessibilityIdentifier("drawer-more")
                }
                Section {
                    if store.labels.custom.isEmpty {
                        Text(MailStrings.drawerNoLabels)
                            .font(.inter(.footnote))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .padding(.horizontal, Tokens.Spacing.m)
                            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                            .menuRowStyle()
                    }
                    ForEach(store.labels.custom) { custom in
                        Button {
                            store.select(label: custom.slug)
                            dismiss()
                        } label: {
                            MailboxRow(title: custom.name, count: custom.count, selected: store.label == custom.slug) {
                                Circle().fill(labelTint(custom.name, own: custom.color)).frame(width: 8, height: 8)
                            }
                        }
                        .buttonStyle(.plain)
                        .menuRowStyle()
                    }
                    if selected != nil {
                        Button {
                            creating = true
                        } label: {
                            DashedAddLabel(title: MailStrings.drawerAddLabel)
                        }
                        .buttonStyle(.plain)
                        .padding(.top, Tokens.Spacing.s)
                        .menuRowStyle()
                        .accessibilityIdentifier("create-label")
                    }
                } header: {
                    mailboxGroupLabel(MailStrings.drawerLabels)
                }
            }
            .listStyle(.plain)
            // Rows exactly as tall as they are drawn: no gaps between them.
            .environment(\.defaultMinListRowHeight, 0)
            .scrollContentBackground(.hidden)
            .background(Tokens.Palette.background)
            .accessibilityIdentifier("mailbox-drawer")
            .navigationTitle(MailStrings.drawerTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                    }
                    .accessibilityLabel(CoreStrings.commonClose)
                }
            }
            .sheet(isPresented: $creating) {
                if let selected {
                    CreateLabelSheet(aiAvailable: env.isAvailable("mail-ai")) { name, color, aiDescription in
                        try await store.createLabel(accountID: selected.id, name: name, color: color, aiDescription: aiDescription)
                    }
                }
            }
        }
    }

    private func folder(_ system: SystemLabel) -> some View {
        Button {
            store.select(label: system.slug)
            dismiss()
        } label: {
            MailboxRow(title: system.title, count: store.labels.systemCounts[system.slug] ?? 0, selected: store.label == system.slug) {
                Image(systemName: system.systemImage).font(.system(size: 17))
            }
        }
        .buttonStyle(.plain)
        .menuRowStyle()
        .accessibilityIdentifier("folder-\(system.slug.lowercased())")
    }
}

/// The accounts sheet, behind the avatar, in the mailbox sheet's style: all
/// mailboxes or one of this workspace's (the one on screen on a soft grey),
/// adding one, the mailboxes in other workspaces, and at the foot settings,
/// where the person's profile is.
struct AccountsSheetView: View {
    let env: AppEnvironment
    let store: MailStore
    let workspace: WorkspaceRef

    @Environment(MailNavigator.self) private var nav
    @Environment(\.dismiss) private var dismiss

    /// The accounts' avatars, and the column the other rows' icons share.
    private let avatar: CGFloat = 28

    var body: some View {
        let own = store.sendableAccounts
        let others = Dictionary(grouping: store.accounts.filter { !$0.inActiveWorkspace }) { $0.workspaceName ?? "" }
        NavigationStack {
            List {
                Section {
                    // As tall as the accounts under it: how many there are, under its name.
                    mailbox(.unified, title: MailStrings.drawerAllInboxes, subtitle: MailStrings.drawerAccounts(own.count))
                        .accessibilityIdentifier("mailbox-unified")
                    ForEach(own) { account in
                        mailbox(.account(account.id), title: account.displayName, subtitle: address(account), account: account)
                            .accessibilityIdentifier("mailbox-\(account.email)")
                    }
                    Button {
                        dismiss()
                        nav.open(.addAccount)
                    } label: {
                        // Taller than "Add label": the accounts above it are 52pt rows.
                        DashedAddLabel(title: MailStrings.drawerAddAccount, height: 48)
                    }
                    .buttonStyle(.plain)
                    .padding(.top, Tokens.Spacing.s)
                    .menuRowStyle()
                    .accessibilityIdentifier("add-account")
                } header: {
                    mailboxGroupLabel(workspace.name)
                }
                ForEach(others.keys.sorted(), id: \.self) { name in
                    Section {
                        ForEach(others[name] ?? []) { account in
                            Button {
                                guard let workspaceID = account.workspaceID else { return }
                                dismiss()
                                store.preselect(workspace: workspaceID, accountID: account.id)
                                env.chooseWorkspace(workspaceID)
                            } label: {
                                MailboxRow(title: account.displayName, subtitle: address(account), iconWidth: avatar) {
                                    MailAvatar(name: account.displayName, size: avatar)
                                }
                            }
                            .buttonStyle(.plain)
                            .menuRowStyle()
                        }
                    } header: {
                        mailboxGroupLabel(MailStrings.drawerInWorkspace(workspace: name))
                    }
                }
            }
            .listStyle(.plain)
            // Rows exactly as tall as they are drawn: no gaps between them.
            .environment(\.defaultMinListRowHeight, 0)
            .scrollContentBackground(.hidden)
            .background(Tokens.Palette.background)
            // Settings at the foot of the sheet, under however many mailboxes.
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Button {
                    dismiss()
                    nav.open(.settings)
                } label: {
                    MailboxRow(title: CoreStrings.settingsTitle, iconWidth: avatar) {
                        Image(systemName: "gearshape").font(.system(size: 17))
                    }
                }
                .buttonStyle(.plain)
                .padding(.horizontal, Tokens.Spacing.m)
                .padding(.vertical, Tokens.Spacing.s)
                .background(Tokens.Palette.background)
                .accessibilityIdentifier("open-settings")
            }
            .accessibilityIdentifier("account-menu")
            .navigationTitle(MailStrings.drawerAccountsTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                    }
                    .accessibilityLabel(CoreStrings.commonClose)
                }
            }
        }
    }

    /// All mailboxes, or one of this workspace's: tapping it puts it on screen.
    private func mailbox(_ mailbox: Mailbox, title: String, subtitle: String? = nil, account: MailAccount? = nil) -> some View {
        Button {
            store.select(mailbox: mailbox)
            dismiss()
        } label: {
            MailboxRow(title: title, subtitle: subtitle, selected: store.mailbox == mailbox, iconWidth: avatar) {
                if let account {
                    MailAvatar(name: account.displayName, size: avatar)
                } else {
                    // A tile the size of the avatars, as they are: white on a solid colour.
                    Image(systemName: "tray")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.background)
                        .frame(width: avatar, height: avatar)
                        .background(Tokens.Palette.foreground, in: RoundedRectangle(cornerRadius: avatar * 0.32 + 1, style: .continuous))
                }
            }
        }
        .buttonStyle(.plain)
        .menuRowStyle()
    }

    /// The address under an account's name, unless it is its name.
    private func address(_ account: MailAccount) -> String? {
        account.email == account.displayName ? nil : account.email
    }
}

/// The corners of the mailbox sheets' rows and their dashed add buttons.
private let mailboxRowRadius: CGFloat = 12

/// A group's name in the mailbox sheets: small, semibold, muted, lined up with
/// the rows' icons.
private func mailboxGroupLabel(_ text: String) -> some View {
    Text(text)
        .font(.inter(.footnote, weight: .semibold))
        .foregroundStyle(Tokens.Palette.mutedForeground)
        .textCase(nil)
        .listRowInsets(EdgeInsets(top: Tokens.Spacing.l, leading: 2 * Tokens.Spacing.m, bottom: Tokens.Spacing.xs, trailing: Tokens.Spacing.l))
}

/// "Add label", "Add account": the platform's dashed button, under the rows.
private struct DashedAddLabel: View {
    let title: String
    var height: CGFloat = 40

    var body: some View {
        Label(title, systemImage: "plus")
            .font(.inter(.subheadline, weight: .medium))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .overlay(
                RoundedRectangle(cornerRadius: mailboxRowRadius, style: .continuous)
                    .strokeBorder(Tokens.Palette.mutedForeground.opacity(0.3), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
            )
            .contentShape(Rectangle())
    }
}

/// A row of the mailbox sheets: an icon, the name (an account's address under
/// it) and its count as plain muted text. The one on screen sits on a soft
/// grey, its name in medium.
private struct MailboxRow<Icon: View>: View {
    let title: String
    var subtitle: String?
    var count = 0
    var selected = false
    var muted = false
    var iconWidth: CGFloat = 22
    @ViewBuilder var icon: Icon

    var body: some View {
        let ink = Tokens.Palette.foreground
        HStack(spacing: 14) {
            icon
                .foregroundStyle(selected ? ink : ink.opacity(0.6))
                .frame(width: iconWidth)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.inter(.callout, weight: selected ? .medium : .regular))
                    .foregroundStyle(muted ? Tokens.Palette.mutedForeground : ink)
                    .lineLimit(1)
                if let subtitle {
                    Text(subtitle)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: Tokens.Spacing.s)
            if count > 0 {
                Text("\(count)")
                    .font(.inter(.caption, weight: selected ? .medium : .regular).monospacedDigit())
                    .foregroundStyle(selected ? ink : Tokens.Palette.mutedForeground)
            }
        }
        .padding(.horizontal, Tokens.Spacing.m)
        .frame(maxWidth: .infinity, minHeight: subtitle == nil ? 40 : 52)
        .background(selected ? Tokens.Palette.muted : Color.clear, in: RoundedRectangle(cornerRadius: mailboxRowRadius, style: .continuous))
        .contentShape(Rectangle())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private extension View {
    /// A bar under the header that the list scrolls beneath: on iOS 26 and
    /// later it joins the header's scroll edge effect, before that it is opaque.
    @ViewBuilder
    func topBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .top, spacing: 0, content: bar)
        } else {
            safeAreaInset(edge: .top, spacing: 0) { bar().background(Tokens.Palette.background) }
        }
    }

    /// The compose button: a Liquid Glass capsule like the header's buttons on
    /// iOS 26 and later, a material capsule before that.
    @ViewBuilder
    func floatingGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(), in: Capsule())
        } else {
            background(.regularMaterial, in: Capsule())
                .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
        }
    }

    /// A row of the mailbox sheet in its list: inset from the sides, no separators.
    func menuRowStyle() -> some View {
        self
            .listRowInsets(EdgeInsets(top: 1, leading: Tokens.Spacing.m, bottom: 1, trailing: Tokens.Spacing.m))
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}

