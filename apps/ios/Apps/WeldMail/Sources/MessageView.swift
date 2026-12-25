import QuickLook
import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// One conversation, as the platform's message view: the subject, the earlier
/// messages collapsed to one line (oldest first), the newest open at the
/// bottom with its sender, recipients, body and files, and Reply, Reply all
/// and Forward under it. Cache first (so it opens offline), then the server.
/// Opening it marks it read.
struct MessageView: View {
    let env: AppEnvironment
    let store: MailStore
    let messageID: String

    @Environment(MailNavigator.self) private var nav
    @Environment(MailNotifier.self) private var notifier
    @Environment(\.dismiss) private var dismiss
    @State private var message: MailMessage?
    @State private var thread: [MailMessage] = []
    @State private var bodyLoading = true
    @State private var outcome: Outcome?
    @State private var reload = 0
    @State private var snoozing = false
    @State private var choosingLabels = false

    /// How opening a message went when there is nothing to show.
    private enum Outcome {
        case gone, failed
    }

    var body: some View {
        Group {
            if let current = message {
                content(current)
            } else if outcome == .gone {
                VStack(spacing: Tokens.Spacing.l) {
                    MailEmptyView(title: MailStrings.messageNotFound, systemImage: "envelope.badge")
                    Button(CoreStrings.commonClose) { dismiss() }.accessibilityIdentifier("message-close")
                }
            } else if outcome == .failed {
                VStack(spacing: Tokens.Spacing.l) {
                    MailEmptyView(title: MailStrings.messageLoadFailed, systemImage: "exclamationmark.triangle")
                    Button(CoreStrings.commonTryAgain) { reload += 1 }
                        .buttonStyle(.prominent)
                        .accessibilityIdentifier("retry")
                    Button(CoreStrings.commonClose) { dismiss() }.accessibilityIdentifier("message-close")
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .pageSurface()
        .navigationBarTitleDisplayMode(.inline)
        .task(id: reload) { await load() }
        .onAppear { OpenEmail.id = messageID }
        .onDisappear { if OpenEmail.id == messageID { OpenEmail.id = nil } }
    }

    // MARK: Loading

    private func load() async {
        outcome = nil
        let preview = nav.previews[messageID]
        if message == nil, let preview { message = stub(preview) }
        let cached = await store.cachedMessage(messageID)
        if let cached {
            message = cached
            if let list = await store.cachedThread(messageID) { thread = list.filter { $0.id != messageID } }
            bodyLoading = false
        }
        var fetched: MailMessage?
        var gone = false
        for attempt in 0..<3 {
            do {
                fetched = try await store.repository.message(messageID)
                break
            } catch {
                if APIError.from(error).status == 404 {
                    gone = true
                    break
                }
                if attempt < 2 { try? await Task.sleep(for: .milliseconds(300 * (attempt + 1))) }
            }
        }
        if let fetched {
            message = fetched
            bodyLoading = false
            await store.remember(fetched)
            if !fetched.isRead { store.setRead(fetched.id, true) }
        } else if cached == nil && preview == nil {
            outcome = gone ? .gone : .failed
            if gone { await store.refresh() }
        }
        // The conversation is a bonus: it never holds up the message.
        if let list = try? await store.repository.thread(messageID) {
            await store.rememberThread(messageID, list)
            thread = list.filter { $0.id != messageID }
        }
        bodyLoading = false
    }

    /// A message to paint from a notification before the real one loads.
    private func stub(_ preview: MessagePreview) -> MailMessage? {
        if preview.fromName == nil && preview.fromEmail == nil && preview.subject == nil && preview.preview == nil { return nil }
        let now = WeldDate.timestampString(Date())
        return MailMessage(
            id: messageID,
            accountID: "",
            from: MailAddress(preview.fromEmail ?? "", name: preview.fromName),
            subject: preview.subject,
            preview: preview.preview,
            sentDate: now,
            createdAt: now,
            isRead: false
        )
    }

    // MARK: Actions

    private func leave(goNext: Bool, from current: MailMessage) {
        if goNext, let next = MailLogic.nextID(store.visibleIDs, after: current.id) {
            nav.replaceTop(with: .message(next))
        } else {
            dismiss()
        }
    }

    private func reply(_ original: MailMessage, _ mode: ComposeMode) {
        nav.compose(MailLogic.prefill(original, mode: mode, selfAddresses: store.ownAddresses, unknownSender: MailStrings.commonUnknown))
    }

    private func openContact(_ key: String) {
        nav.open(.contact(key))
    }

    private func star(_ target: MailMessage, _ on: Bool) {
        if target.id == message?.id { message?.isStarred = on }
        if let index = thread.firstIndex(where: { $0.id == target.id }) { thread[index].isStarred = on }
        store.setStarred(target.id, on)
    }

    // MARK: Content

    private func content(_ current: MailMessage) -> some View {
        let pinned = MailLogic.isPinned(current)
        let conversation = MailLogic.conversation(current, others: thread)
        let newest = conversation.last ?? current
        let older = Array(conversation.dropLast())
        let labelColors = Dictionary(store.labels.custom.map { ($0.name, $0.color) }, uniquingKeysWith: { first, _ in first })
        let shown = MailLogic.displayLabels(current.labels)
        return ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                // The subject, with the message's own labels.
                Text(current.subject.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 } ?? MailStrings.commonNoSubject)
                    .font(.inter(.headline))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("message-subject")
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.top, Tokens.Spacing.xs)
                .padding(.bottom, Tokens.Spacing.m)
                if !shown.isEmpty {
                    FlowLayout(spacing: 6) {
                        ForEach(shown, id: \.self) { label in
                            LabelChip(name: label, color: labelTint(label, own: labelColors[label] ?? nil))
                        }
                    }
                    .padding(.horizontal, Tokens.Spacing.l)
                    .padding(.bottom, Tokens.Spacing.m)
                }
                Hairline()
                // Earlier messages, oldest first and collapsed to one line.
                ForEach(older) { earlier in
                    ThreadMessageView(
                        message: earlier,
                        selfAddresses: store.ownAddresses,
                        onReply: { mode in reply(earlier, mode) },
                        onStar: { on in star(earlier, on) },
                        onContact: openContact
                    )
                }
                // The newest message, open at the bottom of the conversation.
                NewestHeader(
                    message: newest,
                    selfAddresses: store.ownAddresses,
                    onStar: { star(newest, !newest.isStarred) },
                    onContact: openContact
                )
                UnsubscribeChip(store: store, message: newest)
                Group {
                    if let html = newest.htmlBody, !html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        EmailWebView(html: html, fontSize: 14, lineHeight: 1.625, initialHeight: 300)
                    } else if bodyLoading && (newest.textBody ?? newest.preview ?? "").isEmpty {
                        ProgressView().frame(maxWidth: .infinity).padding(32)
                    } else {
                        let text = newest.textBody ?? newest.preview ?? ""
                        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        Text(empty ? MailStrings.commonNoContent : text)
                            .font(.inter(.subheadline))
                            .lineSpacing(4)
                            .foregroundStyle(empty ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                            .textSelection(.enabled)
                    }
                }
                // The same side padding as the header above it.
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.top, Tokens.Spacing.s)
                .padding(.bottom, Tokens.Spacing.l)
                if !newest.attachments.isEmpty {
                    AttachmentsBlock(env: env, attachments: newest.attachments)
                }
                Spacer(minLength: Tokens.Spacing.l)
            }
        }
        .accessibilityIdentifier("message-screen")
        // The usual answer as black glass: Reply all when the message went to
        // more people, else Reply. The others are glass circles beside it,
        // floating over the message as the header's buttons do.
        .bottomGlassBar {
            HStack(spacing: Tokens.Spacing.s) {
                if newest.to.count + newest.cc.count > 1 {
                    mainButton(MailStrings.messageReplyAll, symbol: "arrowshape.turn.up.left.2") { reply(newest, .replyAll) }
                        .accessibilityIdentifier("reply-all")
                    circleButton(MailStrings.messageReply, symbol: "arrowshape.turn.up.left") { reply(newest, .reply) }
                        .accessibilityIdentifier("reply")
                } else {
                    mainButton(MailStrings.messageReply, symbol: "arrowshape.turn.up.left") { reply(newest, .reply) }
                        .accessibilityIdentifier("reply")
                }
                circleButton(MailStrings.messageForward, symbol: "arrowshape.turn.up.right") { reply(newest, .forward) }
                    .accessibilityIdentifier("forward")
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.top, Tokens.Spacing.s)
            .padding(.bottom, Tokens.Spacing.xs)
        }
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    star(current, !current.isStarred)
                } label: {
                    Image(systemName: current.isStarred ? "star.fill" : "star")
                        .foregroundStyle(current.isStarred ? MailColors.star : Tokens.Palette.foreground)
                }
                .accessibilityLabel(current.isStarred ? MailStrings.messageUnstar : MailStrings.messageStar)
                .accessibilityIdentifier("message-star")

                Button {
                    Haptics.action()
                    store.archive(current.id)
                    dismiss()
                } label: {
                    Image(systemName: "archivebox")
                }
                .accessibilityLabel(MailStrings.messageArchive)
                .accessibilityIdentifier("message-archive")

                Button {
                    Haptics.action()
                    store.delete(current.id)
                    dismiss()
                } label: {
                    Image(systemName: "trash").foregroundStyle(Tokens.Status.danger)
                }
                .accessibilityLabel(MailStrings.messageDelete)
                .accessibilityIdentifier("message-delete")

                Menu {
                    Button {
                        store.setRead(current.id, false)
                        dismiss()
                    } label: { Label(MailStrings.messageMarkUnread, systemImage: "envelope.badge") }
                    Button {
                        Haptics.action()
                        store.archive(current.id)
                        leave(goNext: true, from: current)
                    } label: { Label(MailStrings.messageMarkDone, systemImage: "checkmark") }
                        .accessibilityIdentifier("archive-next")
                    Button {
                        let before = current.labels
                        message?.labels = MailLogic.withPinned(before, on: !pinned)
                        Task {
                            do {
                                let labels = try await store.setPinned(current.id, labels: before, on: !pinned)
                                message?.labels = labels
                            } catch {
                                message?.labels = before
                                notifier.show(error)
                            }
                        }
                    } label: { Label(pinned ? MailStrings.messageUnpin : MailStrings.messagePin, systemImage: pinned ? "pin.slash" : "pin") }
                        .accessibilityIdentifier("message-pin")
                    Button { snoozing = true } label: { Label(MailStrings.messageSnooze, systemImage: "clock") }
                    Button { choosingLabels = true } label: { Label(MailStrings.messageLabelAs, systemImage: "tag") }
                    Button { leave(goNext: true, from: current) } label: { Label(MailStrings.messageNext, systemImage: "chevron.down") }
                    Divider()
                    Button(role: .destructive) {
                        Haptics.action()
                        store.markSpam(current.id)
                        dismiss()
                    } label: { Label(MailStrings.messageMarkSpam, systemImage: "exclamationmark.triangle") }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
                .accessibilityLabel(MailStrings.messageMore)
                .accessibilityIdentifier("message-more")
            }
        }
        .sheet(isPresented: $snoozing) {
            TimeChoiceSheet(title: MailStrings.snoozeTitle, choices: TimeChoice.snooze(), tint: MailColors.snooze) { at in
                snoozing = false
                store.snooze(current, until: WeldDate.timestampString(at))
                dismiss()
            }
        }
        .sheet(isPresented: $choosingLabels) {
            LabelPickerSheet(labels: store.labels.custom, current: current.labels) { add, remove in
                do {
                    let labels = try await store.repository.changeLabels(current.id, add: add, remove: remove, current: current.labels)
                    message?.labels = labels
                    store.labelsChanged(current.id, labels)
                    choosingLabels = false
                } catch {
                    notifier.show(error)
                }
            }
        }
    }

    /// Reply, Reply all, Forward: the platform's bordered, muted `rounded-lg` buttons under the message.
    /// The usual answer under the message: black glass with the icon and name.
    private func mainButton(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.s) {
                Image(systemName: symbol).font(.system(size: 16, weight: .medium))
                Text(title).font(.inter(.callout, weight: .semibold)).lineLimit(1)
            }
            .foregroundStyle(Tokens.Palette.background)
            .frame(maxWidth: .infinity, minHeight: GlassControl.size)
            .contentShape(Capsule())
            .replyGlass(primary: true, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    /// Reply or Forward beside the black button: the icon in a glass circle,
    /// its name for VoiceOver and on a long press.
    private func circleButton(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(Tokens.Palette.foreground)
                .frame(width: GlassControl.size, height: GlassControl.size)
                .contentShape(Circle())
                .replyGlass(primary: false, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .help(title)
    }
}

private extension View {
    /// Liquid Glass on iOS 26 and later, black for the main action; before
    /// that a black fill or the regular material.
    @ViewBuilder
    func replyGlass(primary: Bool, in shape: some Shape) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(primary ? .regular.tint(Tokens.Palette.foreground).interactive() : .regular.interactive(), in: shape)
        } else {
            background(primary ? AnyShapeStyle(Tokens.Palette.foreground) : AnyShapeStyle(.regularMaterial), in: shape)
        }
    }

    /// A bar along the bottom that the message scrolls beneath: on iOS 26 and
    /// later it gets the scroll edge effect, as the header does.
    @ViewBuilder
    func bottomGlassBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .bottom, spacing: 0, content: bar)
        } else {
            safeAreaInset(edge: .bottom, spacing: 0, content: bar)
        }
    }
}

