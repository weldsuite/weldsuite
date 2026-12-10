import Foundation
import Observation
import WeldCore
import WeldPassAPI

/// A vault as the screens use it. Mapped from the generated API types here
/// and nowhere else, so a change in the generated names stays in this file.
struct PassVault: Identifiable, Equatable {
    enum Kind { case personal, shared }
    enum Role { case viewer, editor, manager }

    let id: String
    let kind: Kind
    let name: String
    /// Nil for a workspace admin looking at a shared vault they are not in.
    let role: Role?
    let itemCount: Int?
    let memberCount: Int?
    /// What the vault is for, shown under its name.
    var description: String? = nil
}

/// What a list shows of an item. Nothing here is secret.
struct PassItem: Identifiable, Equatable {
    enum Kind { case login, note, card }

    let id: String
    let vaultID: String
    let kind: Kind
    let title: String
    /// The login's username, or "•••• 4242" for a card.
    let subtitle: String?
    let url: String?
    let host: String?
    let hasTotp: Bool
    let updatedAt: String
    /// Goes up with every save; the item screen shows it ("v3").
    var version: Int = 1
    /// The template the item was made from: a built-in template's id
    /// (`server`) or a workspace template's (`wpl_…`). It may be gone.
    var templateId: String? = nil
    /// The login has a passkey (PASS-013); which ones comes with the reveal.
    var hasPasskey = false
}

/// A passkey saved on a login (PASS-013), as the reveal and the offline copy
/// carry it: never its private key, which stays on the server and signs
/// there. The phone only lists them.
struct PassPasskey: Identifiable, Equatable {
    let id: String
    /// The site it signs in to (`example.com`).
    let rpId: String
    let userName: String
    let userDisplayName: String?
    /// ISO 8601.
    let createdAt: String
    let lastUsedAt: String?
}

/// How a custom field is shown and edited. A field keeps the kind the server
/// sent (`PassCustomField.kind`), so one this build doesn't know goes back
/// unchanged; it's shown and edited as text.
enum CustomFieldKind: String, CaseIterable {
    case text, multiline, hidden, url, email, phone, date
}

/// One of an item's own fields, after the fields of its type. Sealed with
/// the item, label included, so it only arrives with a reveal (or in the
/// offline copy).
struct PassCustomField: Identifiable, Equatable {
    /// Unique within the item, kept across edits.
    let id: String
    var label: String
    /// As the server sent it: text, multiline, hidden, url, email, phone,
    /// date, or one a later server added.
    var kind: String
    /// A `date` is YYYY-MM-DD or empty.
    var value: String

    /// The kind to show and edit it as: its own, or text for one this build doesn't know.
    var knownKind: CustomFieldKind { CustomFieldKind(rawValue: kind) ?? .text }
}

/// An item's secret fields, once revealed.
struct PassFields: Equatable {
    var username: String?
    var password: String?
    var totp: String?
    var notes: String?
    var apps: [String]
    var content: String?
    var cardholder: String?
    var number: String?
    var expiry: String?
    var cvc: String?
    /// The item's own fields, in order; empty when it has none.
    var customFields: [PassCustomField] = []
    /// A login's passkeys, without their keys. They come with the reveal but
    /// aren't secret, and a save never sends them back.
    var passkeys: [PassPasskey] = []
}

/// A template the "Template" picker offers: a base type and the custom
/// fields a new item starts with, without values. Built in (shipped with the
/// app, `PassTemplates`) or the workspace's own (`GET /api/weldpass/templates`).
struct PassTemplate: Identifiable, Equatable {
    struct Field: Equatable {
        let id: String
        let label: String
        /// As `PassCustomField.kind`.
        let kind: String
    }

    /// What an item made from it keeps in `templateId`.
    let id: String
    let name: String
    let kind: PassItem.Kind
    let fields: [Field]
    let builtIn: Bool
}

struct PassTotp: Equatable {
    let code: String
    let expiresAt: String
    /// How long a code lasts, in seconds, for the countdown bar.
    var period: Int = 30
}

/// A login with something to fix, from the password health report.
struct PassHealthEntry: Identifiable, Equatable {
    enum Issue: String { case weak, reused, old }

    let item: PassItem
    let issues: [Issue]
    /// How many of the caller's logins share this password, itself included.
    let reuseCount: Int

    var id: String { item.id }
}

struct PassHealthReport: Equatable {
    let checked: Int
    let healthy: Int
    let weak: Int
    let reused: Int
    let old: Int
    let entries: [PassHealthEntry]
}

/// A list as the screens show it: what was last loaded, and how loading went.
struct Loadable<T> {
    var data: T?
    var loading = false
    var error: APIError?
}

/// Vaults and items for the active workspace: from the offline copy while
/// it's open (ADR PASS-010), from the server otherwise. Lists carry no
/// secrets; a revealed item is handed to the screen that asked and never kept
/// here.
@MainActor
@Observable
final class PassStore {
    private var serverVaults = Loadable<[PassVault]>()
    private var serverItems = Loadable<[PassItem]>()
    let offline: OfflineStore

