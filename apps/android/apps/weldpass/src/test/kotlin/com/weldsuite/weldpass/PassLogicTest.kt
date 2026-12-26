package com.weldsuite.weldpass

import com.weldsuite.weldpass.generated.PassBrands
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.api.weldpass.models.CustomField
import org.weldsuite.api.weldpass.models.HealthEntry
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.api.weldpass.models.Vault

class PassLogicTest {
    private val locale = Locale.ENGLISH

    private fun vault(id: String, kind: Vault.Kind, name: String, role: Vault.Role? = Vault.Role.MANAGER) = Vault(
        id = id, kind = kind, ownerId = null, name = name, description = null, createdBy = null,
        createdAt = "2026-01-01T00:00:00Z", updatedAt = "2026-01-01T00:00:00Z", role = role,
    )

    private fun item(id: String, title: String, type: Item.Type = Item.Type.LOGIN, subtitle: String? = null, host: String? = null, vaultId: String = "v1") = Item(
        id = id, vaultId = vaultId, type = type, title = title, subtitle = subtitle, url = host?.let { "https://$it" },
        host = host, hasTotp = false, passwordChangedAt = null, version = 1, createdBy = null, updatedBy = null,
        createdAt = "2026-01-01T00:00:00Z", updatedAt = "2026-01-01T00:00:00Z",
    )

    @Test
    fun `the personal vault comes first, then shared ones by name`() {
        val sorted = PassLogic.sortVaults(
            listOf(vault("b", Vault.Kind.SHARED, "beta"), vault("p", Vault.Kind.PERSONAL, "Personal"), vault("a", Vault.Kind.SHARED, "Alpha")),
            locale,
        )
        assertEquals(listOf("p", "a", "b"), sorted.map { it.id })
    }

    @Test
    fun `every word has to match a title, username or site`() {
        val items = listOf(
            item("1", "GitHub", subtitle = "gert", host = "github.com"),
            item("2", "GitLab", subtitle = "ops", host = "gitlab.com"),
            item("3", "Visa", type = Item.Type.CARD, subtitle = "•••• 4242"),
        )
        assertEquals(listOf("1"), PassLogic.filterItems(items, "git gert", locale = locale).map { it.id })
        assertEquals(listOf("1", "2"), PassLogic.filterItems(items, "  GIT ", locale = locale).map { it.id })
        assertEquals(listOf("3"), PassLogic.filterItems(items, "", type = Item.Type.CARD, locale = locale).map { it.id })
        assertEquals(listOf("1", "2", "3"), PassLogic.filterItems(items, "", locale = locale).map { it.id })
    }

    @Test
    fun `items of one vault only`() {
        val items = listOf(item("1", "A", vaultId = "v1"), item("2", "B", vaultId = "v2"))
        assertEquals(listOf("2"), PassLogic.filterItems(items, "", vaultId = "v2", locale = locale).map { it.id })
    }

    @Test
    fun `items are grouped by vault, personal first, without empty groups`() {
        val vaults = listOf(
            vault("b", Vault.Kind.SHARED, "beta"),
            vault("p", Vault.Kind.PERSONAL, "Personal"),
            vault("a", Vault.Kind.SHARED, "Alpha"),
        )
        val items = listOf(item("1", "x", vaultId = "b"), item("2", "y", vaultId = "p"), item("3", "z", vaultId = "b"))
        val groups = PassLogic.groupByVault(items, vaults, locale)
        assertEquals(listOf("p", "b"), groups.map { it.first?.id })
        assertEquals(listOf("1", "3"), groups[1].second.map { it.id })
    }

    @Test
    fun `items of a vault the list doesn't know come last, without a vault`() {
        val groups = PassLogic.groupByVault(
            listOf(item("1", "x", vaultId = "gone"), item("2", "y", vaultId = "p")),
            listOf(vault("p", Vault.Kind.PERSONAL, "Personal")),
            locale,
        )
        assertEquals(listOf("p", null), groups.map { it.first?.id })
        assertEquals(listOf("1"), groups[1].second.map { it.id })
    }

