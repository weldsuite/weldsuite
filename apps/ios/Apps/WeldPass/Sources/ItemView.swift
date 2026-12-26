import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WeldCore
import WeldUI

/// The clipboard for WeldPass. A copied secret stays on this phone (no
/// Universal Clipboard) and is cleared after 30 seconds; a username or a
/// website is copied plainly.
enum PassClipboard {
    static func copySecret(_ value: String) {
        UIPasteboard.general.setItems(
            [[UTType.plainText.identifier: value]],
            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(30)]
        )
    }

    static func copyPlain(_ value: String) {
        UIPasteboard.general.string = value
    }
}

/// One item, on WeldCRM's page for a company or a person (`RecordPage.swift`
/// in WeldUI): the logo and name beside the back button, a ⋮ menu, the tabs,
/// and a row per field. What the list carried (title, username, site) shows
/// straight away; the secret fields stay masked until the person reveals them,
/// which asks for Face ID (or the passcode) and is a request the server
/// audits. Revealed fields live in this screen's state only: hiding them drops
/// them, and so does the app going to the background.
struct ItemView: View {
    let env: AppEnvironment
    let store: PassStore
    let route: ItemRoute
    let onEdit: () -> Void

    @Environment(ToastCenter.self) private var toast
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @State private var tab = ItemTab.details
    @State private var revealed: PassFields?
    /// The `hidden` custom fields shown, by id: they stay masked after the
    /// item is revealed until each is revealed on its own.
    @State private var shownHidden: Set<String> = []
    @State private var revealing = false
    @State private var confirmDelete = false
    @State private var deleting = false