    @ObservationIgnored private let env: AppEnvironment
    @ObservationIgnored private var workspace: String?

    init(env: AppEnvironment) {
        self.env = env
        offline = OfflineStore(env: env)
    }

    var vaults: Loadable<[PassVault]> {
        if let copy = offline.readable { return Loadable(data: CopyRules.vaults(copy), loading: offline.syncing) }
        return serverVaults
    }

    var items: Loadable<[PassItem]> {
        if let copy = offline.readable { return Loadable(data: CopyRules.items(copy), loading: offline.syncing) }
        return serverItems
    }

    private func client() throws -> Client {
        guard let api = env.api else { throw APIError(status: nil, code: nil) }
        return Client(serverURL: api.serverURL, transport: api.transport, middlewares: api.middlewares)
    }

    /// Forget another workspace's lists the moment the workspace changes.
    func use(workspace id: String) {
        guard workspace != id else { return }
        workspace = id
        serverVaults = Loadable()
        serverItems = Loadable()
    }

    /// Sync the copy when it's open, else read the lists from the server.
    func refresh() async {
        if offline.readable != nil {
            await offline.sync()
            return
        }
        let forWorkspace = workspace
        serverVaults.loading = true
        serverItems.loading = true
        async let loadedVaults = fetchVaults()
        async let loadedItems = fetchItems()
        let vaultResult: Result<[PassVault], Error>
        let itemResult: Result<[PassItem], Error>
        do { vaultResult = .success(try await loadedVaults) } catch { vaultResult = .failure(error) }
        do { itemResult = .success(try await loadedItems) } catch { itemResult = .failure(error) }
        guard workspace == forWorkspace else { return }
        switch vaultResult {
        case let .success(list): serverVaults = Loadable(data: list)
        case let .failure(error): serverVaults = Loadable(data: serverVaults.data, error: APIError.from(error))
        }
        switch itemResult {
        case let .success(list): serverItems = Loadable(data: list)
        case let .failure(error): serverItems = Loadable(data: serverItems.data, error: APIError.from(error))
        }
    }

