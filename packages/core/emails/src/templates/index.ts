/**
 * Every system email, by id. Adding a template: create the file under
 * `templates/<area>/`, register it here, and add its strings to
 * `@weldsuite/i18n/locales/{en,nl,es,fr}/emails.ts`. The snapshot test and the
 * preview server pick it up from this registry.
 */

import workspaceDeletion from './admin/workspace-deletion';
import aiProviderEnabled from './ai/provider-enabled';
import billingDunning from './billing/dunning';
import billingUsage from './billing/usage';
import billingWallet from './billing/wallet';
import billingInvoice from './billing/invoice';
import billingTrial from './billing/trial';
import billingOrder from './billing/order';
import authPasswordReset from './auth/password-reset';
import authSignInCode from './auth/sign-in-code';
import authVerifyEmail from './auth/verify-email';
import booking from './booking/booking';
import calendarEvent from './calendar/event';
import commerceApprovalDecided from './commerce/approval-decided';
import commerceApprovalRequested from './commerce/approval-requested';
import commerceBuyerInvitation from './commerce/buyer-invitation';
import commerceOrderConfirmation from './commerce/order-confirmation';
import commercePaymentLink from './commerce/payment-link';
import deskReport from './desk/report';
import flowDigest from './flow/digest';
import flowPortalInvitation from './flow/portal-invitation';
import flowStatusReport from './flow/status-report';
import hrBankChanged from './hr/bank-changed';
import hrPayslipReady from './hr/payslip-ready';
import appAccessRequested from './internal/app-access-requested';
import enterpriseInquiry from './internal/enterprise-inquiry';
import outboundAbuseAlert from './internal/outbound-abuse-alert';
import meetInvitation from './meet/invitation';
import notification from './notifications/notification';
import panelUsage from './panel/usage';
import panelAlert from './panel/alert';
import panelReportDigest from './panel/report-digest';
import panelExportFailing from './panel/export-failing';
import partnerDunning from './partner/dunning';
import partnerInvitation from './partner/invitation';
import portalSignIn from './portal/sign-in';
import reachAccessApproved from './reach/access-approved';
import reachAccessRejected from './reach/access-rejected';
import formsCode from './forms/code';
import formsDigest from './forms/digest';
import formsInvite from './forms/invite';
import formsQuota from './forms/quota';
import formsReceipt from './forms/receipt';
import formsResponse from './forms/response';
import signCode from './sign/code';
import signCompleted from './sign/completed';
import signDeclined from './sign/declined';
import signExpired from './sign/expired';
import signRequest from './sign/request';
import signVoided from './sign/voided';
import taskAssigned from './task/assigned';
import workspaceExport from './workspace/export';
import workspaceGuardianConsent from './workspace/guardian-consent';
import workspaceInvitation from './workspace/invitation';
import workspaceUnused from './workspace/unused';
import workspaceStorage from './workspace/storage';

export const templates = {
  'calendar.event': calendarEvent,
  'meet.invitation': meetInvitation,
  booking,
  'workspace.invitation': workspaceInvitation,
  'workspace.export': workspaceExport,
  'workspace.guardian-consent': workspaceGuardianConsent,
  'workspace.unused': workspaceUnused,
  'workspace.storage': workspaceStorage,
  'auth.verify-email': authVerifyEmail,
  'auth.sign-in-code': authSignInCode,
  'auth.password-reset': authPasswordReset,
  notification,
  'task.assigned': taskAssigned,
  'commerce.buyer-invitation': commerceBuyerInvitation,
  'commerce.order-confirmation': commerceOrderConfirmation,
  'commerce.approval-requested': commerceApprovalRequested,
  'commerce.approval-decided': commerceApprovalDecided,
  'commerce.payment-link': commercePaymentLink,
  'desk.report': deskReport,
  'flow.digest': flowDigest,
  'flow.status-report': flowStatusReport,
  'flow.portal-invitation': flowPortalInvitation,
  'portal.sign-in': portalSignIn,
  'hr.payslip-ready': hrPayslipReady,
  'hr.bank-changed': hrBankChanged,
  'admin.workspace-deletion': workspaceDeletion,
  'partner.dunning': partnerDunning,
  'partner.invitation': partnerInvitation,
  'internal.enterprise-inquiry': enterpriseInquiry,
  'internal.app-access-requested': appAccessRequested,
  'internal.outbound-abuse-alert': outboundAbuseAlert,
  'reach.access-approved': reachAccessApproved,
  'reach.access-rejected': reachAccessRejected,
  'forms.code': formsCode,
  'forms.invite': formsInvite,
  'forms.receipt': formsReceipt,
  'forms.response': formsResponse,
  'forms.digest': formsDigest,
  'forms.quota': formsQuota,
  'panel.usage': panelUsage,
  'panel.alert': panelAlert,
  'panel.report-digest': panelReportDigest,
  'panel.export-failing': panelExportFailing,
  'sign.request': signRequest,
  'sign.code': signCode,
  'sign.completed': signCompleted,
  'sign.declined': signDeclined,
  'sign.voided': signVoided,
  'sign.expired': signExpired,
  'ai.provider-enabled': aiProviderEnabled,
  'billing.dunning': billingDunning,
  'billing.wallet': billingWallet,
  'billing.usage': billingUsage,
  'billing.invoice': billingInvoice,
  'billing.trial': billingTrial,
  'billing.order': billingOrder,
};

