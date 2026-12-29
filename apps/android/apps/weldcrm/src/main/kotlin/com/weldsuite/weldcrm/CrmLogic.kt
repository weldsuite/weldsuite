package com.weldsuite.weldcrm

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import org.weldsuite.core.WeldDate
import java.net.URLDecoder
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Locale
import org.weldsuite.core.WorkspaceClock

/** A form's problem with one field, as the Expo app's `validation.ts` names them. */
enum class FieldError { REQUIRED, INVALID_EMAIL, INVALID_DATE, INVALID_NUMBER, INVALID_URL, INVALID_EMPLOYEES }

/** Where a task falls in the task list. */
enum class TaskSection { OVERDUE, TODAY, TOMORROW, THIS_WEEK, LATER, NO_DATE, COMPLETED }

/** Where a note falls in the notes list. */
enum class NoteSection { PINNED, TODAY, YESTERDAY, EARLIER }

/** How long ago something happened, as the Expo app's `formatRelativeTime` words it. */
sealed interface Ago {
    data object Unknown : Ago
    data object Today : Ago
    data object Yesterday : Ago
    data class Days(val count: Int) : Ago
    data object Week : Ago
    data class Weeks(val count: Int) : Ago
    data object Month : Ago
    data class Months(val count: Int) : Ago

    /** A year or more: the date itself. */
    data class On(val day: LocalDate) : Ago
}

/** WeldCRM's rules, without Android: ported from the Expo app's `lib/`. */
object CrmLogic {
    const val PAGE_SIZE = 25
    const val SEARCH_DEBOUNCE_MS = 300L

    // --- Names -----------------------------------------------------------

    /** displayName, fullName, first + last, name, email, else [fallback]. */
    fun resolveName(
        displayName: String? = null,
        fullName: String? = null,
        firstName: String? = null,
        lastName: String? = null,
        name: String? = null,
        email: String? = null,
        fallback: String = "",
    ): String {
        val joined = listOfNotNull(firstName, lastName).filter { it.isNotEmpty() }.joinToString(" ").trim()
        return displayName.text() ?: fullName.text() ?: joined.takeIf { it.isNotEmpty() } ?: name.text() ?: email.text() ?: fallback
    }

    // --- Tasks -----------------------------------------------------------

    val TASK_STATUSES = listOf("backlog", "todo", "in_progress", "review", "testing", "done", "cancelled")
    val TASK_PRIORITIES = listOf("low", "medium", "high")
    val REPEAT_FREQUENCIES = listOf("daily", "weekly", "biweekly", "monthly", "yearly")

    /** The priority's colour (`urgent` only shows when a task already has it). */
    fun priorityColor(priority: String?): Long = when (priority) {
        "low" -> 0xFF6B7280
        "medium" -> 0xFF3B82F6
        "high" -> 0xFFF97316
        "urgent" -> 0xFFEF4444
        else -> 0xFF6B7280
    }

    /** Older spellings mapped onto [TASK_STATUSES]; anything unknown is `todo`. */
    fun normalizeTaskStatus(status: String?): String = when (status) {
        "in-progress" -> "in_progress"
        "in_review" -> "review"
        "blocked" -> "backlog"
        "completed" -> "done"
        else -> if (status != null && status in TASK_STATUSES) status else "todo"
    }

    fun isCompleted(status: String): Boolean = status == "done" || status == "cancelled"

    /** The repeat to send for a chosen frequency: the task's own when unchanged (keeps a custom interval). */
    fun repeatInput(frequency: String?, original: TaskRepeat?): TaskRepeat? {
        if (frequency == null) return null
        if (original?.frequency == frequency) return original
        return TaskRepeat(frequency)
    }

    fun matchesTaskFilters(task: CrmTask, searchTerm: String, status: String?): Boolean {
        val term = searchTerm.trim().lowercase()
        val matchesSearch = term.isEmpty() ||
            task.title.lowercase().contains(term) ||
            (task.record?.name?.lowercase()?.contains(term) ?: false)
        return matchesSearch && (status == null || task.status == status)
    }

