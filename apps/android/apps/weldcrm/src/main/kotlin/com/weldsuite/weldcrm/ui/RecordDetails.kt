package com.weldsuite.weldcrm.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.net.toUri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.Address
import com.weldsuite.weldcrm.Change
import com.weldsuite.weldcrm.CompanyInput
import com.weldsuite.weldcrm.CompanyRecord
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CustomFieldDefinition
import com.weldsuite.weldcrm.CustomFieldValues
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.Member
import com.weldsuite.weldcrm.PersonInput
import com.weldsuite.weldcrm.PersonRecord
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.Tokens

// The Details tab of a company or person (the Expo app's `record-details.tsx`):
// the record as the screen reads it, the edit form, its save payload, and the
// read-only and edit views.

/** A company's or person's text fields, with their form tags and validation keys. */
internal enum class RecordTextField(val tag: String, val errorKey: String? = null) {
    NAME("field-name", "name"),
    FIRST_NAME("field-first-name", "firstName"),
    LAST_NAME("field-last-name"),
    JOB_TITLE("field-job-title"),
    DEPARTMENT("field-department"),
    WEBSITE("field-website", "website"),
    LINKEDIN_URL("field-linkedin-url"),
    EMAIL("field-email", "email"),
    PHONE("field-phone"),
    MOBILE("field-mobile"),
    INDUSTRY("field-industry"),
    VAT_NUMBER("field-vat-number"),
    REGISTRATION_NUMBER("field-registration-number"),
    EMPLOYEE_COUNT("field-employee-count", "employeeCount"),
    DESCRIPTION("field-description"),
    NOTES("field-notes"),
}

/** The pickers the Details form opens. */
internal enum class RecordDetailsPicker { OWNER, MANAGER, STATUS, LIFECYCLE, LANGUAGE }

/** A company or a person as the record screen reads it: one shape for both. */
internal data class RecordModel(
    val kind: RecordKind,
    val id: String,
    val name: String,
    val text: Map<RecordTextField, String>,
    val ownerId: String?,
    val accountManagerId: String?,
    val status: String?,
    val lifecycleStage: String?,
    val language: String?,
    val tags: List<String>,
    val address: Address?,
    val isLead: Boolean,
    val isSupplier: Boolean,
    val customFields: CustomFieldValues,
    val archivedAt: String?,
    val createdAt: String,
    val updatedAt: String,
) {
    fun text(field: RecordTextField): String = text[field].orEmpty()

    val email: String get() = text(RecordTextField.EMAIL)

    /** The number the call button dials: the phone, else the mobile. */
    val callNumber: String get() = text(RecordTextField.PHONE).ifBlank { text(RecordTextField.MOBILE) }

    val ref: RecordRef get() = RecordRef(kind, id, name)

    companion object {
        fun of(company: CompanyRecord) = RecordModel(
            kind = RecordKind.COMPANY,
            id = company.id,
            name = company.name,
            text = mapOf(
                RecordTextField.NAME to company.name,
                RecordTextField.WEBSITE to company.website.orEmpty(),
                RecordTextField.EMAIL to company.email,
                RecordTextField.PHONE to company.phone.orEmpty(),
                RecordTextField.MOBILE to company.mobile.orEmpty(),
                RecordTextField.INDUSTRY to company.industry.orEmpty(),
                RecordTextField.VAT_NUMBER to company.vatNumber.orEmpty(),
                RecordTextField.REGISTRATION_NUMBER to company.registrationNumber.orEmpty(),
                RecordTextField.EMPLOYEE_COUNT to company.employeeCount.orEmpty(),
                RecordTextField.DESCRIPTION to company.description.orEmpty(),
            ),
            ownerId = company.ownerId,
            accountManagerId = company.accountManagerId,
            status = company.status,
            lifecycleStage = company.lifecycleStage,
            language = company.language,
            tags = company.tags,
            address = company.address,
            isLead = company.isLead,
            isSupplier = company.isSupplier,
            customFields = company.customFields,
            archivedAt = company.archivedAt,
            createdAt = company.createdAt,
            updatedAt = company.updatedAt,
        )

        fun of(person: PersonRecord) = RecordModel(
            kind = RecordKind.PERSON,
            id = person.id,
            name = person.name,
            text = mapOf(
                RecordTextField.FIRST_NAME to person.firstName.orEmpty(),
                RecordTextField.LAST_NAME to person.lastName.orEmpty(),
                RecordTextField.JOB_TITLE to person.jobTitle.orEmpty(),
                RecordTextField.DEPARTMENT to person.department.orEmpty(),
                RecordTextField.EMAIL to person.email,
                RecordTextField.PHONE to person.phone.orEmpty(),
                RecordTextField.MOBILE to person.mobile.orEmpty(),
                RecordTextField.LINKEDIN_URL to person.linkedinUrl.orEmpty(),
                RecordTextField.NOTES to person.notes.orEmpty(),
            ),
            ownerId = person.ownerId,
            accountManagerId = person.accountManagerId,
            status = person.status,
            lifecycleStage = person.lifecycleStage,
            language = person.language,
            tags = person.tags,
            address = person.address,
            isLead = person.isLead,
            isSupplier = person.isSupplier,
            customFields = person.customFields,
            archivedAt = person.archivedAt,
            createdAt = person.createdAt,
            updatedAt = person.updatedAt,
        )
    }
}

