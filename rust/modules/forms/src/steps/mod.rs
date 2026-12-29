//! The ordered steps of `ProcessResponse` (`workflows/steps/index.ts`): one
//! idempotent step per enabled integration (and WeldCRM's auto-add, right
//! after the CRM one), then the people (followers, the
//! respondent's copy).
//!
//! Adding a step is one file: implement [`ProcessStep`] in its own module
//! here and list it in [`all`]. The job runs each as its own durable step and
//! records integration steps in `form_response_actions`.

use std::sync::Arc;

use crate::process::ProcessStep;

mod auto_add;
mod bound;
mod crm;
mod desk;
mod flow;
mod notify;
mod receipt;

/// `PROCESS_STEPS`, in order.
pub(crate) fn all() -> Vec<Arc<dyn ProcessStep>> {
    vec![
        // The integrations: one run per enabled integration of the kind, as the member who set it up.
        Arc::new(crm::CrmStep),
        Arc::new(auto_add::AutoAddStep),
        Arc::new(desk::DeskStep),
        Arc::new(flow::FlowStep),
        Arc::new(bound::BoundStep),
        // Then the people: followers and the respondent's copy.
        Arc::new(notify::NotifyStep),
        Arc::new(receipt::ReceiptStep),
    ]
}
