package com.weldsuite.weldcrm.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import com.weldsuite.weldcrm.CompanyInput
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.DuplicatePersonException
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.PersonInput
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// The create forms for a company and a person (the Expo app's
// `app/company/new.tsx` and `app/person/new.tsx`).

/** A new company: name, industry, website, email, phone, employees and whether it's a lead. */
@Composable
fun NewCompanyScreen(repository: CrmRepository, nav: CrmNav) {
    val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf("") }
    var industry by rememberSaveable { mutableStateOf("") }
    var website by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var employeeCount by rememberSaveable { mutableStateOf("") }
    var isLead by rememberSaveable { mutableStateOf(false) }
    var errors by remember { mutableStateOf<Map<String, FieldError>>(emptyMap()) }
    var submitting by remember { mutableStateOf(false) }
    val createdToast = stringResource(R.string.weldcrm_company_created_toast)
    val createFailed = stringResource(R.string.weldcrm_company_create_failed)

    val nameLabel = stringResource(R.string.weldcrm_company_name)
    val websiteLabel = stringResource(R.string.weldcrm_company_website)
    val emailLabel = stringResource(R.string.weldcrm_company_email)
    val employeesLabel = stringResource(R.string.weldcrm_records_employees)

    val submit: () -> Unit = submit@{
        if (submitting) return@submit
        val found = CrmLogic.validateCompanyDetails(name, email, website, employeeCount)
        errors = found
        if (found.isNotEmpty()) return@submit
        submitting = true
        scope.launch {
            try {
                val id = repository.createCompany(
                    CompanyInput(
                        name = name.trim(),
                        industry = CrmLogic.optionalText(industry),
                        website = CrmLogic.optionalText(website),
                        email = CrmLogic.optionalText(email),
                        phone = CrmLogic.optionalText(phone),
                        employeeCount = CrmLogic.optionalText(employeeCount),
                        isLead = if (isLead) true else null,
                    ),
                )
                nav.notify(createdToast)
                nav.replace(CrmRoute.Company(id, name.trim()))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                nav.notify(RecordErrors.message(error, createFailed))
            } finally {
                submitting = false
            }
        }
    }

    FormScreen(
        title = stringResource(R.string.weldcrm_company_new_title),
        onBack = nav.back,
        submitLabel = stringResource(R.string.weldcrm_common_create),
        submitting = submitting,
        onSubmit = { submit() },
    ) {
        FormField(
            label = nameLabel,
            value = name,
            onChange = { name = it },
            placeholder = stringResource(R.string.weldcrm_company_name_placeholder),
            required = true,
            error = errorText(errors["name"], nameLabel),
            capitalization = KeyboardCapitalization.Words,
            tag = "field-name",
        )
        FormField(
            label = stringResource(R.string.weldcrm_company_industry),
            value = industry,
            onChange = { industry = it },
            placeholder = stringResource(R.string.weldcrm_company_industry_placeholder),
            tag = "field-industry",
        )
        FormField(
            label = websiteLabel,
            value = website,
            onChange = { website = it },
            placeholder = stringResource(R.string.weldcrm_company_website_placeholder),
            error = errorText(errors["website"], websiteLabel),
            keyboard = KeyboardType.Uri,
            tag = "field-website",
        )
        FormField(
            label = emailLabel,
            value = email,
            onChange = { email = it },
            placeholder = stringResource(R.string.weldcrm_company_email_placeholder),
            error = errorText(errors["email"], emailLabel),
            keyboard = KeyboardType.Email,
            tag = "field-email",
        )
        FormField(
            label = stringResource(R.string.weldcrm_company_phone),
            value = phone,
            onChange = { phone = it },
            placeholder = stringResource(R.string.weldcrm_company_phone_placeholder),
            keyboard = KeyboardType.Phone,
            tag = "field-phone",
        )
        FormField(
            label = employeesLabel,
            value = employeeCount,
            onChange = { employeeCount = it },
            placeholder = stringResource(R.string.weldcrm_records_employees_placeholder),
            error = errorText(errors["employeeCount"], employeesLabel),
            capitalization = KeyboardCapitalization.None,
            tag = "field-employee-count",
        )
        SwitchRow(stringResource(R.string.weldcrm_records_is_lead), isLead, { isLead = it }, tag = "field-is-lead")
        BottomSpace()
    }
}

/**
 * A new person; [companyId] and [companyName] preselect the company they work
 * at. An email someone in the CRM already has offers that person instead.
 */
