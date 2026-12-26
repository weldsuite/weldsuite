package com.weldsuite.weldpass

import com.weldsuite.weldpass.generated.BuiltinTemplateField
import com.weldsuite.weldpass.generated.PassTemplates
import java.security.SecureRandom
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Random
import kotlin.math.abs
import kotlin.math.ln
import org.weldsuite.api.weldpass.models.CustomField
import org.weldsuite.api.weldpass.models.CustomFieldInput
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.api.weldpass.models.ItemFields
import org.weldsuite.api.weldpass.models.ItemInput

/**
 * Every field of every item type, flat, so one form edits any of them. The
 * same shape as the platform's `ItemFormValues`
 * (`@weldsuite/app-api-client/schemas/weldpass-items`).
 */
data class ItemFormValues(
    val type: Item.Type,
    val vaultId: String,
    val title: String = "",
    val url: String = "",
    val username: String = "",
    val password: String = "",
    val totp: String = "",
    val notes: String = "",
    val content: String = "",
    val cardholder: String = "",
    val number: String = "",
    val expiry: String = "",
    val cvc: String = "",
    /**
     * A login's Android apps. Carried through an edit: saving sends the whole
     * item, so a field the form left out would be wiped.
     */
    val apps: List<String> = emptyList(),
    /** The template the item was made from, as the web offers them. */
    val templateId: String? = null,
    /** The item's own fields, in order. A kind this build doesn't know is kept as it came. */
    val customFields: List<CustomField> = emptyList(),
)

enum class Strength { WEAK, FAIR, STRONG }

/** A custom field's kinds, as the server takes them (`WELDPASS_CUSTOM_FIELD_KINDS`). */
object CustomFieldKinds {
    const val TEXT = "text"
    const val MULTILINE = "multiline"
    const val HIDDEN = "hidden"
    const val URL = "url"
    const val EMAIL = "email"
    const val PHONE = "phone"
    const val DATE = "date"

    /** In the order the kind picker offers them. */
    val all: List<String> = listOf(TEXT, MULTILINE, HIDDEN, URL, EMAIL, PHONE, DATE)

    /** The kind to show [kind] as: its own, or text for one this build doesn't know (a newer server may send one). */
    fun shownAs(kind: String): String = if (kind in all) kind else TEXT
}

/**
 * What a new item is, as picked in the + menu. The server knows logins, notes
 * and cards: contact info and the documents are notes that start with fields
 * of their own.
 */
enum class NewItem(val id: String, val type: Item.Type) {
    LOGIN("login", Item.Type.LOGIN),
    NOTE("note", Item.Type.NOTE),
    CARD("card", Item.Type.CARD),
    CONTACT("contact", Item.Type.NOTE),
    ID_CARD("id-card", Item.Type.NOTE),
    DRIVERS_LICENSE("drivers-license", Item.Type.NOTE),
    PASSPORT("passport", Item.Type.NOTE),
    OTHER_DOCUMENT("other-document", Item.Type.NOTE),
    ;

    /** The form it starts with, its fields labelled by [text] (a string resource to its text). */
    fun values(vaultId: String, text: (Int) -> String) = ItemFormValues(
        type = type,
        vaultId = vaultId,
        templateId = if (this == ID_CARD || this == DRIVERS_LICENSE || this == PASSPORT) IDENTITY_DOCUMENT else null,
        customFields = fields().map { CustomField(id = it.id, label = text(it.label), kind = it.kind, value = "") },
    )

    private fun fields(): List<BuiltinTemplateField> = when (this) {
        LOGIN, NOTE, CARD -> emptyList()
        CONTACT -> listOf(
            BuiltinTemplateField("full_name", CustomFieldKinds.TEXT, R.string.weldpass_built_in_templates_identity_document_fields_full_name),
            BuiltinTemplateField("email", CustomFieldKinds.EMAIL, R.string.weldpass_custom_fields_kinds_email),
            BuiltinTemplateField("phone", CustomFieldKinds.PHONE, R.string.weldpass_custom_fields_kinds_phone),
            BuiltinTemplateField("address", CustomFieldKinds.MULTILINE, R.string.weldpass_new_item_address),
        )
        ID_CARD, DRIVERS_LICENSE, PASSPORT -> documentFields
        OTHER_DOCUMENT -> documentFields.filter { it.id in setOf("document_number", "issued", "expires") }
    }

    companion object {
        /** What "Document" in the menu opens. */
        val documents = listOf(ID_CARD, DRIVERS_LICENSE, PASSPORT, OTHER_DOCUMENT)

        /** The web's template for the same documents. */
        private const val IDENTITY_DOCUMENT = "identity_document"
        private val documentFields = PassTemplates.all.first { it.id == IDENTITY_DOCUMENT }.fields

        /**
         * The fields every kind can start an item with, and those of the web's
         * templates. The form shows them as its own, without a menu to rename or remove them.
         */
        val ownFieldIds: Set<String> =
            (entries.flatMap { it.fields() } + PassTemplates.all.flatMap { it.fields }).mapTo(HashSet()) { it.id }
    }
}

