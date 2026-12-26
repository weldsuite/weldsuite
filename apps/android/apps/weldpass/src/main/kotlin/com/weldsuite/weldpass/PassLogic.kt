package com.weldsuite.weldpass

import org.weldsuite.api.weldpass.models.CustomField
import org.weldsuite.api.weldpass.models.HealthEntry
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.api.weldpass.models.Vault
import java.net.URI
import java.text.Collator
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/**
 * WeldPass's list rules, the same as the platform's and the React Native
 * app's (`@weldsuite/app-api-client/schemas/weldpass-items`).
 */
object PassLogic {
    /** Personal vault first, then shared vaults by name. */
    fun sortVaults(vaults: List<Vault>, locale: Locale = Locale.getDefault()): List<Vault> {
        val collator = collator(locale)
        return vaults.sortedWith { a, b ->
            when {
                a.kind != b.kind -> if (a.kind == Vault.Kind.PERSONAL) -1 else 1
                else -> collator.compare(a.name, b.name)
            }
        }
    }

    /**
     * The visible items, sorted by title. Every word of [query] has to match
     * somewhere in the title, username, site or URL: never a secret.
     */
    fun filterItems(
        items: List<Item>,
        query: String,
        type: Item.Type? = null,
        vaultId: String? = null,
        locale: Locale = Locale.getDefault(),
    ): List<Item> {
        val words = query.lowercase(locale).split(Regex("\\s+")).filter { it.isNotEmpty() }
        val collator = collator(locale)
        return items
            .filter { item ->
                if (vaultId != null && item.vaultId != vaultId) return@filter false
                if (type != null && item.type != type) return@filter false
                if (words.isEmpty()) return@filter true
                val haystack = listOfNotNull(item.title, item.subtitle, item.url, item.host)
                    .joinToString(" ")
                    .lowercase(locale)
                words.all { haystack.contains(it) }
            }
            .sortedWith { a, b -> collator.compare(a.title, b.title) }
    }

    /**
     * [items] in one group per vault, as the platform's Passwords page groups
     * them: the personal vault first, then shared vaults by name, and no group
     * for a vault with nothing to show. Items of a vault missing from [vaults]
     * come last, in a group without a vault.
     */
    fun groupByVault(items: List<Item>, vaults: List<Vault>, locale: Locale = Locale.getDefault()): List<Pair<Vault?, List<Item>>> {
        val byVault = items.groupBy { it.vaultId }
        val known = sortVaults(vaults, locale)
        val groups: List<Pair<Vault?, List<Item>>> = known.mapNotNull { vault -> byVault[vault.id]?.let { vault to it } }
        val knownIds = known.mapTo(HashSet()) { it.id }
        val orphans = items.filter { it.vaultId !in knownIds }
        return if (orphans.isEmpty()) groups else groups + (null to orphans)
    }

    /** Password issues, worst first, as the platform's health page orders them. */
    val issueOrder = listOf(HealthEntry.Issues.WEAK, HealthEntry.Issues.REUSED, HealthEntry.Issues.OLD)

    /**
     * The health report's logins in one group per issue, worst first, each
     * login under its worst issue only; no group for an issue nobody has.
     */
    fun groupByWorstIssue(entries: List<HealthEntry>): List<Pair<HealthEntry.Issues, List<HealthEntry>>> {
        val byWorst = entries.groupBy { entry -> issueOrder.firstOrNull { it in entry.issues } }
        return issueOrder.mapNotNull { issue -> byWorst[issue]?.let { issue to it } }
    }

    /** Editor and manager can add, change, move and delete items. */
    fun canEditVault(vault: Vault?): Boolean = vault?.role == Vault.Role.EDITOR || vault?.role == Vault.Role.MANAGER

    /** An admin looking at a shared vault they are not in: no items, only settings. */
    fun isNonMemberView(vault: Vault?): Boolean = vault != null && vault.role == null

    /**
     * Where a new item goes by default: the vault being looked at if the
     * caller may write to it, else their personal vault, else the first vault
     * they can write to.
     */
    fun defaultCreateVaultId(vaults: List<Vault>, selectedVaultId: String?): String? {
        val writable = vaults.filter(::canEditVault)
        writable.firstOrNull { it.id == selectedVaultId }?.let { return it.id }
        return (writable.firstOrNull { it.kind == Vault.Kind.PERSONAL } ?: writable.firstOrNull())?.id
    }

    /** "123456" → "123 456"; other lengths split in the middle. */
    fun formatTotpCode(code: String): String {
        if (code.length < 4) return code
        val half = (code.length + 1) / 2
        return "${code.substring(0, half)} ${code.substring(half)}"
    }