    /// The item's secret fields: from the copy when it holds the item (the
    /// reveal is queued for the vault's trail), else from the server, which
    /// audits it.
    func reveal(vaultID: String, itemID: String) async throws -> PassFields {
        if let copy = offline.readable, let fields = CopyRules.fields(copy, vaultID: vaultID, itemID: itemID) {
            offline.recordEvent(vaultID: vaultID, itemID: itemID, action: .revealed)
            return fields
        }
        do {
            switch try await client().revealItem(path: .init(vaultId: vaultID, itemId: itemID)) {
            case let .ok(ok):
                let revealed = try ok.body.json.data.value2
                return Self.fields(revealed.fields, customFields: revealed.customFields, passkeys: revealed.passkeys)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// A secret copied from the copy goes into the vault's trail at the next sync.
    func recordCopy(vaultID: String, itemID: String) {
        if offline.readable != nil { offline.recordEvent(vaultID: vaultID, itemID: itemID, action: .copied) }
    }

    func totp(vaultID: String, itemID: String) async throws -> PassTotp {
        do {
            switch try await client().generateTotp(path: .init(vaultId: vaultID, itemId: itemID)) {
            case let .ok(ok):
                let code = try ok.body.json.data
                return PassTotp(code: code.code, expiresAt: code.expiresAt, period: code.period)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// Add an item, then reload the lists.
    func create(vaultID: String, input: PassItemInput) async throws {
        do {
            switch try await client().createItem(path: .init(vaultId: vaultID), body: .json(Self.requestBody(input))) {
            case .created:
                await refresh()
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// Replace an item (every field of its type), then reload the lists.
    func update(vaultID: String, itemID: String, input: PassItemInput) async throws {
        do {
            switch try await client().updateItem(path: .init(vaultId: vaultID, itemId: itemID), body: .json(Self.requestBody(input))) {
            case .ok:
                await refresh()
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func delete(vaultID: String, itemID: String) async throws {
        do {
            switch try await client().deleteItem(path: .init(vaultId: vaultID, itemId: itemID)) {
            case .noContent:
                await refresh()
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// Weak, reused and old passwords; worked out on the server without sending a password.
    func health() async throws -> PassHealthReport {
        do {
            switch try await client().passwordHealth() {
            case let .ok(ok):
                let report = try ok.body.json.data
                return PassHealthReport(
                    checked: report.checked,
                    healthy: report.healthy,
                    weak: report.weak,
                    reused: report.reused,
                    old: report.old,
                    entries: report.items.map { entry in
                        PassHealthEntry(
                            item: Self.item(entry.value1),
                            issues: entry.value2.issues.compactMap { PassHealthEntry.Issue(rawValue: $0.rawValue) },
                            reuseCount: entry.value2.reuseCount
                        )
                    }
                )
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// The workspace's own templates, by name. The built-in ones ship with
    /// the app (`PassTemplates`) and aren't listed.
    func workspaceTemplates() async throws -> [PassTemplate] {
        do {
            switch try await client().listTemplates() {
            case let .ok(ok):
                return try ok.body.json.data
                    .map(Self.template)
                    .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func clear() {
        workspace = nil
        serverVaults = Loadable()
        serverItems = Loadable()
    }

    /// The generated request body. Unset fields stay out of the JSON: a nil
    /// `templateId` is left out, which a create reads as "none" and an edit
    /// as "keep". The custom fields always go, the whole list: the form edits
    /// them, and `[]` removes them (a PUT without them would keep the stored ones).
    nonisolated static func requestBody(_ input: PassItemInput) -> Components.Schemas.ItemInput {
        let fields = input.fields
        return Components.Schemas.ItemInput(
            _type: {
                switch input.kind {
                case .login: return .login
                case .note: return .note
                case .card: return .card
                }
            }(),
            title: input.title,
            url: input.url,
            fields: Components.Schemas.ItemFields(
                username: fields.username,
                password: fields.password,
                totp: fields.totp,
                notes: fields.notes,
                apps: fields.apps.isEmpty ? nil : fields.apps,
                content: fields.content,
                cardholder: fields.cardholder,
                number: fields.number,
                expiry: fields.expiry,
                cvc: fields.cvc
            ),
            templateId: input.templateId,
            customFields: fields.customFields.map { field in
                Components.Schemas.CustomFieldInput(id: field.id, label: field.label, kind: field.kind, value: field.value)
            }
        )
    }

    /// swift-openapi-generator escapes `type` as `_type`.
    nonisolated static func item(_ item: Components.Schemas.Item) -> PassItem {
        PassItem(
            id: item.id,
            vaultID: item.vaultId,
            kind: {
                switch item._type {
                case .login: return .login
                case .note: return .note
                case .card: return .card
                }
            }(),
            title: item.title,
            subtitle: item.subtitle,
            url: item.url,
            host: item.host,
            hasTotp: item.hasTotp,
            updatedAt: item.updatedAt,
            version: item.version,
            templateId: item.templateId,
            // A server older than passkeys leaves it out.
            hasPasskey: item.hasPasskey ?? false
        )
    }

    /// A workspace template. Field kinds come through as they are.
    nonisolated static func template(_ template: Components.Schemas.Template) -> PassTemplate {
        PassTemplate(
            id: template.id,
            name: template.name,
            kind: {
                switch template._type {
                case .login: return .login
                case .note: return .note
                case .card: return .card
                }
            }(),
            fields: template.fields.map { PassTemplate.Field(id: $0.id, label: $0.label, kind: $0.kind) },
            builtIn: false
        )
    }

    private func fetchVaults() async throws -> [PassVault] {
        switch try await client().listVaults() {
        case let .ok(ok):
            return try ok.body.json.data.map(Self.vault)
        case let .default(status, response):
            throw APIError(status: status, code: try? response.body.json.error.code)
        }
    }

    private func fetchItems() async throws -> [PassItem] {
        switch try await client().listItems() {
        case let .ok(ok):
            return try ok.body.json.data.map(Self.item)
        case let .default(status, response):
            throw APIError(status: status, code: try? response.body.json.error.code)
        }
    }

    nonisolated static func vault(_ vault: Components.Schemas.Vault) -> PassVault {
        PassVault(
            id: vault.id,
            kind: vault.kind == .personal ? .personal : .shared,
            name: vault.name,
            role: vault.role.map { role -> PassVault.Role in
                switch role {
                case .viewer: return .viewer
                case .editor: return .editor
                case .manager: return .manager
                }
            },
            itemCount: vault.itemCount,
            memberCount: vault.memberCount,
            description: vault.description
        )
    }

    /// A revealed or copied item's fields. Custom fields and passkeys missing
    /// from the answer (an older server) are none; a kind this build doesn't
    /// know is kept.
    nonisolated static func fields(
        _ fields: Components.Schemas.ItemFields,
        customFields: [Components.Schemas.CustomField]? = nil,
        passkeys: [Components.Schemas.Passkey]? = nil
    ) -> PassFields {
        PassFields(
            username: fields.username,
            password: fields.password,
            totp: fields.totp,
            notes: fields.notes,
            apps: fields.apps ?? [],
            content: fields.content,
            cardholder: fields.cardholder,
            number: fields.number,
            expiry: fields.expiry,
            cvc: fields.cvc,
            customFields: (customFields ?? []).map { field in
                PassCustomField(id: field.id, label: field.label, kind: field.kind, value: field.value)
            },
            passkeys: (passkeys ?? []).map(Self.passkey)
        )
    }

    nonisolated static func passkey(_ passkey: Components.Schemas.Passkey) -> PassPasskey {
        PassPasskey(
            id: passkey.id,
            rpId: passkey.rpId,
            userName: passkey.userName,
            userDisplayName: passkey.userDisplayName,
            createdAt: passkey.createdAt,
            lastUsedAt: passkey.lastUsedAt
        )
    }
}