/// "to Sanne Bakker, me", or "to me" when the message names nobody.
private func toLine(_ message: MailMessage, _ selfAddresses: [String]) -> String {
    let names = MailLogic.recipientsLine(message, selfAddresses: selfAddresses, me: MailStrings.commonMe)
    return names.isEmpty ? MailStrings.messageToMe : MailStrings.messageTo(recipients: names.joined(separator: ", "))
}

/// A small muted icon button beside a message's date: star, reply, more.
private struct SmallIcon: View {
    let symbol: String
    var tint = Tokens.Palette.mutedForeground

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 15))
            .foregroundStyle(tint)
            .frame(width: 32, height: 32)
            .contentShape(Rectangle())
    }
}

/// The newest message's header: the sender with who it went to, the date and
/// star. Replying is the bar at the bottom. The recipients line opens the
/// message's details, as the platform's popover.
private struct NewestHeader: View {
    let message: MailMessage
    let selfAddresses: [String]
    let onStar: () -> Void
    let onContact: (String) -> Void

    @State private var details = false

    var body: some View {
        let sender = message.senderName ?? MailStrings.commonNoSender
        let senderEmail = message.from?.email ?? ""
        let contactKey = senderEmail.isEmpty ? sender : senderEmail
        let muted = Tokens.Palette.mutedForeground
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Tokens.Spacing.m) {
                Button {
                    onContact(contactKey)
                } label: {
                    MailAvatar(name: sender, url: message.from?.avatarURL)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(MailStrings.messageOpenContact)
                .accessibilityIdentifier("open-contact")
                VStack(alignment: .leading, spacing: 1) {
                    // The sender's address is in the details, under From.
                    Button {
                        onContact(contactKey)
                    } label: {
                        Text(sender).font(.inter(.subheadline, weight: .semibold)).foregroundStyle(Tokens.Palette.foreground).lineLimit(1)
                    }
                    .buttonStyle(.plain)
                    Button {
                        details.toggle()
                    } label: {
                        HStack(spacing: 2) {
                            Text(toLine(message, selfAddresses)).font(.inter(.footnote)).lineLimit(1)
                            Image(systemName: details ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .semibold))
                        }
                        .foregroundStyle(muted)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(details ? MailStrings.messageHideDetails : MailStrings.messageShowDetails)
                    .accessibilityIdentifier("toggle-details")
                    .detailsPopover(isPresented: $details, message: message, onContact: onContact)
                }
                Spacer(minLength: 0)
                Text(dateText(message.listDate, withTime: true)).font(.inter(.caption)).foregroundStyle(muted).lineLimit(1)
                Button(action: onStar) {
                    SmallIcon(symbol: message.isStarred ? "star.fill" : "star", tint: message.isStarred ? MailColors.star : muted)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(message.isStarred ? MailStrings.messageUnstar : MailStrings.messageStar)
            }
        }
        .padding(.leading, Tokens.Spacing.l)
        .padding(.trailing, Tokens.Spacing.s)
        .padding(.top, Tokens.Spacing.l)
    }
}

