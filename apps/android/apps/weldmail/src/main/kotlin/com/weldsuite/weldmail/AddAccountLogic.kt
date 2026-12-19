package com.weldsuite.weldmail

/** The new-mailbox form's rules. */
object AddAccountLogic {
    /** What the availability check said. */
    sealed interface Check {
        data object Available : Check

        /** `reserved`, `taken`, or null when the check failed. */
        data class Unavailable(val reason: String?) : Check
    }

    fun check(availability: Availability): Check =
        if (availability.available) Check.Available else Check.Unavailable(availability.reason ?: "taken")

    /** What an address may hold: lower-case letters, digits, dots, dashes and underscores. */
    fun cleanAddress(input: String): String = input.lowercase().filter { it in 'a'..'z' || it in '0'..'9' || it == '.' || it == '_' || it == '-' }

    /** One of the workspace's own mail domains, as `/api/mail-domains` lists it. */
    data class MailDomain(val name: String, val active: Boolean, val verified: Boolean)

    /** WeldMail's shared domains: the server refuses a mailbox on one of them or a subdomain. */
    private val weldMailApexes = listOf("weldmail.com", "weldmail.org", "weldmail.eu")

    /**
     * The domains a new mailbox can go on, as the platform offers them: the
     * mail domains that are on and verified, then the workspace's active
     * WeldHost domains, which the server sets up for mail when the mailbox is
     * created (a WeldHost domain whose mail domain is still pending or off
     * is offered too). WeldMail's shared domains are left out.
     */
    fun mailboxDomains(mail: List<MailDomain>, weldHost: List<String>): List<String> =
        (mail.filter { it.active && it.verified }.map { it.name } + weldHost)
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() && !isWeldMailDomain(it) }
            .distinct()

    fun isWeldMailDomain(domain: String): Boolean {
        val name = domain.lowercase()
        return weldMailApexes.any { name == it || name.endsWith(".$it") }
    }
}