/** What the Details form edits (custom fields live in a [CustomFieldEdits] beside it). */
internal data class RecordForm(
    val text: Map<RecordTextField, String>,
    val ownerId: String?,
    val accountManagerId: String?,
    val status: String,
    val lifecycleStage: String?,
    val language: String,
    val tags: List<String>,
    val address: Address,
    val isLead: Boolean,
    val isSupplier: Boolean,
) {
    fun text(field: RecordTextField): String = text[field].orEmpty()

    fun with(field: RecordTextField, value: String): RecordForm = copy(text = text + (field to value))

    companion object {
        fun of(record: RecordModel) = RecordForm(
            text = record.text,
            ownerId = record.ownerId,
            accountManagerId = record.accountManagerId,
            status = record.status.orEmpty(),
            lifecycleStage = record.lifecycleStage,
            language = record.language.orEmpty(),
            tags = record.tags,
            address = record.address ?: Address(),
            isLead = record.isLead,
            isSupplier = record.isSupplier,
        )
    }
}

/** The same checks the API makes, so a save isn't refused for something the form can see. */
internal fun validateRecordForm(kind: RecordKind, form: RecordForm): Map<String, FieldError> =
    if (kind == RecordKind.COMPANY) {
        CrmLogic.validateCompanyDetails(
            form.text(RecordTextField.NAME),
            form.text(RecordTextField.EMAIL),
            form.text(RecordTextField.WEBSITE),
            form.text(RecordTextField.EMPLOYEE_COUNT),
        )
    } else {
        CrmLogic.validatePerson(form.text(RecordTextField.FIRST_NAME), form.text(RecordTextField.LAST_NAME), form.text(RecordTextField.EMAIL))
    }

/** The address to send: the form's, null to clear a stored one, or nothing. */
private fun addressChange(form: RecordForm, record: RecordModel): Change<Address>? = when {
    !form.address.isEmpty -> Change(form.address)
    record.address != null -> Change(null)
    else -> null
}

/** Only a changed stage: the API checks it against the current list, and a legacy value on the row would fail every other save. */
private fun lifecycleChange(form: RecordForm, record: RecordModel): Change<String>? =
    if (form.lifecycleStage == record.lifecycleStage) null else Change(form.lifecycleStage)

/** The API takes no null language: a cleared one is saved as an empty string. */
private fun languageToSave(form: RecordForm, record: RecordModel): String? =
    form.language.ifEmpty { if (record.language != null) "" else null }

/**
 * Everything the form edits, as a company update. [customFields] is the whole
 * merged map (the API replaces the stored set), null when the definitions
 * didn't load, so a failed load can't wipe the values.
 */
internal fun companyInput(form: RecordForm, record: RecordModel, customFields: CustomFieldValues?): CompanyInput = CompanyInput(
    name = form.text(RecordTextField.NAME),
    industry = form.text(RecordTextField.INDUSTRY),
    website = form.text(RecordTextField.WEBSITE),
    email = form.text(RecordTextField.EMAIL),
    phone = form.text(RecordTextField.PHONE),
    mobile = form.text(RecordTextField.MOBILE),
    description = form.text(RecordTextField.DESCRIPTION),
    status = form.status.ifEmpty { null },
    lifecycleStage = lifecycleChange(form, record),
    ownerId = form.ownerId?.let { Change(it) },
    accountManagerId = Change(form.accountManagerId),
    tags = form.tags,
    vatNumber = form.text(RecordTextField.VAT_NUMBER),
    registrationNumber = form.text(RecordTextField.REGISTRATION_NUMBER),
    employeeCount = form.text(RecordTextField.EMPLOYEE_COUNT),
    language = languageToSave(form, record),
    address = addressChange(form, record),
    isLead = form.isLead,
    isSupplier = form.isSupplier,
    customFields = customFields,
)

