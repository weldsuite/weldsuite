import SwiftUI
import WeldCore
import WeldUI

extension AccessRole {
    var label: String {
        switch self {
        case .owner: DriveStrings.shareOwner
        case .editor: DriveStrings.shareEditor
        case .viewer: DriveStrings.shareViewer
        }
    }
}

/// Who can open an item: people, the workspace, and anyone with a public link.
struct ShareView: View {
    let drive: Drive
    let ref: ItemRef
    @State private var item: DriveItem?
    /// Nil for a file another module keeps.
    @State private var sharing: SharingInfo?
    @State private var link: PublicLinkState?
    @State private var error: APIError?

    var body: some View {
        Group {
            if let item {
                form(item)
            } else if error != nil {
                LoadErrorView(error: error) { await load() }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(DriveStrings.shareTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            if let item {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        drive.copyLink(item)
                    } label: {
                        Image("lucide-link")
                    }
                    .accessibilityLabel(DriveStrings.actionsCopyLink)
                    .accessibilityIdentifier("share-copy-link")
                }
            }
        }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            let loaded = try await drive.store.item(ref)
            if loaded.file?.entityType == nil {
                sharing = try await drive.store.sharing(ref)
                // Only who can change a file may see its public link.
                if let file = loaded.file, file.canChange, DriveLogic.webPath(file) == nil {
                    link = try await drive.store.publicLink(file.id)
                }
            }
            item = loaded
        } catch is CancellationError {
        } catch {
            self.error = APIError.from(error)
        }
    }

    private func form(_ item: DriveItem) -> some View {
        Form {
            Section {
                HStack(spacing: Tokens.Spacing.m) {
                    ItemIcon(item: item, size: 24)
                    Text(item.name).font(.inter(.headline)).lineLimit(2)
                }
            } footer: {
                if sharing == nil { Text(DriveStrings.shareModuleFile) }
            }
            if let sharing {
                let mayChange = sharing.role != .viewer
                if mayChange { AddPeopleSection(drive: drive, ref: ref, sharing: sharing) { self.sharing = $0 } }
                people(sharing, mayChange: mayChange)
                general(item, sharing, mayChange: mayChange)
                if let file = item.file, let link, link.linkable {
                    PublicLinkSections(drive: drive, fileID: file.id, state: link) { self.link = $0 }
                }
            }
        }
        .accessibilityIdentifier("share")
    }

    // MARK: People

    private func name(_ person: DrivePerson) -> String {
        person.userID == drive.person.id ? "\(person.label) \(DriveStrings.shareYou)" : person.label
    }

    private func people(_ sharing: SharingInfo, mayChange: Bool) -> some View {
        Section(DriveStrings.sharePeopleWithAccess) {
            if let owner = sharing.owner {
                PersonRow(person: owner, title: name(owner), detail: owner.detail) { roleText(.owner) }
            }
            ForEach(sharing.shares) { entry in
                let me = entry.person.userID == drive.person.id
                PersonRow(person: entry.person, title: name(entry.person), detail: entry.person.detail) {
                    if mayChange || me {
                        Menu {
                            if mayChange {
                                Picker(DriveStrings.shareTitle, selection: role(entry)) {
                                    Text(AccessRole.editor.label).tag(AccessRole.editor)
                                    Text(AccessRole.viewer.label).tag(AccessRole.viewer)
                                }
                                .labelsHidden()
                            }
                            Button(me ? DriveStrings.shareLeave : DriveStrings.shareRemoveAccess, role: .destructive) { remove(entry, me: me) }
                        } label: {
                            roleLabel(entry.role)
                        }
                        .accessibilityIdentifier("share-role")
                    } else {
                        roleText(entry.role)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("share-person")
            }
            ForEach(sharing.inherited) { entry in
                PersonRow(
                    person: entry.person,
                    title: name(entry.person),
                    detail: entry.folderName.map { DriveStrings.shareViaFolder(folder: $0) } ?? entry.person.detail
                ) { roleText(entry.role) }
            }
        }
    }

    private func role(_ entry: ShareEntry) -> Binding<AccessRole> {
        Binding(get: { entry.role }, set: { role in
            guard role != entry.role else { return }
            drive.attempt(DriveStrings.shareUpdateFailed) {
                if let updated = try await drive.store.share(ref, with: entry.person.userID, role: role) { sharing = updated }
                drive.toaster.show(DriveStrings.shareAccessUpdated)
            }
        })
    }

    private func remove(_ entry: ShareEntry, me: Bool) {
        drive.attempt(DriveStrings.shareUpdateFailed) {
            let remaining = try await drive.store.unshare(ref, from: entry.person.userID)
            drive.toaster.show(me ? DriveStrings.shareLeft : DriveStrings.shareAccessRemoved(name: entry.person.label))
            // Without access the item is gone for them.
            if let remaining { sharing = remaining } else { drive.left(ref) }
        }
    }

    private func roleText(_ role: AccessRole) -> some View {
        Text(role.label).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.mutedForeground)
    }

    // MARK: The workspace

    private func general(_ item: DriveItem, _ sharing: SharingInfo, mayChange: Bool) -> some View {
        Section {
            Picker(selection: Binding(get: { sharing.general }, set: { change(item, sharing, to: $0) })) {
                ForEach(GeneralAccess.allCases) { access in Text(access.label).tag(access) }
            } label: {
                Label(DriveStrings.shareGeneralAccess, image: sharing.general == .restricted ? "lucide-lock" : "lucide-users")
            }
            .disabled(!mayChange)
            .accessibilityIdentifier("general-access")
        } header: {
            Text(DriveStrings.shareGeneralAccess)
        } footer: {
            Text(sharing.limitedByFolder ? "\(sharing.general.hint)\n\(DriveStrings.shareRestrictedByFolder)" : sharing.general.hint)
        }
    }

    private func change(_ item: DriveItem, _ sharing: SharingInfo, to access: GeneralAccess) {
        guard access != sharing.general else { return }
        drive.attempt(DriveStrings.shareUpdateFailed) {
            try await drive.store.setGeneralAccess(item, to: access)
            drive.toaster.show(DriveStrings.shareAccessUpdated)
            await load()
        }
    }
}