@Composable
fun NewPersonScreen(repository: CrmRepository, companyId: String?, companyName: String?, nav: CrmNav) {
    val scope = rememberCoroutineScope()
    var firstName by rememberSaveable { mutableStateOf("") }
    var lastName by rememberSaveable { mutableStateOf("") }
    var jobTitle by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var mobile by rememberSaveable { mutableStateOf("") }
    var isLead by rememberSaveable { mutableStateOf(false) }
    var companyIdValue by rememberSaveable { mutableStateOf(companyId) }
    var companyNameValue by rememberSaveable { mutableStateOf(companyName) }
    var picking by remember { mutableStateOf(false) }
    var duplicateOf by remember { mutableStateOf<String?>(null) }
    var errors by remember { mutableStateOf<Map<String, FieldError>>(emptyMap()) }
    var submitting by remember { mutableStateOf(false) }
    val createdToast = stringResource(R.string.weldcrm_person_created_toast)
    val createFailed = stringResource(R.string.weldcrm_person_create_failed)

    val firstNameLabel = stringResource(R.string.weldcrm_person_first_name)
    val emailLabel = stringResource(R.string.weldcrm_person_email)

    val submit: () -> Unit = submit@{
        if (submitting) return@submit
        val found = CrmLogic.validatePerson(firstName, lastName, email)
        errors = found
        if (found.isNotEmpty()) return@submit
        submitting = true
        scope.launch {
            try {
                val id = repository.createPerson(
                    PersonInput(
                        firstName = CrmLogic.optionalText(firstName),
                        lastName = CrmLogic.optionalText(lastName),
                        jobTitle = CrmLogic.optionalText(jobTitle),
                        email = CrmLogic.optionalText(email),
                        phone = CrmLogic.optionalText(phone),
                        mobile = CrmLogic.optionalText(mobile),
                        isLead = if (isLead) true else null,
                        companyId = companyIdValue,
                    ),
                )
                nav.notify(createdToast)
                nav.replace(CrmRoute.Person(id, CrmLogic.resolveName(firstName = firstName.trim(), lastName = lastName.trim(), email = email.trim()).ifEmpty { null }))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (duplicate: DuplicatePersonException) {
                // Someone in the CRM already has this email: offer them instead of a duplicate, like the web.
                duplicateOf = duplicate.existingPersonId
            } catch (error: Exception) {
                nav.notify(RecordErrors.message(error, createFailed))
            } finally {
                submitting = false
            }
        }
    }

    FormScreen(
        title = stringResource(R.string.weldcrm_person_new_title),
        onBack = nav.back,
        submitLabel = stringResource(R.string.weldcrm_common_create),
        submitting = submitting,
        onSubmit = { submit() },
    ) {
        FormField(
            label = firstNameLabel,
            value = firstName,
            onChange = { firstName = it },
            placeholder = stringResource(R.string.weldcrm_person_first_name_placeholder),
            required = true,
            error = errorText(errors["firstName"], firstNameLabel),
            capitalization = KeyboardCapitalization.Words,
            tag = "field-first-name",
        )
        FormField(
            label = stringResource(R.string.weldcrm_person_last_name),
            value = lastName,
            onChange = { lastName = it },
            placeholder = stringResource(R.string.weldcrm_person_last_name_placeholder),
            capitalization = KeyboardCapitalization.Words,
            tag = "field-last-name",
        )
        FormField(
            label = stringResource(R.string.weldcrm_person_job_title),
            value = jobTitle,
            onChange = { jobTitle = it },
            placeholder = stringResource(R.string.weldcrm_person_job_title_placeholder),
            tag = "field-job-title",
        )
        FormField(
            label = emailLabel,
            value = email,
            onChange = { email = it },
            placeholder = stringResource(R.string.weldcrm_person_email_placeholder),
            error = errorText(errors["email"], emailLabel),
            keyboard = KeyboardType.Email,
            tag = "field-email",
        )
        FormField(
            label = stringResource(R.string.weldcrm_person_phone),
            value = phone,
            onChange = { phone = it },
            placeholder = stringResource(R.string.weldcrm_person_phone_placeholder),
            keyboard = KeyboardType.Phone,
            tag = "field-phone",
        )
        FormField(
            label = stringResource(R.string.weldcrm_person_mobile),
            value = mobile,
            onChange = { mobile = it },
            placeholder = stringResource(R.string.weldcrm_person_mobile_placeholder),
            keyboard = KeyboardType.Phone,
            tag = "field-mobile",
        )
        SwitchRow(stringResource(R.string.weldcrm_records_is_lead), isLead, { isLead = it }, tag = "field-is-lead")
        SelectField(
            label = stringResource(R.string.weldcrm_person_company),
            value = if (companyIdValue != null) companyNameValue.orEmpty().ifEmpty { stringResource(R.string.weldcrm_common_unknown) } else null,
            placeholder = stringResource(R.string.weldcrm_person_select_company),
            onClick = { picking = true },
            onClear = {
                companyIdValue = null
                companyNameValue = null
            },
            tag = "field-company",
        )
        BottomSpace()
    }

    if (picking) {
        RecordPickerSheet(
            repository = repository,
            kind = RecordKind.COMPANY,
            onSelect = { picked ->
                companyIdValue = picked.ref.id
                companyNameValue = picked.ref.name
                picking = false
            },
            onDismiss = { picking = false },
        )
    }

    duplicateOf?.let { existing ->
        ConfirmDialog(
            title = stringResource(R.string.weldcrm_person_duplicate_title),
            message = stringResource(R.string.weldcrm_person_duplicate_message),
            confirm = stringResource(R.string.weldcrm_person_open_existing),
            onConfirm = {
                duplicateOf = null
                nav.replace(CrmRoute.Person(existing))
            },
            onDismiss = { duplicateOf = null },
        )
    }
}
