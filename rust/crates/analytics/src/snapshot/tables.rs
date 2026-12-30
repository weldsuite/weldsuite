//! Which tenant table holds each entity type's records ([`TABLES`]), and
//! why every other type of the entity event catalog has no snapshot
//! ([`SKIPPED`]). `tests::every_catalog_entity_type_is_snapshotted_or_skipped_with_a_reason`
//! keeps the two in step with `rust/catalogs/entity-events.json`.
//!
//! Each table is the one the type's publishers write (their `publish_entity_event`
//! calls name the row's `id` as the entity id). Where a table holds the
//! records of more than one type, or rows that are no record of the type,
//! `only` says which rows are; a type whose records are in several tables
//! has one entry per table, next to each other. Grouped by app
//! (`weldsuite_events::history::app_of`).
//!
//! Docs, sheets, whiteboards and presentations have no `deleted_at`: a
//! trashed one is the one whose `files` row is, so they take only the rows
//! whose file is live.

use weldsuite_schema::tenant;

use super::{Only, Skip, SnapshotTable};

/// Every snapshotted entity type's tables.
pub static TABLES: &[SnapshotTable] = &[
    // weldads
    SnapshotTable::of::<tenant::ad_accounts::Entity>("ad_account"),
    SnapshotTable::of::<tenant::ad_campaigns::Entity>("ad_campaign"),
    SnapshotTable::of::<tenant::ad_platform_connections::Entity>("ad_platform_connection"),
    // weldboard
    SnapshotTable::of::<tenant::whiteboards::Entity>("board").only(&[Only::In {
        column: "file_id",
        table: "files",
        key: "id",
        live: true,
    }]),
    SnapshotTable::of::<tenant::board_versions::Entity>("board_version"),
    // weldbooks
    SnapshotTable::of::<tenant::accounts::Entity>("account"),
    SnapshotTable::of::<tenant::parties::Entity>("accounting_contact"),
    SnapshotTable::of::<tenant::accounting_dimension_values::Entity>("accounting_dimension"),
    SnapshotTable::of::<tenant::documents::Entity>("accounting_document"),
    SnapshotTable::of::<tenant::entities::Entity>("accounting_entity").only(&[Only::In {
        column: "id",
        table: "accounting_entity_settings",
        key: "entity_id",
        live: false,
    }]),
    SnapshotTable::of::<tenant::chat_messages::Entity>("accounting_question").only(&[
        Only::Null("parent_id"),
        Only::HasKey("metadata", "question"),
    ]),
    SnapshotTable::of::<tenant::annual_reports::Entity>("annual_report"),
    SnapshotTable::of::<tenant::bank_accounts::Entity>("bank_account").only(&[Only::In {
        column: "id",
        table: "accounting_bank_account_settings",
        key: "bank_account_id",
        live: false,
    }]),
    SnapshotTable::of::<tenant::bank_connections::Entity>("bank_connection"),
    SnapshotTable::of::<tenant::bank_deposits::Entity>("bank_deposit"),
    SnapshotTable::of::<tenant::bank_reconciliations::Entity>("bank_reconciliation"),
    SnapshotTable::of::<tenant::bank_transactions::Entity>("bank_transaction"),
    SnapshotTable::of::<tenant::bills::Entity>("bill"),
    SnapshotTable::of::<tenant::exemption_certificates::Entity>("exemption_certificate"),
    SnapshotTable::of::<tenant::fiscal_documents::Entity>("fiscal_document"),
    SnapshotTable::of::<tenant::fiscal_periods::Entity>("fiscal_period"),
    SnapshotTable::of::<tenant::fixed_assets::Entity>("fixed_asset"),
    SnapshotTable::of::<tenant::form_1099_filings::Entity>("form_1099_filing"),
    SnapshotTable::of::<tenant::fx_rates::Entity>("fx_rate"),
    SnapshotTable::of::<tenant::invoices::Entity>("invoice"),
    SnapshotTable::of::<tenant::invoice_templates::Entity>("invoice_template"),
    SnapshotTable::of::<tenant::journal_entries::Entity>("journal_entry"),
    SnapshotTable::of::<tenant::payments::Entity>("payment"),
    SnapshotTable::of::<tenant::payment_runs::Entity>("payment_batch")
        .only(&[Only::Is("method", "sepa")]),
    SnapshotTable::of::<tenant::accounting_payment_connections::Entity>("payment_connection"),
    SnapshotTable::of::<tenant::payment_runs::Entity>("payment_run")
        .only(&[Only::IsNot("method", "sepa")]),
    SnapshotTable::of::<tenant::payroll_connections::Entity>("payroll_connection"),
    SnapshotTable::of::<tenant::payroll_imports::Entity>("payroll_import"),
    SnapshotTable::of::<tenant::peppol_messages::Entity>("peppol_message"),
    SnapshotTable::of::<tenant::peppol_registrations::Entity>("peppol_registration"),
    SnapshotTable::of::<tenant::purchase_orders::Entity>("purchase_order"),
    SnapshotTable::of::<tenant::crm_quotes::Entity>("quote"),
    SnapshotTable::of::<tenant::received_fiscal_documents::Entity>("received_fiscal_document"),
    SnapshotTable::of::<tenant::reconciliation_rules::Entity>("reconciliation_rule"),
    SnapshotTable::of::<tenant::recurring_invoices::Entity>("recurring_invoice"),
    SnapshotTable::of::<tenant::sales_tax_agencies::Entity>("sales_tax_agency"),
    SnapshotTable::of::<tenant::sales_tax_jurisdictions::Entity>("sales_tax_jurisdiction"),
    SnapshotTable::of::<tenant::sales_tax_taxability_rules::Entity>("sales_tax_rule"),
    SnapshotTable::of::<tenant::sales_tax_zones::Entity>("sales_tax_zone"),
    SnapshotTable::of::<tenant::tax_rates::Entity>("tax_rate"),
    SnapshotTable::of::<tenant::tax_returns::Entity>("tax_return"),
    SnapshotTable::of::<tenant::vat_returns::Entity>("vat_return"),
    SnapshotTable::of::<tenant::icp_declarations::Entity>("vat_return"),
    SnapshotTable::of::<tenant::w9_requests::Entity>("w9_request"),
    // weldbound
    SnapshotTable::of::<tenant::bound_campaigns::Entity>("bound_campaign"),
    SnapshotTable::of::<tenant::bound_imports::Entity>("bound_import"),
    SnapshotTable::of::<tenant::bound_subscriptions::Entity>("bound_subscription"),
    SnapshotTable::of::<tenant::bound_suppressions::Entity>("bound_suppression"),
    SnapshotTable::of::<tenant::bound_templates::Entity>("bound_template"),
    SnapshotTable::of::<tenant::bound_topics::Entity>("bound_topic"),
    // weldcalendar
    SnapshotTable::of::<tenant::calendars::Entity>("calendar"),
    SnapshotTable::of::<tenant::calendar_bookings::Entity>("calendar_booking"),
    SnapshotTable::of::<tenant::calendar_booking_pages::Entity>("calendar_booking_page"),
    SnapshotTable::of::<tenant::calendar_events::Entity>("calendar_event"),
    SnapshotTable::of::<tenant::calendar_shares::Entity>("calendar_share"),
    // weldcall
    SnapshotTable::of::<tenant::voip_sip_trunks::Entity>("sip_trunk"),
    SnapshotTable::of::<tenant::voip_phone_numbers::Entity>("voip_phone_number"),
    SnapshotTable::of::<tenant::voip_porting_orders::Entity>("voip_porting_order"),
    SnapshotTable::of::<tenant::voip_registration_identities::Entity>("voip_registration"),
    SnapshotTable::of::<tenant::voip_registration_addresses::Entity>("voip_registration"),
    SnapshotTable::of::<tenant::voip_registration_documents::Entity>("voip_registration"),
    // weldchat
    SnapshotTable::of::<tenant::chat_calls::Entity>("chat_call"),
    SnapshotTable::of::<tenant::chat_channels::Entity>("chat_channel"),
    SnapshotTable::of::<tenant::chat_messages::Entity>("chat_message"),
    // weldcommerce
    SnapshotTable::of::<tenant::carts::Entity>("cart"),
    SnapshotTable::of::<tenant::categories::Entity>("category"),
    SnapshotTable::of::<tenant::commerce_buyers::Entity>("commerce_buyer"),
    SnapshotTable::of::<tenant::commerce_channels::Entity>("commerce_channel"),
    SnapshotTable::of::<tenant::commerce_channel_keys::Entity>("commerce_channel_key"),
    SnapshotTable::of::<tenant::commerce_payment_connections::Entity>(
        "commerce_payment_connection",
    ),
    SnapshotTable::of::<tenant::commerce_shipping_rates::Entity>("commerce_shipping_rate"),
    SnapshotTable::of::<tenant::discounts::Entity>("discount"),
    SnapshotTable::of::<tenant::orders::Entity>("order"),
    SnapshotTable::of::<tenant::parcels::Entity>("parcel"),
    SnapshotTable::of::<tenant::boxes::Entity>("parcel_box"),
    SnapshotTable::of::<tenant::carriers::Entity>("parcel_carrier"),
    SnapshotTable::of::<tenant::products::Entity>("product"),
    SnapshotTable::of::<tenant::returns::Entity>("return"),
    SnapshotTable::of::<tenant::shipments::Entity>("shipment"),
    SnapshotTable::of::<tenant::storefront_deployments::Entity>("storefront_deployment"),
    SnapshotTable::of::<tenant::storefront_menus::Entity>("storefront_menu"),
    SnapshotTable::of::<tenant::storefront_pages::Entity>("storefront_page"),
    SnapshotTable::of::<tenant::storefront_redirects::Entity>("storefront_redirect"),
    SnapshotTable::of::<tenant::storefront_sites::Entity>("storefront_site"),
    // weldconnect
    SnapshotTable::of::<tenant::workflows::Entity>("workflow")
        .only(&[Only::LacksKey("tags", "__type:sequence")]),
    SnapshotTable::of::<tenant::workflow_executions::Entity>("workflow_execution"),
    SnapshotTable::of::<tenant::workflow_integrations::Entity>("workflow_integration"),
    SnapshotTable::of::<tenant::workflow_schedules::Entity>("workflow_schedule"),
    SnapshotTable::of::<tenant::workflow_templates::Entity>("workflow_template"),
    SnapshotTable::of::<tenant::workflow_triggers::Entity>("workflow_trigger"),
    SnapshotTable::of::<tenant::workflow_variables::Entity>("workflow_variable"),
    SnapshotTable::of::<tenant::workflow_webhooks::Entity>("workflow_webhook"),
    // weldcrm
    SnapshotTable::of::<tenant::crm_activities::Entity>("activity"),
    SnapshotTable::of::<tenant::voip_calls::Entity>("call"),
    SnapshotTable::of::<tenant::companies::Entity>("company"),
    SnapshotTable::of::<tenant::person_companies::Entity>("contact_link"),
    SnapshotTable::of::<tenant::custom_field_definitions::Entity>("custom_field"),
    SnapshotTable::of::<tenant::lists::Entity>("customer_list"),
    SnapshotTable::of::<tenant::crm_customer_statuses::Entity>("customer_status"),
    SnapshotTable::of::<tenant::enrich_field_definitions::Entity>("enrich_field"),
    SnapshotTable::of::<tenant::crm_leads::Entity>("lead"),
    SnapshotTable::of::<tenant::object_templates::Entity>("object_template"),
    SnapshotTable::of::<tenant::crm_opportunities::Entity>("opportunity"),
    SnapshotTable::of::<tenant::people::Entity>("person"),
    SnapshotTable::of::<tenant::crm_pipelines::Entity>("pipeline"),
    SnapshotTable::of::<tenant::crm_pipeline_stages::Entity>("pipeline_stage"),
    SnapshotTable::of::<tenant::workflows::Entity>("sequence")
        .only(&[Only::HasKey("tags", "__type:sequence")]),
    SnapshotTable::of::<tenant::suppliers::Entity>("supplier"),
    SnapshotTable::of::<tenant::crm_transcriptions::Entity>("transcription"),
    // welddata
    SnapshotTable::of::<tenant::welddata_columns::Entity>("welddata_column"),
    SnapshotTable::of::<tenant::welddata_leads::Entity>("welddata_lead"),
    SnapshotTable::of::<tenant::welddata_lists::Entity>("welddata_list"),
    // welddesk
    SnapshotTable::of::<tenant::helpdesk_canned_responses::Entity>("canned_response"),
    SnapshotTable::of::<tenant::helpdesk_departments::Entity>("department"),
    SnapshotTable::of::<tenant::desk_catalog_items::Entity>("desk_catalog_item"),
    SnapshotTable::of::<tenant::desk_conversations::Entity>("desk_conversation"),
    SnapshotTable::of::<tenant::desk_messages::Entity>("desk_message"),
    SnapshotTable::of::<tenant::desk_problems::Entity>("desk_problem"),
    SnapshotTable::of::<tenant::desk_widget_settings::Entity>("desk_widget"),
    SnapshotTable::of::<tenant::helpdesk_agents::Entity>("helpdesk_agent"),
    SnapshotTable::of::<tenant::helpdesk_analytics_reports::Entity>("helpdesk_analytics_report"),
    SnapshotTable::of::<tenant::helpdesk_announcements::Entity>("helpdesk_announcement"),
    SnapshotTable::of::<tenant::helpdesk_articles::Entity>("helpdesk_article"),
    SnapshotTable::of::<tenant::helpdesk_conversations::Entity>("helpdesk_conversation"),
    SnapshotTable::of::<tenant::helpdesk_conversation_messages::Entity>(
        "helpdesk_conversation_message",
    ),
    SnapshotTable::of::<tenant::helpdesk_faqs::Entity>("helpdesk_faq"),
    SnapshotTable::of::<tenant::helpdesk_feedback::Entity>("helpdesk_feedback"),
    SnapshotTable::of::<tenant::helpdesk_article_folders::Entity>("helpdesk_folder"),
    SnapshotTable::of::<tenant::helpdesk_ticket_messages::Entity>("helpdesk_message"),
    SnapshotTable::of::<tenant::helpdesk_news::Entity>("helpdesk_news"),
    SnapshotTable::of::<tenant::helpdesk_report_schedules::Entity>("helpdesk_report_schedule"),
    SnapshotTable::of::<tenant::helpdesk_reviews::Entity>("helpdesk_review"),
    SnapshotTable::of::<tenant::helpdesk_ticket_types::Entity>("helpdesk_ticket_type"),
    SnapshotTable::of::<tenant::helpdesk_widget_settings::Entity>("helpdesk_widget"),
    SnapshotTable::of::<tenant::helpdesk_workflows::Entity>("helpdesk_workflow"),
    SnapshotTable::of::<tenant::helpdesk_satisfaction_surveys::Entity>("satisfaction_survey"),
    SnapshotTable::of::<tenant::helpdesk_slas::Entity>("sla"),
    SnapshotTable::of::<tenant::helpdesk_tickets::Entity>("ticket"),
    SnapshotTable::of::<tenant::helpdesk_ticket_notes::Entity>("ticket_note"),
    // welddocs
    SnapshotTable::of::<tenant::docs::Entity>("doc").only(&[Only::In {
        column: "file_id",
        table: "files",
        key: "id",
        live: true,
    }]),
    SnapshotTable::of::<tenant::doc_versions::Entity>("doc_version"),
    // welddrive
    // Photos are `files` rows too, and private ([`Skip::Private`]).
    SnapshotTable::of::<tenant::files::Entity>("file").only(&[Only::IsNot("entity_type", "photo")]),
    SnapshotTable::of::<tenant::drive_links::Entity>("file_link"),
    SnapshotTable::of::<tenant::folders::Entity>("folder"),
    // weldflow
    SnapshotTable::of::<tenant::analytics_charts::Entity>("analytics_chart")
        .only(&[Only::Is("app", "projects")]),
    SnapshotTable::of::<tenant::analytics_reports::Entity>("analytics_report"),
    SnapshotTable::of::<tenant::flow_approvals::Entity>("flow_approval"),
    SnapshotTable::of::<tenant::flow_member_profiles::Entity>("flow_member_profile"),
    SnapshotTable::of::<tenant::projects::Entity>("project"),
    SnapshotTable::of::<tenant::project_baselines::Entity>("project_baseline"),
    SnapshotTable::of::<tenant::project_benefits::Entity>("project_benefit"),
    SnapshotTable::of::<tenant::project_change_requests::Entity>("project_change_request"),
    SnapshotTable::of::<tenant::project_control_links::Entity>("project_control_link"),
    SnapshotTable::of::<tenant::project_decisions::Entity>("project_decision"),
    SnapshotTable::of::<tenant::project_deliverables::Entity>("project_deliverable"),
    SnapshotTable::of::<tenant::project_documents::Entity>("project_document"),
    SnapshotTable::of::<tenant::project_files::Entity>("project_file"),
    SnapshotTable::of::<tenant::project_goals::Entity>("project_goal"),
    SnapshotTable::of::<tenant::project_installments::Entity>("project_installment"),
    SnapshotTable::of::<tenant::project_labels::Entity>("project_label"),
    SnapshotTable::of::<tenant::project_lessons::Entity>("project_lesson"),
    SnapshotTable::of::<tenant::project_members::Entity>("project_member"),
    SnapshotTable::of::<tenant::project_messages::Entity>("project_message"),
    SnapshotTable::of::<tenant::milestones::Entity>("project_milestone"),
    SnapshotTable::of::<tenant::project_phases::Entity>("project_phase"),
    SnapshotTable::of::<tenant::project_pipeline_stages::Entity>("project_pipeline_stage"),
    SnapshotTable::of::<tenant::project_raid_items::Entity>("project_raid_item"),
    SnapshotTable::of::<tenant::project_releases::Entity>("project_release"),
    SnapshotTable::of::<tenant::project_requests::Entity>("project_request"),
    SnapshotTable::of::<tenant::project_scope::Entity>("project_scope"),
    SnapshotTable::of::<tenant::sprints::Entity>("project_sprint"),
    SnapshotTable::of::<tenant::project_stakeholders::Entity>("project_stakeholder"),
    SnapshotTable::of::<tenant::project_status_reports::Entity>("project_status_report"),
    SnapshotTable::of::<tenant::tasks::Entity>("project_task"),
    SnapshotTable::of::<tenant::project_templates::Entity>("project_template"),
    SnapshotTable::of::<tenant::time_entries::Entity>("project_time_entry"),
    SnapshotTable::of::<tenant::project_whiteboards::Entity>("project_whiteboard"),
    SnapshotTable::of::<tenant::resource_bookings::Entity>("resource_booking"),
    SnapshotTable::of::<tenant::resource_requests::Entity>("resource_request"),
    SnapshotTable::of::<tenant::task_comments::Entity>("task_comment"),
    SnapshotTable::of::<tenant::task_dependencies::Entity>("task_dependency"),
    SnapshotTable::of::<tenant::task_projects::Entity>("task_project"),
    SnapshotTable::of::<tenant::task_tags::Entity>("task_tag"),
    // weldforms
    SnapshotTable::of::<tenant::forms::Entity>("form"),
    SnapshotTable::of::<tenant::form_folders::Entity>("form_folder"),
    SnapshotTable::of::<tenant::form_integrations::Entity>("form_integration"),
    SnapshotTable::of::<tenant::form_invitations::Entity>("form_invitation"),
    SnapshotTable::of::<tenant::form_responses::Entity>("form_response"),
    SnapshotTable::of::<tenant::form_themes::Entity>("form_theme"),
    // weldhost
    SnapshotTable::of::<tenant::dns_records::Entity>("dns_record"),
    SnapshotTable::of::<tenant::dns_zones::Entity>("dns_zone"),
    SnapshotTable::of::<tenant::domains::Entity>("domain"),
    SnapshotTable::of::<tenant::domain_transfers::Entity>("domain_transfer"),
    SnapshotTable::of::<tenant::email_forwards::Entity>("email_forward"),
    // weldhr
    SnapshotTable::of::<tenant::hr_absences::Entity>("hr_absence"),
    SnapshotTable::of::<tenant::hr_announcements::Entity>("hr_announcement"),
    SnapshotTable::of::<tenant::hr_attendance_records::Entity>("hr_attendance"),
    SnapshotTable::of::<tenant::hr_checklists::Entity>("hr_checklist"),
    SnapshotTable::of::<tenant::hr_client_assignments::Entity>("hr_client_assignment"),
    SnapshotTable::of::<tenant::hr_coaching_logs::Entity>("hr_coaching_log"),
    SnapshotTable::of::<tenant::hr_declarations::Entity>("hr_declaration"),
    SnapshotTable::of::<tenant::hr_employees::Entity>("hr_employee"),
    SnapshotTable::of::<tenant::hr_evaluations::Entity>("hr_evaluation"),
    SnapshotTable::of::<tenant::hr_kpi_values::Entity>("hr_kpi_value"),
    SnapshotTable::of::<tenant::hr_leave_requests::Entity>("hr_leave_request"),
    SnapshotTable::of::<tenant::hr_milestones::Entity>("hr_milestone"),
    SnapshotTable::of::<tenant::hr_open_shifts::Entity>("hr_open_shift"),
    SnapshotTable::of::<tenant::hr_pay_runs::Entity>("hr_pay_run"),
    SnapshotTable::of::<tenant::hr_payroll_filings::Entity>("hr_payroll_filing"),
    SnapshotTable::of::<tenant::hr_payslips::Entity>("hr_payslip")
        .only(&[Only::Is("status", "final")]),
    SnapshotTable::of::<tenant::hr_shift_requests::Entity>("hr_shift_request"),
    // weldknow
    SnapshotTable::of::<tenant::knowledge_pages::Entity>("knowledge_page"),
    SnapshotTable::of::<tenant::knowledge_spaces::Entity>("knowledge_space"),
    // weldmail
    SnapshotTable::of::<tenant::mail_messages::Entity>("email"),
    SnapshotTable::of::<tenant::mail_rules::Entity>("email_rule"),
    SnapshotTable::of::<tenant::mail_templates::Entity>("email_template"),
    SnapshotTable::of::<tenant::mail_accounts::Entity>("mail_account"),
    SnapshotTable::of::<tenant::mail_attachments::Entity>("mail_attachment"),
    SnapshotTable::of::<tenant::mail_domains::Entity>("mail_domain"),
    SnapshotTable::of::<tenant::mail_drafts::Entity>("mail_draft"),
    SnapshotTable::of::<tenant::mail_folders::Entity>("mail_folder"),
    SnapshotTable::of::<tenant::mail_groups::Entity>("mail_group"),
    SnapshotTable::of::<tenant::mail_labels::Entity>("mail_label"),
    SnapshotTable::of::<tenant::mail_signatures::Entity>("mail_signature"),
    SnapshotTable::of::<tenant::mail_subscriptions::Entity>("mail_subscription"),
    // weldmeet
    SnapshotTable::of::<tenant::meetings::Entity>("meeting"),
    SnapshotTable::of::<tenant::meeting_messages::Entity>("meeting_message"),
    SnapshotTable::of::<tenant::meeting_sessions::Entity>("meeting_session"),
    SnapshotTable::of::<tenant::meeting_session_waitlist::Entity>("meeting_waitlist"),
    // weldmerge
    SnapshotTable::of::<tenant::merge_chat_subscriptions::Entity>("merge_chat_subscription"),
    SnapshotTable::of::<tenant::merge_comments::Entity>("merge_comment"),
    SnapshotTable::of::<tenant::merge_connections::Entity>("merge_connection"),
    SnapshotTable::of::<tenant::merge_cycles::Entity>("merge_cycle"),
    SnapshotTable::of::<tenant::merge_findings::Entity>("merge_finding"),
    SnapshotTable::of::<tenant::merge_issues::Entity>("merge_issue"),
    SnapshotTable::of::<tenant::merge_labels::Entity>("merge_label"),
    SnapshotTable::of::<tenant::merge_pull_requests::Entity>("merge_pull_request"),
    SnapshotTable::of::<tenant::merge_record_links::Entity>("merge_record_link"),
    SnapshotTable::of::<tenant::merge_releases::Entity>("merge_release"),
    SnapshotTable::of::<tenant::merge_repositories::Entity>("merge_repository"),
    SnapshotTable::of::<tenant::merge_scans::Entity>("merge_scan"),
    SnapshotTable::of::<tenant::merge_teams::Entity>("merge_team"),
    // weldpanel
    SnapshotTable::of::<tenant::panel_alerts::Entity>("panel_alert"),
    SnapshotTable::of::<tenant::panel_annotations::Entity>("panel_annotation"),
    SnapshotTable::of::<tenant::panel_cohorts::Entity>("panel_cohort"),
    SnapshotTable::of::<tenant::panel_comments::Entity>("panel_comment"),
    SnapshotTable::of::<tenant::panel_computed_properties::Entity>("panel_computed_property"),
    SnapshotTable::of::<tenant::panel_crm_links::Entity>("panel_crm_link"),
    SnapshotTable::of::<tenant::panel_custom_events::Entity>("panel_custom_event"),
    SnapshotTable::of::<tenant::panel_dashboards::Entity>("panel_dashboard"),
    SnapshotTable::of::<tenant::panel_event_definitions::Entity>("panel_event_definition"),
    SnapshotTable::of::<tenant::panel_exports::Entity>("panel_export"),
    SnapshotTable::of::<tenant::panel_group_types::Entity>("panel_group_type"),
    SnapshotTable::of::<tenant::panel_heatmap_pages::Entity>("panel_heatmap_page"),
    SnapshotTable::of::<tenant::panel_metric_trees::Entity>("panel_metric_tree"),
    SnapshotTable::of::<tenant::panel_path_rules::Entity>("panel_path_rule"),
    SnapshotTable::of::<tenant::panel_projects::Entity>("panel_project"),
    SnapshotTable::of::<tenant::panel_reports::Entity>("panel_report"),
    SnapshotTable::of::<tenant::panel_share_links::Entity>("panel_share_link"),
    SnapshotTable::of::<tenant::panel_subscriptions::Entity>("panel_subscription"),
    // weldreach
    SnapshotTable::of::<tenant::reach_campaigns::Entity>("reach_campaign"),
    SnapshotTable::of::<tenant::reach_domains::Entity>("reach_domain"),
    SnapshotTable::of::<tenant::reach_mailboxes::Entity>("reach_mailbox"),
    SnapshotTable::of::<tenant::reach_prospects::Entity>("reach_prospect"),
    SnapshotTable::of::<tenant::reach_messages::Entity>("reach_reply")
        .only(&[Only::Is("direction", "in")]),
    // weldsheets
    SnapshotTable::of::<tenant::sheets::Entity>("sheet").only(&[Only::In {
        column: "file_id",
        table: "files",
        key: "id",
        live: true,
    }]),
    SnapshotTable::of::<tenant::sheet_data_sources::Entity>("sheet_data_source"),
    SnapshotTable::of::<tenant::sheet_versions::Entity>("sheet_version"),
    // weldsign
    SnapshotTable::of::<tenant::sign_envelopes::Entity>("sign_envelope")
        .only(&[Only::Is("kind", "envelope")]),
    SnapshotTable::of::<tenant::sign_envelopes::Entity>("sign_template")
        .only(&[Only::Is("kind", "template")]),
    // weldslides
    SnapshotTable::of::<tenant::presentations::Entity>("presentation").only(&[Only::In {
        column: "file_id",
        table: "files",
        key: "id",
        live: true,
    }]),
    SnapshotTable::of::<tenant::presentation_poll_responses::Entity>("presentation_poll_response"),
    SnapshotTable::of::<tenant::presentation_shows::Entity>("presentation_show"),
    SnapshotTable::of::<tenant::presentation_versions::Entity>("presentation_version"),
    // weldsocial
    SnapshotTable::of::<tenant::social_accounts::Entity>("social_account"),
    SnapshotTable::of::<tenant::social_approvals::Entity>("social_approval"),
    SnapshotTable::of::<tenant::social_campaigns::Entity>("social_campaign"),
    SnapshotTable::of::<tenant::social_media::Entity>("social_media"),
    SnapshotTable::of::<tenant::social_posts::Entity>("social_post"),
    SnapshotTable::of::<tenant::social_team_members::Entity>("social_team_member"),
    // weldstash
    SnapshotTable::of::<tenant::inventory::Entity>("inventory"),
    SnapshotTable::of::<tenant::warehouse_workers::Entity>("picker"),
    SnapshotTable::of::<tenant::pick_lists::Entity>("picklist"),
    SnapshotTable::of::<tenant::product_suppliers::Entity>("product_supplier"),
    SnapshotTable::of::<tenant::inventory_movements::Entity>("putaway")
        .only(&[Only::Is("movement_type", "putaway")]),
    SnapshotTable::of::<tenant::stash_reorder_rules::Entity>("reorder_rule"),
    SnapshotTable::of::<tenant::stash_planning_runs::Entity>("replenishment_run"),
    SnapshotTable::of::<tenant::stash_sales_history_imports::Entity>("sales_history_import"),
    SnapshotTable::of::<tenant::warehouses::Entity>("warehouse"),
    SnapshotTable::of::<tenant::warehouse_zones::Entity>("warehouse_zone"),
    SnapshotTable::of::<tenant::stock_adjustments::Entity>("wms_adjustment"),
    SnapshotTable::of::<tenant::cycle_counts::Entity>("wms_cycle_count"),
    SnapshotTable::of::<tenant::inventory_movements::Entity>("wms_inventory_movement")
        .only(&[Only::IsNot("movement_type", "putaway")]),
    SnapshotTable::of::<tenant::warehouse_locations::Entity>("wms_location"),
    // workspace
    SnapshotTable::of::<tenant::asset_sources::Entity>("asset_source"),
    SnapshotTable::of::<tenant::audit_log_streams::Entity>("audit_log_stream"),
    SnapshotTable::of::<tenant::brand_kits::Entity>("brand_kit"),
    SnapshotTable::of::<tenant::connector_connections::Entity>("connector_connection"),
    SnapshotTable::of::<tenant::entities::Entity>("legal_entity"),
    SnapshotTable::of::<tenant::bank_accounts::Entity>("legal_entity_bank_account"),
    SnapshotTable::of::<tenant::legal_entity_members::Entity>("legal_entity_member"),
    SnapshotTable::of::<tenant::notifications::Entity>("notification"),
    SnapshotTable::of::<tenant::workspace_exports::Entity>("workspace_export"),
];