    var body: some View {
        let item = store.items.data?.first { $0.id == route.itemID }
        let vault = store.vaults.data?.first { $0.id == route.vaultID }
        Group {
            if let item {
                page(item, vault: vault)
            } else if !store.items.loading, !deleting {
                EmptyMessage(icon: "lucide-triangle-alert", title: PassStrings.itemNotFound)
            }
        }
        .background(Tokens.Palette.background)
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let item {
                RecordIdentityItem(name: item.title, tag: "item-name") { ItemHeaderMark(item: item) }
                ToolbarItem(placement: .topBarTrailing) { actions(item, vault: vault) }
            }
        }
        .deleteItemAlert(item, vault: vault, isPresented: $confirmDelete, onDelete: delete)
        .onChange(of: scenePhase) { _, phase in
            // Back from the background: everything hidden again.
            if phase == .background { hideAll() }
        }
        .onChange(of: item?.version) { _, _ in
            // Saved (here or elsewhere): what was revealed is the old version.
            hideAll()
        }
        .preventsScreenCapture()
    }

    private func hideAll() {
        revealed = nil
        shownHidden = []
    }

    private func delete() {
        deleting = true
        Task {
            do {
                try await store.delete(vaultID: route.vaultID, itemID: route.itemID)
                toast.show(PassStrings.itemDeleted)
                dismiss()
            } catch {
                deleting = false
                toast.show(passErrorMessage(error as? APIError))
            }
        }
    }

    // MARK: - The page

    /// The tabs pinned over the open one: Details, a login's passkeys when it
    /// has any, and the history for who may edit, as on the platform.
    private func page(_ item: PassItem, vault: PassVault?) -> some View {
        var tabs = [RecordTab(ItemTab.details.rawValue, PassStrings.itemTabDetails, icon: "lucide-chart-no-axes-gantt")]
        if item.kind == .login, item.hasPasskey {
            tabs.append(RecordTab(ItemTab.passkeys.rawValue, PassStrings.passkeysTitle, icon: "lucide-key-round", count: revealed?.passkeys.count))
        }
        if PassLogic.canEdit(vault) {
            tabs.append(RecordTab(ItemTab.history.rawValue, PassStrings.itemTabHistory, icon: "lucide-history"))
        }
        let active = tabs.contains { $0.key == tab.rawValue } ? tab : .details
        return List {
            Section {
                switch active {
                case .details:
                    details(item, vault: vault)
                        .listRowInsets(EdgeInsets())
                        .plainListRow()
                case .passkeys:
                    passkeys(item)
                case .history:
                    ItemHistory(store: store, item: item) { tab = .details }
                        .listRowInsets(EdgeInsets())
                        .plainListRow()
                }
            } header: {
                RecordTabs(tabs, active: active.rawValue) { tab = ItemTab(rawValue: $0) ?? .details }
                    .background(Tokens.Palette.background)
                    .listRowInsets(EdgeInsets())
                    .textCase(nil)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        // As WeldCRM's: at the top the tabs sit where they pin, under the bar's buttons.
        .contentMargins(.top, -1, for: .scrollContent)
        .contentMargins(.bottom, 40, for: .scrollContent)
        .refreshable { await store.refresh() }
    }

    /// One glass ⋮ button. Its menu: copy the fields, open the site, then edit and delete.
    private func actions(_ item: PassItem, vault: PassVault?) -> some View {
        Menu {
            ItemMenuActions(
                item: item, vault: vault, copier: copier, revealed: revealed, deleting: deleting,
                onEdit: onEdit, onDelete: { confirmDelete = true }
            )
        } label: {
            Image("lucide-ellipsis-vertical")
        }
        .accessibilityLabel(PassStrings.itemMoreActions)
        .accessibilityIdentifier("item-actions")
    }

    // MARK: - Details

    private func details(_ item: PassItem, vault: PassVault?) -> some View {
        let edit = PassLogic.canEdit(vault) ? onEdit : nil
        return VStack(alignment: .leading, spacing: 4) {
            switch item.kind {
            case .login: loginRows(item, edit: edit)
            case .note: noteRow(item)
            case .card: cardRows(item)
            }
            // Before what only a reveal brings: the rows already there stay where they are.
            if let vault {
                ItemRow(label: PassStrings.itemVault, id: "field-vault") {
                    HStack(spacing: 8) {
                        VaultMark(vault: vault, size: 20)
                        PropertyText(vaultLabel(vault), placeholder: "")
                    }
                }
            }
            if let notes = revealed?.notes, !notes.isEmpty {
                textRow(PassStrings.itemNotes, notes, id: "field-notes")
            }
            if let apps = revealed?.apps, !apps.isEmpty {
                textRow(PassStrings.itemApps, apps.joined(separator: "\n"), id: "field-apps")
            }
            ForEach(Array((revealed?.customFields ?? []).enumerated()), id: \.element.id) { index, field in
                customRow(item, field: field, id: "item-custom-field-\(index)")
            }
            customFieldsHint(item)
        }
        .propertyRows()
        // The list's row gets its new height a moment after its content.
        .frame(maxHeight: .infinity, alignment: .top)
    }

    @ViewBuilder private func loginRows(_ item: PassItem, edit: (() -> Void)?) -> some View {
        let username = item.subtitle ?? ""
        ItemRow(
            label: PassStrings.itemUsername, id: "field-username",
            onTap: username.isEmpty ? edit : nil,
            copyLabel: PassStrings.itemCopyUsername,
            // The username is on the list already: no reveal needed.
            copy: username.isEmpty ? nil : { copier.username(username); return true }
        ) {
            text(username, label: PassStrings.itemUsername, edit: edit)
        }
        ItemRow(
            label: PassStrings.itemPassword, id: "field-password",
            toggle: eye(item, id: "field-password-toggle"), copyLabel: PassStrings.itemCopyPassword,
            copy: { await copySecret(item, label: PassStrings.itemPassword) { $0.password } }
        ) {
            SecretValue(value: revealed.map { $0.password ?? "" })
        }
        if item.hasTotp {
            CodeRow(store: store, item: item) { code in
                guard await env.lock.confirm(reason: PassStrings.lockCopyPrompt) else { return false }
                PassClipboard.copySecret(code)
                toast.show(PassStrings.itemCopiedSecret(field: PassStrings.itemTotp))
                return true
            }
        }
        let href = PassLogic.safeHref(item.url)
        ItemRow(
            label: PassStrings.itemWebsite, id: "field-website",
            onTap: href.map { target in { UIApplication.shared.open(target) } } ?? edit
        ) {
            PropertyText(PassLogic.shortURL(item.url ?? ""), placeholder: placeholder(PassStrings.itemWebsite, edit: edit), link: href != nil)
        }
    }

    @ViewBuilder private func noteRow(_ item: PassItem) -> some View {
        ItemRow(
            label: PassStrings.itemContent, id: "field-content",
            toggle: eye(item, id: "field-content-toggle"),
            copy: { await copySecret(item, label: PassStrings.itemContent) { $0.content } }
        ) {
            if let content = revealed?.content {
                PropertyText(content, placeholder: PassStrings.commonDash).lineSpacing(4)
            } else {
                SecretValue(value: revealed == nil ? nil : "")
            }
        }
    }

    @ViewBuilder private func cardRows(_ item: PassItem) -> some View {
        ItemRow(
            label: PassStrings.itemNumber, id: "field-number",
            toggle: eye(item, id: "field-number-toggle"), copyLabel: PassStrings.itemCopyNumber,
            copy: { await copySecret(item, label: PassStrings.itemNumber) { $0.number } }
        ) {
            SecretValue(value: revealed.map { $0.number ?? "" }, mask: item.subtitle.flatMap { $0.isEmpty ? nil : $0 } ?? SecretValue.mask)
        }
        ItemRow(label: PassStrings.itemCardholder, id: "field-cardholder") {
            if let cardholder = revealed?.cardholder {
                PropertyText(cardholder, placeholder: PassStrings.commonDash)
            } else {
                SecretValue(value: revealed == nil ? nil : "")
            }
        }
        ItemRow(label: PassStrings.itemExpiry, id: "field-expiry") {
            SecretValue(value: revealed.map { $0.expiry ?? "" }, mask: "••/••")
        }
        ItemRow(
            label: PassStrings.itemCvc, id: "field-cvc", copyLabel: PassStrings.itemCopyCvc,
            copy: { await copySecret(item, label: PassStrings.itemCvc) { $0.cvc } }
        ) {
            SecretValue(value: revealed.map { $0.cvc ?? "" }, mask: "•••")
        }
    }

    private func textRow(_ label: String, _ value: String, id: String) -> some View {
        ItemRow(label: label, id: id) { PropertyText(value, placeholder: PassStrings.commonDash) }
    }

    /// One of the item's own fields, after its type's, in their order. They're
    /// sealed with the item, labels included, so they show once it's revealed.
    /// A `hidden` value stays masked until revealed on its own and copies as a
    /// secret; the others copy plainly. A link, an email address and a phone
    /// number open, as on a company's page.
    private func customRow(_ item: PassItem, field: PassCustomField, id: String) -> some View {
        let hidden = field.knownKind == .hidden
        let masked = hidden && !shownHidden.contains(field.id)
        let href = PassLogic.customFieldHref(kind: field.kind, value: field.value)
        return ItemRow(
            label: field.label, id: id,
            onTap: href.map { target in { UIApplication.shared.open(target) } },
            toggle: hidden && !field.value.isEmpty ? .init(shown: !masked, id: "\(id)-reveal") { toggleHidden(field) } : nil,
            copyLabel: PassStrings.customFieldsCopy(field: field.label),
            copy: field.value.isEmpty ? nil : {
                if hidden {
                    return await copySecret(item, label: field.label) { $0.customFields.first { $0.id == field.id }?.value }
                }
                PassClipboard.copyPlain(field.value)
                toast.show(PassStrings.itemCopied(field: field.label))
                return true
            }
        ) {
            if hidden {
                SecretValue(value: masked && !field.value.isEmpty ? nil : field.value)
            } else {
                PropertyText(PassLogic.customFieldText(field), placeholder: PassStrings.commonDash, link: href != nil)
            }
        }
    }

    /// That the item has more to show: one made from a template most likely has fields of its own.
    @ViewBuilder private func customFieldsHint(_ item: PassItem) -> some View {
        if PassLogic.showsCustomFieldsHint(item, revealed: revealed != nil) {
            Text(PassStrings.customFieldsRevealHint)
                .font(.inter(size: 12))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, Tokens.Spacing.l)
                .accessibilityIdentifier("item-custom-fields-hint")
        }
    }

    private func text(_ value: String, label: String, edit: (() -> Void)?) -> some View {
        PropertyText(value, placeholder: placeholder(label, edit: edit))
    }

    /// An empty field's words: "Set username…" where a tap edits it, else a dash.
    private func placeholder(_ label: String, edit: (() -> Void)?) -> String {
        edit == nil ? PassStrings.commonDash : PassStrings.itemSetField(label: label)
    }

    private func eye(_ item: PassItem, id: String) -> ItemRowToggle {
        ItemRowToggle(shown: revealed != nil, id: id) { toggleReveal(item) }
    }

    // MARK: - Passkeys

    /// A login's passkeys (PASS-013), read-only: the site, the account and
    /// when it was made. They come with the reveal. The phone never holds a
    /// passkey's key and can't use, add or delete one; the browser extension
    /// signs in with them.
    @ViewBuilder private func passkeys(_ item: PassItem) -> some View {
        if let list = revealed?.passkeys {
            ForEach(Array(list.enumerated()), id: \.element.id) { index, passkey in
                HStack(spacing: Tokens.Spacing.m) {
                    IconTile(icon: "lucide-key-round", color: PassColors.brand)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(passkey.userName.isEmpty ? passkey.rpId : passkey.userName)
                            .font(.inter(.callout, weight: .medium))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .lineLimit(1)
                        Text([
                            passkey.userName.isEmpty ? nil : passkey.rpId,
                            PassStrings.passkeysCreated(date: PassLogic.formatPasskeyDate(passkey.createdAt)),
                        ].compactMap { $0 }.joined(separator: " · "))
                            .font(.inter(.footnote))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .lineLimit(1)
                    }
                }
                .padding(.vertical, 2)
                .platformRow(last: false)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("item-passkey-\(index)")
            }
            passkeysNote(PassStrings.passkeysNote)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                ItemRow(
                    label: PassStrings.passkeysTitle, id: "item-passkeys",
                    onTap: { toggleReveal(item) }, toggle: eye(item, id: "item-passkeys-toggle")
                ) {
                    SecretValue(value: nil)
                }
            }
            .propertyRows()
            .listRowInsets(EdgeInsets())
            .plainListRow()
            passkeysNote(PassStrings.passkeysRevealHint)
        }
    }

    private func passkeysNote(_ words: String) -> some View {
        Text(words)
            .font(.inter(size: 12))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .listRowInsets(EdgeInsets(top: Tokens.Spacing.s, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.s, trailing: Tokens.Spacing.l))
            .plainListRow()
    }

    // MARK: - Secrets

    /// Reveal every field (after a confirmation), or hide them again and drop them.
    private func toggleReveal(_ item: PassItem) {
        if revealed != nil {
            hideAll()
            return
        }
        guard !revealing else { return }
        Task {
            guard await env.lock.confirm(reason: PassStrings.lockRevealPrompt) else { return }
            revealing = true
            defer { revealing = false }
            do {
                revealed = try await store.reveal(vaultID: item.vaultID, itemID: item.id)
            } catch {
                toast.show(passErrorMessage(error as? APIError))
            }
        }
    }

    /// Show a `hidden` field (after a confirmation, as for the item), or mask it again.
    private func toggleHidden(_ field: PassCustomField) {
        if shownHidden.contains(field.id) {
            shownHidden.remove(field.id)
            return
        }
        Task {
            guard await env.lock.confirm(reason: PassStrings.lockRevealPrompt) else { return }
            // Still revealed: hiding the item meanwhile drops this too.
            guard revealed?.customFields.contains(where: { $0.id == field.id }) == true else { return }
            shownHidden.insert(field.id)
        }
    }

    private var copier: ItemCopier { ItemCopier(env: env, store: store, toast: toast) }

    private func copySecret(_ item: PassItem, label: String, pick: (PassFields) -> String?) async -> Bool {
        await copier.secret(item, label: label, revealed: revealed, pick: pick)
    }
}

