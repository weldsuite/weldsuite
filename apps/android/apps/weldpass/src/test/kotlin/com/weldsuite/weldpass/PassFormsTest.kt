package com.weldsuite.weldpass

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.api.weldpass.models.CustomField
import org.weldsuite.api.weldpass.models.CustomFieldInput
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.api.weldpass.models.ItemFields
import org.weldsuite.api.weldpass.models.ItemInput
import org.weldsuite.api.weldpass.models.Template
import org.weldsuite.api.weldpass.models.TemplateField
import org.weldsuite.core.WeldJson
import java.util.Locale
import java.util.Random

class PassFormsTest {
    @Test
    fun `a login sends only its own fields, and no apps when there are none`() {
        val input = PassForms.toInput(
            ItemFormValues(
                type = Item.Type.LOGIN, vaultId = "v1", title = "  GitHub ", url = " ", username = "gert",
                password = "pw", totp = " JBSW ", number = "4242", content = "stale",
            ),
        )
        assertEquals(ItemInput.Type.LOGIN, input.type)
        assertEquals("GitHub", input.title)
        assertNull(input.url)
        assertEquals("gert", input.fields.username)
        assertEquals("JBSW", input.fields.totp)
        assertNull(input.fields.number)
        assertNull(input.fields.content)
        assertNull(input.fields.apps)
    }

    @Test
    fun `a card sends its card fields and notes`() {
        val input = PassForms.toInput(
            ItemFormValues(type = Item.Type.CARD, vaultId = "v1", title = "Visa", number = " 4242 ", username = "stale"),
        )
        assertEquals(ItemInput.Type.CARD, input.type)
        assertEquals("4242", input.fields.number)
        assertEquals("", input.fields.notes)
        assertNull(input.fields.username)
        assertNull(input.url)
    }

    @Test
    fun `a note sends only its content`() {
        val input = PassForms.toInput(ItemFormValues(type = Item.Type.NOTE, vaultId = "v1", title = "Wifi", content = "hello"))
        assertEquals("hello", input.fields.content)
        assertNull(input.fields.notes)
    }

    @Test
    fun `app lists are split, trimmed and checked`() {
        val apps = PassForms.parseAppList("com.example.app\n com.example.app, org.test;not a package")
        assertEquals(listOf("com.example.app", "org.test", "not", "a", "package"), apps)
        assertEquals(listOf("not", "a", "package"), PassForms.invalidApps(apps))
    }

    @Test
    fun `strength follows the platform's thresholds`() {
        assertEquals(Strength.WEAK, PassForms.strength("password"))
        assertEquals(Strength.WEAK, PassForms.strength("abcdefgh"))
        assertEquals(0.0, PassForms.entropyBits(""), 0.0)
        assertEquals(Strength.STRONG, PassForms.strength("k7#Pq9!mZ2@wX4^v"))
    }

    // ── Templates ───────────────────────────────────────────────────────────

    private fun field(id: String, value: String = "", kind: String = "text", label: String = id) =
        CustomField(id = id, label = label, kind = kind, value = value)

    private fun template(id: String, type: Item.Type, vararg fields: Pair<String, String>) = TemplateChoice(
        id = id,
        name = id,
        type = type,
        fields = fields.map { (fieldId, kind) -> TemplateField(id = fieldId, label = "Label $fieldId", kind = kind) },
        builtIn = false,
    )

    @Test
    fun `switching templates keeps filled fields and adds the missing ones empty`() {
        val current = listOf(field("host", "db.example.com"), field("port"), field("notes", "  "), field("mine", "x"))
        val next = template("database", Item.Type.LOGIN, "host" to "text", "port" to "text", "secret" to "hidden")
        val switched = PassForms.switchTemplateFields(current, next)
        assertEquals(listOf("host", "mine", "port", "secret"), switched.map { it.id })
        // The value that was typed stays; the template's own field starts empty, with its label and kind.
        assertEquals("db.example.com", switched[0].value)
        assertEquals(field("secret", "", "hidden", "Label secret"), switched[3])
    }

    @Test
    fun `no template keeps only the filled fields`() {
        val current = listOf(field("a", "1"), field("b"), field("c", "3"))
        assertEquals(listOf("a", "c"), PassForms.switchTemplateFields(current, null).map { it.id })
    }

    @Test
    fun `switching templates stops at 50 fields`() {
        val current = (1..48).map { field("f$it", "v") }
        val next = template("big", Item.Type.NOTE, "x1" to "text", "x2" to "text", "x3" to "text", "x4" to "text")
        val switched = PassForms.switchTemplateFields(current, next)
        assertEquals(PassForms.MAX_CUSTOM_FIELDS, switched.size)
        assertEquals(listOf("x1", "x2"), switched.takeLast(2).map { it.id })
    }

