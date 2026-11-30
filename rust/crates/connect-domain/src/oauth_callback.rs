//! Where OAuth providers send the browser back (ADR INT-014): every flow
//! returns to Settings → Integrations' callback page, which finishes
//! connectors (Moneybird, Stripe) and workflow providers (Google, Slack)
//! alike.

/// The return page, for every OAuth flow.
pub const SETTINGS_CALLBACK_PATH: &str = "/settings/integrations/callback";