private enum ItemTab: String {
    case details, passkeys, history
}

// MARK: - Rows

/// The eye on a masked row.
private struct ItemRowToggle {
    let shown: Bool
    let id: String
    var label = PassStrings.itemShow
    let run: () -> Void
}

/// A `PropertyRow` for a value that can be shown and copied: a tap on the row
/// does `onTap`, or else copies, and the icons at its end say what they do. The
/// copy icon turns into a green check for a moment after a copy.
private struct ItemRow<Value: View>: View {
    let label: String
    let id: String
    var onTap: (() -> Void)?
    var toggle: ItemRowToggle?
    var copyLabel = PassStrings.commonCopy
    /// Returns whether something was copied.
    var copy: (() async -> Bool)?
    @ViewBuilder let value: () -> Value

    @State private var copied = false
    @State private var busy = false

    var body: some View {
        PropertyRow(label: label, tag: id, onTap: onTap ?? (copy == nil ? nil : copyNow), value: value) {
            if toggle != nil || copy != nil {
                HStack(spacing: 0) {
                    if let toggle {
                        button(toggle.shown ? "lucide-eye-off" : "lucide-eye", toggle.shown ? PassStrings.itemHide : toggle.label, toggle.id, action: toggle.run)
                    }
                    if copy != nil {
                        button(copied ? "lucide-check" : "lucide-copy", copyLabel, "\(id)-copy", tint: copied ? PassColors.copied : Tokens.Palette.mutedForeground, action: copyNow)
                    }
                }
                // The last icon ends at the page's margin; its tap area runs into it.
                .padding(.trailing, -12)
            }
        }
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(1.5))
            if !Task.isCancelled { copied = false }
        }
    }

    private func button(_ icon: String, _ label: String, _ id: String, tint: Color = Tokens.Palette.mutedForeground, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            LucideIcon(name: icon, size: 20)
                .foregroundStyle(tint)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }

    private func copyNow() {
        guard !busy, let copy else { return }
        busy = true
        Task {
            if await copy() { copied = true }
            busy = false
        }
    }
}

