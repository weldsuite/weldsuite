import Foundation
import WeldPassAPI

/// The offline copy of the vaults (ADR PASS-010), as it lives in memory once
/// opened. The same JSON as the Expo app's `lib/offline/copy.ts` and the
/// Android app's, so the AutoFill extension reads any of them.
///
/// One copy per workspace, bound to the server, the person and the device it
/// was synced for: a copy that names anything else is never read.
///
/// The items are the server's `SyncedItem`s as they came, so their custom
/// fields, `templateId` and passkeys are kept with them.
struct OfflineCopy: Codable, Equatable {
    /// 3: items carry their passkeys (PASS-013); 2 added custom fields and
    /// the template. A copy of another version doesn't belong
    /// (`CopyRules.belongs`), so `OfflineStore.load` deletes it and the next
    /// sync starts from an empty copy, with no cursors: every vault comes in
    /// full. An older copy was written by a build that dropped what it
    /// didn't know, and an incremental sync wouldn't send unchanged items again.
    static let currentVersion = 3

    var version = OfflineCopy.currentVersion
    /// The server's origin (`https://app.weldsuite.eu`).
    let server: String
    let userId: String
    let workspaceId: String
    let deviceId: String
    /// The server's clock at the last sync; empty before the first.
    var syncedAt = ""
    var vaults: [String: CopiedVault] = [:]

    var owner: CopyOwner { CopyOwner(server: server, userId: userId, workspaceId: workspaceId, deviceId: deviceId) }
}

struct CopiedVault: Codable, Equatable {
    let vault: Components.Schemas.Vault
    let cursor: String
    let items: [String: Components.Schemas.SyncedItem]
}

/// Who and where a copy belongs to.
struct CopyOwner: Equatable {
    let server: String
    let userId: String
    let workspaceId: String
    let deviceId: String
}

enum SyncOutcome: Equatable {
    case wiped(reason: Components.Schemas.SyncResult.ReasonPayload?)
    case updated(OfflineCopy, removedVaultIDs: Set<String>)
}

/// The rules for applying a sync. Pure, so the merge is tested directly.
enum CopyRules {
    static func empty(_ owner: CopyOwner) -> OfflineCopy {
        OfflineCopy(server: owner.server, userId: owner.userId, workspaceId: owner.workspaceId, deviceId: owner.deviceId)
    }

    /// Whether a copy read from storage belongs to `owner`.
    static func belongs(_ copy: OfflineCopy, to owner: CopyOwner) -> Bool {
        copy.version == OfflineCopy.currentVersion && copy.owner == owner
    }

    /// The cursors to send: one per vault the copy holds.
    static func cursors(_ copy: OfflineCopy?) -> [String: String] {
        (copy?.vaults ?? [:]).mapValues(\.cursor)
    }

    /// The copies on the phone (by workspace id) whose workspace the person's
    /// list from the server no longer has: removed from it, or it was
    /// deleted. AutoFill reads every copy on the phone, so a copy is only as
    /// good as the person's access to its workspace.
    static func copiesToDrop(onPhone: [String], workspaces: [String]) -> [String] {
        let kept = Set(workspaces)
        return onPhone.filter { !kept.contains($0) }.sorted()
    }

    /// A sync refused with this status: the person no longer has WeldPass in
    /// the workspace (removed from it, or the permission taken away), so its
    /// copy goes. Nothing is lost; it comes back at the next sync that works.
    static func lostAccess(status: Int?) -> Bool {
        status == 403
    }

    /// Apply a sync. The server lists every vault the person can read now, so
    /// a vault the copy holds but the answer leaves out is dropped as well as
    /// the ones named in `removedVaultIds`.
    static func apply(_ result: Components.Schemas.SyncResult, to copy: OfflineCopy) -> SyncOutcome {
        if result.wipe { return .wiped(reason: result.reason) }
        let readable = Set(result.vaults.map(\.vault.id))
        var removed = Set(result.removedVaultIds)
        for id in copy.vaults.keys where !readable.contains(id) { removed.insert(id) }
        var next = copy
        next.syncedAt = result.syncedAt
        next.vaults = Dictionary(uniqueKeysWithValues: result.vaults.map { entry in
            (entry.vault.id, merge(copy.vaults[entry.vault.id], entry))
        })
        return .updated(next, removedVaultIDs: removed)
    }

    /// One vault of a sync over what the copy held of it: replaced when `full`, else merged.
    private static func merge(_ previous: CopiedVault?, _ entry: Components.Schemas.SyncedVault) -> CopiedVault {
        var items = entry.full ? [:] : (previous?.items ?? [:])
        for id in entry.deletedIds { items[id] = nil }
        for item in entry.items { items[item.value1.id] = item }
        return CopiedVault(vault: entry.vault, cursor: entry.cursor, items: items)
    }

    /// The vaults, as the vault list shows them, with their item counts from the copy.
    static func vaults(_ copy: OfflineCopy) -> [PassVault] {
        copy.vaults.values.map { copied in
            let vault = PassStore.vault(copied.vault)
            return PassVault(
                id: vault.id, kind: vault.kind, name: vault.name, role: vault.role,
                itemCount: copied.items.count, memberCount: vault.memberCount, description: vault.description
            )
        }
    }

    /// Every item, as the item list shows them: the metadata, never the fields.
    /// A synced item that doesn't say whether it has a passkey has one when
    /// it came with any.
    static func items(_ copy: OfflineCopy) -> [PassItem] {
        copy.vaults.values.flatMap { vault in
            vault.items.values.map { synced in
                var item = PassStore.item(synced.value1)
                if synced.value1.hasPasskey == nil { item.hasPasskey = !(synced.value2.passkeys ?? []).isEmpty }
                return item
            }
        }
    }

    static func fields(_ copy: OfflineCopy, vaultID: String, itemID: String) -> PassFields? {
        copy.vaults[vaultID]?.items[itemID].map {
            PassStore.fields($0.value2.fields, customFields: $0.value2.customFields, passkeys: $0.value2.passkeys)
        }
    }
}