    fun sectionFor(task: CrmTask, today: LocalDate = WorkspaceClock.today(), zone: ZoneId = WorkspaceClock.zone): TaskSection {
        if (task.completed) return TaskSection.COMPLETED
        val due = dueDay(task.dueDate, zone) ?: return TaskSection.NO_DATE
        return when {
            due == today -> TaskSection.TODAY
            due.isBefore(today) -> TaskSection.OVERDUE
            due == today.plusDays(1) -> TaskSection.TOMORROW
            due.isAfter(today) && !due.isAfter(today.plusDays(7)) -> TaskSection.THIS_WEEK
            else -> TaskSection.LATER
        }
    }

    /** The task list's sections in order, the empty ones left out. */
    fun groupTasks(tasks: List<CrmTask>, today: LocalDate = WorkspaceClock.today(), zone: ZoneId = WorkspaceClock.zone): List<Pair<TaskSection, List<CrmTask>>> {
        val groups = tasks.groupBy { sectionFor(it, today, zone) }
        return TaskSection.entries.mapNotNull { section -> groups[section]?.takeIf { it.isNotEmpty() }?.let { section to it } }
    }

    /** Open tasks due today or earlier, the oldest first: Home's "Today". */
    fun dueToday(tasks: List<CrmTask>, today: LocalDate = WorkspaceClock.today(), zone: ZoneId = WorkspaceClock.zone): List<CrmTask> =
        tasks.filter { task ->
            val due = dueDay(task.dueDate, zone)
            !task.completed && due != null && !due.isAfter(today)
        }.sortedBy { WeldDate.parse(it.dueDate, zone) ?: Instant.EPOCH }

    // --- Dates -----------------------------------------------------------

    /** The day a task's due date falls on, in the workspace's time zone ([WorkspaceClock.day]). */
    fun dueDay(value: String?, zone: ZoneId = WorkspaceClock.zone): LocalDate? = WorkspaceClock.day(value, zone)

    /** A task's due date as the server takes it: noon on that day in the workspace, as a timestamp. */
    fun dueDateString(day: LocalDate, zone: ZoneId = WorkspaceClock.zone): String =
        WeldDate.timestampString(day.atTime(LocalTime.NOON).atZone(zone).toInstant())

    /** The day a deal closes, on the phone's calendar, as the web reads it on the browser's. */
    fun closeDay(value: String?): LocalDate? = dueDay(value, ZoneId.systemDefault())

    /** A deal's closing date as the server takes it: noon on that day on the phone's calendar. */
    fun closeDateString(day: LocalDate): String = dueDateString(day, ZoneId.systemDefault())

    fun dayFromToday(offset: Long, today: LocalDate = LocalDate.now()): LocalDate = today.plusDays(offset)