    @Test
    fun `a template sets the type and itself, no template keeps the type`() {
        val start = ItemFormValues(type = Item.Type.LOGIN, vaultId = "v1", customFields = listOf(field("a", "1")))
        val wifi = PassForms.applyTemplate(start, template("wifi", Item.Type.NOTE, "ssid" to "text"))
        assertEquals(Item.Type.NOTE, wifi.type)
        assertEquals("wifi", wifi.templateId)
        assertEquals(listOf("a", "ssid"), wifi.customFields.map { it.id })
        val blank = PassForms.applyTemplate(wifi, null)
        assertEquals(Item.Type.NOTE, blank.type)
        assertNull(blank.templateId)
        assertEquals(listOf("a"), blank.customFields.map { it.id })
    }

    @Test
    fun `built-in templates are named through the resolver and keep their kinds`() {
        val choices = PassForms.builtinChoices { "s$it" }
        val server = choices.first { it.id == "server" }
        assertEquals(Item.Type.LOGIN, server.type)
        assertTrue(server.builtIn)
        assertEquals(listOf("hostname", "port", "admin_url"), server.fields.map { it.id })
        assertEquals("url", server.fields.last().kind)
        assertTrue(server.name.startsWith("s"))
        assertEquals(Item.Type.CARD, choices.first { it.id == "card_pin" }.type)
    }

    @Test
    fun `workspace templates are sorted by name`() {
        fun ws(id: String, name: String) = Template(
            id = id, name = name, icon = null, type = Template.Type.NOTE, fields = emptyList(), createdBy = null,
            updatedBy = null, createdAt = "2026-01-01T00:00:00Z", updatedAt = "2026-01-01T00:00:00Z",
        )
        val choices = PassForms.workspaceChoices(listOf(ws("wpl_2", "zebra"), ws("wpl_1", "Alpha")), Locale.ENGLISH)
        assertEquals(listOf("wpl_1", "wpl_2"), choices.map { it.id })
        assertEquals(Item.Type.NOTE, choices.first().type)
        assertTrue(choices.none { it.builtIn })
    }

    // ── Custom fields ───────────────────────────────────────────────────────

    @Test
    fun `a new field id is eight characters of a-z and 0-9, not one already taken`() {
        repeat(50) { assertTrue(Regex("^[a-z0-9]{8}$").matches(PassForms.newCustomFieldId(emptyList()))) }
        val first = PassForms.newCustomFieldId(emptyList(), Random(7))
        val next = PassForms.newCustomFieldId(listOf(first), Random(7))
        assertNotEquals(first, next)
        assertTrue(Regex("^[a-z0-9]{8}$").matches(next))
    }

    @Test
    fun `adding a field appends an empty text field, up to 50`() {
        val added = PassForms.addCustomField(listOf(field("a", "1")))
        assertEquals(2, added.size)
        assertEquals("", added[1].label)
        assertEquals(CustomFieldKinds.TEXT, added[1].kind)
        assertEquals("", added[1].value)
        assertNotEquals("a", added[1].id)
        val full = (1..50).map { field("f$it") }
        assertEquals(full, PassForms.addCustomField(full))
    }

    @Test
    fun `fields move up and down, not past either end`() {
        val fields = listOf(field("a"), field("b"), field("c"))
        assertEquals(listOf("b", "a", "c"), PassForms.moveCustomField(fields, 1, -1).map { it.id })
        assertEquals(listOf("a", "c", "b"), PassForms.moveCustomField(fields, 1, 1).map { it.id })
        assertEquals(fields, PassForms.moveCustomField(fields, 0, -1))
        assertEquals(fields, PassForms.moveCustomField(fields, 2, 1))
    }

    @Test
    fun `a field needs a label and a date needs YYYY-MM-DD`() {
        val problems = PassForms.customFieldProblems(
            listOf(
                field("ok", "x", label = "Host"),
                field("blank", "x", label = "   "),
                field("long", "x", label = "a".repeat(101)),
                field("date", "2026-12-02", "date", "Expires"),
                field("emptyDate", "", "date", "Expires"),
                field("badDate", "2/12/2026", "date", "Expires"),
                field("big", "a".repeat(10_001), label = "Big"),
            ),
        )
        assertEquals(
            listOf(
                CustomFieldProblems(),
                CustomFieldProblems(label = FieldProblem.LABEL_REQUIRED),
                CustomFieldProblems(label = FieldProblem.LABEL_TOO_LONG),
                CustomFieldProblems(),
                CustomFieldProblems(),
                CustomFieldProblems(value = FieldProblem.DATE_INVALID),
                CustomFieldProblems(value = FieldProblem.VALUE_TOO_LONG),
            ),
            problems,
        )
        // A label of 100 after trimming is fine.
        assertTrue(PassForms.customFieldProblems(listOf(field("x", label = " ${"a".repeat(100)} "))).single().ok)
    }

