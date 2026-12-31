//! Core platform rules other modules share, from `@weldsuite/core-domain`
//! (`packages/domains/core`): WeldDrive's access rules and sharing, its file
//! store and its folder tree. WeldSign reads the access rules to check the
//! Drive file a request starts from; `/api/files`, `/api/folders` and
//! `/api/drive` (`weldsuite-core-files`) are built on all of it. Also the
//! plan limits ([`plan_limits`]): what a workspace's plan allows per feature
//! (WeldForms' monthly response quota). And the prepaid credits wallet
//! ([`credits`], `@weldsuite/credits`) every metered feature charges. And the
//! public API and MCP rate limits ([`api_rate_limit`]), read from the plan
//! catalogue ([`plan_catalogue`]). And how a plan is sold ([`plan_terms`]): per
//! seat or at one price, with or without VAT, to companies or private people.
//! And what can be added to a plan by the month ([`plan_extras`]).
//! And how many of the costly things a plan allows ([`plan_counts`]).
//! And the meter engine ([`meters`]), which counts every monthly allowance a
//! plan grants in master and decides each use. And how long trash is kept
//! ([`retention`]) and WeldDrive's timed purge ([`drive_trash`]). And what the
//! audit log may say about private Drive items ([`audit_privacy`]). And when a
//! changed WeldSocial post needs a new approval ([`social_approval`]). And
//! which workspace receives an address's mail ([`mail_addresses`]).

pub mod altcha;
pub mod api_rate_limit;
pub mod app_assistant;
pub mod audit_privacy;
pub mod credits;
pub mod custom_field_query;
pub mod custom_field_values;
pub mod drive_access;
pub mod drive_sharing;
pub mod drive_trash;
pub mod files;
pub mod folders;
pub mod free_phones;
pub mod js;
pub mod mail_addresses;
pub mod meters;
pub mod oauth_state;
pub mod personal_addresses;
pub mod plan_catalogue;
pub mod plan_counts;
pub mod plan_extras;
pub mod plan_history;
pub mod plan_limits;
pub mod plan_terms;
pub mod retention;
pub mod service_rates;
pub mod social_approval;
pub mod social_release;
pub mod storage_notice;
pub mod storage_quota;
pub mod storefront_fee;
pub mod wallet;
pub mod workspace_deletion;