/// A role with the arrow of a menu.
private func roleLabel(_ role: AccessRole) -> some View {
    HStack(spacing: 4) {
        Text(role.label).font(.inter(.subheadline))
        LucideIcon(name: "lucide-chevron-down", size: 14)
    }
    .foregroundStyle(Tokens.Palette.foreground)
}

private struct PersonRow<Trailing: View>: View {
    let person: DrivePerson
    let title: String
    let detail: String?
    @ViewBuilder let trailing: Trailing

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            AvatarView(name: person.label, url: person.picture.flatMap(URL.init(string:)), size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.inter(.body)).foregroundStyle(Tokens.Palette.foreground).lineLimit(1)
                if let detail, !detail.isEmpty {
                    Text(detail).font(.inter(.footnote)).foregroundStyle(Tokens.Palette.mutedForeground).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            trailing
        }
    }
}

/// Finds a teammate; once picked, their role and whether to tell them.
private struct AddPeopleSection: View {
    let drive: Drive
    let ref: ItemRef
    let sharing: SharingInfo
    let onChange: (SharingInfo) -> Void
    @State private var query = ""
    @State private var members: [DrivePerson]?
    @State private var person: DrivePerson?
    @State private var role = AccessRole.editor
    @State private var notify = true
    @State private var message = ""
    @State private var busy = false

    var body: some View {
        if let person { send(to: person) } else { find }
    }

    private var find: some View {
        Section {
            TextField(DriveStrings.shareAddPeople, text: $query)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityIdentifier("share-search")
                .task { if members == nil { members = (try? await drive.store.members()) ?? [] } }
            if let members, !query.trimmingCharacters(in: .whitespaces).isEmpty {
                let found = DriveLogic.addable(members, sharing: sharing, me: drive.person.id, query: query).prefix(6)
                if found.isEmpty {
                    Text(DriveStrings.shareNoTeammates).foregroundStyle(Tokens.Palette.mutedForeground)
                }
                ForEach(found) { teammate in
                    Button { person = teammate } label: {
                        PersonRow(person: teammate, title: teammate.label, detail: teammate.detail) { EmptyView() }
                    }
                    .accessibilityIdentifier("share-suggestion")
                }
            }
        }
    }

