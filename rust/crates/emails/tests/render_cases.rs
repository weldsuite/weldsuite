//! Rust renders every case the TypeScript renderer rendered: the preview
//! props of each exported template (`fixtures/render-cases.json`, written by
//! `pnpm rust:emails` with `renderEmail`). Subject, HTML and plain text must
//! match byte for byte.

use serde::Deserialize;
use serde_json::Value;
use weldsuite_emails::booking::{BookingEmail, BookingKind, BookingLocation};
use weldsuite_emails::calendar::{CalendarEventEmail, CalendarEventKind};
use weldsuite_emails::commerce::{
    ApprovalDecided, ApprovalRequested, BuyerInvitation, OrderConfirmation, OrderConfirmationLine,
    PaymentLink,
};
use weldsuite_emails::desk::{
    DeskReport, DeskReportAgent, DeskReportBacklog, DeskReportChart, DeskReportKpi,
    DeskReportPoint, KpiKey,
};
use weldsuite_emails::flow::{
    DigestTask, FlowDigest, FlowPortalInvitation, FlowStatusReport, Overall,
};
use weldsuite_emails::meet::MeetInvitation;
use weldsuite_emails::portal::PortalSignIn;
use weldsuite_emails::reach::{AccessApproved, AccessRejected, ApprovedLimits};
use weldsuite_emails::sign::{SignCompleted, SignRequest};
use weldsuite_emails::workspace::{
    WorkspaceExport, WorkspaceInvitation, WorkspaceStorage, WorkspaceUnused,
};
use weldsuite_emails::{
    EmailBrand, EmailLocale, EndTime, RenderedEmail, ai, auth, billing, booking, calendar,
    commerce, desk, flow, forms, hr, meet, panel, panel_monitor, portal, reach, sign, workspace,
};

#[derive(Deserialize)]
struct Case {
    template: String,
    preview: String,
    locale: String,
    brand: Value,
    props: Value,
    expected: Expected,
}

#[derive(Deserialize)]
struct Expected {
    subject: String,
    html: String,
    text: String,
}

fn brand(value: &Value) -> EmailBrand {
    let text = |key: &str| value[key].as_str().map(str::to_owned);
    match value["kind"].as_str() {
        Some("workspace") => EmailBrand::Workspace {
            name: text("name").unwrap_or_default(),
            logo_url: text("logoUrl"),
            accent_color: text("accentColor"),
        },
        _ => EmailBrand::WeldSuite {
            module: text("module"),
        },
    }
}

fn s(props: &Value, key: &str) -> String {
    props[key].as_str().unwrap_or_default().to_owned()
}

fn list(props: &Value, key: &str) -> Vec<String> {
    props[key]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// `Array<{ question, answer }>` (WeldForms' answers).
fn answers(value: &Value) -> Vec<forms::QuestionAnswer> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .map(|item| forms::QuestionAnswer {
                    question: item["question"].as_str().unwrap_or_default().to_owned(),
                    answer: item["answer"].as_str().unwrap_or_default().to_owned(),
                })
                .collect()
        })
        .unwrap_or_default()
}