    @Test
    fun `a login is listed under its worst issue only, worst issues first`() {
        fun entry(id: String, vararg issues: HealthEntry.Issues) = HealthEntry(
            id = id, vaultId = "v", type = HealthEntry.Type.LOGIN, title = id, subtitle = null, url = null, host = null,
            hasTotp = false, passwordChangedAt = null, version = 1, createdBy = null, updatedBy = null,
            createdAt = "2026-01-01T00:00:00Z", updatedAt = "2026-01-01T00:00:00Z", issues = issues.toList(), reuseCount = 1,
        )
        val groups = PassLogic.groupByWorstIssue(
            listOf(
                entry("old", HealthEntry.Issues.OLD),
                entry("reused-and-old", HealthEntry.Issues.OLD, HealthEntry.Issues.REUSED),
                entry("weak", HealthEntry.Issues.WEAK, HealthEntry.Issues.REUSED),
            ),
        )
        assertEquals(listOf(HealthEntry.Issues.WEAK, HealthEntry.Issues.REUSED, HealthEntry.Issues.OLD), groups.map { it.first })
        assertEquals(listOf("weak"), groups[0].second.map { it.id })
        assertEquals(listOf("reused-and-old"), groups[1].second.map { it.id })
        assertEquals(listOf("old"), groups[2].second.map { it.id })
    }

    @Test
    fun `editors and managers may change a vault, viewers and non-members not`() {
        assertTrue(PassLogic.canEditVault(vault("v", Vault.Kind.SHARED, "x", Vault.Role.EDITOR)))
        assertTrue(PassLogic.canEditVault(vault("v", Vault.Kind.SHARED, "x", Vault.Role.MANAGER)))
        assertFalse(PassLogic.canEditVault(vault("v", Vault.Kind.SHARED, "x", Vault.Role.VIEWER)))
        assertFalse(PassLogic.canEditVault(vault("v", Vault.Kind.SHARED, "x", null)))
        assertTrue(PassLogic.isNonMemberView(vault("v", Vault.Kind.SHARED, "x", null)))
        assertFalse(PassLogic.isNonMemberView(null))
    }

    @Test
    fun `a new item goes in the chosen vault, else the personal one, else none`() {
        val personal = vault("p", Vault.Kind.PERSONAL, "Personal")
        val shared = vault("s", Vault.Kind.SHARED, "Team", Vault.Role.EDITOR)
        val viewer = vault("v", Vault.Kind.SHARED, "Read", Vault.Role.VIEWER)
        assertEquals("s", PassLogic.defaultCreateVaultId(listOf(shared, personal), "s"))
        assertEquals("p", PassLogic.defaultCreateVaultId(listOf(shared, personal), "v"))
        assertNull(PassLogic.defaultCreateVaultId(listOf(viewer), null))
    }

    @Test
    fun `two-factor codes are split in the middle`() {
        assertEquals("123 456", PassLogic.formatTotpCode("123456"))
        assertEquals("1234 567", PassLogic.formatTotpCode("1234567"))
        assertEquals("123", PassLogic.formatTotpCode("123"))
    }

    @Test
    fun `seconds left round up and never go negative`() {
        val now = Instant.parse("2026-11-26T10:00:00Z").toEpochMilli()
        assertEquals(30, PassLogic.secondsUntil("2026-11-26T10:00:30Z", now))
        assertEquals(1, PassLogic.secondsUntil("2026-11-26T10:00:00.200Z", now))
        assertEquals(0, PassLogic.secondsUntil("2026-11-26T09:59:00Z", now))
        assertEquals(0, PassLogic.secondsUntil("soon", now))
    }

    @Test
    fun `only http and https links are opened`() {
        assertEquals("https://example.com/login", PassLogic.safeHref("example.com/login"))
        assertEquals("http://example.com", PassLogic.safeHref(" http://example.com "))
        assertNull(PassLogic.safeHref("javascript:alert(1)"))
        assertNull(PassLogic.safeHref("ftp://example.com"))
        assertNull(PassLogic.safeHref(""))
        assertNull(PassLogic.safeHref(null))
    }

    @Test
    fun `custom fields link to http pages, email addresses and phone numbers only`() {
        assertEquals("https://admin.example.com", PassLogic.customFieldHref("url", " admin.example.com "))
        assertNull(PassLogic.customFieldHref("url", "javascript:alert(1)"))
        assertEquals("mailto:it@example.com", PassLogic.customFieldHref("email", "it@example.com"))
        assertNull(PassLogic.customFieldHref("email", "not an address"))
        assertEquals("tel:+31201234567", PassLogic.customFieldHref("phone", "+31 20-123 4567"))
        assertEquals("tel:0201234567", PassLogic.customFieldHref("phone", "020 123 45 67"))
        assertNull(PassLogic.customFieldHref("phone", "+1 2"))
        // Other kinds, and empty values, are never links.
        assertNull(PassLogic.customFieldHref("text", "https://example.com"))
        assertNull(PassLogic.customFieldHref("url", "  "))
    }