/// A secret: dots of one size while it is masked (`value` nil), else the value
/// with its digits in blue and its symbols in amber. A number or a date stays plain.
private struct SecretValue: View {
    static let mask = "••••••••••"

    let value: String?
    var mask = SecretValue.mask
    private let size = PropertyText.size

    var body: some View {
        if let value {
            Group {
                if value.isEmpty {
                    Text(PassStrings.commonDash)
                } else if value.contains(where: \.isLetter) {
                    Text(coloured(value))
                } else {
                    Text(verbatim: value)
                }
            }
            .font(.system(size: size, weight: .medium, design: .monospaced))
            .foregroundStyle(value.isEmpty ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
            .fixedSize(horizontal: false, vertical: true)
        } else {
            HStack(spacing: 4) {
                ForEach(Array(marks.enumerated()), id: \.offset) { _, mark in
                    switch mark {
                    case "•": Circle().frame(width: 7, height: 7).frame(height: size * 1.2)
                    case " ": Color.clear.frame(width: 3, height: 6)
                    default: Text(verbatim: mark).font(.system(size: size, weight: .medium, design: .monospaced))
                    }
                }
            }
            .foregroundStyle(Tokens.Palette.foreground)
            .accessibilityElement()
            .accessibilityLabel(PassStrings.itemHidden)
        }
    }

    /// The mask in its dots, its gaps and what it does show ("4444"), which stays one word.
    private var marks: [String] {
        mask.reduce(into: []) { marks, character in
            if let last = marks.last, !"• ".contains(character), last != "•", last != " " {
                marks[marks.count - 1] = last + String(character)
            } else {
                marks.append(String(character))
            }
        }
    }

    private func coloured(_ value: String) -> AttributedString {
        value.reduce(into: AttributedString()) { text, character in
            var part = AttributedString(String(character))
            if character.isNumber {
                part.foregroundColor = PassColors.digit
            } else if !character.isLetter, !character.isWhitespace {
                part.foregroundColor = PassColors.symbol
            }
            text += part
        }
    }
}

/// The current 2FA code, minted by the server (PASS-007: the seed stays in
/// the vault) and fetched only when asked for, as on the platform: every
/// fetch is written to the vault's trail, so there's no polling. The code
/// shows with a ring that runs out with it, then hides; it's dropped when the
/// app goes to the background.
private struct CodeRow: View {
    let store: PassStore
    let item: PassItem
    let onCopy: (String) async -> Bool

