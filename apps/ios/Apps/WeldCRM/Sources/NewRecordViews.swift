import SwiftUI
import WeldCore
import WeldUI

// The create forms for a company and a person: `ui/NewRecordScreens.kt` in
// the Android app (the Expo app's `app/company/new.tsx` and
// `app/person/new.tsx`).

/// A new company: name, industry, website, email, phone, employees and
/// whether it's a lead. `NewCompanyScreen(repository, nav)`.
struct NewCompanyView: View {
    let store: CRMStore
    let nav: CRMNav

    @State private var name = ""
    @State private var industry = ""
    @State private var website = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var employeeCount = ""
    @State private var isLead = false
    @State private var errors: [String: FieldError] = [:]
    @State private var submitting = false

    var body: some View {
        FormScreen(
            CRMStrings.companyNewTitle,
            submitLabel: CRMStrings.commonCreate,
            submitting: submitting,
            onSubmit: submit
        ) {
            FormField(
                CRMStrings.companyName,
                text: $name,
                placeholder: CRMStrings.companyNamePlaceholder,
                required: true,
                error: errorText(errors["name"], field: CRMStrings.companyName),
                capitalization: .words,
                tag: "field-name"
            )
            FormField(
                CRMStrings.companyIndustry,
                text: $industry,
                placeholder: CRMStrings.companyIndustryPlaceholder,
                tag: "field-industry"
            )
            FormField(
                CRMStrings.companyWebsite,
                text: $website,
                placeholder: CRMStrings.companyWebsitePlaceholder,
                error: errorText(errors["website"], field: CRMStrings.companyWebsite),
                keyboard: .URL,
                tag: "field-website"
            )
            FormField(
                CRMStrings.companyEmail,
                text: $email,
                placeholder: CRMStrings.companyEmailPlaceholder,
                error: errorText(errors["email"], field: CRMStrings.companyEmail),
                keyboard: .emailAddress,
                tag: "field-email"
            )
            FormField(
                CRMStrings.companyPhone,
                text: $phone,
                placeholder: CRMStrings.companyPhonePlaceholder,
                keyboard: .phonePad,
                tag: "field-phone"
            )
            FormField(
                CRMStrings.recordsEmployees,
                text: $employeeCount,
                placeholder: CRMStrings.recordsEmployeesPlaceholder,
                error: errorText(errors["employeeCount"], field: CRMStrings.recordsEmployees),
                capitalization: .never,
                tag: "field-employee-count"
            )
            SwitchRow(CRMStrings.recordsIsLead, isOn: $isLead, tag: "field-is-lead")
            BottomSpace()
        }
    }

    private func submit() {
        if submitting { return }
        let found = CRMLogic.validateCompanyDetails(name: name, email: email, website: website, employees: employeeCount)
        errors = found
        guard found.isEmpty else { return }
        submitting = true
        let input = CompanyInput(
            name: name.trimmed,
            industry: CRMLogic.optionalText(industry),
            website: CRMLogic.optionalText(website),
            email: CRMLogic.optionalText(email),
            phone: CRMLogic.optionalText(phone),
            employeeCount: CRMLogic.optionalText(employeeCount),
            isLead: isLead ? true : nil
        )
        let createdName = name.trimmed
        Task {
            do {
                let id = try await store.createCompany(input)
                nav.notify(CRMStrings.companyCreatedToast)
                nav.replace(.company(id: id, name: createdName))
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.companyCreateFailed))
            }
            submitting = false
        }
    }
}

/// A new person; `companyId` and `companyName` preselect the company they
/// work at. An email someone in the CRM already has offers that person
/// instead. `NewPersonScreen(repository, companyId, companyName, nav)`.
struct NewPersonView: View {
    let store: CRMStore
    let companyId: String?
    let companyName: String?
    let nav: CRMNav

    @State private var firstName = ""
    @State private var lastName = ""
    @State private var jobTitle = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var mobile = ""
    @State private var isLead = false
    @State private var companyIdValue: String?
    @State private var companyNameValue: String?
    @State private var picking = false
    @State private var duplicateOf: String?
    @State private var errors: [String: FieldError] = [:]
    @State private var submitting = false

