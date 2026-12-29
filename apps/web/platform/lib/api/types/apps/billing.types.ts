/**
 * Billing API Types
 *
 * This module contains all types specific to the Billing application.
 * All types are namespaced under 'Billing' to avoid conflicts with other modules.
 *
 * Interactive billing UX runs on app-api (`/api/billing/*`, `/api/credits/*`).
 * Stripe webhooks and phone/credit Checkout session creation live on
 * billing-worker and are reached via app-api proxies where the browser needs them.
 */

import type { PlanAllowances, PlanMeterUsage } from '@weldsuite/app-api-client/schemas/plan-limits';
import { BaseEntity } from '../complete-api.types';

// The `Billing.X` dot-access pattern below is consumed across many files
// outside this module's scope (components/settings, hooks/queries, app/settings);
// converting away from a namespace would require updating every call site.
// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace Billing {
  // ==========================================
  // Enums
  // ==========================================

  export enum SubscriptionStatus {
    Active = 'Active',
    Trialing = 'Trialing',
    PastDue = 'PastDue',
    Canceled = 'Canceled',
    Paused = 'Paused'
  }

  export enum BillingCycle {
    Monthly = 'Monthly',
    Yearly = 'Yearly'
  }

  // ==========================================
  // Subscription
  // ==========================================

  export interface Subscription extends BaseEntity {
    planId: string;
    planName: string;
    planSlug?: string;
    status: SubscriptionStatus;
    cycle: BillingCycle;
    pricePerCycle: number; // In cents
    /** See `BillingPlan.flatPrice`. */
    flatPrice?: boolean;
    /** Whether `pricePerCycle` includes VAT. */
    priceIncludesVat?: boolean;
    purchasedSeats: number;
    usedSeats: number;
    startDate: Date;
    currentPeriodStart: Date;
    currentPeriodEnd: Date;
    cancelAtPeriodEnd?: boolean;
    canceledAt?: Date;
    cancelationEffectiveDate?: Date;
    trialEnd?: Date;
    currentUsage?: UsageSummary;
    /** Mollie only (`billingProvider` in `/config.json`). */
    provider?: 'mollie';
    scheduledChange?: {
      planId: string;
      planName: string;
      seats: number;
      cycle: 'monthly' | 'yearly';
      effectiveAt: string;
    } | null;
    /** Past due; `amount` in cents. */
    outstanding?: { amount: number; currency: string; payUrl: string; since: string } | null;
  }

  // ==========================================
  // Usage
  // ==========================================

  export interface UsageSnapshot {
    memberCount: number;
    emailsSentThisMonth: number;
    aiCreditsUsedThisMonth: number;
    creditsBalance: number;
    creditsMonthlyAllocation: number;
  }

  export type UsageSummary = UsageSnapshot;

  // ==========================================
  // Billing Plans
  // ==========================================

  export interface BillingPlan extends BaseEntity {
    name: string;
    slug: string;
    description?: string;
    monthlyPrice: number; // In cents
    yearlyPrice?: number; // In cents, per seat per year
    /** ISO 4217 code of the prices: the caller's country currency when priced per country. */
    currency?: string;
    /**
     * True when this paid plan has no price for the caller's country (admin
     * console → Plan pricing): the price fields are 0 and the UI shows "On request".
     */
    priceOnRequest?: boolean;
    maxMembers?: number; // null = unlimited
    isPerSeatPricing: boolean;
    /** One price for the whole workspace: a single seat is billed and `maxMembers` people fit. */
    flatPrice?: boolean;
    /** The prices include VAT; otherwise it is added on top. */
    priceIncludesVat?: boolean;
    /** Whom the plan is for; the server only sends a workspace the plans of its own kind. */
    audience?: 'business' | 'personal';
    pricePerSeat?: number; // In cents
    emailsPerMonth: number;
    aiCreditsPerMonth: number;
    overageRatePerGb?: number; // In cents
    overageRatePerEmail?: number; // In cents
    overageRatePerAiCredit?: number; // In cents
    isActive: boolean;
    displayOrder: number;
    highlighted: boolean;
    requiresContact: boolean;
    badge?: string;
    hasApiAccess: boolean;
    // Feature limits
    maxDomains?: number | null;
    maxEmailAccounts?: number | null;
    maxCustomDomains?: number | null; // null = unlimited, 0 = disabled
    taskExecutions?: number;
    // Boolean features
    removeBranding?: boolean;
    prioritySupport?: boolean;
    customEmailDomain?: boolean;
    sso?: boolean;
    customIntegrations?: boolean;
    /**
     * The storefront transaction fee on WeldCommerce online store sales, in
     * hundredths of a percent (150 is 1.5%). `null` until the install takes
     * the fee, or when the plan states none (ADR COM-015).
     */
    storefrontFeeBasisPoints?: number | null;
    /** The apps the plan includes, as canonical codes; `null` is every app. */
    apps?: string[] | null;
    /** Credits included per seat each month. */
    includedCreditsPerSeat?: number | null;
    /** File storage per seat; `null` when the plan states no limit. */
    fileStorageGbPerSeat?: number | null;
    /** Requests a minute on the public API; `null` when the plan states no limit. */
    apiRequestsPerMinute?: number | null;
  }

  // ==========================================
  // Plan Limits & Downgrade Validation
  // ==========================================

  export interface PlanLimits {
    planId: string;
    planName: string;
    maxMembers?: number; // null = unlimited
    /** Members that can still be bought on top of `maxMembers`, by the month. Absent from an older server. */
    extraMembersLeft?: number;
    /** One price for the whole workspace: there are no seats to buy. */
    flatPrice?: boolean;
    purchasedSeats: number;
    emailsPerMonth: number;
    aiCreditsPerMonth: number;
    monthlyCredits: number;
    currentUsage: UsageSnapshot;
    /** The plan catalogue resolved for the workspace (ADR BILL-017). */
    allowances?: PlanAllowances;
    /** This month's use of each meter the engine counts (ADR BILL-017). */
    meters?: PlanMeterUsage[];
    /** The UTC month `meters` were counted in; `end` is when the allowances start again. */
    usagePeriod?: { start: string; end: string };
  }

  export interface DowngradeValidationResult {
    canDowngrade: boolean;
    blockers: string[];
    /** Installed apps the plan leaves out: they lock on the change, their data stays. */
    lockedApps?: string[];
    /** Paid phone numbers the workspace couldn't release on a plan without WeldCall. */
    numbersToRelease?: string[];
  }
}
