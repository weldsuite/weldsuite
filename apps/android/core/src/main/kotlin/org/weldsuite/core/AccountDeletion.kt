package org.weldsuite.core

import org.weldsuite.api.core.models.AccountDeletionStatus as ApiDeletionStatus
import org.weldsuite.core.api.ApiException

/**
 * What deleting the signed-in person's account would delete, and what blocks
 * it (`GET /api/account/deletion-status`).
 */
data class AccountDeletionStatus(
    val canDelete: Boolean,
    val blockers: List<Blocker>,
    val workspacesToDelete: List<Workspace>,
) {
    /** A workspace deleted with the account: the person is its only member. */
    data class Workspace(val id: String, val name: String)

    /**
     * A workspace the person is the only admin of while it has other members:
     * someone else has to be made an admin, or the members removed.
     */
    data class Blocker(val id: String, val name: String, val otherMemberCount: Int)

    companion object {
        fun from(status: ApiDeletionStatus) = AccountDeletionStatus(
            canDelete = status.canDelete,
            blockers = status.blockers.map { Blocker(it.workspaceId, it.name, it.otherMemberCount) },
            workspacesToDelete = status.workspacesToDelete.map { Workspace(it.workspaceId, it.name) },
        )
    }
}

/** How reading the deletion status went. */
sealed interface AccountDeletionCheck {
    data class Loaded(val status: AccountDeletionStatus) : AccountDeletionCheck

    /** The server has no account deletion (an install without the route). */
    data object Unavailable : AccountDeletionCheck

    data class Failed(val error: Throwable) : AccountDeletionCheck
}

/** How deleting the account went. */
sealed interface AccountDeletionOutcome {
    /** The account is gone and the app has signed out. */
    data object Deleted : AccountDeletionOutcome

    /** Something blocks it after all (the status changed since it was read), read again. */
    data class Blocked(val status: AccountDeletionStatus) : AccountDeletionOutcome

    data object Unavailable : AccountDeletionOutcome

    data class Failed(val error: Throwable) : AccountDeletionOutcome
}

/** What the person types to confirm: the server's `DELETE_ACCOUNT_CONFIRMATION`. */
const val ACCOUNT_DELETION_CONFIRMATION = "DELETE"

/**
 * Whether the delete button works: nothing blocks the deletion and the
 * person typed the confirmation (spaces a keyboard adds around it don't count).
 */
fun canConfirmAccountDeletion(status: AccountDeletionStatus?, typed: String): Boolean =
    status != null && status.canDelete && typed.trim() == ACCOUNT_DELETION_CONFIRMATION

/** A failed call to `/api/account`: a 404 means the server has no account deletion. */
fun accountDeletionCheck(failure: Throwable): AccountDeletionCheck =
    if ((failure as? ApiException)?.status == 404) AccountDeletionCheck.Unavailable else AccountDeletionCheck.Failed(failure)