    @Environment(\.scenePhase) private var scenePhase
    @State private var code: PassTotp?
    @State private var now = Date()
    @State private var loading = false
    @State private var failure: String?

    var body: some View {
        let left = code.map { PassLogic.secondsUntil($0.expiresAt, now: now) } ?? 0
        let shown = left > 0 ? code : nil
        ItemRow(
            label: PassStrings.itemTotp, id: "field-totp",
            onTap: shown == nil ? show : nil,
            toggle: shown == nil ? .init(shown: false, id: "show-totp", label: PassStrings.itemShowCode, run: show) : nil,
            copyLabel: PassStrings.itemCopyCode,
            copy: shown.map { current in { await onCopy(current.code) } }
        ) {
            if let shown {
                HStack(spacing: Tokens.Spacing.s) {
                    Text(PassLogic.formatTotpCode(shown.code))
                        .font(.system(size: PropertyText.size, weight: .semibold, design: .monospaced))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .fixedSize()
                    ring(left: left, period: shown.period)
                }
            } else if loading {
                ProgressView().controlSize(.small)
            } else if let failure {
                Text(failure)
                    .font(.inter(size: 14))
                    .foregroundStyle(Tokens.Status.danger)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                SecretValue(value: nil, mask: "••• •••")
            }
        }
        .task(id: code?.expiresAt) {
            // Ticks while a code is on screen, then stops.
            guard let current = code else { return }
            while !Task.isCancelled, PassLogic.secondsUntil(current.expiresAt) > 0 {
                try? await Task.sleep(for: .milliseconds(500))
                now = Date()
            }
            now = Date()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { code = nil }
        }
    }