    /** `2026-11-27` typed by hand: a real day, nothing (empty), or [FieldError.INVALID_DATE]. */
    fun parseDayInput(input: String): Result<LocalDate?> {
        val trimmed = input.trim()
        if (trimmed.isEmpty()) return Result.success(null)
        if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(trimmed)) return Result.failure(IllegalArgumentException("invalidDate"))
        return runCatching { LocalDate.parse(trimmed) }.fold({ Result.success(it) }, { Result.failure(IllegalArgumentException("invalidDate")) })
    }

    fun ago(value: String?, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): Ago {
        val instant = WeldDate.parse(value, zone) ?: return Ago.Unknown
        val days = Math.floorDiv(ChronoUnit.MILLIS.between(instant, now), 86_400_000L).toInt()
        return when {
            days <= 0 -> Ago.Today
            days == 1 -> Ago.Yesterday
            days < 7 -> Ago.Days(days)
            days < 30 -> (days / 7).let { if (it == 1) Ago.Week else Ago.Weeks(it) }
            days < 365 -> (days / 30).let { if (it == 1) Ago.Month else Ago.Months(it) }
            else -> Ago.On(instant.atZone(zone).toLocalDate())
        }
    }

    // --- Money -----------------------------------------------------------

    const val DEFAULT_CURRENCY = "EUR"
    val DEAL_CURRENCIES = listOf(
        "EUR", "USD", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF",
        "CAD", "AUD", "NZD", "JPY", "CNY", "INR", "BRL", "MXN", "ZAR", "AED",
    )

    fun toNumber(value: String?): Double = value?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() } ?: 0.0

    /** A three-letter code in capitals, or null. */
    fun usableCurrency(currency: String?): String? =
        currency?.trim()?.takeIf { Regex("^[A-Za-z]{3}$").matches(it) }?.uppercase()

    fun resolveCurrency(currency: String?): String = usableCurrency(currency) ?: DEFAULT_CURRENCY

    data class CurrencyTotal(val total: Double, val included: Int, val excluded: Int)

    /** The sum of the deals in [currency]; deals in another currency are counted, not added. */
    fun sumInCurrency(deals: List<Deal>, currency: String): CurrencyTotal {
        val target = resolveCurrency(currency)
        var total = 0.0
        var included = 0
        var excluded = 0
        for (deal in deals) {
            val code = usableCurrency(deal.currency)
            if (code != null && code != target) {
                excluded += 1
                continue
            }
            total += toNumber(deal.value)
            included += 1
        }
        return CurrencyTotal(total, included, excluded)
    }

    // --- Validation ------------------------------------------------------

    fun isBlank(value: String?): Boolean = value.isNullOrBlank()

    fun isValidEmail(value: String): Boolean {
        val email = value.trim()
        if (email.any { it.isWhitespace() }) return false
        val parts = email.split('@')
        if (parts.size != 2) return false
        val (local, domain) = parts
        if (local.isEmpty()) return false
        val dot = if (domain.length > 1) domain.indexOf('.', 1) else -1
        return dot != -1 && domain.length - dot - 1 >= 2
    }

    fun checkRequired(value: String?): FieldError? = if (isBlank(value)) FieldError.REQUIRED else null

    fun checkOptionalEmail(value: String?): FieldError? =
        if (isBlank(value) || isValidEmail(value.orEmpty())) null else FieldError.INVALID_EMAIL

    fun checkWebsite(value: String?): FieldError? {
        if (isBlank(value)) return null
        val text = value.orEmpty().trim()
        if (text.any { it.isWhitespace() }) return FieldError.INVALID_URL
        val host = text.replace(Regex("^https?://", RegexOption.IGNORE_CASE), "").split('/', '?', '#')[0]
        val dot = host.indexOf('.')
        return if (dot > 0 && dot < host.length - 1) null else FieldError.INVALID_URL
    }

    fun checkEmployeeCount(value: String?): FieldError? {
        if (isBlank(value)) return null
        return if (Regex("^\\d+(-\\d+)?\\+?$").matches(value.orEmpty().trim())) null else FieldError.INVALID_EMPLOYEES
    }

    fun checkOptionalAmount(value: String?): FieldError? {
        if (isBlank(value)) return null
        val parsed = parseAmountInput(value)
        return if (parsed != null && parsed >= 0) null else FieldError.INVALID_NUMBER
    }

    /** `12,50` or `12.50` → 12.5; null for empty or not a number. */
    fun parseAmountInput(value: String?): Double? =
        value?.trim()?.takeIf { it.isNotEmpty() }?.replaceFirst(',', '.')?.toDoubleOrNull()?.takeIf { it.isFinite() }

    fun optionalText(value: String?): String? = value?.trim()?.takeIf { it.isNotEmpty() }

    fun validatePerson(firstName: String, lastName: String, email: String): Map<String, FieldError> = collect(
        "firstName" to if (isBlank(firstName) && isBlank(lastName)) FieldError.REQUIRED else null,
        "email" to checkOptionalEmail(email),
    )

    fun validateCompany(name: String, email: String): Map<String, FieldError> =
        collect("name" to checkRequired(name), "email" to checkOptionalEmail(email))

    fun validateCompanyDetails(name: String, email: String, website: String, employees: String): Map<String, FieldError> = collect(
        "name" to checkRequired(name),
        "email" to checkOptionalEmail(email),
        "website" to checkWebsite(website),
        "employeeCount" to checkEmployeeCount(employees),
    )

    fun validateDeal(name: String, value: String): Map<String, FieldError> =
        collect("name" to checkRequired(name), "value" to checkOptionalAmount(value))

    fun validateActivity(subject: String): Map<String, FieldError> = collect("subject" to checkRequired(subject))

    private fun collect(vararg checks: Pair<String, FieldError?>): Map<String, FieldError> =
        checks.mapNotNull { (key, error) -> error?.let { key to it } }.toMap()

    // --- Notes -----------------------------------------------------------

    const val DEFAULT_NOTE_SUBJECT = "Note"
    private const val MAX_SUBJECT_LENGTH = 255
    private val HEADING = Regex("<h[1-3][^>]*>([\\s\\S]*?)</h[1-3]>", RegexOption.IGNORE_CASE)
    private val LINE_BREAKING_TAG = Regex("</(?:p|div|h[1-6]|li|blockquote|pre)>|<br\\s*/?>", RegexOption.IGNORE_CASE)
    private val PLAIN_TAG_NAMES = setOf("p", "br", "h1", "h2", "h3", "div", "span")
    private val ENTITIES = mapOf("&nbsp;" to " ", "&lt;" to "<", "&gt;" to ">", "&quot;" to "\"", "&#39;" to "'", "&amp;" to "&")

    private fun tagsOf(html: String): List<String> {
        val tags = mutableListOf<String>()
        var start = html.indexOf('<')
        while (start != -1) {
            val end = html.indexOf('>', start)
            if (end == -1) break
            tags += html.substring(start + 1, end)
            start = html.indexOf('<', end)
        }
        return tags
    }

    private fun stripTags(html: String): String {
        val text = StringBuilder()
        var index = 0
        var start = html.indexOf('<')
        while (start != -1) {
            val end = html.indexOf('>', start)
            if (end == -1) break
            text.append(html, index, start)
            index = end + 1
            start = html.indexOf('<', index)
        }
        return text.append(html.substring(index)).toString()
    }

    private fun decode(text: String): String =
        Regex("&(?:nbsp|lt|gt|quot|#39|amp);").replace(text) { ENTITIES[it.value] ?: it.value }

    private fun escape(text: String): String = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    /** A note's HTML as plain text: block ends become new lines. */
    fun htmlToText(html: String?): String {
        if (html.isNullOrEmpty()) return ""
        return decode(stripTags(html.replace(LINE_BREAKING_TAG, "\n")))
            .split('\n')
            .joinToString("\n") { it.trimEnd() }
            .trim()
    }

    /** Only paragraphs, breaks, headings, divs and spans: the editor can change it without losing formatting. */
    fun isPlainNoteHtml(html: String?): Boolean {
        if (html.isNullOrEmpty()) return true
        return tagsOf(html).all { tag ->
            val name = tag.removePrefix("/").split(Regex("[\\s/]"))[0].lowercase()
            name in PLAIN_TAG_NAMES
        }
    }

    /** The first heading is the title, the rest the text. */
    fun splitNote(html: String?): NoteParts {
        if (html.isNullOrEmpty()) return NoteParts("", "")
        val heading = HEADING.find(html) ?: return NoteParts("", htmlToText(html))
        val title = htmlToText(heading.groupValues[1])
        val rest = html.substring(0, heading.range.first) + html.substring(heading.range.last + 1)
        return NoteParts(title, htmlToText(rest))
    }

    fun buildNoteHtml(parts: NoteParts): String {
        val out = StringBuilder()
        if (parts.title.isNotBlank()) out.append("<h1>").append(escape(parts.title.trim())).append("</h1>")
        if (parts.text.isNotBlank()) {
            for (line in parts.text.trim().split('\n')) {
                out.append(if (line.isNotBlank()) "<p>${escape(line.trim())}</p>" else "<p></p>")
            }
        }
        return out.toString()
    }

    /** The title, else the first line of text, else "Note"; at most 255 characters. */
    fun noteSubject(parts: NoteParts): String {
        val first = parts.title.trim().ifEmpty { parts.text.split('\n').map { it.trim() }.firstOrNull { it.isNotEmpty() }.orEmpty() }
        return if (first.isNotEmpty()) first.take(MAX_SUBJECT_LENGTH) else DEFAULT_NOTE_SUBJECT
    }

    fun groupNotes(notes: List<Note>, today: LocalDate = LocalDate.now(), zone: ZoneId = ZoneId.systemDefault()): List<Pair<NoteSection, List<Note>>> {
        val groups = notes.groupBy { note ->
            val day = WeldDate.parse(note.updatedAt, zone)?.atZone(zone)?.toLocalDate()
            when {
                note.isFavorite -> NoteSection.PINNED
                day == today -> NoteSection.TODAY
                day == today.minusDays(1) -> NoteSection.YESTERDAY
                else -> NoteSection.EARLIER
            }
        }
        return NoteSection.entries.mapNotNull { section -> groups[section]?.takeIf { it.isNotEmpty() }?.let { section to it } }
    }

    // --- Field options ---------------------------------------------------

    val LIFECYCLE_STAGES = listOf("subscriber", "lead", "marketing_qualified", "sales_qualified", "opportunity", "customer", "evangelist")

    /**
     * The statuses every workspace starts with, with their colours: shown when
     * `/api/customer-statuses` lists none (a server from before they were rows).
     */
    val BUILT_IN_STATUSES = listOf(
        "prospect" to "#3B82F6",
        "active" to "#10B981",
        "inactive" to "#9CA3AF",
        "churned" to "#EF4444",
        "blacklisted" to "#52525B",
    )

    /**
     * The English name the server gives each built-in status. A workspace may
     * rename one; until it does, the app shows it in the user's language.
     */
    val BUILT_IN_STATUS_NAMES = mapOf(
        "prospect" to "Prospect", "active" to "Active", "inactive" to "Inactive", "churned" to "Churned", "blacklisted" to "Blacklisted",
    )

    /** Whether a workspace status is a built-in one still named as it started, so its label comes from the app's strings. */
    fun isUnrenamedBuiltIn(slug: String, name: String): Boolean = BUILT_IN_STATUS_NAMES[slug] == name

    private val NAMED_COLORS = mapOf(
        "blue" to "#3B82F6", "green" to "#10B981", "gray" to "#9CA3AF", "grey" to "#9CA3AF", "red" to "#EF4444",
        "zinc" to "#52525B", "yellow" to "#EAB308", "orange" to "#F97316", "purple" to "#A855F7", "pink" to "#EC4899",
        "indigo" to "#6366F1", "teal" to "#14B8A6", "cyan" to "#06B6D4", "amber" to "#F59E0B", "emerald" to "#10B981",
        "lime" to "#84CC16", "sky" to "#0EA5E9", "violet" to "#8B5CF6", "rose" to "#F43F5E", "fuchsia" to "#D946EF",
        "slate" to "#64748B",
    )

    /** `#3B82F6`, `blue` or `bg-blue-500` as a hex colour; null for anything else. */
    fun toHexColor(color: String?): String? {
        if (color.isNullOrEmpty()) return null
        if (color.startsWith("#")) return color
        val name = Regex("^(?:bg-)?([a-z]+)").find(color)?.groupValues?.get(1) ?: return null
        return NAMED_COLORS[name]
    }

    /** `#RRGGBB` (or `#RGB`, `#AARRGGBB`) as an ARGB number; null when it isn't one. */
    fun argb(hex: String?): Long? {
        val text = toHexColor(hex)?.removePrefix("#") ?: return null
        val full = when (text.length) {
            3 -> text.map { "$it$it" }.joinToString("")
            6 -> text
            8 -> return text.toLongOrNull(16)
            else -> return null
        }
        return full.toLongOrNull(16)?.let { 0xFF000000 or it }
    }

    val PREFERRED_LANGUAGE_CODES = listOf(
        "en", "nl", "de", "fr", "es", "it", "pt", "pl", "sv", "da", "nb", "fi",
        "cs", "sk", "hu", "ro", "bg", "el", "hr", "sl", "sr", "lt", "lv", "et",
        "tr", "ru", "uk", "ar", "he", "fa", "hi", "zh", "ja", "ko", "th", "vi",
        "id", "ms",
    )

    /** A language code's name in [locale], capitalised; the code itself when the phone doesn't know it. */
    fun languageName(code: String?, locale: Locale = Locale.getDefault()): String {
        if (code.isNullOrEmpty()) return ""
        val name = Locale.forLanguageTag(code).getDisplayLanguage(locale)
        if (name.isNullOrEmpty() || name.equals(code, ignoreCase = true)) return code.uppercase()
        return name.replaceFirstChar { if (it.isLowerCase()) it.titlecase(locale) else it.toString() }
    }

    /** The preferred-language choices, by name. */
    fun languageOptions(locale: Locale = Locale.getDefault()): List<Pair<String, String>> =
        PREFERRED_LANGUAGE_CODES.map { it to languageName(it, locale) }.sortedBy { it.second.lowercase(locale) }

    // --- Custom fields ---------------------------------------------------

    val TEXT_FIELD_TYPES = setOf("text", "textarea", "url", "email", "phone", "number", "currency", "date")
    val READ_ONLY_FIELD_TYPES = setOf("file", "entity_ref")
    val KNOWN_FIELD_TYPES = setOf(
        "text", "textarea", "number", "date", "single_select", "multi_select", "boolean",
        "url", "email", "phone", "currency", "rating", "file", "user_ref", "entity_ref",
    )

    private fun optionLabel(def: CustomFieldDefinition, value: String): String =
        def.options.firstOrNull { it.value == value }?.label ?: value

    /**
     * A custom field's value as the platform shows it: yes/no, an option's
     * label, a localised date, stars, an amount and currency, a member's name.
     */
    fun formatCustomValue(
        def: CustomFieldDefinition,
        value: JsonElement?,
        yes: String,
        no: String,
        formatDay: (LocalDate) -> String,
        memberName: (String) -> String? = { null },
    ): String {
        if (value == null || value is JsonNull) return ""
        val primitive = value as? JsonPrimitive
        val text = primitive?.contentOrNull
        if (text == "") return ""
        return when (def.fieldType) {
            "boolean" -> if (primitive?.booleanOrNull == true || text == "true") yes else no
            "single_select" -> optionLabel(def, text ?: value.toString())
            "multi_select" -> if (value is JsonArray) {
                value.joinToString(", ") { optionLabel(def, (it as? JsonPrimitive)?.contentOrNull ?: it.toString()) }
            } else {
                optionLabel(def, text ?: value.toString())
            }
            "date" -> WeldDate.day(text)?.let(formatDay) ?: (text ?: value.toString())
            "rating" -> "★".repeat((primitive?.doubleOrNull?.toInt() ?: 0).coerceIn(0, 5))
            "currency" -> if (value is JsonObject && "amount" in value) {
                listOf(value["amount"], value["currency"])
                    .filter { it != null && it !is JsonNull }
                    .joinToString(" ") { (it as? JsonPrimitive)?.contentOrNull ?: it.toString() }
            } else {
                text ?: value.toString()
            }
            "user_ref" -> (text ?: value.toString()).let { memberName(it) ?: it }
            else -> text ?: value.toString()
        }
    }

    /** A stored value as the text a field edits. */
    fun customValueToInput(def: CustomFieldDefinition, value: JsonElement?): String {
        if (value == null || value is JsonNull) return ""
        val text = (value as? JsonPrimitive)?.contentOrNull
        if (def.fieldType == "date" && text != null) {
            return if (Regex("^\\d{4}-\\d{2}-\\d{2}").containsMatchIn(text)) text.take(10) else text
        }
        if (def.fieldType == "currency" && value is JsonObject && "amount" in value) {
            return (value["amount"] as? JsonPrimitive)?.contentOrNull.orEmpty()
        }
        return text ?: value.toString()
    }

    /**
     * Typed text as the value to store: [JsonNull] for empty, a number for a
     * number or currency field, `YYYY-MM-DD` for a date. Null when the text
     * isn't valid for the field.
     */
    fun customInputToValue(def: CustomFieldDefinition, text: String): JsonElement? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return JsonNull
        if (def.fieldType == "number" || def.fieldType == "currency") {
            return parseAmountInput(trimmed)?.let(::jsonNumber)
        }
        if (def.fieldType == "date") return parseDayInput(trimmed).getOrNull()?.let { JsonPrimitive(it.toString()) }
        return JsonPrimitive(trimmed)
    }

    /**
     * An edited value as it is stored: a currency field kept as
     * `{"amount", "currency"}` keeps its currency and gets the new amount.
     */
    fun customEditedValue(def: CustomFieldDefinition, stored: JsonElement?, edited: JsonElement): JsonElement =
        if (def.fieldType == "currency" && stored is JsonObject && "amount" in stored && edited is JsonPrimitive && !edited.isString) {
            JsonObject(stored + ("amount" to edited))
        } else {
            edited
        }

    /** A whole number as an integer, else a decimal. */
    fun jsonNumber(value: Double): JsonPrimitive =
        if (value == Math.floor(value) && kotlin.math.abs(value) < 1e15) JsonPrimitive(value.toLong()) else JsonPrimitive(value)

    /** The stored values with the edits on top, empty ones left out: the whole map the server takes. */
    fun mergeCustomValues(stored: CustomFieldValues, edits: CustomFieldValues): CustomFieldValues =
        (stored + edits).filterValues { value ->
            when (value) {
                is JsonNull -> false
                is JsonPrimitive -> !(value.isString && value.content.isEmpty())
                is JsonArray -> value.isNotEmpty()
                else -> true
            }
        }

    // --- Records ---------------------------------------------------------

    fun formatAddress(address: Address?): String {
        if (address == null) return ""
        val cityLine = listOfNotNull(address.postalCode.text(), address.city.text()).joinToString(" ")
        return listOfNotNull(address.line1.text(), address.line2.text(), cityLine.takeIf { it.isNotEmpty() }, address.state.text(), address.country.text())
            .joinToString(", ")
    }

    /** The company or person an activity is about. */
    fun recordOfActivity(
        customerId: String?,
        contactId: String?,
        personId: String?,
        relatedTo: String?,
        relatedToId: String?,
        relatedToName: String?,
    ): RecordRef? {
        val person = contactId.text() ?: personId.text()
        if (person != null) return RecordRef(RecordKind.PERSON, person, relatedToName)
        customerId.text()?.let { return RecordRef(RecordKind.COMPANY, it, relatedToName) }
        val related = relatedToId.text() ?: return null
        return when (relatedTo) {
            "person", "contact" -> RecordRef(RecordKind.PERSON, related, relatedToName)
            "company", "customer" -> RecordRef(RecordKind.COMPANY, related, relatedToName)
            else -> null
        }
    }

    /** An audit change's value as one short line. */
    fun auditValue(value: JsonElement?): String = when (value) {
        null, is JsonNull -> "—"
        is JsonPrimitive -> value.content.ifEmpty { "—" }
        is JsonArray -> value.joinToString(", ") { auditValue(it) }
        is JsonObject -> value.toString().let { if (it.length > 80) it.take(77) + "…" else it }
    }

    // --- Links and notifications -----------------------------------------

    /**
     * A `weldcrm://` link or an expo-router path (`/company/<id>`), as the
     * Expo app's routes; null for another link (AppAuth's
     * `weldcrm://sso-callback`) or one without a valid id.
     */
    fun routeForLink(link: String?): CrmRoute? {
        val text = link?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val prefix = "weldcrm://"
        val path = when {
            text.startsWith(prefix, ignoreCase = true) -> text.substring(prefix.length)
            text.startsWith("/") -> text
            else -> return null
        }.substringBefore('#')
        val params = path.substringAfter('?', "").split('&').mapNotNull { pair ->
            pair.split('=', limit = 2).takeIf { it.size == 2 }?.let { it[0] to runCatching { URLDecoder.decode(it[1], "UTF-8") }.getOrDefault(it[1]) }
        }.toMap()
        val parts = path.substringBefore('?').split('/').filter { it.isNotEmpty() && it != "(tabs)" && it != "index" }
        val id = parts.getOrNull(1)?.takeIf { safeId(it) }
        val name = params["name"].text()
        val recordParam = RecordKind.of(params["recordKind"])?.let { kind -> params["recordId"]?.takeIf(::safeId)?.let { RecordRef(kind, it, params["recordName"].text()) } }
        return when (parts.firstOrNull()) {
            null -> CrmRoute.Home
            "companies" -> CrmRoute.Companies(params["filter"])
            "people" -> CrmRoute.People(params["filter"])
            "tasks" -> CrmRoute.Tasks(create = params["new"] == "1")
            "more" -> CrmRoute.More
            "company" -> when {
                parts.size == 2 && parts[1] == "new" -> CrmRoute.NewCompany
                parts.size == 2 && id != null -> CrmRoute.Company(id, name, params["tab"], params["edit"] == "true")
                else -> null
            }
            "person" -> when {
                parts.size == 2 && parts[1] == "new" -> CrmRoute.NewPerson(params["companyId"]?.takeIf(::safeId), params["companyName"].text())
                parts.size == 2 && id != null -> CrmRoute.Person(id, name, params["tab"], params["edit"] == "true")
                else -> null
            }
            "deal" -> when {
                parts.size == 2 && parts[1] == "new" -> CrmRoute.NewDeal(
                    pipelineId = params["pipelineId"]?.takeIf(::safeId),
                    stageId = params["stageId"]?.takeIf(::safeId),
                    companyId = params["companyId"]?.takeIf(::safeId),
                    companyName = params["companyName"].text(),
                    personId = params["personId"]?.takeIf(::safeId),
                    personName = params["personName"].text(),
                )
                parts.size == 2 && id != null -> CrmRoute.Deal(id, name)
                else -> null
            }
            "deals" -> CrmRoute.Deals(create = params["new"] == "1")
            "lists" -> when {
                parts.size == 1 -> CrmRoute.Lists
                parts.size == 2 && id != null -> CrmRoute.ListDetail(id, name, RecordKind.of(params["kind"]))
                else -> null
            }
            "notes" -> CrmRoute.Notes
            "note" -> when {
                parts.size == 2 && parts[1] == "new" -> CrmRoute.Note(null, recordParam)
                parts.size == 2 && id != null -> CrmRoute.Note(id)
                else -> null
            }
            "sequences" -> when {
                parts.size == 1 -> CrmRoute.Sequences
                parts.size == 2 && id != null -> CrmRoute.SequenceDetail(id, name)
                else -> null
            }
            "activity" -> if (parts.size == 2 && parts[1] == "new") CrmRoute.NewActivity(recordParam, params["opportunityId"]?.takeIf(::safeId)) else null
            else -> null
        }
    }

    /**
     * Where a notification opens: its `route` (the Expo app's path), else the
     * record it names (`entityType`/`entityId`), else the platform link in
     * its `actionUrl`; Home for anything else.
     */
    fun routeForPush(values: Map<String, String>): CrmRoute {
        values["route"]?.let(::routeForLink)?.let { return it }
        val entityId = values["entityId"]?.takeIf(::safeId)
        if (entityId != null) {
            when (values["entityType"]) {
                "company", "customer" -> return CrmRoute.Company(entityId)
                "person", "contact" -> return CrmRoute.Person(entityId)
                "opportunity", "deal" -> return CrmRoute.Deal(entityId)
                "sequence", "crm_sequence" -> return CrmRoute.SequenceDetail(entityId)
                "list", "crm_list" -> return CrmRoute.ListDetail(entityId)
            }
        }
        val url = values["actionUrl"].orEmpty()
        Regex("[?&]stack=company:([^&#]+)").find(url)?.groupValues?.get(1)?.decoded()?.takeIf(::safeId)?.let { return CrmRoute.Company(it) }
        Regex("[?&]stack=person:([^&#]+)").find(url)?.groupValues?.get(1)?.decoded()?.takeIf(::safeId)?.let { return CrmRoute.Person(it) }
        Regex("[?&]entity=opportunity:([^&#]+)").find(url)?.groupValues?.get(1)?.decoded()?.takeIf(::safeId)?.let { return CrmRoute.Deal(it) }
        Regex("/weldcrm/sequences/([^/?#]+)").find(url)?.groupValues?.get(1)?.takeIf(::safeId)?.let { return CrmRoute.SequenceDetail(it) }
        if (url.contains("/weldcrm/tasks") || values["entityType"] == "task") return CrmRoute.Tasks()
        return CrmRoute.Home
    }

    /** An id as the server makes them: letters, digits, `_` and `-`. */
    fun safeId(value: String?): Boolean = value != null && value.length in 1..64 && value.all { it.isLetterOrDigit() || it == '_' || it == '-' }

    private fun String.decoded(): String = runCatching { URLDecoder.decode(this, "UTF-8") }.getOrDefault(this)

    private fun String?.text(): String? = this?.trim()?.takeIf { it.isNotEmpty() }
}