    private func send(to person: DrivePerson) -> some View {
        Section {
            PersonRow(person: person, title: person.label, detail: person.detail) {
                Menu {
                    Picker(DriveStrings.shareTitle, selection: $role) {
                        Text(AccessRole.editor.label).tag(AccessRole.editor)
                        Text(AccessRole.viewer.label).tag(AccessRole.viewer)
                    }
                    .labelsHidden()
                } label: {
                    roleLabel(role)
                }
                .accessibilityIdentifier("share-role")
            }
            Toggle(DriveStrings.shareNotify, isOn: $notify).accessibilityIdentifier("share-notify")
            if notify {
                TextField(DriveStrings.shareMessage, text: $message, axis: .vertical)
                    .lineLimit(1 ... 5)
                    .onChange(of: message) { _, text in
                        if text.count > DriveLogic.messageMax { message = String(text.prefix(DriveLogic.messageMax)) }
                    }
                    .accessibilityIdentifier("share-message")
            }
            HStack {
                Button(CoreStrings.commonCancel) { clear() }.buttonStyle(.soft)
                Spacer()
                Button(DriveStrings.actionsShare) { share(with: person) }
                    .buttonStyle(.prominent)
                    .disabled(busy)
                    .accessibilityIdentifier("share-send")
            }
        } footer: {
            Text(role == .viewer ? DriveStrings.shareViewerDescription : DriveStrings.shareEditorDescription)
        }
    }

    private func clear() {
        person = nil
        query = ""
        message = ""
    }

    private func share(with person: DrivePerson) {
        busy = true
        drive.attempt(DriveStrings.shareFailed) {
            defer { busy = false }
            let updated = try await drive.store.share(ref, with: person.userID, role: role, notify: notify, message: notify ? message : nil)
            if let updated { onChange(updated) }
            drive.toaster.show(DriveStrings.shareSharedWith(name: person.label))
            clear()
        }
    }
}

/// A link anyone can open the file with, and its limits.
private struct PublicLinkSections: View {
    let drive: Drive
    let fileID: String
    let state: PublicLinkState
    let onChange: (PublicLinkState) -> Void
    @State private var busy = false
    @State private var editingPassword = false
    @State private var password = ""
    @State private var pickingDay = false
    @State private var day = Date()

    var body: some View {
        if let link = state.link {
            Section {
                toggle
                if let token = link.token {
                    Button {
                        drive.copy(DriveLogic.publicLink(origin: drive.env.serverURL, token: token))
                    } label: {
                        Label(DriveStrings.publicLinkCopy, image: "lucide-link")
                    }
                    .accessibilityIdentifier("copy-public-link")
                }
            } header: {
                Text(DriveStrings.publicLinkTitle)
            } footer: {
                Text(note(link))
            }
            Group {
                passwordSection(link)
                expirySection(link)
                Section {
                    Toggle(DriveStrings.publicLinkAllowDownload, isOn: Binding(get: { link.allowDownload }, set: { save(PublicLinkChange(allowDownload: $0)) }))
                        .accessibilityIdentifier("public-link-download")
                } footer: {
                    Text(DriveStrings.publicLinkAllowDownloadHint)
                }
            }
            .disabled(busy)
            Section {
                LabeledContent(DriveStrings.publicLinkViews, value: link.views.formatted())
                LabeledContent(DriveStrings.publicLinkDownloads, value: link.downloads.formatted())
                LabeledContent(
                    DriveStrings.publicLinkLastOpened,
                    value: link.lastViewedAt?.formatted(date: .abbreviated, time: .shortened) ?? DriveStrings.publicLinkNotOpened
                )
            }
        } else {
            Section {
                if state.allowed, state.configured { toggle }
            } header: {
                Text(DriveStrings.publicLinkTitle)
            } footer: {
                if !state.configured {
                    Text(DriveStrings.publicLinkNotConfigured)
                } else {
                    Text(state.allowed ? DriveStrings.publicLinkDescription : DriveStrings.publicLinkNotAllowed)
                }
            }
        }
    }

    private func note(_ link: PublicLinkInfo) -> String {
        if !state.allowed { return DriveStrings.publicLinkNotAllowed }
        if link.expired, let date = link.expiresAt {
            return DriveStrings.publicLinkExpiredNote(date: date.formatted(date: .abbreviated, time: .omitted))
        }
        return DriveStrings.publicLinkDescriptionOn
    }

