import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WeldCore
import WeldUI

/// A new message, a reply or a forward: recipients with suggestions from the
/// contacts, a rich-text body, attachments from photos, the camera or files,
/// sending now or at a set time. Offline, it waits in the outbox;
/// closed with content, it is kept as a draft.
struct ComposeView: View {
    let env: AppEnvironment
    let store: MailStore
    let prefill: ComposePrefill

    private enum Field: Hashable {
        case to, cc, bcc, subject
    }

    private struct AlertContent: Identifiable {
        let id = UUID()
        let title: String
        let message: String
    }

    /// A send waiting for "Send anyway" (no body).
    private struct PendingSend: Identifiable {
        let id = UUID()
        let at: Date?
    }

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @Environment(MailNotifier.self) private var notifier
    @FocusState private var focus: Field?

    @State private var from: MailAccount?
    @State private var to: [String]
    @State private var cc: [String]
    @State private var bcc: [String] = []
    /// The widest field label shown, so every value starts in one column.
    @State private var labelWidth: CGFloat = 0
    @State private var typedTo = ""
    @State private var typedCc = ""
    @State private var typedBcc = ""
    /// The arrow after To has opened Cc and Bcc, as Gmail's.
    @State private var showCopies = false
    @State private var formatting = false
    @State private var subject: String
    @State private var editor = RichEditorModel()
    @State private var files: [PickedFile] = []
    @State private var scheduledAt: Date?
    @State private var sending = false
    @State private var recipientMissing = false
    @State private var suggestions: [MailContact] = []
    @State private var choosingTime = false
    @State private var pickingDate = false
    /// What the time sheet chose, acted on once the sheet is gone.
    @State private var chosenTime: Date?
    @State private var wantsPicker = false
    @State private var showQuote = false
    @State private var alert: AlertContent?
    @State private var confirmEmpty: PendingSend?
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var pickingPhotos = false
    @State private var importingFiles = false
    @State private var takingPhoto = false
    @State private var writingWithAI = false
    /// The signature under the mail: the mailbox's default when the composer
    /// opens, then whatever the person picks. It is added when the mail goes out.
    @State private var signatures: [MailSignature] = []
    @State private var signature: MailSignature?
    @State private var signatureByHand = false

    init(env: AppEnvironment, store: MailStore, prefill: ComposePrefill) {
        self.env = env
        self.store = store
        self.prefill = prefill
        _to = State(initialValue: prefill.to)
        _cc = State(initialValue: prefill.cc)
        _subject = State(initialValue: prefill.subject)
    }

    // MARK: Derived

    private var allTo: [String] { MailLogic.withPending(to, typed: typedTo) }
    private var allCc: [String] { MailLogic.withPending(cc, typed: typedCc) }
    private var allBcc: [String] { MailLogic.withPending(bcc, typed: typedBcc) }
    private var hasRecipient: Bool { !to.isEmpty || !typedTo.trimmingCharacters(in: .whitespaces).isEmpty }
    /// Send is on once there is a mailbox to send from, a recipient and a subject,
    /// and what is still typed in To, Cc and Bcc reads as email addresses.
    private var canSend: Bool {
        let typed = [typedTo, typedCc, typedBcc].flatMap { MailLogic.withPending([], typed: $0) }
        return from != nil && hasRecipient && typed.allSatisfy(ContactLogic.isEmail)
            && !subject.trimmingCharacters(in: .whitespaces).isEmpty
    }

