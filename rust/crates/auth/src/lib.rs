//! Session token verification for the API (ADR SEC-012): an OIDC provider's
//! access or ID tokens (WeldID, Zitadel, or the customer's own) checked
//! against the issuer, the audience and the provider's JWKS found through
//! discovery, with the claims mapped onto an [`AuthContext`] (`oidc.rs`).
//! OIDC is the only provider since Clerk sign-in left with the Global edition
//! (ADR OPS-025).
//!
//! A request carries `Authorization: Bearer <token>`; [`session_auth`] is the
//! middleware and [`SessionVerifier`] the verifier behind it.

mod keys;
mod middleware;
mod oidc;
mod second_factor;
mod verifier;

pub use keys::SessionVerifier;
pub use middleware::session_auth;
pub use oidc::{
    OIDC_CLOCK_SKEW_SECONDS, OidcSettings, WORKSPACE_HEADER, WorkspaceSource, ZITADEL_ORG_CLAIM,
    factor_verification_age, organization,
};
pub use second_factor::{
    DEFAULT_SECOND_FACTOR_MAX_AGE_MINUTES, MFA_REQUIRED, REVERIFICATION_REQUIRED,
    SecondFactorCheck, StepUp, StepUpCheck, StepUpEnabled, StepUpGuard, StepUpLevel,
    check_second_factor, check_step_up, require_second_factor,
};
pub use verifier::{AuthContext, KeyError, SessionClaims, TokenError, VerifiedSession};