/** Everything the form edits, as a person update (see [companyInput]). */
internal fun personInput(form: RecordForm, record: RecordModel, customFields: CustomFieldValues?): PersonInput = PersonInput(
    firstName = form.text(RecordTextField.FIRST_NAME),
    lastName = form.text(RecordTextField.LAST_NAME),
    jobTitle = form.text(RecordTextField.JOB_TITLE),
    department = form.text(RecordTextField.DEPARTMENT),
    email = form.text(RecordTextField.EMAIL),
    phone = form.text(RecordTextField.PHONE),
    mobile = form.text(RecordTextField.MOBILE),
    notes = form.text(RecordTextField.NOTES),
    status = form.status.ifEmpty { null },
    lifecycleStage = lifecycleChange(form, record),
    ownerId = form.ownerId?.let { Change(it) },
    accountManagerId = Change(form.accountManagerId),
    tags = form.tags,
    language = languageToSave(form, record),
    linkedinUrl = form.text(RecordTextField.LINKEDIN_URL),
    address = addressChange(form, record),
    isLead = form.isLead,
    isSupplier = form.isSupplier,
    customFields = customFields,
)

/** Opening the phone's dialer, mail app, browser or a file viewer; nothing happens when no app can. */
internal object RecordIntents {
    fun dial(context: Context, number: String) = start(context, Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number.trim(), null)))

    fun email(context: Context, address: String) = start(context, Intent(Intent.ACTION_SENDTO, Uri.fromParts("mailto", address.trim(), null)))

    /** A website as typed (`acme.com`) gets `https://` in front. */
    fun web(context: Context, url: String) {
        val text = url.trim()
        val full = if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(text)) text else "https://$text"
        view(context, full)
    }

    fun view(context: Context, url: String) = start(context, Intent(Intent.ACTION_VIEW, url.toUri()))

    private fun start(context: Context, intent: Intent) {
        try {
            context.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            // No app on the phone handles it; the tap does nothing, as a link that can't open.
        }
    }
}

/** A failed write's message: the server's own when it sent one, else [fallback] (as the Expo app's `typeof res.error === 'string'`). */
internal object RecordErrors {
    fun message(error: Throwable, fallback: String): String =
        (error as? ApiException)?.takeIf { !it.isNetwork && it.code != null }?.message?.takeIf { it.isNotBlank() } ?: fallback
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

@Composable
internal fun recordFieldLabel(field: RecordTextField, kind: RecordKind): String {
    val company = kind == RecordKind.COMPANY
    return stringResource(
        when (field) {
            RecordTextField.NAME -> R.string.weldcrm_company_name
            RecordTextField.FIRST_NAME -> R.string.weldcrm_person_first_name
            RecordTextField.LAST_NAME -> R.string.weldcrm_person_last_name
            RecordTextField.JOB_TITLE -> R.string.weldcrm_person_job_title
            RecordTextField.DEPARTMENT -> R.string.weldcrm_records_department
            RecordTextField.WEBSITE -> R.string.weldcrm_company_website
            RecordTextField.LINKEDIN_URL -> R.string.weldcrm_records_linkedin
            RecordTextField.EMAIL -> if (company) R.string.weldcrm_company_email else R.string.weldcrm_person_email
            RecordTextField.PHONE -> if (company) R.string.weldcrm_company_phone else R.string.weldcrm_person_phone
            RecordTextField.MOBILE -> R.string.weldcrm_person_mobile
            RecordTextField.INDUSTRY -> R.string.weldcrm_company_industry
            RecordTextField.VAT_NUMBER -> R.string.weldcrm_records_vat_number
            RecordTextField.REGISTRATION_NUMBER -> R.string.weldcrm_records_registration_number
            RecordTextField.EMPLOYEE_COUNT -> R.string.weldcrm_records_employees
            RecordTextField.DESCRIPTION -> R.string.weldcrm_company_description
            RecordTextField.NOTES -> R.string.weldcrm_person_notes
        },
    )
}

/** A status's label: the option's, else the built-in one's; empty for none. */
@Composable
internal fun recordStatusLabel(value: String?, options: List<SheetOption>): String =
    if (value.isNullOrEmpty()) "" else options.firstOrNull { it.value == value }?.label ?: builtInStatusLabel(value)

/** A member's name, "Unknown" for one who left; empty for none. */
@Composable
internal fun recordMemberLabel(userId: String?, members: List<Member>?): String =
    if (userId.isNullOrEmpty()) "" else members?.firstOrNull { it.userId == userId }?.name ?: stringResource(R.string.weldcrm_common_unknown)

/** A group's title on the Details tab. */
@Composable
internal fun RecordSectionTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.fillMaxWidth().padding(top = Tokens.Spacing.s, bottom = Tokens.Spacing.xs),
    )
}