    /** Whole seconds until [expiresAt], never negative. 0 when it doesn't parse. */
    fun secondsUntil(expiresAt: String, nowMillis: Long = System.currentTimeMillis()): Int {
        val expires = runCatching { Instant.parse(expiresAt).toEpochMilli() }.getOrNull() ?: return 0
        val left = expires - nowMillis
        return if (left <= 0) 0 else ((left + 999) / 1000).toInt()
    }

    /** A website as the item's page shows it: without "https://", "www." and the slash at its end. */
    fun shortUrl(url: String): String =
        url.trim().replace(Regex("^https?://(www\\.)?", RegexOption.IGNORE_CASE), "").removeSuffix("/")

    /**
     * A link target for an item's URL. A stored URL may lack a scheme
     * ("example.com/login"); anything not http(s) is refused, so a saved
     * `javascript:` URL never becomes a link.
     */
    fun safeHref(url: String?): String? {
        val trimmed = url?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        val candidate = if (Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) {
            trimmed
        } else {
            "https://$trimmed"
        }
        return try {
            val uri = URI(candidate)
            val scheme = uri.scheme?.lowercase()
            if ((scheme == "http" || scheme == "https") && !uri.host.isNullOrEmpty()) uri.toString() else null
        } catch (_: Exception) {
            null
        }
    }

    /**
     * A custom field's value as a link target: an http(s) URL for a link
     * field (as [safeHref]), a `mailto:` for an email address and a `tel:`
     * for a phone number (its digits and a leading +, three digits at
     * least). Null for every other kind and for anything that isn't one.
     */
    fun customFieldHref(kind: String, value: String): String? {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return null
        return when (kind) {
            CustomFieldKinds.URL -> safeHref(trimmed)
            CustomFieldKinds.EMAIL -> if (emailAddress.matches(trimmed)) "mailto:$trimmed" else null
            CustomFieldKinds.PHONE -> {
                val digits = trimmed.filter { it in '0'..'9' }
                if (digits.length < 3) null else "tel:${if (trimmed.startsWith("+")) "+" else ""}$digits"
            }
            else -> null
        }
    }

    private val emailAddress = Regex("^[^\\s@]+@[^\\s@]+$")

    /** A date field's value (YYYY-MM-DD) as a medium date in [locale]; the text as it is when it isn't one. */
    fun formatFieldDate(value: String, locale: Locale = Locale.getDefault()): String {
        if (!PassForms.isFieldDate(value)) return value
        return runCatching {
            DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale).format(LocalDate.parse(value))
        }.getOrDefault(value)
    }

    /**
     * The item screen's custom-field rows. While the secrets are hidden a
     * hidden field's value is left out and [CustomFieldRow.masked] says it
     * has one, so the screen can keep the rows without keeping a secret.
     */
    fun customFieldRows(fields: List<CustomField>, revealed: Boolean): List<CustomFieldRow> = fields.map { field ->
        val masked = !revealed && CustomFieldKinds.shownAs(field.kind) == CustomFieldKinds.HIDDEN && field.value.isNotEmpty()
        CustomFieldRow(
            id = field.id,
            label = field.label,
            kind = CustomFieldKinds.shownAs(field.kind),
            value = if (masked) "" else field.value,
            masked = masked,
        )
    }

    /**
     * Whether the item screen says "reveal to see its passkey": a login the
     * list says has one, before its passkeys are known. They only come with
     * the reveal (or the offline copy).
     */
    fun showsPasskeysHint(item: Item, known: Boolean): Boolean =
        !known && item.type == Item.Type.LOGIN && item.hasPasskey == true

    /** When a passkey was made, as a medium date in [locale] and [zone]; the text as it is when it doesn't parse. */
    fun formatPasskeyDate(iso: String, locale: Locale = Locale.getDefault(), zone: ZoneId = ZoneId.systemDefault()): String =
        runCatching {
            DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale).withZone(zone).format(Instant.parse(iso))
        }.getOrDefault(iso)

    private fun collator(locale: Locale): Collator = Collator.getInstance(locale).apply { strength = Collator.PRIMARY }
}

/**
 * A custom field as the item screen shows it. [kind] is one this build
 * knows (an unknown one shows as text); [value] is empty for a hidden field
 * that is [masked].
 */
data class CustomFieldRow(
    val id: String,
    val label: String,
    val kind: String,
    val value: String,
    val masked: Boolean,
) {
    /** Nothing to show, copy or open: the row shows a dash. */
    val empty: Boolean get() = !masked && value.isEmpty()
}