    private var hasContent: Bool {
        hasRecipient
            || !subject.trimmingCharacters(in: .whitespaces).isEmpty
            || !editor.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var quoteLabel: String { prefill.mode == .forward ? MailStrings.composeForwardedMessage : MailStrings.composeOriginalMessage }
    private var quoteFrom: String { MailStrings.composeQuotedFrom(from: prefill.quotedFrom) }
    private var quoteSubject: String { MailStrings.composeQuotedSubject(subject: prefill.quotedSubject) }
    private var quotedSuffix: String { MailLogic.quotedSuffix(prefill, label: quoteLabel, from: quoteFrom, subject: quoteSubject) }
    private var hasQuote: Bool { prefill.mode != .new && !prefill.quotedBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private var signatureMode: SignatureMode { SignatureMode(prefill.mode) }
    /// The signatures the sending mailbox may use, for the picker.
    private var signatureChoices: [MailSignature] { Signatures.forAccount(signatures, accountID: from?.id) }
    /// The signature goes under the quote rather than under what was written.
    private var signatureBelowQuote: Bool { hasQuote && signature?.position == .below }

    private var title: String {
        switch prefill.mode {
        case .new: return MailStrings.composeNewTitle
        case .reply: return MailStrings.composeReplyTitle
        case .replyAll: return MailStrings.composeReplyAllTitle
        case .forward: return MailStrings.composeForwardTitle
        }
    }

    /// Whether the Cc or Bcc row shows: opened with the arrow, or holding an
    /// address (a reply to all comes with its Cc), or being typed in.
    private func copiesShown(_ chips: [String], typed: String, field: Field) -> Bool {
        showCopies || !chips.isEmpty || !typed.isEmpty || focus == field
    }

    /// What is being typed into the recipient field in focus.
    private var query: String {
        switch focus {
        case .to: return typedTo
        case .cc: return typedCc
        case .bcc: return typedBcc
        default: return ""
        }
    }

    // MARK: Body

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    fromRow
                    recipientRow(.to, label: MailStrings.composeTo, chips: $to, typed: $typedTo, invalid: recipientMissing) {
                        // Gmail's arrow: opens Cc and Bcc together, and folds them away again.
                        Button {
                            // The rows open at once; only the arrow turns, quickly.
                            showCopies.toggle()
                        } label: {
                            Image(systemName: "chevron.down")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .rotationEffect(.degrees(showCopies ? 180 : 0))
                                .animation(.easeOut(duration: 0.08), value: showCopies)
                                .frame(width: 32, height: Self.fieldLineHeight, alignment: .trailing)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(showCopies ? MailStrings.composeCopiesHide : MailStrings.composeCopiesShow)
                        .accessibilityIdentifier("compose-copies-toggle")
                    }
                    if recipientMissing {
                        Text(MailStrings.composeRecipientRequired)
                            .font(.inter(.footnote))
                            .foregroundStyle(Tokens.Status.danger)
                            .padding(.horizontal, Tokens.Spacing.l)
                            .padding(.vertical, Tokens.Spacing.xs)
                    }
                    if focus == .to { suggestionList(.to) }
                    if copiesShown(cc, typed: typedCc, field: .cc) {
                        recipientRow(.cc, label: MailStrings.composeCc, chips: $cc, typed: $typedCc, invalid: false) { EmptyView() }
                        if focus == .cc { suggestionList(.cc) }
                    }
                    if copiesShown(bcc, typed: typedBcc, field: .bcc) {
                        recipientRow(.bcc, label: MailStrings.composeBcc, chips: $bcc, typed: $typedBcc, invalid: false) { EmptyView() }
                        if focus == .bcc { suggestionList(.bcc) }
                    }
                    if query.trimmingCharacters(in: .whitespaces).isEmpty {
                        details
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .pageSurface()
            .safeAreaInset(edge: .bottom) { formatBar }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { composeToolbar }
        }
        .interactiveDismissDisabled(hasContent || sending)
        .task {
            if from == nil {
                let accounts = store.sendableAccounts
                from = accounts.first { $0.id == prefill.accountID }
                    ?? store.selectedAccount.flatMap { $0.inActiveWorkspace ? $0 : nil }
                    ?? accounts.first
            }
            // The signatures, and the mailbox's default one, once.
            let list = (try? await store.signaturesCached()) ?? []
            signatures = list
            if !signatureByHand { signature = Signatures.pickDefault(list, accountID: from?.id, mode: signatureMode) }
            // Recent contacts at once; matches as an address is typed.
            suggestions = (try? await store.repository.people(search: nil)) ?? []
        }
        .task(id: query) {
            let text = query.trimmingCharacters(in: .whitespaces)
            guard !text.isEmpty else { return }
            try? await Task.sleep(for: .milliseconds(200))
            guard !Task.isCancelled else { return }
            if let found = try? await store.repository.people(search: text) { suggestions = found }
        }
        .onChange(of: hasRecipient) { _, value in if value { recipientMissing = false } }
        .sheet(isPresented: $choosingTime, onDismiss: afterTimeSheet) {
            TimeChoiceSheet(
                title: MailStrings.sendLaterScheduleTitle,
                choices: TimeChoice.sendLater(),
                tint: Tokens.Palette.ink,
                onChoose: { at in
                    chosenTime = at
                    choosingTime = false
                },
                onPick: {
                    wantsPicker = true
                    choosingTime = false
                }
            )
        }
        .sheet(isPresented: $pickingDate) {
            DateTimeSheet { at in
                scheduledAt = at
                pickingDate = false
            }
        }
        .sheet(isPresented: $writingWithAI) {
            WriteWithAISheet(
                replying: MailLogic.aiReplies(prefill),
                written: editor.text.trimmingCharacters(in: .whitespacesAndNewlines),
                write: writeWithAI,
                rewrite: { how in
                    try await store.repository.aiRewrite(
                        editor.text.trimmingCharacters(in: .whitespacesAndNewlines),
                        how: how,
                        accountID: from?.id ?? prefill.accountID
                    )
                },
                onWritten: applyWritten
            )
        }
        .alert(alert?.title ?? "", isPresented: Binding(get: { alert != nil }, set: { if !$0 { alert = nil } }), presenting: alert) { _ in
            Button(CoreStrings.commonDone) { alert = nil }
        } message: { content in
            Text(content.message)
        }
        .alert(MailStrings.composeSendWithoutBodyTitle, isPresented: Binding(get: { confirmEmpty != nil }, set: { if !$0 { confirmEmpty = nil } })) {
            Button(MailStrings.composeSendAnyway) {
                Haptics.action()
                let pending = confirmEmpty
                confirmEmpty = nil
                if let pending { perform(at: pending.at) }
            }
            .accessibilityIdentifier("send-anyway")
            Button(CoreStrings.commonCancel, role: .cancel) { confirmEmpty = nil }
        } message: {
            Text(MailStrings.composeSendWithoutBodyMessage)
        }
        .photosPicker(isPresented: $pickingPhotos, selection: $photoItems, matching: .any(of: [.images, .videos]))
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            Task {
                for (index, item) in items.enumerated() {
                    if let data = try? await item.loadTransferable(type: Data.self),
                       let file = MailFiles.write(data, type: item.supportedContentTypes.first, index: index + 1) {
                        files.append(file)
                    }
                }
            }
        }
        .fileImporter(isPresented: $importingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case let .success(urls) = result {
                files.append(contentsOf: urls.compactMap(MailFiles.copy))
            }
        }
        .fullScreenCover(isPresented: $takingPhoto) {
            CameraPicker { data in
                takingPhoto = false
                if let data, let file = MailFiles.write(data, type: .jpeg) { files.append(file) }
            }
            .ignoresSafeArea()
        }
    }

    // MARK: Pieces

    @ToolbarContentBuilder
    private var composeToolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button {
                close()
            } label: {
                Image(systemName: "xmark")
            }
            .disabled(sending)
            .accessibilityLabel(MailStrings.composeClose)
            .accessibilityIdentifier("compose-close")
        }
        ToolbarItem(placement: .principal) {
            Text(title).font(.inter(.headline))
        }
        // Send (or Schedule at the chosen time), as a glass button opposite the close button.
        ToolbarItem(placement: .confirmationAction) {
            Button {
                Haptics.action()
                submit(at: scheduledAt)
            } label: {
                if sending {
                    ProgressView()
                } else {
                    Text(scheduledAt.map { MailStrings.composeScheduleFor(time: momentText($0)) } ?? MailStrings.composeSend)
                        .font(.inter(.subheadline, weight: .semibold))
                        // iOS would write it in black, on the blue as on the grey while it is off.
                        .darkText(canSend ? Tokens.Palette.primaryForeground : Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            .sendButtonStyle()
            .disabled(sending || !canSend)
            .accessibilityIdentifier("compose-send")
        }
    }

    /// A compose field: the muted label in a column as wide as the widest
    /// label and the value after it, with no line between the rows. `alignment` is
    /// `.top` for a field that can
    /// wrap onto more lines, so the label stays beside the first one. With
    /// `focusing`, a tap anywhere on the row (the label, the empty space after
    /// the text) puts the cursor in that field.
    private func fieldRow<Content: View>(
        _ label: String,
        invalid: Bool = false,
        alignment: VerticalAlignment = .center,
        focusing field: Field? = nil,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: alignment, spacing: Tokens.Spacing.s) {
                Text(label)
                    .font(.inter(.subheadline))
                    .foregroundStyle(invalid ? Tokens.Status.danger : Tokens.Palette.mutedForeground)
                    .lineLimit(1)
                    .fixedSize()
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                        if width > labelWidth { labelWidth = width }
                    }
                    .frame(width: labelWidth > 0 ? labelWidth : nil, alignment: .leading)
                    .frame(minHeight: Self.fieldLineHeight)
                content()
            }
            .frame(minHeight: Self.fieldLineHeight)
            .padding(.horizontal, Tokens.Spacing.l)
            .contentShape(Rectangle())
            .onTapGesture { if let field { focus = field } }
        }
    }

    /// Whether another sending account can be picked: not in a reply, which goes
    /// out from the mailbox it answers, and only when there is more than one.
    private var canChooseFrom: Bool {
        prefill.mode != .reply && prefill.mode != .replyAll && store.sendableAccounts.count > 1
    }

    /// "From": the sending account's initial and name; a picker when there is more than one.
    private var fromRow: some View {
        fieldRow(MailStrings.composeFrom) {
            Menu {
                ForEach(store.sendableAccounts) { account in
                    Button {
                        from = account
                        // The new mailbox's default signature, unless one was picked by hand that it may use too.
                        signature = Signatures.afterAccountChange(
                            signature, chosenByHand: signatureByHand, signatures: signatures, accountID: account.id, mode: signatureMode
                        )
                    } label: {
                        if account.displayName.isEmpty || account.displayName == account.email {
                            Text(account.email)
                        } else {
                            Text("\(account.displayName)\n\(account.email)")
                        }
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    if let from {
                        let name = from.displayName.isEmpty ? from.email : from.displayName
                        // The same single-initial avatar as the inbox rows, in the platform colour for the name.
                        MailAvatar(name: name, size: 19)
                        Text(name).font(.inter(.subheadline, weight: .medium)).foregroundStyle(Tokens.Palette.foreground).lineLimit(1)
                    }
                    if canChooseFrom {
                        Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .padding(.vertical, Tokens.Spacing.xs)
            }
            .disabled(!canChooseFrom)
            .accessibilityLabel(MailStrings.composeFrom)
            .accessibilityIdentifier("compose-from")
            Spacer(minLength: 0)
        }
    }

    /// A recipient: a small person icon and the address, as plain text. Tapped,
    /// it offers to take the address off, so a stray tap removes nothing.
    private func recipientToken(_ email: String, remove: @escaping () -> Void) -> some View {
        HStack(spacing: 6) {
            // The same size and corners as the avatar after From.
            Image(systemName: "person.fill")
                .font(.system(size: 10))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 19, height: 19)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 19 * 0.32 + 1, style: .continuous))
            Text(email).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.foreground).lineLimit(1)
                .frame(maxWidth: 260, alignment: .leading)
        }
        .frame(height: 28)
        .accessibilityHidden(true)
        // The menu lies over the address rather than holding it: a menu lays
        // its label out narrower than it measures, which cut addresses short.
        .overlay {
            Menu {
                Section(email) {
                    Button(role: .destructive, action: remove) {
                        Label(MailStrings.composeRemoveRecipientAction, systemImage: "minus.circle")
                    }
                }
            } label: {
                Color.clear.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(email)
        }
    }

    private func recipientRow<Trailing: View>(
        _ field: Field,
        label: String,
        chips: Binding<[String]>,
        typed: Binding<String>,
        invalid: Bool,
        @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        // Top: the typing field wraps under the chips, and a centred label
        // (and Cc / Bcc) then sat between the two lines.
        fieldRow(label, invalid: invalid, alignment: .top, focusing: field) {
            RecipientFlow(
                spacing: Tokens.Spacing.m,
                lineSpacing: Tokens.Spacing.xs,
                fieldInUse: focus == field || !typed.wrappedValue.isEmpty
            ) {
                ForEach(Array(chips.wrappedValue.enumerated()), id: \.offset) { index, email in
                    recipientToken(email) {
                        if index < chips.wrappedValue.count { chips.wrappedValue.remove(at: index) }
                    }
                }
                TextField("", text: typed)
                    .font(.inter(.subheadline))
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .textContentType(.emailAddress)
                    .submitLabel(.next)
                    .focused($focus, equals: field)
                    .frame(minHeight: 28)
                    .onSubmit { commit(typed: typed, chips: chips) }
                    .onChange(of: typed.wrappedValue) { _, value in
                        if let committed = MailLogic.committedAddress(value) {
                            chips.wrappedValue.append(committed)
                            typed.wrappedValue = ""
                        }
                    }
                    .accessibilityIdentifier("compose-\(fieldName(field))")
            }
            .padding(.vertical, (Self.fieldLineHeight - 28) / 2)
            .frame(maxWidth: .infinity, alignment: .leading)
            trailing().frame(minHeight: Self.fieldLineHeight)
        }
    }

    /// One line of a field row: a 28pt recipient or field with 8pt above and below.
    private static let fieldLineHeight: CGFloat = 44

    private func fieldName(_ field: Field) -> String {
        switch field {
        case .to: return "to"
        case .cc: return "cc"
        case .bcc: return "bcc"
        case .subject: return "subject"
        }
    }

    private func commit(typed: Binding<String>, chips: Binding<[String]>) {
        let value = typed.wrappedValue.trimmingCharacters(in: .whitespaces)
        guard !value.isEmpty else { return }
        chips.wrappedValue.append(contentsOf: MailLogic.splitAddresses(value))
        typed.wrappedValue = ""
    }

    private func choose(_ email: String, for field: Field) {
        switch field {
        case .to:
            to.append(email)
            typedTo = ""
        case .cc:
            cc.append(email)
            typedCc = ""
        case .bcc:
            bcc.append(email)
            typedBcc = ""
        case .subject:
            break
        }
        focus = nil
    }

    @ViewBuilder
    private func suggestionList(_ field: Field) -> some View {
        let text = query.trimmingCharacters(in: .whitespaces)
        if !text.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(suggestions.filter { !($0.email ?? "").isEmpty }) { person in
                    let email = person.email ?? ""
                    Button {
                        choose(email, for: field)
                    } label: {
                        HStack(spacing: Tokens.Spacing.m) {
                            MailAvatar(name: person.name ?? email)
                            VStack(alignment: .leading, spacing: 0) {
                                Text(person.name ?? email).font(.inter(.subheadline, weight: .medium)).lineLimit(1).foregroundStyle(Tokens.Palette.foreground)
                                if person.name != nil {
                                    Text(email).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground).lineLimit(1)
                                }
                            }
                            Spacer()
                        }
                        .padding(.horizontal, Tokens.Spacing.l)
                        .padding(.vertical, Tokens.Spacing.s)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                Button {
                    choose(text, for: field)
                } label: {
                    HStack(spacing: Tokens.Spacing.m) {
                        Image(systemName: "plus").foregroundStyle(Tokens.Palette.mutedForeground)
                        Text(MailStrings.composeAddContact(email: text)).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.foreground)
                        Spacer()
                    }
                    .padding(.horizontal, Tokens.Spacing.l)
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("compose-add-typed")
                Hairline()
            }
            .accessibilityIdentifier("compose-suggestions")
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 0) {
            fieldRow(MailStrings.composeSubject, focusing: .subject) {
                TextField("", text: $subject)
                    .font(.inter(.subheadline))
                    .frame(maxWidth: .infinity, minHeight: Self.fieldLineHeight)
                    .focused($focus, equals: .subject)
                    .accessibilityIdentifier("compose-subject")
            }
            // One line under the fields, between them and the message.
            Hairline(color: MailColors.rowLine).padding(.leading, Tokens.Spacing.l)
            if let scheduledAt {
                HStack(spacing: 6) {
                    Image(systemName: "clock").font(.system(size: 12))
                    Text(MailStrings.sendLaterScheduledFor(time: momentText(scheduledAt))).font(.inter(.caption))
                    Button {
                        self.scheduledAt = nil
                    } label: {
                        Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).frame(width: 28, height: 28)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(MailStrings.sendLaterClear)
                }
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .padding(.horizontal, Tokens.Spacing.l)
                .accessibilityIdentifier("compose-scheduled")
            }
            if !files.isEmpty {
                // The platform's attachments box: a muted panel with the count and each file.
                VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                    Label(MailStrings.messageAttachments(files.count), systemImage: "paperclip")
                        .font(.inter(.subheadline, weight: .medium))
                    FlowLayout(spacing: Tokens.Spacing.s) {
                        ForEach(files) { file in
                            Button {
                                files.removeAll { $0.id == file.id }
                            } label: {
                                HStack(spacing: 6) {
                                    Text(file.name).font(.inter(.caption)).lineLimit(1).frame(maxWidth: 180)
                                    Image(systemName: "xmark").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tokens.Palette.mutedForeground)
                                }
                                .foregroundStyle(Tokens.Palette.foreground)
                                .padding(.horizontal, Tokens.Spacing.s)
                                .frame(height: 30)
                                .background(Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                                .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.border))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(MailStrings.composeRemoveAttachment(name: file.name))
                        }
                    }
                }
                .padding(Tokens.Spacing.m)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Tokens.Palette.muted.opacity(0.5), in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
                .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.large).stroke(Tokens.Palette.border))
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, Tokens.Spacing.s)
            }
            RichEditor(model: editor, placeholder: MailStrings.composeBodyPlaceholder, dark: colorScheme == .dark)
                .frame(minHeight: 260)
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.top, Tokens.Spacing.s)
                .accessibilityIdentifier("compose-body")
            // The signature as it goes out: under what was written, or under the quote when it is set to go below it.
            if signature != nil && !signatureBelowQuote { signaturePreview }
            if hasQuote {
                VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                    // The platform's "···" toggle for the quoted text, in the tool pills' glass.
                    Button {
                        showQuote.toggle()
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .frame(width: 48, height: 32)
                            .contentShape(Capsule())
                            .toolGlass()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(MailStrings.composeShowQuoted)
                    .accessibilityIdentifier("compose-show-quote")
                    if showQuote {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("---------- \(quoteLabel) ---------").font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                            Text(quoteFrom).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                            Text(MailStrings.composeQuotedDate(date: fullTime(prefill.quotedDate))).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                            Text(quoteSubject).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                            Text(prefill.quotedBody).font(.inter(.subheadline)).padding(.top, Tokens.Spacing.s)
                        }
                        .padding(Tokens.Spacing.m)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.border))
                    }
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, Tokens.Spacing.s)
            }
            if signature != nil && signatureBelowQuote { signaturePreview }
        }
    }

    /// The signature the mail goes out with, as text under the message: it
    /// isn't edited here (signatures are made on the web), a tap opens the picker.
    private var signaturePreview: some View {
        Menu {
            signatureOptions
        } label: {
            Text(signature.map { $0.text.isEmpty ? $0.name : $0.text } ?? "")
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
        .accessibilityHint(MailStrings.composeSignature)
        .accessibilityIdentifier("compose-signature-preview")
    }

    /// The signatures the mailbox may use, and "No signature", the current one ticked.
    @ViewBuilder private var signatureOptions: some View {
        Button {
            chooseSignature(nil)
        } label: {
            if signature == nil {
                Label(MailStrings.composeNoSignature, systemImage: "checkmark")
            } else {
                Text(MailStrings.composeNoSignature)
            }
        }
        .accessibilityIdentifier("compose-signature-none")
        ForEach(signatureChoices) { choice in
            Button {
                chooseSignature(choice)
            } label: {
                if choice.id == signature?.id {
                    Label(choice.name, systemImage: "checkmark")
                } else {
                    Text(choice.name)
                }
            }
        }
    }

    private func chooseSignature(_ choice: MailSignature?) {
        signature = choice
        signatureByHand = true
    }

    /// The footer: the tools in one glass pill on the right, the formatting row
    /// above it when open. Send is in the header.
    private var formatBar: some View {
        VStack(alignment: .trailing, spacing: Tokens.Spacing.s) {
            if formatting {
                HStack(spacing: 2) {
                    formatButton("bold", on: editor.bold, label: MailStrings.composeBold, command: "bold")
                    formatButton("italic", on: editor.italic, label: MailStrings.composeItalic, command: "italic")
                    formatButton("underline", on: editor.underline, label: MailStrings.composeUnderline, command: "underline")
                    formatButton("list.bullet", on: editor.bullets, label: MailStrings.composeBulletList, command: "insertUnorderedList")
                    formatButton("list.number", on: editor.numbers, label: MailStrings.composeNumberedList, command: "insertOrderedList")
                }
                .padding(Tokens.Spacing.xs)
                .toolGlass()
            }
            HStack(spacing: Tokens.Spacing.s) {
                Spacer(minLength: 0)
                HStack(spacing: 2) {
                    toolButton("textformat", label: MailStrings.composeFormatting, on: formatting) { formatting.toggle() }
                        .accessibilityIdentifier("compose-formatting")
                    Menu {
                        Button { pickingPhotos = true } label: { Label(MailStrings.composePhotoLibrary, systemImage: "photo.on.rectangle") }
                        if UIImagePickerController.isSourceTypeAvailable(.camera) {
                            Button { takingPhoto = true } label: { Label(MailStrings.composeTakePhoto, systemImage: "camera") }
                        }
                        Button { importingFiles = true } label: { Label(MailStrings.composeChooseFile, systemImage: "folder") }
                    } label: {
                        toolIcon("paperclip", on: false)
                    }
                    .disabled(sending)
                    .accessibilityLabel(MailStrings.composeAddAttachment)
                    .accessibilityIdentifier("compose-attach")
                    // The signature picker, once the mailbox has signatures to offer.
                    if !signatureChoices.isEmpty {
                        Menu {
                            signatureOptions
                        } label: {
                            toolIcon("signature", on: signature != nil)
                        }
                        .disabled(sending)
                        .accessibilityLabel(MailStrings.composeSignature)
                        .accessibilityIdentifier("compose-signature")
                    }
                    toolButton("clock", label: MailStrings.composeSchedule, on: scheduledAt != nil) { openSchedule() }
                        .disabled(sending)
                        .accessibilityIdentifier("compose-schedule")
                    if env.isAvailable("mail-ai") {
                        toolButton("sparkles", label: MailStrings.composeAi, on: writingWithAI) { writingWithAI = true }
                            .disabled(sending)
                            .accessibilityIdentifier("compose-ai")
                    }
                }
                .padding(Tokens.Spacing.xs)
                .toolGlass()
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
    }

    /// A footer tool: a muted icon, on a muted circle while its panel or setting is on.
    private func toolIcon(_ symbol: String, on: Bool) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 16))
            .foregroundStyle(on ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground)
            .frame(width: GlassControl.inner, height: GlassControl.inner)
            .background(on ? Tokens.Palette.muted : Color.clear, in: Circle())
            .contentShape(Circle())
    }

    private func toolButton(_ symbol: String, label: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            toolIcon(symbol, on: on)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func formatButton(_ symbol: String, on: Bool, label: String, command: String) -> some View {
        Button {
            editor.format(command)
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 15))
                .foregroundStyle(on ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground)
                .frame(width: GlassControl.inner, height: GlassControl.inner)
                .background(on ? Tokens.Palette.muted : Color.clear, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: Actions

    /// "Write with AI": a reply to the message being answered, or a new email
    /// from the prompt (a forward too: it starts a new conversation).
    private func writeWithAI(_ prompt: String, _ tone: MailAITone?) async throws -> MailAIText {
        let account = from?.id ?? prefill.accountID
        if MailLogic.aiReplies(prefill), let message = prefill.messageID {
            return try await store.repository.aiReply(
                messageID: message,
                accountID: account,
                prompt: prompt.isEmpty ? nil : prompt,
                tone: tone
            )
        }
        return try await store.repository.aiDraft(prompt: prompt, accountID: account, tone: tone)
    }

    /// What the AI wrote replaces the body (and fills an empty subject), with Undo.
    private func applyWritten(_ written: MailAIText) {
        let before = (html: editor.html, text: editor.text, subject: subject)
        let body = written.body.trimmingCharacters(in: .whitespacesAndNewlines)
        editor.setBody(html: MailLogic.aiBodyHTML(body), text: body)
        if let proposed = written.subject?.trimmingCharacters(in: .whitespacesAndNewlines), !proposed.isEmpty,
           subject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            subject = proposed
        }
        notifier.show(MailStrings.writeAiWritten, action: MailStrings.commonUndo) {
            editor.setBody(html: before.html, text: before.text)
            subject = before.subject
        }
    }

    private func openSchedule() {
        if from == nil {
            alert = AlertContent(title: MailStrings.composeSendFailedTitle, message: MailStrings.composeNoAccount)
        } else if !hasRecipient {
            recipientMissing = true
        } else {
            choosingTime = true
        }
    }

    /// The time sheet closed: set the time, or open the date picker.
    private func afterTimeSheet() {
        if let at = chosenTime {
            chosenTime = nil
            scheduledAt = at
        }
        if wantsPicker {
            wantsPicker = false
            pickingDate = true
        }
    }

    private func close() {
        let account = from
        let keep = hasContent
        // The draft keeps the signature block, which the web composer finds and can swap.
        let written = Signatures.draftBody(html: editor.html, text: editor.text, signature: signature)
        let draft = account.map {
            MailStore.DraftContent(
                accountID: $0.id,
                to: allTo,
                cc: allCc,
                bcc: allBcc,
                subject: subject,
                body: written.body,
                html: written.isHTML
            )
        }
        dismiss()
        guard keep, let draft else { return }
        store.saveDraft(draft)
        Self.announceDraftSaved(store: store, notifier: notifier)
    }

    /// "Draft saved", with Discard; then "Draft discarded", with Undo.
    private static func announceDraftSaved(store: MailStore, notifier: MailNotifier) {
        notifier.show(MailStrings.inboxDraftSaved, action: MailStrings.commonDiscard) {
            Task {
                await store.discardDraft()
                notifier.show(MailStrings.inboxDraftDiscarded, action: MailStrings.commonUndo) {
                    store.restoreDraft()
                    announceDraftSaved(store: store, notifier: notifier)
                }
            }
        }
    }

    /// Checks the send can go, then sends (or asks first when there is no body).
    private func submit(at: Date?) {
        guard from != nil else {
            alert = AlertContent(title: MailStrings.composeSendFailedTitle, message: MailStrings.composeNoAccount)
            return
        }
        guard hasRecipient else {
            recipientMissing = true
            return
        }
        if at != nil && !files.isEmpty {
            alert = AlertContent(
                title: MailStrings.composeAttachmentsNotSupportedTitle,
                message: at == scheduledAt ? MailStrings.composeAttachmentsScheduledSend : MailStrings.composeAttachmentsScheduledLater
            )
            return
        }
        if MailLogic.hasNoBody(text: editor.text, quotedSuffix: quotedSuffix, attachmentCount: files.count) {
            confirmEmpty = PendingSend(at: at)
        } else {
            perform(at: at)
        }
    }

    private func perform(at: Date?) {
        guard let account = from else { return }
        sending = true
        let html = !editor.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || editor.html.lowercased().contains("<img") ? editor.html : ""
        Task {
            defer { sending = false }
            do {
                if let at {
                    let payload = MailLogic.sendPayload(
                        to: allTo, cc: allCc, bcc: allBcc, subject: subject, text: editor.text, html: html,
                        quotedSuffix: quotedSuffix, attachments: [], idempotencyKey: nil,
                        inReplyTo: prefill.inReplyTo, references: prefill.references, noSubject: MailStrings.commonNoSubject,
                        signature: signature
                    )
                    let trimmed = subject.trimmingCharacters(in: .whitespacesAndNewlines)
                    try await store.repository.schedule(SchedulePayload(
                        accountID: account.id,
                        to: payload.to,
                        cc: payload.cc,
                        bcc: payload.bcc,
                        subject: trimmed.isEmpty ? nil : trimmed,
                        body: payload.body,
                        htmlBody: payload.htmlBody,
                        scheduledFor: WeldDate.timestampString(at),
                        inReplyTo: payload.inReplyTo,
                        references: payload.references
                    ))
                    dismiss()
                    notifier.show(MailStrings.composeScheduled(time: momentText(at)))
                    return
                }
                var uploaded: [UploadedAttachment] = []
                for file in files {
                    do {
                        uploaded.append(try await MailFiles.upload(file, env: env))
                    } catch {
                        alert = AlertContent(title: MailStrings.composeSendFailedTitle, message: MailStrings.composeUploadFailed(name: file.name))
                        return
                    }
                }
                let payload = MailLogic.sendPayload(
                    to: allTo, cc: allCc, bcc: allBcc, subject: subject, text: editor.text, html: html,
                    quotedSuffix: quotedSuffix, attachments: uploaded,
                    idempotencyKey: MailLogic.idempotencyKey(nowMillis: Int64(Date().timeIntervalSince1970 * 1000)) { Int.random(in: 0..<$0) },
                    inReplyTo: prefill.inReplyTo, references: prefill.references, noSubject: MailStrings.commonNoSubject,
                    signature: signature
                )
                do {
                    try await store.repository.send(accountID: account.id, payload: payload)
                    dismiss()
                    notifier.show(MailStrings.composeSent)
                } catch let failure as SendFailure where failure.isNetwork {
                    // Offline: it goes out when the phone is back online, once (its key).
                    store.queueSend(accountID: account.id, payload: payload)
                    dismiss()
                    notifier.show(MailStrings.composeQueued)
                }
            } catch {
                fail(error, fallback: at != nil ? MailStrings.composeScheduleFailed : MailStrings.composeSendFailed)
            }
        }
    }

    private func fail(_ error: Error, fallback: String) {
        let failure = error as? SendFailure
        if let failure, let described = SendErrors.describe(code: failure.code, details: failure.details) {
            alert = AlertContent(title: described.title, message: described.message)
            return
        }
        let status = failure?.status ?? APIError.from(error).status
        var serverMessage: String?
        if let status, (400..<500).contains(status), failure?.code != nil { serverMessage = failure?.message }
        alert = AlertContent(title: MailStrings.composeSendFailedTitle, message: serverMessage ?? fallback)
    }
}