// ---------------------------------------------------------------------------
// Read-only
// ---------------------------------------------------------------------------

/** Every field of the record, in the platform's order: contact, details, about, custom fields, dates. */
@Composable
internal fun RecordDetailsView(record: RecordModel, defs: List<CustomFieldDefinition>?, members: List<Member>?, statusOptions: List<SheetOption>) {
    val context = LocalContext.current
    val company = record.kind == RecordKind.COMPANY
    Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)) {
        RecordSectionTitle(stringResource(R.string.weldcrm_records_contact))
        val email = record.email
        DetailRow(
            recordFieldLabel(RecordTextField.EMAIL, record.kind),
            email,
            onClick = if (email.isNotBlank()) ({ RecordIntents.email(context, email) }) else null,
            tag = "detail-email",
        )
        val phone = record.text(RecordTextField.PHONE)
        DetailRow(
            recordFieldLabel(RecordTextField.PHONE, record.kind),
            phone,
            onClick = if (phone.isNotBlank()) ({ RecordIntents.dial(context, phone) }) else null,
            tag = "detail-phone",
        )
        val mobile = record.text(RecordTextField.MOBILE)
        DetailRow(
            recordFieldLabel(RecordTextField.MOBILE, record.kind),
            mobile,
            onClick = if (mobile.isNotBlank()) ({ RecordIntents.dial(context, mobile) }) else null,
            tag = "detail-mobile",
        )
        val webField = if (company) RecordTextField.WEBSITE else RecordTextField.LINKEDIN_URL
        val web = record.text(webField)
        DetailRow(
            recordFieldLabel(webField, record.kind),
            web,
            onClick = if (web.isNotBlank()) ({ RecordIntents.web(context, web) }) else null,
            tag = if (company) "detail-website" else "detail-linkedin-url",
        )

        Spacer(Modifier.height(20.dp))
        RecordSectionTitle(stringResource(R.string.weldcrm_records_details))
        if (!company) {
            DetailRow(recordFieldLabel(RecordTextField.JOB_TITLE, record.kind), record.text(RecordTextField.JOB_TITLE), tag = "detail-job-title")
            DetailRow(recordFieldLabel(RecordTextField.DEPARTMENT, record.kind), record.text(RecordTextField.DEPARTMENT), tag = "detail-department")
        } else {
            DetailRow(recordFieldLabel(RecordTextField.INDUSTRY, record.kind), record.text(RecordTextField.INDUSTRY), tag = "detail-industry")
        }
        DetailRow(stringResource(R.string.weldcrm_records_owner), recordMemberLabel(record.ownerId, members), tag = "detail-owner")
        DetailRow(stringResource(R.string.weldcrm_records_manager), recordMemberLabel(record.accountManagerId, members), tag = "detail-account-manager")
        DetailRow(
            stringResource(if (company) R.string.weldcrm_company_status else R.string.weldcrm_person_status),
            recordStatusLabel(record.status, statusOptions),
            tag = "detail-status",
        )
        DetailRow(stringResource(R.string.weldcrm_records_lifecycle_stage), lifecycleLabel(record.lifecycleStage), tag = "detail-lifecycle-stage")
        DetailRow(stringResource(R.string.weldcrm_records_language), CrmLogic.languageName(record.language), tag = "detail-language")
        DetailRow(stringResource(R.string.weldcrm_records_tags), record.tags.joinToString(", "), tag = "detail-tags")
        if (company) {
            DetailRow(recordFieldLabel(RecordTextField.VAT_NUMBER, record.kind), record.text(RecordTextField.VAT_NUMBER), tag = "detail-vat-number")
            DetailRow(recordFieldLabel(RecordTextField.REGISTRATION_NUMBER, record.kind), record.text(RecordTextField.REGISTRATION_NUMBER), tag = "detail-registration-number")
            DetailRow(recordFieldLabel(RecordTextField.EMPLOYEE_COUNT, record.kind), record.text(RecordTextField.EMPLOYEE_COUNT), tag = "detail-employee-count")
        }
        val flags = listOfNotNull(
            if (record.isLead) stringResource(R.string.weldcrm_records_is_lead) else null,
            if (record.isSupplier) stringResource(R.string.weldcrm_records_is_supplier) else null,
        )
        DetailRow(stringResource(R.string.weldcrm_records_flags), flags.joinToString(", "), tag = "detail-flags")
        DetailRow(stringResource(R.string.weldcrm_records_address), CrmLogic.formatAddress(record.address), tag = "detail-address")

        val aboutField = if (company) RecordTextField.DESCRIPTION else RecordTextField.NOTES
        val about = record.text(aboutField)
        if (about.isNotBlank()) {
            Spacer(Modifier.height(20.dp))
            RecordSectionTitle(recordFieldLabel(aboutField, record.kind))
            Text(about, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.xs))
        }

        if (!defs.isNullOrEmpty()) {
            Spacer(Modifier.height(20.dp))
            RecordSectionTitle(stringResource(R.string.weldcrm_records_custom_fields))
            CustomFieldsView(defs, record.customFields, members)
        }

        Spacer(Modifier.height(20.dp))
        DetailRow(
            stringResource(if (company) R.string.weldcrm_company_created else R.string.weldcrm_person_created),
            timestampDay(record.createdAt),
            tag = "detail-created",
        )
        DetailRow(
            stringResource(if (company) R.string.weldcrm_company_last_updated else R.string.weldcrm_person_last_updated),
            timestampDay(record.updatedAt),
            tag = "detail-updated",
        )
    }
}

