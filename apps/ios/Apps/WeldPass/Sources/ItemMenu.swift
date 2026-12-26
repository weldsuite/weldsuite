import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// Copies what an item holds, from its page or from a held row in a list.
@MainActor
struct ItemCopier {
    let env: AppEnvironment
    let store: PassStore
    let toast: ToastCenter

    func username(_ username: String) {
        PassClipboard.copyPlain(username)
        toast.show(PassStrings.itemCopied(field: PassStrings.itemUsername))
    }

    /// Copies a secret, after a confirmation. Read from `revealed` when it's
    /// on screen; otherwise fetched, copied and dropped, so the field stays
    /// masked. Returns whether something was copied.
    func secret(_ item: PassItem, label: String, revealed: PassFields? = nil, pick: (PassFields) -> String?) async -> Bool {
        guard await env.lock.confirm(reason: PassStrings.lockCopyPrompt) else { return false }
        let source: PassFields
        if let revealed {
            source = revealed
        } else {
            do {
                source = try await store.reveal(vaultID: item.vaultID, itemID: item.id)
            } catch {
                toast.show(passErrorMessage(error as? APIError))
                return false
            }
        }
        guard let value = pick(source), !value.isEmpty else { return false }
        PassClipboard.copySecret(value)
        store.recordCopy(vaultID: item.vaultID, itemID: item.id)
        toast.show(PassStrings.itemCopiedSecret(field: label))
        return true
    }
}

/// What can be done with an item: copy its fields, open the site, then edit
/// and delete for who may. In the ⋮ menu on its page, and in the menu of a
/// held row in a list.
struct ItemMenuActions: View {
    let item: PassItem
    let vault: PassVault?
    let copier: ItemCopier
    /// The item's fields when they're on screen already.
    var revealed: PassFields?
    var deleting = false
    let onEdit: () -> Void
    let onDelete: () -> Void

    var body: some View {
        Section {
            switch item.kind {
            case .login:
                if let username = item.subtitle, !username.isEmpty {
                    button(PassStrings.itemCopyUsername, "lucide-user") { copier.username(username) }
                }
                copy(PassStrings.itemCopyPassword, "lucide-key-round", field: PassStrings.itemPassword) { $0.password }
                if let href = PassLogic.safeHref(item.url) {
                    button(PassStrings.itemOpenWebsite, "lucide-external-link") { UIApplication.shared.open(href) }
                }
            case .note:
                copy(PassStrings.commonCopy, "lucide-copy", field: PassStrings.itemContent) { $0.content }
            case .card:
                copy(PassStrings.itemCopyNumber, "lucide-copy", field: PassStrings.itemNumber) { $0.number }
            }
        }
        if PassLogic.canEdit(vault) {
            button(PassStrings.commonEdit, "lucide-pencil", action: onEdit)
                .accessibilityIdentifier("edit-item")
            Divider()
            button(PassStrings.commonDelete, "lucide-trash-2", role: .destructive, action: onDelete)
                .disabled(deleting)
                .accessibilityIdentifier("delete-item")
        }
    }

    private func copy(_ label: String, _ icon: String, field: String, pick: @escaping (PassFields) -> String?) -> some View {
        button(label, icon) {
            Task { _ = await copier.secret(item, label: field, revealed: revealed, pick: pick) }
        }
    }

    private func button(_ label: String, _ icon: String, role: ButtonRole? = nil, action: @escaping () -> Void) -> some View {
        Button(role: role, action: action) { Label(label, image: icon) }
    }
}

extension View {
    /// Asks before an item is deleted, and says who else loses it.
    func deleteItemAlert(_ item: PassItem?, vault: PassVault?, isPresented: Binding<Bool>, onDelete: @escaping () -> Void) -> some View {
        alert(PassStrings.itemDeleteTitle(title: item?.title ?? ""), isPresented: isPresented) {
            Button(PassStrings.commonCancel, role: .cancel) {}
            Button(PassStrings.commonDelete, role: .destructive, action: onDelete)
                .accessibilityIdentifier("confirm-delete")
        } message: {
            // A personal vault has no one else to remove it for.
            Text(vault?.kind == .personal ? PassStrings.itemDeletePersonalMessage : PassStrings.itemDeleteMessage)
        }
    }
}