/// A recipient field's addresses, one under the other, then its typing field:
/// the field takes the rest of the last address's line. In use, it gets a line
/// of its own once the cursor or what is typed no longer fits there; empty and
/// out of focus, it never adds a line. An address wider than the line is cut
/// short.
private struct RecipientFlow: Layout {
    var spacing: CGFloat
    var lineSpacing: CGFloat
    var fieldInUse: Bool
    /// Room for the cursor while nothing is typed.
    var fieldMin: CGFloat = 24
    var fieldGap: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        let frames = arrange(width, subviews)
        let used = frames.map(\.maxX).max() ?? 0
        return CGSize(width: width.isFinite ? width : used, height: frames.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (subview, frame) in zip(subviews, arrange(bounds.width, subviews)) {
            subview.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> [CGRect] {
        var frames: [CGRect] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var lineHeight: CGFloat = 0
        for (index, subview) in subviews.enumerated() {
            var size = subview.sizeThatFits(.unspecified)
            if index == subviews.count - 1 {
                // The cursor sits close after the last address.
                if x > 0 { x -= spacing - fieldGap }
                if fieldInUse && x > 0 && width - x < max(fieldMin, size.width) {
                    y += lineHeight + lineSpacing
                    x = 0
                    lineHeight = 0
                }
                size.width = width.isFinite ? max(width - x, 0) : fieldMin
            } else {
                size.width = min(size.width, width)
                if x > 0 {
                    y += lineHeight + lineSpacing
                    x = 0
                    lineHeight = 0
                }
            }
            frames.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
        }
        return frames
    }
}

/// The camera, for a photo to attach.
struct CameraPicker: UIViewControllerRepresentable {
    let onDone: (Data?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onDone: (Data?) -> Void

        init(onDone: @escaping (Data?) -> Void) {
            self.onDone = onDone
        }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            let image = info[.originalImage] as? UIImage
            onDone(image?.jpegData(compressionQuality: 0.85))
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onDone(nil)
        }
    }
}

private extension View {
    /// Send: a black button (the app's primary colour) while it can go, greyed
    /// out while it can't. Prominent glass on iOS 26 and later.
    @ViewBuilder
    func sendButtonStyle() -> some View {
        if #available(iOS 26.0, *) {
            buttonStyle(.glassProminent).tint(Tokens.Palette.primary)
        } else {
            buttonStyle(.prominent).buttonBorderShape(.capsule)
        }
    }

    /// The footer's pills: Liquid Glass on iOS 26 and later, a material before it.
    @ViewBuilder
    func toolGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(), in: Capsule())
        } else {
            background(.regularMaterial, in: Capsule())
        }
    }
}