    /// How many of the code's seconds are left.
    private func ring(left: Int, period: Int) -> some View {
        ZStack {
            Circle().stroke(Tokens.Palette.border, lineWidth: 2)
            Circle()
                .trim(from: 0, to: min(1, Double(left) / Double(max(period, 1))))
                .stroke(left <= 5 ? Tokens.Status.danger : PassColors.brand, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(.linear(duration: 0.5), value: left)
            Text("\(left)")
                .font(.inter(size: 9, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(Tokens.Palette.foreground)
        }
        .frame(width: 22, height: 22)
        .accessibilityElement()
        .accessibilityLabel(PassStrings.itemTotpExpires(left))
    }

    private func show() {
        guard !loading else { return }
        Task {
            failure = nil
            loading = true
            defer { loading = false }
            do {
                code = try await store.totp(vaultID: item.vaultID, itemID: item.id)
                now = Date()
            } catch {
                code = nil
                failure = (error as? APIError)?.isNetwork == true ? PassStrings.itemTotpOffline : PassStrings.itemTotpFailed
            }
        }
    }
}

// MARK: - History

/// The item's saved versions, newest first, and bringing one back. Restoring
/// saves the old version as a new one, so nothing is lost by it.
private struct ItemHistory: View {
    let store: PassStore
    let item: PassItem
    /// A version came back: show the item as it is now.
    let onRestored: () -> Void

    @Environment(ToastCenter.self) private var toast
    @State private var versions: [PassItemVersion]?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var asked: PassItemVersion?
    @State private var restoring = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let versions {
                ForEach(versions) { version in
                    row(version, last: version.id == versions.last?.id)
                }
                Text(PassStrings.historyRestoreNote)
                    .font(.inter(size: 12))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Tokens.Spacing.xl)
            } else if let failure {
                Text(failure)
                    .font(.inter(size: 14))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
                Button(PassStrings.commonTryAgain) {
                    self.failure = nil
                    attempt += 1
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .padding(.top, Tokens.Spacing.m)
                .accessibilityIdentifier("history-retry")
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(.top, Tokens.Spacing.l)
            }
        }
        .propertyRows()
        .task(id: "\(item.version) \(attempt)") {
            do {
                versions = try await store.versions(vaultID: item.vaultID, itemID: item.id)
            } catch {
                guard !Task.isCancelled else { return }
                versions = nil
                failure = (error as? APIError)?.isNetwork == true ? PassStrings.errorsOffline : PassStrings.historyLoadFailed
            }
        }
        .alert(
            asked.map { "\(title($0)) · v\($0.version)" } ?? "",
            isPresented: Binding(get: { asked != nil }, set: { if !$0 { asked = nil } }),
            presenting: asked
        ) { version in
            Button(PassStrings.commonCancel, role: .cancel) {}
            Button(PassStrings.historyRestore) { restore(version) }
                .accessibilityIdentifier("confirm-restore")
        } message: { _ in
            Text(PassStrings.historyRestoreNote)
        }
    }

    private func row(_ version: PassItemVersion, last: Bool) -> some View {
        let current = version.version == item.version
        return RecordTimelineRow(
            title: title(version),
            note: current ? "v\(version.version) (\(PassStrings.historyCurrent))" : "v\(version.version)",
            detail: formatAgo(version.createdAt),
            last: last,
            tag: "history-\(version.version)"
        ) {
            if !current {
                Button { asked = version } label: {
                    Text(PassStrings.historyRestore)
                        .font(.inter(size: 13, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .padding(.horizontal, 12)
                        .frame(height: 32)
                        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium, style: .continuous).strokeBorder(Tokens.Palette.border, lineWidth: 1))
                        .contentShape(Rectangle().inset(by: -6))
                }
                .buttonStyle(.borderless)
                .disabled(restoring)
                .accessibilityIdentifier("restore-\(version.version)")
            }
        }
    }

    private func title(_ version: PassItemVersion) -> String {
        switch version.action {
        case "created": PassStrings.historyActionsCreated
        case "updated": PassStrings.historyActionsUpdated
        case "restored": PassStrings.historyActionsRestored
        case "deleted": PassStrings.historyActionsDeleted
        default: version.action
        }
    }

    private func restore(_ version: PassItemVersion) {
        guard !restoring else { return }
        restoring = true
        Task {
            defer { restoring = false }
            do {
                try await store.restore(vaultID: item.vaultID, itemID: item.id, version: version.version)
                toast.show(PassStrings.historyRestored)
                onRestored()
            } catch {
                let failed = error as? APIError
                toast.show(failed?.isNetwork == true ? PassStrings.errorsOffline : PassStrings.historyRestoreFailed)
            }
        }
    }
}