// ---------------------------------------------------------------------------
// Edit
// ---------------------------------------------------------------------------

private val COMPANY_FIELDS = listOf(
    RecordTextField.NAME, RecordTextField.WEBSITE, RecordTextField.EMAIL,
    RecordTextField.PHONE, RecordTextField.MOBILE, RecordTextField.INDUSTRY,
)
private val PERSON_FIELDS = listOf(
    RecordTextField.FIRST_NAME, RecordTextField.LAST_NAME, RecordTextField.JOB_TITLE, RecordTextField.DEPARTMENT,
    RecordTextField.EMAIL, RecordTextField.PHONE, RecordTextField.MOBILE, RecordTextField.LINKEDIN_URL,
)
private val COMPANY_REGISTRATION = listOf(RecordTextField.VAT_NUMBER, RecordTextField.REGISTRATION_NUMBER, RecordTextField.EMPLOYEE_COUNT)

private fun keyboardOf(field: RecordTextField): KeyboardType = when (field) {
    RecordTextField.WEBSITE, RecordTextField.LINKEDIN_URL -> KeyboardType.Uri
    RecordTextField.EMAIL -> KeyboardType.Email
    RecordTextField.PHONE, RecordTextField.MOBILE -> KeyboardType.Phone
    else -> KeyboardType.Text
}

private fun capitalizationOf(field: RecordTextField): KeyboardCapitalization = when (field) {
    RecordTextField.NAME, RecordTextField.FIRST_NAME, RecordTextField.LAST_NAME -> KeyboardCapitalization.Words
    RecordTextField.EMPLOYEE_COUNT -> KeyboardCapitalization.None
    else -> KeyboardCapitalization.Sentences
}

/** The address lines, in the platform's order, with their labels and tags. */
private data class AddressLine(val label: Int, val tag: String, val get: (Address) -> String?, val set: (Address, String) -> Address)

private val ADDRESS_LINES = listOf(
    AddressLine(R.string.weldcrm_records_address_fields_line1, "field-address-line1", { it.line1 }, { a, v -> a.copy(line1 = v) }),
    AddressLine(R.string.weldcrm_records_address_fields_line2, "field-address-line2", { it.line2 }, { a, v -> a.copy(line2 = v) }),
    AddressLine(R.string.weldcrm_records_address_fields_postal_code, "field-address-postal-code", { it.postalCode }, { a, v -> a.copy(postalCode = v) }),
    AddressLine(R.string.weldcrm_records_address_fields_city, "field-address-city", { it.city }, { a, v -> a.copy(city = v) }),
    AddressLine(R.string.weldcrm_records_address_fields_state, "field-address-state", { it.state }, { a, v -> a.copy(state = v) }),
    AddressLine(R.string.weldcrm_records_address_fields_country, "field-address-country", { it.country }, { a, v -> a.copy(country = v) }),
)

/**
 * The Details form: every built-in field in the platform's order, the
 * pickers' fields, tags, flags, the address, and the custom fields.
 * [serverErrors] holds messages the server gave for a field (a taken email).
 */