    init(store: CRMStore, companyId: String?, companyName: String?, nav: CRMNav) {
        self.store = store
        self.companyId = companyId
        self.companyName = companyName
        self.nav = nav
        _companyIdValue = State(initialValue: companyId)
        _companyNameValue = State(initialValue: companyName)
    }

    /// The chosen company's name ("Unknown" without one); nil while none is chosen.
    private var companyLabel: String? {
        guard companyIdValue != nil else { return nil }
        guard let name = companyNameValue, !name.isEmpty else { return CRMStrings.commonUnknown }
        return name
    }

    var body: some View {
        FormScreen(
            CRMStrings.personNewTitle,
            submitLabel: CRMStrings.commonCreate,
            submitting: submitting,
            onSubmit: submit
        ) {
            FormField(
                CRMStrings.personFirstName,
                text: $firstName,
                placeholder: CRMStrings.personFirstNamePlaceholder,
                required: true,
                error: errorText(errors["firstName"], field: CRMStrings.personFirstName),
                capitalization: .words,
                tag: "field-first-name"
            )
            FormField(
                CRMStrings.personLastName,
                text: $lastName,
                placeholder: CRMStrings.personLastNamePlaceholder,
                capitalization: .words,
                tag: "field-last-name"
            )
            FormField(
                CRMStrings.personJobTitle,
                text: $jobTitle,
                placeholder: CRMStrings.personJobTitlePlaceholder,
                tag: "field-job-title"
            )
            FormField(
                CRMStrings.personEmail,
                text: $email,
                placeholder: CRMStrings.personEmailPlaceholder,
                error: errorText(errors["email"], field: CRMStrings.personEmail),
                keyboard: .emailAddress,
                tag: "field-email"
            )
            FormField(
                CRMStrings.personPhone,
                text: $phone,
                placeholder: CRMStrings.personPhonePlaceholder,
                keyboard: .phonePad,
                tag: "field-phone"
            )
            FormField(
                CRMStrings.personMobile,
                text: $mobile,
                placeholder: CRMStrings.personMobilePlaceholder,
                keyboard: .phonePad,
                tag: "field-mobile"
            )
            SwitchRow(CRMStrings.recordsIsLead, isOn: $isLead, tag: "field-is-lead")
            SelectField(
                CRMStrings.personCompany,
                value: companyLabel,
                placeholder: CRMStrings.personSelectCompany,
                onClear: {
                    companyIdValue = nil
                    companyNameValue = nil
                },
                tag: "field-company"
            ) {
                picking = true
            }
            BottomSpace()
        }
        .sheet(isPresented: $picking) {
            RecordPickerSheet(store: store, kind: .company) { picked in
                companyIdValue = picked.ref.id
                companyNameValue = picked.ref.name
                picking = false
            }
        }
        .confirmDialog(
            item: $duplicateOf,
            title: { _ in CRMStrings.personDuplicateTitle },
            message: { _ in CRMStrings.personDuplicateMessage },
            confirm: CRMStrings.personOpenExisting
        ) { existing in
            nav.replace(.person(id: existing))
        }
    }

    private func submit() {
        if submitting { return }
        let found = CRMLogic.validatePerson(firstName: firstName, lastName: lastName, email: email)
        errors = found
        guard found.isEmpty else { return }
        submitting = true
        let input = PersonInput(
            firstName: CRMLogic.optionalText(firstName),
            lastName: CRMLogic.optionalText(lastName),
            jobTitle: CRMLogic.optionalText(jobTitle),
            email: CRMLogic.optionalText(email),
            phone: CRMLogic.optionalText(phone),
            mobile: CRMLogic.optionalText(mobile),
            isLead: isLead ? true : nil,
            companyId: companyIdValue
        )
        let createdName = CRMLogic.resolveName(firstName: firstName.trimmed, lastName: lastName.trimmed, email: email.trimmed)
        Task {
            do {
                let id = try await store.createPerson(input)
                nav.notify(CRMStrings.personCreatedToast)
                nav.replace(.person(id: id, name: createdName.isEmpty ? nil : createdName))
            } catch let duplicate as DuplicatePersonError {
                // Someone in the CRM already has this email: offer them instead of a duplicate, like the web.
                duplicateOf = duplicate.existingPersonID
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.personCreateFailed))
            }
            submitting = false
        }
    }
}