    @Test
    fun `a date field round-trips through the date picker`() {
        val millis = PassForms.fieldDateMillis("2026-12-02")!!
        assertEquals("2026-12-02", PassForms.fieldDateOf(millis))
        assertNull(PassForms.fieldDateMillis("2026-13-45"))
        assertNull(PassForms.fieldDateMillis("tomorrow"))
    }

    @Test
    fun `an unknown kind shows as text and is sent back unchanged`() {
        assertEquals(CustomFieldKinds.TEXT, CustomFieldKinds.shownAs("barcode"))
        assertEquals(CustomFieldKinds.HIDDEN, CustomFieldKinds.shownAs("hidden"))
        val input = PassForms.toInput(
            ItemFormValues(type = Item.Type.NOTE, vaultId = "v1", title = "Ticket", customFields = listOf(field("b", "123", "barcode"))),
            editing = true,
        )
        assertEquals("barcode", input.customFields!!.single().kind)
    }

    // ── Request bodies ──────────────────────────────────────────────────────

    @Test
    fun `a new item sends its template and every custom field, labels trimmed`() {
        val values = ItemFormValues(
            type = Item.Type.LOGIN, vaultId = "v1", title = "DB", templateId = "database",
            customFields = listOf(field("host", "db.example.com", label = "  Host "), field("secret", "s3cr3t", "hidden")),
        )
        val input = PassForms.toInput(values)
        assertEquals("database", input.templateId)
        assertEquals(
            listOf(
                CustomFieldInput(id = "host", label = "Host", kind = "text", value = "db.example.com"),
                CustomFieldInput(id = "secret", label = "secret", kind = "hidden", value = "s3cr3t"),
            ),
            input.customFields,
        )
        val json = WeldJson.parseToJsonElement(WeldJson.encodeToString(ItemInput.serializer(), input)).jsonObject
        assertEquals("database", json["templateId"]!!.jsonPrimitive.content)
        assertEquals(2, json["customFields"]!!.jsonArray.size)
    }

    @Test
    fun `a new item without template or fields sends an empty list and no template`() {
        val input = PassForms.toInput(ItemFormValues(type = Item.Type.NOTE, vaultId = "v1", title = "Plain"))
        val json = WeldJson.parseToJsonElement(WeldJson.encodeToString(ItemInput.serializer(), input)).jsonObject
        assertEquals(0, json["customFields"]!!.jsonArray.size)
        assertFalse("templateId" in json)
    }

    @Test
    fun `an edit sends the custom fields, even none, and leaves the template out`() {
        val values = ItemFormValues(type = Item.Type.CARD, vaultId = "v1", title = "Visa", templateId = "card_pin")
        val input = PassForms.toInput(values, editing = true)
        assertNull(input.templateId)
        assertEquals(emptyList<CustomFieldInput>(), input.customFields)
        // Left out, not null: the server keeps the item's template.
        val json = WeldJson.parseToJsonElement(WeldJson.encodeToString(ItemInput.serializer(), input)).jsonObject
        assertFalse("templateId" in json)
        assertEquals(0, json["customFields"]!!.jsonArray.size)
    }

    @Test
    fun `editing starts from the revealed custom fields and the item's template`() {
        val item = Item(
            id = "i1", vaultId = "v1", type = Item.Type.NOTE, title = "Wifi", subtitle = null, url = null, host = null,
            hasTotp = false, passwordChangedAt = null, version = 1, createdBy = null, updatedBy = null,
            createdAt = "2026-01-01T00:00:00Z", updatedAt = "2026-01-01T00:00:00Z", templateId = "wifi",
        )
        val values = PassForms.fromItem(item, RevealedFields(ItemFields(content = "hi"), listOf(field("ssid", "home"))))
        assertEquals("wifi", values.templateId)
        assertEquals(listOf(field("ssid", "home")), values.customFields)
        assertEquals("hi", values.content)
    }

    @Test
    fun `generated passwords have the requested length and every chosen class`() {
        repeat(50) {
            val password = PassForms.generatePassword(length = 12)
            assertEquals(12, password.length)
            assertTrue(password.any { it.isLowerCase() })
            assertTrue(password.any { it.isUpperCase() })
            assertTrue(password.any { it.isDigit() })
            assertTrue(password.any { !it.isLetterOrDigit() })
            assertTrue(password.none { it in "l1IO0" })
        }
        val plain = PassForms.generatePassword(length = 3, uppercase = false, digits = false, symbols = false)
        assertEquals(8, plain.length)
        assertTrue(plain.all { it.isLowerCase() })
    }
}