/** What is wrong with a custom field, for the form's messages. */
enum class FieldProblem { LABEL_REQUIRED, LABEL_TOO_LONG, VALUE_TOO_LONG, DATE_INVALID }

/** A custom field's problems: one for its label, one for its value. */
data class CustomFieldProblems(val label: FieldProblem? = null, val value: FieldProblem? = null) {
    val ok: Boolean get() = label == null && value == null
}

object PassForms {
    const val MAX_LOGIN_APPS = 20
    const val MAX_CUSTOM_FIELDS = 50
    const val MAX_CUSTOM_FIELD_LABEL = 100
    const val MAX_CUSTOM_FIELD_VALUE = 10_000
    private val androidPackage = Regex("^[A-Za-z]\\w*(\\.[A-Za-z]\\w*)+$")
    private val fieldDate = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private const val FIELD_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
    private const val FIELD_ID_LENGTH = 8

    /** Prefill the form from a revealed item, for editing. */
    fun fromItem(item: Item, revealed: RevealedFields): ItemFormValues {
        val fields = revealed.fields
        return ItemFormValues(
            type = item.type,
            vaultId = item.vaultId,
            title = item.title,
            url = item.url.orEmpty(),
            username = fields.username.orEmpty(),
            password = fields.password.orEmpty(),
            totp = fields.totp.orEmpty(),
            notes = fields.notes.orEmpty(),
            content = fields.content.orEmpty(),
            cardholder = fields.cardholder.orEmpty(),
            number = fields.number.orEmpty(),
            expiry = fields.expiry.orEmpty(),
            cvc = fields.cvc.orEmpty(),
            apps = fields.apps.orEmpty(),
            templateId = item.templateId,
            customFields = revealed.customFields,
        )
    }

    /**
     * The whole item the API takes. Only the fields of the chosen type are
     * sent, so a login never carries a stale card number; a login's apps are
     * left out when there are none, so the sealed text stays as it was.
     *
     * The custom fields always go along, labels trimmed: the form shows every
     * one of them, so an empty list means the person removed them all. The
     * template goes with a new item only. A null property isn't written at
     * all (`WeldJson` leaves nulls out), so an edit leaves `templateId` out,
     * which the server reads as "keep", and a new item without a template
     * simply has none.
     */
    fun toInput(values: ItemFormValues, editing: Boolean = false): ItemInput {
        val base = typeInput(values)
        return base.copy(
            templateId = if (editing) null else values.templateId,
            customFields = values.customFields.map {
                CustomFieldInput(id = it.id, label = it.label.trim(), kind = it.kind, value = it.value)
            },
        )
    }

    private fun typeInput(values: ItemFormValues): ItemInput {
        val title = values.title.trim()
        return when (values.type) {
            Item.Type.NOTE -> ItemInput(
                type = ItemInput.Type.NOTE,
                title = title,
                fields = ItemFields(content = values.content),
            )
            Item.Type.CARD -> ItemInput(
                type = ItemInput.Type.CARD,
                title = title,
                fields = ItemFields(
                    cardholder = values.cardholder.trim(),
                    number = values.number.trim(),
                    expiry = values.expiry.trim(),
                    cvc = values.cvc.trim(),
                    notes = values.notes,
                ),
            )
            else -> ItemInput(
                type = ItemInput.Type.LOGIN,
                title = title,
                url = values.url.trim().ifEmpty { null },
                fields = ItemFields(
                    username = values.username,
                    password = values.password,
                    totp = values.totp.trim(),
                    notes = values.notes,
                    apps = values.apps.ifEmpty { null },
                ),
            )
        }
    }

    /** Package names typed into a box, one per line (commas and spaces work too), without blanks or repeats. */
    fun parseAppList(text: String): List<String> =
        text.split(Regex("[\\s,;]+")).map { it.trim() }.filter { it.isNotEmpty() }.distinct()

    /** The entries that aren't Android package names, for the form's message. */
    fun invalidApps(apps: List<String>): List<String> = apps.filterNot { androidPackage.matches(it) }

    // ── Custom fields ───────────────────────────────────────────────────────

    private val idRandom = SecureRandom()

    /** A new field's id: eight random characters from a–z and 0–9, none of [taken]. */
    fun newCustomFieldId(taken: Collection<String>, random: Random = idRandom): String {
        while (true) {
            val id = String(CharArray(FIELD_ID_LENGTH) { FIELD_ID_ALPHABET[random.nextInt(FIELD_ID_ALPHABET.length)] })
            if (id !in taken) return id
        }
    }

    /** [fields] with an empty one added at the end; as they were at [MAX_CUSTOM_FIELDS]. */
    fun addCustomField(fields: List<CustomField>, kind: String = CustomFieldKinds.TEXT, random: Random = idRandom): List<CustomField> {
        if (fields.size >= MAX_CUSTOM_FIELDS) return fields
        val id = newCustomFieldId(fields.map { it.id }, random)
        return fields + CustomField(id = id, label = "", kind = kind, value = "")
    }