/// Every other entity type of the catalog, and why it has no snapshot.
pub static SKIPPED: &[(&str, Skip)] = &[
    // weldbooks
    ("accounting_settings", Skip::Settings("WeldBooks' settings")),
    // weldbound
    (
        "bound_publishable_key",
        Skip::NotInTheTenant("the master bound_publishable_keys"),
    ),
    ("bound_settings", Skip::Settings("bound_settings, one row")),
    // weldcommerce
    (
        "commerce_company_settings",
        Skip::Settings(
            "commerce_company_settings, one row per CRM company, named by the company's id",
        ),
    ),
    (
        "commerce_customer",
        Skip::NoTable(
            "commerce customers are CRM companies and people, published as company and person",
        ),
    ),
    ("commerce_order", Skip::AliasOf("order")),
    (
        "commerce_settings",
        Skip::Settings("commerce_settings, one row"),
    ),
    (
        "parcel_order",
        Skip::NoTable("it never had a table or a publisher"),
    ),
    (
        "parcel_pickup",
        Skip::Unpublished(
            "pickups: its publisher went with the old WeldCommerce module (2026-11-20)",
        ),
    ),
    (
        "parcel_settings",
        Skip::Settings("the parcel key of workspace_settings.custom_settings, no longer written"),
    ),
    (
        "parcel_wallet",
        Skip::Unpublished(
            "wallets: its publisher went with the old WeldCommerce module (2026-11-20)",
        ),
    ),
    (
        "return_reason",
        Skip::Unpublished(
            "return_reasons: its publisher went with the old WeldCommerce module (2026-11-20)",
        ),
    ),
    (
        "return_rule",
        Skip::Unpublished(
            "return_rules: its publisher went with the old WeldCommerce module (2026-11-20)",
        ),
    ),
    (
        "shipping_price",
        Skip::Unpublished(
            "shipping_prices: its publisher went with the old WeldCommerce module (2026-11-20)",
        ),
    ),
    (
        "shipping_rule",
        Skip::Unpublished(
            "shipping_rules: its publisher went with the old WeldCommerce module (2026-11-20)",
        ),
    ),
    (
        "storefront_host",
        Skip::NotInTheTenant("the master storefront_hosts"),
    ),
    (
        "website",
        Skip::NoTable("commerce_websites was dropped (tenant migration 0160)"),
    ),
    (
        "website_domain",
        Skip::NoTable("commerce_website_domains was dropped (tenant migration 0160)"),
    ),
    (
        "website_page",
        Skip::NoTable("commerce_website_pages was dropped (tenant migration 0160)"),
    ),
    (
        "website_section",
        Skip::NoTable("commerce_website_sections was dropped (tenant migration 0160)"),
    ),
    // weldcrm
    ("contact", Skip::AliasOf("person")),
    (
        "crm_settings",
        Skip::Settings("the crm key of workspace_settings.custom_settings"),
    ),
    (
        "crm_signal",
        Skip::NoRecords("crm_signals, suggestions deleted 90 days after they were handled"),
    ),
    ("customer", Skip::AliasOf("company")),
    // welddesk
    ("conversation", Skip::AliasOf("helpdesk_conversation")),
    (
        "desk_attachment",
        Skip::NoRecords("an attachment file in object storage, named by its file name"),
    ),
    (
        "helpcenter_settings",
        Skip::Settings("helpcenter_settings, one row"),
    ),
    ("helpdesk_contact", Skip::AliasOf("person")),
    (
        "helpdesk_email",
        Skip::OtherId(
            "a master mail_account_registry id, or the mail_accounts id of an account the helpdesk reads",
        ),
    ),
    (
        "helpdesk_settings",
        Skip::Settings("helpdesk_settings, one row"),
    ),
    ("helpdesk_ticket", Skip::AliasOf("ticket")),
    // welddrive
    (
        "drive_settings",
        Skip::Settings("the welddrive.settings row of system_settings"),
    ),
    // weldflow
    (
        "flow_workspace_settings",
        Skip::Settings("flow_workspace_settings, one row"),
    ),
    ("personal_task", Skip::AliasOf("project_task")),
    (
        "project_timesheet",
        Skip::NoRecords("actions on a person's time entries for a period"),
    ),
    ("task", Skip::AliasOf("project_task")),
    ("time_entry", Skip::AliasOf("project_time_entry")),
    // weldforms
    (
        "domain_forward",
        Skip::NotInTheTenant("the master domain_forwards"),
    ),
    (
        "form_domain",
        Skip::NotInTheTenant("the master forms_custom_domains"),
    ),
    // weldknow
    (
        "knowledge_space_member",
        Skip::OtherId("knowledge_space_members, by their space's id, which every member shares"),
    ),
    // weldmail
    (
        "email_follow_up",
        Skip::Private("mail_follow_ups, a person's own reminders"),
    ),
    (
        "mail_dmarc_source",
        Skip::OtherId("mail_dmarc_sources, by mail domain id and source key"),
    ),
    (
        "mail_security_settings",
        Skip::Settings("system_settings, one row"),
    ),
    // weldmeet
    (
        "meeting_bot_session",
        Skip::Unpublished("meeting_bot_sessions are written without events"),
    ),
    (
        "meeting_settings",
        Skip::Settings("the weldmeet key of workspace_settings.custom_settings"),
    ),
    // weldmerge
    (
        "merge_security_settings",
        Skip::Settings("merge_security_settings, one row"),
    ),
    // weldpanel
    (
        "panel_custom_domain",
        Skip::NotInTheTenant("the master panel_custom_domains"),
    ),
    (
        "panel_key",
        Skip::NotInTheTenant("the master panel_key_registry"),
    ),
    // weldphotos
    (
        "photo",
        Skip::Private("photos, with their names, dates and places"),
    ),
    (
        "photo_album",
        Skip::Private("photo_albums, with their names"),
    ),
    // weldslides
    (
        "presentation_settings",
        Skip::Settings("presentation_settings"),
    ),
    // weldsocial
    ("social_settings", Skip::Settings("WeldSocial's settings")),
    // weldstash
    (
        "replenishment_settings",
        Skip::Settings("stash_settings, one row"),
    ),
    ("wms_category", Skip::AliasOf("category")),
    ("wms_inventory", Skip::AliasOf("inventory")),
    ("wms_order", Skip::AliasOf("order")),
    ("wms_product", Skip::AliasOf("product")),
    // weldvpn
    (
        "vpn_device",
        Skip::NoTable("devices live on the VPN server, which is their only store"),
    ),
    (
        "vpn_office",
        Skip::NoTable("offices live on the VPN server, which is their only store"),
    ),
    // workspace
    (
        "ai_provider_key",
        Skip::OtherId("ai_provider_keys, by their provider code"),
    ),
    ("ai_settings", Skip::Settings("ai_settings, one row")),
    (
        "connector_customer",
        Skip::NotInTheTenant(
            "customers in a connected service (Square), which WeldSuite doesn't store",
        ),
    ),
    (
        "credit_auto_top_up",
        Skip::NotInTheTenant("the auto top-up columns of the master workspace_credits"),
    ),
    (
        "digest_settings",
        Skip::Settings("task_digest_settings, one row"),
    ),
    (
        "notification_template",
        Skip::Unpublished(
            "email, SMS and WhatsApp templates: its publisher went with the old WeldCommerce module (2026-11-20)",
        ),
    ),
    ("user_app", Skip::NotInTheTenant("the master user_apps")),
    ("workspace_settings", Skip::Settings("workspace_settings")),
];