@Composable
internal fun RecordDetailsEdit(
    repository: CrmRepository,
    kind: RecordKind,
    form: RecordForm,
    onChange: (RecordForm) -> Unit,
    errors: Map<String, FieldError>,
    serverErrors: Map<String, String>,
    defs: List<CustomFieldDefinition>?,
    storedCustomFields: CustomFieldValues,
    customEdits: CustomFieldEdits?,
    members: List<Member>?,
    statusOptions: List<SheetOption>,
    onOpenPicker: (RecordDetailsPicker) -> Unit,
) {
    val company = kind == RecordKind.COMPANY

    @Composable
    fun textField(field: RecordTextField, required: Boolean = false, multiline: Boolean = false) {
        val label = recordFieldLabel(field, kind)
        val error = field.errorKey?.let { key -> serverErrors[key] ?: errorText(errors[key], label) }
        FormField(
            label = label,
            value = form.text(field),
            onChange = { onChange(form.with(field, it)) },
            required = required,
            error = error,
            keyboard = keyboardOf(field),
            capitalization = capitalizationOf(field),
            multiline = multiline,
            tag = field.tag,
        )
    }

    Column(Modifier.fillMaxWidth()) {
        (if (company) COMPANY_FIELDS else PERSON_FIELDS).forEach { field ->
            textField(field, required = field == RecordTextField.NAME || field == RecordTextField.FIRST_NAME)
        }
        SelectField(
            label = stringResource(R.string.weldcrm_records_owner),
            value = recordMemberLabel(form.ownerId, members),
            onClick = { onOpenPicker(RecordDetailsPicker.OWNER) },
            tag = "field-owner",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_records_manager),
            value = recordMemberLabel(form.accountManagerId, members),
            onClick = { onOpenPicker(RecordDetailsPicker.MANAGER) },
            onClear = { onChange(form.copy(accountManagerId = null)) },
            tag = "field-account-manager",
        )
        SelectField(
            label = stringResource(if (company) R.string.weldcrm_company_status else R.string.weldcrm_person_status),
            value = recordStatusLabel(form.status, statusOptions),
            color = statusOptions.firstOrNull { it.value == form.status }?.color,
            onClick = { onOpenPicker(RecordDetailsPicker.STATUS) },
            tag = "field-status",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_records_lifecycle_stage),
            value = lifecycleLabel(form.lifecycleStage),
            onClick = { onOpenPicker(RecordDetailsPicker.LIFECYCLE) },
            onClear = { onChange(form.copy(lifecycleStage = null)) },
            tag = "field-lifecycle-stage",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_records_language),
            value = CrmLogic.languageName(form.language),
            onClick = { onOpenPicker(RecordDetailsPicker.LANGUAGE) },
            onClear = { onChange(form.copy(language = "")) },
            tag = "field-language",
        )
        TagInput(
            label = stringResource(R.string.weldcrm_records_tags),
            value = form.tags,
            placeholder = stringResource(R.string.weldcrm_records_tags_placeholder),
            onChange = { onChange(form.copy(tags = it)) },
        )
        if (company) COMPANY_REGISTRATION.forEach { textField(it) }
        SwitchRow(stringResource(R.string.weldcrm_records_is_lead), form.isLead, { onChange(form.copy(isLead = it)) }, tag = "field-is-lead")
        SwitchRow(stringResource(R.string.weldcrm_records_is_supplier), form.isSupplier, { onChange(form.copy(isSupplier = it)) }, tag = "field-is-supplier")

        Spacer(Modifier.height(Tokens.Spacing.m))
        RecordSectionTitle(stringResource(R.string.weldcrm_records_address))
        ADDRESS_LINES.forEach { line ->
            FormField(
                label = stringResource(line.label),
                value = line.get(form.address).orEmpty(),
                onChange = { onChange(form.copy(address = line.set(form.address, it))) },
                capitalization = if (line.tag == "field-address-postal-code") KeyboardCapitalization.Characters else KeyboardCapitalization.Words,
                tag = line.tag,
            )
        }

        textField(if (company) RecordTextField.DESCRIPTION else RecordTextField.NOTES, multiline = true)

        if (!defs.isNullOrEmpty() && customEdits != null) {
            Spacer(Modifier.height(Tokens.Spacing.m))
            RecordSectionTitle(stringResource(R.string.weldcrm_records_custom_fields))
            CustomFieldsEdit(repository, defs, storedCustomFields, customEdits, members)
        }
    }
}