export type TemplateId = keyof typeof templates;

/** The props a template takes. */
export type TemplateProps<Id extends TemplateId> =
  (typeof templates)[Id] extends { previews: Record<string, { props: infer P }> } ? P : never;

export type { WorkspaceDeletionEmailProps } from './admin/workspace-deletion';
export type { AiProviderEnabledEmailProps } from './ai/provider-enabled';
export type { BillingDunningEmailProps, BillingDunningKind } from './billing/dunning';
export type { BillingTrialEmailProps, BillingTrialKind } from './billing/trial';
export type { BillingOrderEmailProps, BillingOrderKind } from './billing/order';
export type { BillingUsageEmailProps } from './billing/usage';
export type { BillingWalletEmailProps, BillingWalletKind } from './billing/wallet';
export type { BillingInvoiceEmailProps, BillingInvoiceVat } from './billing/invoice';
export type { BookingEmailKind, BookingEmailProps, BookingLocation } from './booking/booking';
export type { CalendarEventEmailProps, CalendarEventKind } from './calendar/event';
export type { CommerceApprovalDecidedEmailProps } from './commerce/approval-decided';
export type { CommerceApprovalReason, CommerceApprovalRequestedEmailProps } from './commerce/approval-requested';
export type { CommerceBuyerInvitationEmailProps, CommerceBuyerRole } from './commerce/buyer-invitation';
export type { CommerceOrderConfirmationEmailProps } from './commerce/order-confirmation';
export type { CommercePaymentLinkEmailProps } from './commerce/payment-link';
export type {
  DeskReportAgent,
  DeskReportChart,
  DeskReportEmailProps,
  DeskReportKpi,
  DeskReportKpiKey,
} from './desk/report';
export type { DigestTask, FlowDigestEmailProps } from './flow/digest';
export type { FlowPortalInvitationEmailProps } from './flow/portal-invitation';
export type { FlowStatusReportEmailProps } from './flow/status-report';
export type { HrBankChangedEmailProps } from './hr/bank-changed';
export type { HrPayslipReadyEmailProps } from './hr/payslip-ready';
export type { AppAccessRequestedEmailProps } from './internal/app-access-requested';
export type { OutboundAbuseAlertEmailProps } from './internal/outbound-abuse-alert';
export type { EnterpriseInquiryEmailProps } from './internal/enterprise-inquiry';
export type { MeetInvitationEmailProps } from './meet/invitation';
export type { NotificationEmailProps } from './notifications/notification';
export type { PanelUsageEmailKind, PanelUsageEmailProps } from './panel/usage';
export type { PanelAlertEmailProps } from './panel/alert';
export type { PanelDigestBlock, PanelDigestFigure, PanelDigestRow, PanelReportDigestEmailProps } from './panel/report-digest';
export type { PanelExportFailingEmailProps } from './panel/export-failing';
export type { PartnerDunningEmailProps, PartnerDunningStage } from './partner/dunning';
export type { PartnerInvitationEmailProps } from './partner/invitation';
export type { PortalSignInEmailProps } from './portal/sign-in';
export type { ReachAccessApprovedEmailProps } from './reach/access-approved';
export type { ReachAccessRejectedEmailProps } from './reach/access-rejected';
export type { FormsCodeEmailProps } from './forms/code';
export type { FormsDigestEmailProps } from './forms/digest';
export type { FormsInviteEmailProps } from './forms/invite';
export type { FormsQuotaEmailProps } from './forms/quota';
export type { FormsReceiptEmailProps } from './forms/receipt';
export type { FormsResponseEmailProps } from './forms/response';
export type { SignCodeEmailProps } from './sign/code';
export type { SignCompletedEmailProps } from './sign/completed';
export type { SignDeclinedEmailProps } from './sign/declined';
export type { SignExpiredEmailProps } from './sign/expired';
export type { SignRequestEmailProps } from './sign/request';
export type { SignVoidedEmailProps } from './sign/voided';
export type { TaskAssignedEmailProps } from './task/assigned';
export type { WorkspaceExportEmailProps } from './workspace/export';
export type { WorkspaceGuardianConsentEmailProps } from './workspace/guardian-consent';
export type { WorkspaceUnusedEmailProps } from './workspace/unused';
export type { WorkspaceInvitationEmailProps } from './workspace/invitation';
export type { WorkspaceStorageEmailProps } from './workspace/storage';