    /** [fields] with the one at [index] moved [offset] places (-1 up, 1 down); as they were at either end. */
    fun moveCustomField(fields: List<CustomField>, index: Int, offset: Int): List<CustomField> {
        val target = index + offset
        if (index !in fields.indices || target !in fields.indices) return fields
        return fields.toMutableList().apply { add(target, removeAt(index)) }
    }

    /** Whether [value] is a date field's value: YYYY-MM-DD. */
    fun isFieldDate(value: String): Boolean = fieldDate.matches(value)

    /**
     * Every custom field's problems, in order: a label is required and at
     * most 100 characters (trimmed), a value at most 10 000, and a date
     * empty or YYYY-MM-DD. The server's `customFieldSchema`.
     */
    fun customFieldProblems(fields: List<CustomField>): List<CustomFieldProblems> = fields.map { field ->
        val label = field.label.trim()
        CustomFieldProblems(
            label = when {
                label.isEmpty() -> FieldProblem.LABEL_REQUIRED
                label.length > MAX_CUSTOM_FIELD_LABEL -> FieldProblem.LABEL_TOO_LONG
                else -> null
            },
            value = when {
                field.value.length > MAX_CUSTOM_FIELD_VALUE -> FieldProblem.VALUE_TOO_LONG
                field.kind == CustomFieldKinds.DATE && field.value.isNotEmpty() && !isFieldDate(field.value) ->
                    FieldProblem.DATE_INVALID
                else -> null
            },
        )
    }

    /** A date field's value as the date picker's selection (midnight UTC), or null when it isn't a date. */
    fun fieldDateMillis(value: String): Long? = if (!isFieldDate(value)) {
        null
    } else {
        runCatching { LocalDate.parse(value).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli() }.getOrNull()
    }

    /** The date picker's selection (midnight UTC) as a date field's value. */
    fun fieldDateOf(millis: Long): String = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate().toString()

    // ── Strength ────────────────────────────────────────────────────────────

    /** The passwords attackers try first. Matched case-insensitively. */
    private val commonPasswords = setOf(
        "123456", "1234567", "12345678", "123456789", "1234567890", "111111", "000000", "123123",
        "password", "password1", "password123", "passw0rd", "p@ssw0rd", "qwerty", "qwerty123",
        "qwertyuiop", "azerty", "abc123", "letmein", "welcome", "welcome1", "welcome123", "admin",
        "admin123", "administrator", "root", "iloveyou", "monkey", "dragon", "football", "baseball",
        "master", "sunshine", "princess", "login", "changeme", "secret", "trustno1", "superman",
        "batman", "starwars", "whatever", "hello123", "freedom", "shadow", "michael", "jennifer",
        "welkom", "welkom01", "welkom123", "wachtwoord", "geheim",
    )

    /**
     * A rough entropy estimate, in bits: length times the size of the
     * character pool, except that characters which repeat or continue a run
     * ("aaaa", "1234") add nothing. The platform's `passwordEntropyBits`.
     */
    fun entropyBits(password: String): Double {
        if (password.isEmpty() || password.lowercase() in commonPasswords) return 0.0
        var pool = 0
        if (password.any { it in 'a'..'z' }) pool += 26
        if (password.any { it in 'A'..'Z' }) pool += 26
        if (password.any { it in '0'..'9' }) pool += 10
        if (password.any { it !in 'a'..'z' && it !in 'A'..'Z' && it !in '0'..'9' }) pool += 33
        var effectiveLength = 0
        password.forEachIndexed { index, char ->
            if (index == 0 || abs(char.code - password[index - 1].code) > 1) effectiveLength += 1
        }
        return effectiveLength * (ln(pool.toDouble()) / ln(2.0))
    }

    fun strength(password: String): Strength {
        val bits = entropyBits(password)
        return when {
            bits < 45 -> Strength.WEAK
            bits < 75 -> Strength.FAIR
            else -> Strength.STRONG
        }
    }

    // ── Generator ───────────────────────────────────────────────────────────

    private const val LOWER = "abcdefghijkmnopqrstuvwxyz"
    private const val UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"
    private const val DIGITS = "23456789"
    private const val SYMBOLS = "!@#$%^&*-_=+?"
    private val random = SecureRandom()

    /**
     * A random password. Look-alike characters (l/1/I, O/0) are left out, so
     * it can be read aloud or typed from a screen, and every chosen class of
     * character appears at least once. The platform's `generatePassword`.
     */
    fun generatePassword(
        length: Int = 20,
        uppercase: Boolean = true,
        digits: Boolean = true,
        symbols: Boolean = true,
    ): String {
        val size = length.coerceIn(8, 128)
        val classes = buildList {
            add(LOWER)
            if (uppercase) add(UPPER)
            if (digits) add(DIGITS)
            if (symbols) add(SYMBOLS)
        }
        val all = classes.joinToString("")
        val chars = classes.map { it[random.nextInt(it.length)] }.toMutableList()
        while (chars.size < size) chars += all[random.nextInt(all.length)]
        // Fisher–Yates, so the guaranteed characters aren't always at the front.
        for (index in chars.indices.reversed()) {
            val other = random.nextInt(index + 1)
            chars[index] = chars[other].also { chars[other] = chars[index] }
        }
        return chars.joinToString("")
    }
}
