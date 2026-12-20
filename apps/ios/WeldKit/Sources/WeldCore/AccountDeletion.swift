import CoreAPI
import Foundation

/// What deleting the signed-in person's account would delete, and what
/// blocks it (`GET /api/account/deletion-status`).
public struct AccountDeletionStatus: Equatable, Sendable {
    /// A workspace deleted with the account: the person is its only member.
    public struct Workspace: Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String

        public init(id: String, name: String) {
            self.id = id
            self.name = name
        }
    }

    /// A workspace the person is the only admin of while it has other
    /// members: someone else has to be made an admin, or the members removed.
    public struct Blocker: Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let otherMemberCount: Int

        public init(id: String, name: String, otherMemberCount: Int) {
            self.id = id
            self.name = name
            self.otherMemberCount = otherMemberCount
        }
    }

    public let canDelete: Bool
    public let blockers: [Blocker]
    public let workspacesToDelete: [Workspace]

    public init(canDelete: Bool, blockers: [Blocker], workspacesToDelete: [Workspace]) {
        self.canDelete = canDelete
        self.blockers = blockers
        self.workspacesToDelete = workspacesToDelete
    }

    init(_ status: Components.Schemas.AccountDeletionStatus) {
        self.init(
            canDelete: status.canDelete,
            blockers: status.blockers.map { Blocker(id: $0.workspaceId, name: $0.name, otherMemberCount: $0.otherMemberCount) },
            workspacesToDelete: status.workspacesToDelete.map { Workspace(id: $0.workspaceId, name: $0.name) }
        )
    }
}

/// How reading the deletion status went.
public enum AccountDeletionCheck: Equatable, Sendable {
    case loaded(AccountDeletionStatus)
    /// The server has no account deletion (an install without the route).
    case unavailable
    case failed(APIError)
}

/// How deleting the account went.
public enum AccountDeletionOutcome: Equatable, Sendable {
    /// The account is gone and the app has signed out.
    case deleted
    /// Something blocks it after all (the status changed since it was read), read again.
    case blocked(AccountDeletionStatus)
    case unavailable
    case failed(APIError)
}

/// What the person types to confirm: the server's `DELETE_ACCOUNT_CONFIRMATION`.
public let accountDeletionConfirmation = "DELETE"

/// Whether the delete button works: nothing blocks the deletion and the
/// person typed the confirmation (spaces a keyboard adds around it don't count).
public func canConfirmAccountDeletion(_ status: AccountDeletionStatus?, typed: String) -> Bool {
    guard let status, status.canDelete else { return false }
    return typed.trimmingCharacters(in: .whitespacesAndNewlines) == accountDeletionConfirmation
}

/// A failed call to `/api/account`: a 404 means the server has no account deletion.
func accountDeletionCheck(failure error: APIError) -> AccountDeletionCheck {
    error.status == 404 ? .unavailable : .failed(error)
}

extension AppEnvironment {
    /// What deleting the account would delete, and what blocks it.
    public func accountDeletionStatus() async -> AccountDeletionCheck {
        guard let api else { return .failed(APIError(status: nil, code: nil)) }
        let client = Client(serverURL: api.serverURL, transport: api.transport, middlewares: api.middlewares)
        do {
            switch try await client.getAccountDeletionStatus() {
            case let .ok(ok):
                return .loaded(AccountDeletionStatus(try ok.body.json.data))
            case let .default(status, response):
                return accountDeletionCheck(failure: APIError(status: status, code: try? response.body.json.error.code))
            }
        } catch {
            return .failed(APIError.from(error))
        }
    }

    /// Deletes the account for good (`POST /api/account/delete`), then signs
    /// out on this phone. This device's push tokens go first, while the
    /// account still has its workspaces; they come back if the deletion fails.
    public func deleteAccount() async -> AccountDeletionOutcome {
        guard let api else { return .failed(APIError(status: nil, code: nil)) }
        let client = Client(serverURL: api.serverURL, transport: api.transport, middlewares: api.middlewares)
        await push?.unregisterEverywhere()
        let outcome: AccountDeletionOutcome
        do {
            switch try await client.deleteAccount(body: .json(.init(confirmation: accountDeletionConfirmation))) {
            case .ok:
                await signOut()
                return .deleted
            case let .default(status, response):
                let error = APIError(status: status, code: try? response.body.json.error.code)
                if status == 409, case let .loaded(fresh) = await accountDeletionStatus(), !fresh.canDelete {
                    outcome = .blocked(fresh)
                } else if case .unavailable = accountDeletionCheck(failure: error) {
                    outcome = .unavailable
                } else {
                    outcome = .failed(error)
                }
            }
        } catch {
            outcome = .failed(APIError.from(error))
        }
        if let workspace = session?.activeWorkspaceID { await didEnterWorkspace(workspace) }
        return outcome
    }
}