/// The arrow after "aan mij": the message's details, as the platform's
/// details popover and Gmail list them: from, to, cc, bcc, date, subject and
/// the sender checks the server ran. The sender's address lives here rather
/// than on the header line.
private struct MessageDetails: View {
    let message: MailMessage
    let onContact: (String) -> Void

    var body: some View {
        let rows = self.rows
        Grid(alignment: .topLeading, horizontalSpacing: Tokens.Spacing.m, verticalSpacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 {
                    Hairline(color: MailColors.rowLine).gridCellColumns(2)
                }
                GridRow {
                    Text(row.label)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .padding(.top, 1)
                    row.value
                }
                .padding(.vertical, Tokens.Spacing.s)
            }
        }
    }

    private struct Row {
        let label: String
        let value: AnyView
    }

    private var rows: [Row] {
        var rows: [Row] = []
        if let from = message.from, !from.email.isEmpty {
            rows.append(Row(label: MailStrings.composeFrom, value: AnyView(people([from]))))
        }
        if let replyTo = message.replyTo, !replyTo.email.isEmpty,
           replyTo.email.caseInsensitiveCompare(message.from?.email ?? "") != .orderedSame {
            rows.append(Row(label: MailStrings.messageDetailsReplyTo, value: AnyView(people([replyTo]))))
        }
        for (label, list) in [(MailStrings.composeTo, message.to), (MailStrings.composeCc, message.cc), (MailStrings.composeBcc, message.bcc)] where !list.isEmpty {
            rows.append(Row(label: label, value: AnyView(people(list))))
        }
        let date = fullTime(message.sentDate)
        if !date.isEmpty {
            rows.append(Row(label: MailStrings.messageDetailsDate, value: AnyView(plain(date))))
        }
        if let subject = message.subject, !subject.isEmpty {
            rows.append(Row(label: MailStrings.composeSubject, value: AnyView(plain(subject))))
        }
        let checks = [("SPF", message.spfStatus), ("DKIM", message.dkimStatus), ("DMARC", message.dmarcStatus)]
            .compactMap { name, status in status.flatMap { $0.isEmpty ? nil : (name, $0) } }
        if !checks.isEmpty {
            rows.append(Row(label: MailStrings.messageDetailsSecurity, value: AnyView(security(checks))))
        }
        return rows
    }

    private func plain(_ text: String) -> some View {
        Text(text)
            .font(.inter(.subheadline))
            .foregroundStyle(Tokens.Palette.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Each person on two lines, the name over the address; a tap opens the contact.
    private func people(_ list: [MailAddress]) -> some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            ForEach(Array(list.enumerated()), id: \.offset) { _, address in
                let name = address.name.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
                Button {
                    onContact(address.email.isEmpty ? (name ?? "") : address.email)
                } label: {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(name ?? address.email)
                            .font(.inter(.subheadline, weight: .medium))
                            .foregroundStyle(Tokens.Palette.foreground)
                        if name != nil {
                            Text(address.email)
                                .font(.inter(.footnote))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    /// SPF, DKIM and DMARC with the check's result, as the platform shows them.
    private func security(_ checks: [(String, String)]) -> some View {
        let items = ForEach(checks, id: \.0) { name, status in
            SecurityCheck(name: name, status: status)
        }
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: Tokens.Spacing.m) { items }
            VStack(alignment: .leading, spacing: Tokens.Spacing.xs) { items }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A starred or attachment mark beside a closed thread message's date, as the inbox row draws one.
private func mark(_ symbol: String, _ tint: Color, _ label: String) -> some View {
    Image(systemName: symbol)
        .font(.system(size: 12))
        .foregroundStyle(tint)
        .accessibilityLabel(label)
}

private extension View {
    /// The details floating under the arrow, over the email, as the platform's
    /// popover: a popover on the phone too, never a sheet.
    func detailsPopover(isPresented: Binding<Bool>, message: MailMessage, onContact: @escaping (String) -> Void) -> some View {
        popover(isPresented: isPresented, attachmentAnchor: .rect(.bounds), arrowEdge: .top) {
            MessageDetails(message: message) { email in
                isPresented.wrappedValue = false
                onContact(email)
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.s)
            .frame(width: detailsWidth)
            .fixedSize(horizontal: false, vertical: true)
            .presentationCompactAdaptation(.popover)
            .presentationBackground(Tokens.Palette.background)
        }
    }
}

/// How wide the floating details are: room for a long address beside the labels.
private let detailsWidth: CGFloat = 340

/// One SPF, DKIM or DMARC result: green when it passed, red when it failed.
private struct SecurityCheck: View {
    let name: String
    let status: String

    var body: some View {
        let passed = status == "pass"
        let failed = status == "fail" || status == "softfail"
        HStack(spacing: Tokens.Spacing.xs) {
            Image(systemName: passed ? "checkmark.circle" : failed ? "xmark.circle" : "minus.circle")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(passed ? Tokens.Status.success : failed ? Tokens.Status.danger : Tokens.Palette.mutedForeground)
            Text("\(name) \(status)")
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.foreground)
        }
        .fixedSize()
    }
}

/// Unsubscribe under the sender of a mailing list's email; nothing for ordinary mail.
private struct UnsubscribeChip: View {
    let store: MailStore
    let message: MailMessage

    @Environment(MailNotifier.self) private var notifier
    @State private var subscription: MailSubscription?
    @State private var confirming = false
    @State private var busy = false

    var body: some View {
        Group {
            if let current = subscription, !current.active || MailLogic.canUnsubscribe(current) {
                Group {
                    if current.active {
                        Button {
                            confirming = true
                        } label: {
                            Text(MailStrings.unsubscribeButton)
                                .font(.inter(.caption, weight: .medium))
                                .foregroundStyle(Tokens.Palette.foreground)
                                .padding(.horizontal, 10)
                                .frame(height: 28)
                                .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.input))
                        }
                        .buttonStyle(.plain)
                        .disabled(busy)
                        .accessibilityLabel(MailStrings.unsubscribeAccessibility(sender: current.senderLabel))
                        .accessibilityIdentifier("unsubscribe")
                    } else {
                        Text(MailStrings.unsubscribeUnsubscribed).font(.inter(.footnote)).foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                // Under the sender's name, as the platform puts it beside the recipients.
                .padding(.leading, Tokens.Spacing.l + 40)
                .padding(.top, Tokens.Spacing.xs)
                .alert(MailStrings.unsubscribeConfirmTitle(sender: current.senderLabel), isPresented: $confirming) {
                    Button(Unsubscribing.confirmLabel(current)) {
                        Haptics.action()
                        unsubscribe(current)
                    }
                        .accessibilityIdentifier("confirm-unsubscribe")
                    Button(CoreStrings.commonCancel, role: .cancel) {}
                } message: {
                    Text(Unsubscribing.message(current))
                }
            }
        }
        .task(id: message.id) {
            subscription = nil
            guard store.sendableAccounts.contains(where: { $0.id == message.accountID }) else { return }
            let list = (try? await store.subscriptionsCached(accountID: message.accountID)) ?? []
            subscription = MailLogic.subscription(in: list, for: message.from?.email)
        }
    }

    private func unsubscribe(_ current: MailSubscription) {
        busy = true
        Task {
            do {
                let result = try await store.repository.unsubscribe(current.id)
                store.forgetSubscriptions(accountID: current.accountID)
                var done = current
                done.active = false
                done.unsubscribedAt = WeldDate.timestampString(Date())
                subscription = done
                Unsubscribing.announce(result, sender: current.senderLabel, notifier: notifier)
            } catch {
                notifier.show(MailStrings.unsubscribeFailed(sender: current.senderLabel))
            }
            busy = false
        }
    }
}

/// A file's icon by its kind, as the platform's attachment chips (`lib/attachment-icon.ts`).
private func attachmentSymbol(_ kind: AttachmentKind) -> String {
    switch kind {
    case .image: return "photo"
    case .doc: return "doc.text"
    case .sheet: return "tablecells"
    case .slides: return "rectangle.on.rectangle"
    case .archive: return "doc.zipper"
    case .video: return "film"
    case .audio: return "music.note"
    case .pdf, .file: return "doc"
    }
}

/// The message's files as the platform's outlined chips: icon, name, size. Tapped, one downloads and opens in Quick Look.
private struct AttachmentsBlock: View {
    let env: AppEnvironment
    let attachments: [MailAttachment]

    @Environment(MailNotifier.self) private var notifier
    @State private var opening: String?
    @State private var preview: URL?

    var body: some View {
        FlowLayout(spacing: Tokens.Spacing.s) {
            ForEach(attachments) { attachment in
                let name = attachment.fileName.isEmpty ? MailStrings.messageAttachment : attachment.fileName
                Button {
                    open(attachment, name: name)
                } label: {
                    HStack(spacing: Tokens.Spacing.s) {
                        if opening == attachment.id {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: attachmentSymbol(MailLogic.attachmentKind(name))).font(.system(size: 14))
                        }
                        Text(name).font(.inter(.subheadline)).lineLimit(1).frame(maxWidth: 200, alignment: .leading)
                        if attachment.size > 0 {
                            Text(MailLogic.fileSize(attachment.size)).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .foregroundStyle(Tokens.Palette.foreground)
                    .padding(.horizontal, Tokens.Spacing.m)
                    .padding(.vertical, 6)
                    .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.border))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(opening != nil)
                .accessibilityIdentifier("attachment-\(name)")
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
        .quickLookPreview($preview)
    }

    private func open(_ attachment: MailAttachment, name: String) {
        opening = attachment.id
        Task {
            do {
                preview = try await MailFiles.download(attachment, env: env)
            } catch {
                let status = APIError.from(error).status
                notifier.show(status == 404 || status == 403
                    ? MailStrings.messageAttachmentUnavailable(name: name)
                    : MailStrings.messageDownloadFailed(name: name))
            }
            opening = nil
        }
    }
}

/// An earlier message of the conversation, as the platform's: collapsed, one
/// line (avatar, sender, snippet, date, star); open, the sender's address,
/// who it went to, reply and more, and the body.
private struct ThreadMessageView: View {
    let message: MailMessage
    let selfAddresses: [String]
    let onReply: (ComposeMode) -> Void
    let onStar: (Bool) -> Void
    let onContact: (String) -> Void

    @State private var expanded = false
    @State private var details = false

    var body: some View {
        let sender = message.senderName ?? MailStrings.commonNoSender
        let senderEmail = message.from?.email ?? ""
        let muted = Tokens.Palette.mutedForeground
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: Tokens.Spacing.m) {
                MailAvatar(name: sender, url: message.from?.avatarURL)
                    .onTapGesture {
                        Haptics.tap()
                        onContact(senderEmail.isEmpty ? sender : senderEmail)
                    }
                VStack(alignment: .leading, spacing: expanded ? 1 : 2) {
                    Text(sender).font(.inter(.subheadline, weight: .semibold)).foregroundStyle(Tokens.Palette.foreground).lineLimit(1)
                    if expanded {
                        Button {
                            details.toggle()
                        } label: {
                            HStack(spacing: 2) {
                                Text(toLine(message, selfAddresses)).font(.inter(.footnote)).lineLimit(1)
                                Image(systemName: details ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .semibold))
                            }
                            .foregroundStyle(muted)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(details ? MailStrings.messageHideDetails : MailStrings.messageShowDetails)
                        .detailsPopover(isPresented: $details, message: message, onContact: onContact)
                    } else {
                        Text(message.preview ?? "")
                            .font(.inter(.footnote))
                            .foregroundStyle(muted)
                            .lineLimit(1)
                    }
                }
                if !expanded {
                    // Closed: the date, with a starred or attachment mark, in a
                    // column of its own, centred on the row and clear of the snippet.
                    Spacer(minLength: Tokens.Spacing.l)
                    HStack(spacing: Tokens.Spacing.s) {
                        if message.hasAttachments { mark("paperclip", muted, MailStrings.inboxHasAttachments) }
                        if message.isStarred { mark("star.fill", MailColors.star, MailStrings.inboxIsStarred) }
                        Text(dateText(message.listDate, withTime: true))
                            .font(.inter(.footnote))
                            .foregroundStyle(muted)
                    }
                    .fixedSize()
                }
                if expanded {
                    Spacer(minLength: 0)
                    Text(dateText(message.listDate, withTime: true)).font(.inter(.caption)).foregroundStyle(muted).lineLimit(1)
                    Button {
                        onStar(!message.isStarred)
                    } label: {
                        SmallIcon(symbol: message.isStarred ? "star.fill" : "star", tint: message.isStarred ? MailColors.star : muted)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(message.isStarred ? MailStrings.messageUnstar : MailStrings.messageStar)
                    Button {
                        onReply(.reply)
                    } label: {
                        SmallIcon(symbol: "arrowshape.turn.up.left")
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(MailStrings.messageReply)
                    Menu {
                        Button { onReply(.reply) } label: { Label(MailStrings.messageReply, systemImage: "arrowshape.turn.up.left") }
                        if message.to.count + message.cc.count > 1 {
                            Button { onReply(.replyAll) } label: { Label(MailStrings.messageReplyAll, systemImage: "arrowshape.turn.up.left.2") }
                        }
                        Button { onReply(.forward) } label: { Label(MailStrings.messageForward, systemImage: "arrowshape.turn.up.right") }
                    } label: {
                        SmallIcon(symbol: "ellipsis")
                    }
                    .accessibilityLabel(MailStrings.messageMore)
                }
            }
            .padding(.leading, Tokens.Spacing.l)
            .padding(.trailing, expanded ? Tokens.Spacing.s : Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.m)
            .contentShape(Rectangle())
            .onTapGesture {
                Haptics.tap()
                expanded.toggle()
                if !expanded { details = false }
            }
            .accessibilityIdentifier("thread-message")
            if expanded {
                Group {
                    if let html = message.htmlBody, !html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        EmailWebView(html: html, fontSize: 14, lineHeight: 1.625, hideQuotes: true)
                    } else {
                        Text(message.textBody ?? message.preview ?? MailStrings.commonNoContent)
                            .font(.inter(.subheadline))
                            .lineSpacing(4)
                            .textSelection(.enabled)
                    }
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.bottom, Tokens.Spacing.l)
            }
            Hairline()
        }
    }
}