#[allow(
    clippy::too_many_lines,
    reason = "one arm per exported template, each building its props"
)]
fn render(case: &Case) -> RenderedEmail {
    let locale = EmailLocale::from_tag(&case.locale);
    assert_eq!(
        locale.as_str(),
        case.locale,
        "no Rust email catalog for {}: run `pnpm rust:emails`",
        case.locale
    );
    let brand = brand(&case.brand);
    let p = &case.props;
    let opt = |key: &str| p[key].as_str().map(str::to_owned);
    let result = match case.template.as_str() {
        "sign.request" => sign::request(
            locale,
            &brand,
            &SignRequest {
                sender_name: s(p, "senderName"),
                title: s(p, "title"),
                message: opt("message"),
                url: s(p, "url"),
                expires_at: opt("expiresAt"),
                time_zone: opt("timeZone"),
                reminder: p["reminder"].as_bool().unwrap_or(false),
            },
        ),
        "sign.code" => sign::code(
            locale,
            &brand,
            &s(p, "title"),
            &s(p, "code"),
            p["expiresInMinutes"]
                .as_u64()
                .and_then(|m| u32::try_from(m).ok()),
        ),
        "forms.code" => forms::code(
            locale,
            &brand,
            &s(p, "title"),
            &s(p, "code"),
            p["expiresInMinutes"]
                .as_u64()
                .and_then(|m| u32::try_from(m).ok()),
        ),
        "forms.invite" => forms::invite(
            locale,
            &brand,
            &forms::InviteProps {
                sender_name: p["senderName"].as_str().unwrap_or_default(),
                title: p["title"].as_str().unwrap_or_default(),
                subject: p["subject"].as_str(),
                message: p["message"].as_str(),
                url: p["url"].as_str().unwrap_or_default(),
                closes_at: p["closesAt"].as_str(),
                time_zone: p["timeZone"].as_str(),
                reminder: p["reminder"].as_bool().unwrap_or(false),
            },
        ),
        "forms.receipt" => forms::receipt(
            locale,
            &brand,
            &s(p, "title"),
            p["number"].as_i64(),
            &answers(&p["answers"]),
        ),
        "forms.response" => forms::response(
            locale,
            &brand,
            &s(p, "title"),
            p["number"].as_i64(),
            p["respondent"].as_str(),
            p["answers"]
                .is_array()
                .then(|| answers(&p["answers"]))
                .as_deref(),
            &s(p, "url"),
        ),
        "forms.digest" => forms::digest(
            locale,
            &brand,
            &s(p, "title"),
            &s(p, "workspaceName"),
            p["count"].as_i64().unwrap_or_default(),
            &p["responses"]
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .map(|item| forms::DigestItem {
                            number: item["number"].as_i64(),
                            respondent: item["respondent"].as_str().map(str::to_owned),
                            summary: item["summary"].as_str().map(str::to_owned),
                        })
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default(),
            &s(p, "url"),
        ),
        "forms.quota" => forms::quota(
            locale,
            &brand,
            &s(p, "workspaceName"),
            p["percent"]
                .as_u64()
                .and_then(|n| u8::try_from(n).ok())
                .unwrap_or_default(),
            p["used"].as_i64().unwrap_or_default(),
            p["limit"].as_i64().unwrap_or_default(),
            &s(p, "resetsAt"),
            &s(p, "url"),
        ),
        "sign.completed" => sign::completed(
            locale,
            &brand,
            &SignCompleted {
                title: s(p, "title"),
                signers: list(p, "signers"),
                attached: p["attached"].as_bool().unwrap_or(false),
                url: opt("url"),
                for_sender: p["forSender"].as_bool().unwrap_or(false),
            },
        ),
        "sign.declined" => sign::declined(
            locale,
            &brand,
            &s(p, "title"),
            &s(p, "declinedBy"),
            &s(p, "reason"),
            &s(p, "url"),
        ),
        "sign.voided" => sign::voided(
            locale,
            &brand,
            &s(p, "senderName"),
            &s(p, "title"),
            &s(p, "reason"),
        ),
        "sign.expired" => sign::expired(
            locale,
            &brand,
            &s(p, "title"),
            &list(p, "unsigned"),
            &s(p, "url"),
        ),
        "calendar.event" => calendar::event(locale, &brand, &calendar_props(p)),
        "booking" => booking::booking(locale, &brand, &booking_props(p)),
        "desk.report" => desk::report(locale, &brand, &desk_report_props(p)),
        "portal.sign-in" => portal::sign_in(
            locale,
            &brand,
            &PortalSignIn {
                portal_name: s(p, "portalName"),
                code: s(p, "code"),
                url: opt("url"),
                expires_in_minutes: p["expiresInMinutes"]
                    .as_u64()
                    .and_then(|m| u32::try_from(m).ok()),
            },
        ),
        "flow.status-report" => flow::status_report(
            locale,
            &brand,
            &FlowStatusReport {
                recipient_name: opt("recipientName"),
                project_name: s(p, "projectName"),
                period_label: s(p, "periodLabel"),
                overall: p["overall"]
                    .as_str()
                    .and_then(Overall::parse)
                    .unwrap_or_default(),
                summary: s(p, "summary"),
                published_by: opt("publishedBy"),
                url: s(p, "url"),
            },
        ),
        "flow.portal-invitation" => flow::portal_invitation(
            locale,
            &brand,
            &FlowPortalInvitation {
                contact_name: opt("contactName"),
                project_name: s(p, "projectName"),
                invited_by: opt("invitedBy"),
                workspace_name: s(p, "workspaceName"),
                url: s(p, "url"),
            },
        ),
        "flow.digest" => {
            let tasks = |key: &str| -> Vec<DigestTask> {
                p[key]
                    .as_array()
                    .map(|items| {
                        items
                            .iter()
                            .map(|task| DigestTask {
                                title: s(task, "title"),
                                project_name: task["projectName"].as_str().map(str::to_owned),
                                personal: task["personal"].as_bool().unwrap_or(false),
                                due_date: s(task, "dueDate"),
                                url: s(task, "url"),
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            };
            flow::digest(
                locale,
                &brand,
                &FlowDigest {
                    first_name: s(p, "firstName"),
                    workspace_name: s(p, "workspaceName"),
                    overdue: tasks("overdue"),
                    due_today: tasks("dueToday"),
                    due_this_week: tasks("dueThisWeek"),
                    timezone: opt("timezone"),
                    date: s(p, "date"),
                    tasks_url: s(p, "tasksUrl"),
                    settings_url: s(p, "settingsUrl"),
                },
            )
        }
        "commerce.buyer-invitation" => commerce::buyer_invitation(
            locale,
            &brand,
            &BuyerInvitation {
                shop_name: s(p, "shopName"),
                company_name: s(p, "companyName"),
                inviter_name: opt("inviterName"),
                role: s(p, "role"),
                shop_url: opt("shopUrl"),
            },
        ),
        "commerce.order-confirmation" => commerce::order_confirmation(
            locale,
            &brand,
            &OrderConfirmation {
                shop_name: s(p, "shopName"),
                order_number: s(p, "orderNumber"),
                currency: s(p, "currency"),
                lines: p["lines"]
                    .as_array()
                    .map(|lines| {
                        lines
                            .iter()
                            .map(|line| OrderConfirmationLine {
                                name: s(line, "name"),
                                quantity: line["quantity"].as_i64().unwrap_or_default(),
                                total: s(line, "total"),
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
                subtotal: s(p, "subtotal"),
                shipping_total: s(p, "shippingTotal"),
                tax_total: s(p, "taxTotal"),
                total: s(p, "total"),
                order_url: opt("orderUrl"),
                awaiting_approval: p["awaitingApproval"].as_bool().unwrap_or(false),
                on_invoice: p["onInvoice"].as_bool().unwrap_or(false),
            },
        ),
        "commerce.payment-link" => commerce::payment_link(
            locale,
            &brand,
            &PaymentLink {
                shop_name: s(p, "shopName"),
                order_number: s(p, "orderNumber"),
                currency: s(p, "currency"),
                total: s(p, "total"),
                payment_url: s(p, "paymentUrl"),
            },
        ),
        "commerce.approval-requested" => commerce::approval_requested(
            locale,
            &brand,
            &ApprovalRequested {
                shop_name: s(p, "shopName"),
                order_number: s(p, "orderNumber"),
                currency: s(p, "currency"),
                total: s(p, "total"),
                requested_by: s(p, "requestedBy"),
                company_name: opt("companyName"),
                reason: s(p, "reason"),
                shop_url: opt("shopUrl"),
            },
        ),
        "commerce.approval-decided" => commerce::approval_decided(
            locale,
            &brand,
            &ApprovalDecided {
                shop_name: s(p, "shopName"),
                order_number: s(p, "orderNumber"),
                currency: s(p, "currency"),
                total: s(p, "total"),
                approved: p["approved"].as_bool().unwrap_or(false),
                decided_by: opt("decidedBy"),
                comment: opt("comment"),
                payment_url: opt("paymentUrl"),
            },
        ),
        "hr.payslip-ready" => hr::payslip_ready(
            locale,
            &brand,
            &hr::PayslipReady {
                recipient_name: opt("recipientName"),
                employer_name: s(p, "employerName"),
                pay_date: s(p, "payDate"),
                url: opt("url"),
            },
        ),
        "ai.provider-enabled" => ai::provider_enabled(
            locale,
            &brand,
            &ai::ProviderEnabled {
                recipient_name: opt("recipientName"),
                workspace_name: s(p, "workspaceName"),
                provider_name: s(p, "providerName"),
                enabled_by: s(p, "enabledBy"),
                own_key: p["keySource"].as_str() == Some("own"),
                settings_url: s(p, "settingsUrl"),
            },
        ),
        "billing.dunning" => billing::dunning(
            locale,
            &brand,
            &billing::Dunning {
                kind: match p["kind"].as_str() {
                    Some("reminder") => billing::DunningKind::Reminder,
                    Some("ended") => billing::DunningKind::Ended,
                    Some("upcoming") => billing::DunningKind::Upcoming,
                    _ => billing::DunningKind::Failed,
                },
                workspace_name: s(p, "workspaceName"),
                plan_name: s(p, "planName"),
                amount: s(p, "amount"),
                ends_on: s(p, "endsOn"),
                url: s(p, "url"),
                no_method: p["noMethod"].as_bool() == Some(true),
                paid_plan_required: p["paidPlanRequired"].as_bool() == Some(true),
            },
        ),
        "billing.trial" => billing::trial(
            locale,
            &brand,
            &billing::Trial {
                kind: match p["kind"].as_str() {
                    Some("deletion") => billing::TrialKind::Deletion,
                    _ => billing::TrialKind::Ending,
                },
                workspace_name: s(p, "workspaceName"),
                plan_name: s(p, "planName"),
                seats: s(p, "seats"),
                yearly: p["yearly"].as_bool() == Some(true),
                amount: s(p, "amount"),
                date: s(p, "date"),
                url: s(p, "url"),
                trial: p["trial"].as_bool() == Some(true),
            },
        ),
        "billing.order" => billing::order(
            locale,
            &brand,
            &billing::Order {
                kind: match p["kind"].as_str() {
                    Some("subscribed") => billing::OrderKind::Subscribed,
                    Some("withdrawn") => billing::OrderKind::Withdrawn,
                    Some("stopped") => billing::OrderKind::Stopped,
                    Some("renewal") => billing::OrderKind::Renewal,
                    Some("extraOrdered") => billing::OrderKind::ExtraOrdered,
                    Some("extraWithdrawn") => billing::OrderKind::ExtraWithdrawn,
                    _ => billing::OrderKind::TrialStarted,
                },
                workspace_name: s(p, "workspaceName"),
                plan_name: s(p, "planName"),
                yearly: p["yearly"].as_bool() == Some(true),
                amount: s(p, "amount"),
                paid: s(p, "paid"),
                refund: p["refund"].as_bool() == Some(true),
                ordered_on: s(p, "orderedOn"),
                date: s(p, "date"),
                withdraw_until: s(p, "withdrawUntil"),
                url: s(p, "url"),
                contact: s(p, "contact"),
                terms_url: p["termsUrl"].as_str().map(str::to_owned),
            },
        ),
        "workspace.guardian-consent" => workspace::guardian_consent(
            locale,
            &brand,
            &workspace::GuardianConsent {
                workspace_name: s(p, "workspaceName"),
                child_name: s(p, "childName"),
                child_email: s(p, "childEmail"),
                team_url: s(p, "teamUrl"),
            },
        ),
        "billing.wallet" => billing::wallet(
            locale,
            &brand,
            &billing::Wallet {
                kind: match p["kind"].as_str() {
                    Some("planUsed") => billing::WalletKind::PlanUsed,
                    Some("autoTopUpFailed") => billing::WalletKind::AutoTopUpFailed,
                    Some("numbersRenewal") => billing::WalletKind::NumbersRenewal,
                    _ => billing::WalletKind::Empty,
                },
                workspace_name: s(p, "workspaceName"),
                renews_on: s(p, "renewsOn"),
                credits: s(p, "credits"),
                url: s(p, "url"),
            },
        ),
        "billing.usage" => billing::usage(
            locale,
            &brand,
            &billing::Usage {
                full: p["full"].as_bool().unwrap_or_default(),
                stops: p["stops"].as_bool().unwrap_or_default(),
                workspace_name: s(p, "workspaceName"),
                meter: s(p, "meter"),
                used: s(p, "used"),
                allowance: s(p, "allowance"),
                resets_on: s(p, "resetsOn"),
                url: s(p, "url"),
            },
        ),
        "billing.invoice" => billing::invoice(
            locale,
            &brand,
            &billing::Invoice {
                workspace_name: s(p, "workspaceName"),
                number: s(p, "number"),
                date: s(p, "date"),
                amount: s(p, "amount"),
                vat: match p["vat"].as_str() {
                    Some("reverse") => billing::InvoiceVat::Reverse,
                    Some("outside") => billing::InvoiceVat::Outside,
                    _ => billing::InvoiceVat::Charged,
                },
                vat_amount: s(p, "vatAmount"),
                vat_rate: s(p, "vatRate"),
                url: s(p, "url"),
            },
        ),
        "hr.bank-changed" => hr::bank_changed(
            locale,
            &brand,
            &hr::BankChanged {
                recipient_name: opt("recipientName"),
                employer_name: s(p, "employerName"),
                by_employee: p["byEmployee"].as_bool().unwrap_or(false),
                changed_at: s(p, "changedAt"),
                time_zone: opt("timeZone"),
            },
        ),
        "meet.invitation" => {
            let ms = |key: &str| {
                p[key]
                    .as_str()
                    .and_then(|t| t.parse::<jiff::Timestamp>().ok())
                    .map(jiff::Timestamp::as_millisecond)
            };
            meet::invitation(
                locale,
                &brand,
                &MeetInvitation {
                    organizer_name: s(p, "organizerName"),
                    title: s(p, "title"),
                    description: opt("description"),
                    start: ms("startTime"),
                    end: ms("endTime"),
                    timezone: opt("timezone"),
                    join_url: s(p, "joinUrl"),
                },
            )
        }
        "reach.access-approved" => {
            let limits = &p["limits"];
            let count = |key: &str| limits[key].as_i64();
            reach::access_approved(
                locale,
                &brand,
                &AccessApproved {
                    recipient_name: opt("recipientName"),
                    workspace_name: s(p, "workspaceName"),
                    url: s(p, "url"),
                    limits: match (
                        count("maxDomains"),
                        count("maxMailboxes"),
                        count("maxDailySends"),
                    ) {
                        (Some(max_domains), Some(max_mailboxes), Some(max_daily_sends)) => {
                            Some(ApprovedLimits {
                                max_domains,
                                max_mailboxes,
                                max_daily_sends,
                            })
                        }
                        _ => None,
                    },
                },
            )
        }
        "reach.access-rejected" => reach::access_rejected(
            locale,
            &brand,
            &AccessRejected {
                recipient_name: opt("recipientName"),
                workspace_name: s(p, "workspaceName"),
                reason: s(p, "reason"),
                url: opt("url"),
            },
        ),
        "auth.verify-email" => auth::verify_email(
            locale,
            &s(p, "code"),
            &s(p, "url"),
            minutes(p).unwrap_or(60),
        ),
        "auth.sign-in-code" => auth::sign_in_code(locale, &s(p, "code"), minutes(p).unwrap_or(5)),
        "auth.password-reset" => auth::password_reset(
            locale,
            &s(p, "email"),
            &s(p, "code"),
            &s(p, "url"),
            minutes(p).unwrap_or(60),
        ),
        "panel.usage" => panel::usage(
            locale,
            &brand,
            &panel::PanelUsage {
                workspace_name: s(p, "workspaceName"),
                kind: p["kind"]
                    .as_str()
                    .and_then(panel::UsageKind::parse)
                    .unwrap_or_default(),
                events: meter(&p["events"]),
                recordings: meter(&p["recordings"]),
                resets_at: s(p, "resetsAt"),
                url: s(p, "url"),
            },
        ),
        "workspace.invitation" => workspace::invitation(
            locale,
            &brand,
            &WorkspaceInvitation {
                inviter_name: s(p, "inviterName"),
                workspace_name: s(p, "workspaceName"),
                role: s(p, "role"),
                accept_url: s(p, "acceptUrl"),
                recipient_email: s(p, "recipientEmail"),
            },
        ),
        "workspace.export" => workspace::export(
            locale,
            &brand,
            &WorkspaceExport {
                workspace_name: s(p, "workspaceName"),
                failed: p["failed"].as_bool().unwrap_or(false),
                export_url: s(p, "exportUrl"),
            },
        ),
        "workspace.unused" => workspace::unused(
            locale,
            &brand,
            &WorkspaceUnused {
                workspace_name: s(p, "workspaceName"),
                date: s(p, "date"),
                last: p["last"].as_bool().unwrap_or(false),
                url: s(p, "url"),
            },
        ),
        "workspace.storage" => workspace::storage(
            locale,
            &brand,
            &WorkspaceStorage {
                workspace_name: s(p, "workspaceName"),
                almost_full: p["almostFull"].as_bool().unwrap_or(false),
                work: p["work"].as_bool().unwrap_or(false),
                used: s(p, "used"),
                limit: s(p, "limit"),
                kinds: p["kinds"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|row| (s(row, "kind"), s(row, "size")))
                    .collect(),
                url: s(p, "url"),
            },
        ),
        // WeldPanel: the props deserialize as the template's props type.
        "panel.alert" => panel_monitor::alert(
            locale,
            &brand,
            &serde_json::from_value(p.clone()).expect("alert props"),
        ),
        "panel.report-digest" => panel_monitor::report_digest(
            locale,
            &brand,
            &serde_json::from_value(p.clone()).expect("digest props"),
        ),
        "panel.export-failing" => panel_monitor::export_failing(
            locale,
            &brand,
            &serde_json::from_value(p.clone()).expect("export props"),
        ),
        other => panic!("no Rust renderer for {other}"),
    };
    result.unwrap_or_else(|error| panic!("{} {}: {error}", case.template, case.preview))
}

/// A WeldPanel meter: `{ used, allowance }`.
fn meter(value: &Value) -> panel::Meter {
    panel::Meter {
        used: value["used"].as_i64().unwrap_or_default(),
        allowance: value["allowance"].as_i64().unwrap_or_default(),
    }
}

/// `expiresInMinutes`, when the preview sets it.
fn minutes(p: &Value) -> Option<u32> {
    p["expiresInMinutes"]
        .as_u64()
        .and_then(|m| u32::try_from(m).ok())
}

fn millis(value: &Value) -> Option<i64> {
    value
        .as_str()
        .and_then(|iso| iso.parse::<jiff::Timestamp>().ok())
        .map(jiff::Timestamp::as_millisecond)
}

fn end_time(value: &Value) -> EndTime {
    millis(value).map_or(EndTime::None, EndTime::At)
}

/// A preview's `CalendarEventEmailProps`.
fn calendar_props(p: &Value) -> CalendarEventEmail {
    let opt = |key: &str| p[key].as_str().map(str::to_owned);
    let kind = match p["kind"].as_str() {
        Some("update") => CalendarEventKind::Update,
        Some("reschedule") => CalendarEventKind::Reschedule,
        Some("cancel") => CalendarEventKind::Cancel,
        Some("removed") => CalendarEventKind::Removed,
        Some("restored") => CalendarEventKind::Restored,
        _ => CalendarEventKind::Invite,
    };
    CalendarEventEmail {
        kind,
        organizer_name: s(p, "organizerName"),
        title: s(p, "title"),
        description: opt("description"),
        start: millis(&p["startTime"]).unwrap_or_default(),
        end: end_time(&p["endTime"]),
        old_start: millis(&p["oldStartTime"]),
        old_end: end_time(&p["oldEndTime"]),
        location: opt("location"),
        timezone: opt("timezone"),
        all_day: p["allDay"].as_bool().unwrap_or(false),
        meeting_url: opt("meetingUrl"),
        event_url: opt("eventUrl"),
    }
}

/// A preview's `BookingEmailProps`.
fn booking_props(p: &Value) -> BookingEmail {
    let opt = |key: &str| p[key].as_str().map(str::to_owned);
    let kind = match p["kind"].as_str() {
        Some("rescheduled") => BookingKind::Rescheduled,
        Some("cancelled") => BookingKind::Cancelled,
        Some("guest") => BookingKind::Guest,
        _ => BookingKind::Confirmed,
    };
    let location = match p["location"]["type"].as_str() {
        Some("video") => Some(BookingLocation::Video {
            join_url: p["location"]["joinUrl"].as_str().map(str::to_owned),
        }),
        Some("phone") => Some(BookingLocation::Phone(s(&p["location"], "value"))),
        Some("in-person") => Some(BookingLocation::InPerson(s(&p["location"], "value"))),
        _ => None,
    };
    BookingEmail {
        kind,
        booker_name: s(p, "bookerName"),
        booking_page_name: s(p, "bookingPageName"),
        workspace_name: s(p, "workspaceName"),
        host_name: opt("hostName"),
        start: millis(&p["startTime"]).unwrap_or_default(),
        end: millis(&p["endTime"]).unwrap_or_default(),
        timezone: opt("timezone"),
        location,
        confirmation_message: opt("confirmationMessage"),
        reschedule_url: opt("rescheduleUrl"),
        cancel_url: opt("cancelUrl"),
    }
}

/// A preview's `DeskReportEmailProps`.
fn desk_report_props(p: &Value) -> DeskReport {
    let opt = |key: &str| p[key].as_str().map(str::to_owned);
    let items = |key: &str| p[key].as_array().cloned().unwrap_or_default();
    DeskReport {
        schedule_name: s(p, "scheduleName"),
        report_title: opt("reportTitle"),
        period_label: s(p, "periodLabel"),
        kpis: items("kpis")
            .iter()
            .map(|kpi| DeskReportKpi {
                key: kpi["key"]
                    .as_str()
                    .and_then(KpiKey::parse)
                    .expect("a KPI key"),
                value: kpi["value"].as_f64(),
                previous: kpi["previous"].as_f64(),
            })
            .collect(),
        backlog: p["backlog"].as_object().map(|backlog| DeskReportBacklog {
            open: backlog["open"].as_f64().unwrap_or_default(),
            unassigned: backlog["unassigned"].as_f64().unwrap_or_default(),
            waiting: backlog["waiting"].as_f64().unwrap_or_default(),
        }),
        agents: items("agents")
            .iter()
            .map(|agent| DeskReportAgent {
                name: s(agent, "name"),
                resolved: agent["resolved"].as_f64().unwrap_or_default(),
                csat: agent["csat"].as_f64(),
            })
            .collect(),
        charts: items("charts")
            .iter()
            .map(|chart| DeskReportChart {
                title: s(chart, "title"),
                rows: chart["rows"]
                    .as_array()
                    .map(|rows| {
                        rows.iter()
                            .map(|row| DeskReportPoint {
                                label: s(row, "label"),
                                value: row["value"].as_f64().unwrap_or_default(),
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
            })
            .collect(),
        url: s(p, "url"),
        scheduled_by: opt("scheduledBy"),
        csv_attached: p["csvAttached"].as_bool().unwrap_or(false),
    }
}

/// The first byte where two strings differ, with some context.
fn difference(expected: &str, actual: &str) -> String {
    let at = expected
        .bytes()
        .zip(actual.bytes())
        .position(|(a, b)| a != b)
        .unwrap_or_else(|| expected.len().min(actual.len()));
    let start = at.saturating_sub(80);
    let context = |s: &str| {
        s.get(start..(at + 80).min(s.len()))
            .unwrap_or("")
            .to_owned()
    };
    format!(
        "at byte {at}:\n  expected …{}…\n  actual   …{}…",
        context(expected),
        context(actual)
    )
}

#[test]
fn rust_renders_what_typescript_renders() {
    let cases: Vec<Case> =
        serde_json::from_str(include_str!("fixtures/render-cases.json")).expect("cases parse");
    assert!(!cases.is_empty());
    let mut failures = Vec::new();
    for case in &cases {
        let actual = render(case);
        let label = format!("{} {} ({})", case.template, case.preview, case.locale);
        for (part, expected, actual) in [
            ("subject", &case.expected.subject, &actual.subject),
            ("text", &case.expected.text, &actual.text),
            ("html", &case.expected.html, &actual.html),
        ] {
            if expected != actual {
                failures.push(format!("{label} {part} {}", difference(expected, actual)));
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}