    @Test
    fun `a date field shows as a medium date, or as typed when it isn't one`() {
        assertEquals("Dec 2, 2026", PassLogic.formatFieldDate("2026-12-02", Locale.US))
        assertEquals("next week", PassLogic.formatFieldDate("next week", Locale.US))
        assertEquals("2026-02-30", PassLogic.formatFieldDate("2026-02-30", Locale.US))
    }

    @Test
    fun `a login the list says has a passkey says so until its passkeys are known`() {
        val login = item("1", "Site").copy(hasPasskey = true)
        assertTrue(PassLogic.showsPasskeysHint(login, known = false))
        assertFalse(PassLogic.showsPasskeysHint(login, known = true))
        assertFalse(PassLogic.showsPasskeysHint(item("2", "No passkey"), known = false))
        // A server older than passkeys leaves the flag out.
        assertFalse(PassLogic.showsPasskeysHint(item("3", "Older").copy(hasPasskey = null), known = false))
        assertFalse(PassLogic.showsPasskeysHint(item("4", "Note", type = Item.Type.NOTE).copy(hasPasskey = true), known = false))
    }

    @Test
    fun `a passkey's date shows as a medium date, or as sent when it isn't one`() {
        val utc = ZoneId.of("UTC")
        assertEquals("Dec 10, 2026", PassLogic.formatPasskeyDate("2026-12-10T09:30:00.000Z", Locale.US, utc))
        assertEquals("Dec 10, 2026", PassLogic.formatPasskeyDate("2026-12-10T09:30:00Z", Locale.US, utc))
        assertEquals("yesterday", PassLogic.formatPasskeyDate("yesterday", Locale.US, utc))
    }

    @Test
    fun `the item screen masks hidden values until revealed and shows unknown kinds as text`() {
        val fields = listOf(
            CustomField(id = "a", label = "Host", kind = "text", value = "db"),
            CustomField(id = "b", label = "Key", kind = "hidden", value = "s3cr3t"),
            CustomField(id = "c", label = "PIN", kind = "hidden", value = ""),
            CustomField(id = "d", label = "Code", kind = "barcode", value = "123"),
        )
        val hidden = PassLogic.customFieldRows(fields, revealed = false)
        assertEquals(CustomFieldRow("b", "Key", "hidden", "", masked = true), hidden[1])
        assertFalse(hidden[1].empty)
        // An empty hidden value has nothing to mask: a dash.
        assertTrue(hidden[2].empty)
        assertEquals("text", hidden[3].kind)
        assertEquals("s3cr3t", PassLogic.customFieldRows(fields, revealed = true)[1].value)
        assertTrue(PassLogic.customFieldRows(fields, revealed = true).none { it.masked })
    }

    @Test
    fun aLogoIsMatchedOnTheSitesOwnDomain() {
        assertEquals(R.drawable.brand_google, PassBrands.ofHost("google.com"))
        assertEquals(R.drawable.brand_google, PassBrands.ofHost("accounts.Google.com"))
        // A look-alike never gets the real one's logo.
        assertNull(PassBrands.ofHost("google.com.example"))
        assertNull(PassBrands.ofHost("mygoogle.com"))
        assertNull(PassBrands.ofHost(""))
        assertNull(PassBrands.ofHost(null))
    }

    @Test
    fun aLetterHasTheCompanysColourOnItsOwnDomain() {
        assertEquals(0xFFFF6200, PassBrands.colorOfHost("mijn.ING.nl"))
        assertEquals(0xFF0000A4, PassBrands.colorOfHost("bol.com"))
        assertNull(PassBrands.ofHost("bol.com"))
        // A look-alike never gets the real one's colour ("symbol.com" ends in "bol.com").
        assertNull(PassBrands.colorOfHost("symbol.com"))
        assertNull(PassBrands.colorOfHost("ing.nl.example"))
        assertNull(PassBrands.colorOfHost(null))
    }

    @Test
    fun aCardsLogoIsTheCompanyInItsTitle() {
        assertEquals(R.drawable.brand_mastercard, PassBrands.ofCard("Mastercard zakelijk"))
        assertNull(PassBrands.ofCard("Bankpas"))
    }

    @Test
    fun `a website reads without its scheme on the item's page`() {
        assertEquals("bol.com", PassLogic.shortUrl("https://www.bol.com/"))
        assertEquals("example.com/login", PassLogic.shortUrl("HTTP://example.com/login"))
        assertEquals("192.168.1.1", PassLogic.shortUrl("192.168.1.1"))
        assertEquals("", PassLogic.shortUrl(""))
    }
}