    private var toggle: some View {
        Toggle(DriveStrings.publicLinkTitle, isOn: Binding(get: { state.link != nil }, set: { turn($0) }))
            .disabled(busy)
            .accessibilityIdentifier("public-link")
    }

    private func turn(_ on: Bool) {
        change(on ? DriveStrings.publicLinkCreated : DriveStrings.publicLinkRemoved) {
            if on { return try await drive.store.savePublicLink(fileID, PublicLinkChange()) }
            try await drive.store.deletePublicLink(fileID)
            return nil
        }
    }

    private func save(_ update: PublicLinkChange) {
        change(DriveStrings.publicLinkUpdated) { try await drive.store.savePublicLink(fileID, update) }
    }

    private func change(_ done: String, _ action: @escaping @MainActor () async throws -> PublicLinkInfo?) {
        guard !busy else { return }
        busy = true
        drive.attempt(DriveStrings.publicLinkFailed) {
            defer { busy = false }
            var updated = state
            updated.link = try await action()
            onChange(updated)
            drive.toaster.show(done)
        }
    }

    private func passwordSection(_ link: PublicLinkInfo) -> some View {
        Section {
            if editingPassword {
                SecureField(link.hasPassword ? DriveStrings.publicLinkNewPassword : DriveStrings.publicLinkPassword, text: $password)
                    .textContentType(.newPassword)
                    .accessibilityIdentifier("password-field")
                HStack {
                    Button(CoreStrings.commonCancel) { editingPassword = false }.buttonStyle(.soft)
                    Spacer()
                    Button(CoreStrings.commonSave) {
                        editingPassword = false
                        save(PublicLinkChange(password: String(password.prefix(DriveLogic.passwordMax))))
                    }
                    .buttonStyle(.prominent)
                    .disabled(password.count < DriveLogic.passwordMin)
                    .accessibilityIdentifier("dialog-confirm")
                }
            } else {
                Button(link.hasPassword ? DriveStrings.publicLinkChangePassword : DriveStrings.publicLinkAddPassword) {
                    password = ""
                    editingPassword = true
                }
                .accessibilityIdentifier("public-link-password")
                if link.hasPassword {
                    Button(DriveStrings.publicLinkRemovePassword, role: .destructive) { save(PublicLinkChange(password: "")) }
                }
            }
        } header: {
            Text(DriveStrings.publicLinkPassword)
        } footer: {
            if editingPassword {
                Text(DriveStrings.publicLinkPasswordHint(min: String(DriveLogic.passwordMin)))
            } else {
                Text(link.hasPassword ? DriveStrings.publicLinkPasswordOn : DriveStrings.publicLinkPasswordOff)
            }
        }
    }

    private func expirySection(_ link: PublicLinkInfo) -> some View {
        Section {
            if pickingDay {
                DatePicker(DriveStrings.publicLinkExpires, selection: $day, in: Date()..., displayedComponents: .date)
                    .datePickerStyle(.graphical)
                    .tint(Tokens.Palette.primary)
                HStack {
                    Button(CoreStrings.commonCancel) { pickingDay = false }.buttonStyle(.soft)
                    Spacer()
                    Button(CoreStrings.commonSave) {
                        pickingDay = false
                        save(PublicLinkChange(expiresAt: DriveLogic.endOfDay(day)))
                    }
                    .buttonStyle(.prominent)
                }
            } else {
                Button {
                    day = max(link.expiresAt ?? Date().addingTimeInterval(7 * 86400), Date())
                    pickingDay = true
                } label: {
                    LabeledContent(DriveStrings.publicLinkExpires, value: link.expiresAt?.formatted(date: .abbreviated, time: .omitted) ?? DriveStrings.publicLinkNever)
                }
                .accessibilityIdentifier("public-link-expiry")
                if link.expiresAt != nil {
                    Button(DriveStrings.publicLinkRemoveExpiry, role: .destructive) { save(PublicLinkChange(neverExpires: true)) }
                }
            }
        } footer: {
            Text(link.expiresAt == nil && !pickingDay ? DriveStrings.publicLinkNeverExpires : DriveStrings.publicLinkExpiresHint)
        }
    }
}
