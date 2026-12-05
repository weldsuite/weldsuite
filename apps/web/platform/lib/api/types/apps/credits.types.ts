/**
 * Credits API Types
 *
 * Type definitions for the unified credits system.
 * Credits are billed as part of the subscription - users choose their credit
 * allocation when subscribing and it's invoiced together with their plan.
 */

// The `Credits.X` dot-access pattern below is consumed across many files
// outside this module's scope; converting away from a namespace would
// require updating every call site.
// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace Credits {
  /**
   * Credit balance and period information
   */
  export interface Balance {
    currentBalance: number;
    // Subscription-based allocation breakdown
    planCredits: number;        // Base credits included in plan
    subscribedCredits: number;  // Additional credits purchased with subscription
    monthlyAllocation: number;  // Total = planCredits + subscribedCredits
    /** The plan tokens left this period: spent first, expire at the next grant (ADR BILL-018). */
    planTokens?: number;
    /** The bought tokens: never expire, and alone pay for purchases (ADR BILL-018). */
    boughtTokens?: number;
    rolledOverCredits: number;
    periodStart: string;
    periodEnd: string;
    daysRemaining: number;
    usagePercentage: number;
    isLow: boolean; // < 10% remaining
    isExhausted: boolean; // 0 remaining
  }

  /**
   * Subscription credits configuration
   */
  export interface SubscriptionCredits {
    planCredits: number;
    subscribedCredits: number;
    totalMonthly: number;
    stripePriceId?: string;
    stripeItemId?: string;
  }

  /**
   * Transaction types (mirrors `creditTransactionTypeEnum` in the DB schema)
   */
  export type TransactionType =
    | 'monthly_allocation'
    | 'rollover'
    | 'purchase'
    | 'consumption'
    | 'refund'
    | 'expiry'
    | 'adjustment';

  /**
   * Service types that consume credits (mirrors `creditServiceTypeEnum`)
   */
  export type ServiceType =
    | 'ai_tokens'
    | 'parcel_label'
    | 'meeting_bot'
    | 'call_transcription'
    | 'sms'
    | 'voip_call'
    | 'data_enrichment'
    | 'social_post'
    | 'meeting_transcription'
    | 'meeting_summary'
    | 'workflow_run'
    | 'sign_request'
    | 'email'
    | 'panel_events'
    | 'panel_recordings';

  /**
   * Transaction metadata
   */
  export interface TransactionMetadata {
    model?: string;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    carrier?: string;
    serviceType?: string;
    trackingNumber?: string;
    platform?: string;
    durationMinutes?: number;
    meetingUrl?: string;
    reason?: string;
    adminUserId?: string;
    adminNote?: string;
    [key: string]: unknown;
  }

  /**
   * Credit transaction record
   */
  export interface Transaction {
    id: string;
    type: TransactionType;
    amount: number;
    balanceAfter: number;
    serviceType?: ServiceType | null;
    referenceId?: string | null;
    referenceType?: string | null;
    stripePaymentIntentId?: string | null;
    stripeCheckoutSessionId?: string | null;
    amountPaid?: string | null;
    currency?: string | null;
    description?: string | null;
    metadata?: TransactionMetadata | null;
    userId?: string | null;
    createdAt: string;
  }

  /**
   * Credit rates configuration
   */
  export interface CreditRates {
    aiTokens: number;                // Credits per 1000 tokens
    parcelLabel: number;             // Credits per label
    meetingBotMinute: number;        // Credits per minute
    callTranscriptionMinute: number; // Credits per minute for call transcription
    voipCallMinute: number;          // Credits per minute for VoIP calls
  }

  /**
   * Credit package for purchase
   */
  export interface Package {
    id: string;
    name: string;
    description?: string;
    credits: number;
    price: number;
    currency: string;
    stripePriceId?: string;
    isPopular: boolean;
  }

  /**
   * Consume credits request
   */
  export interface ConsumeRequest {
    serviceType: ServiceType;
    amount: number;
    referenceId: string;
    referenceType: string;
    description?: string;
    metadata?: TransactionMetadata;
  }

  /**
   * Consume credits result
   */
  export interface ConsumeResult {
    success: boolean;
    creditsDeducted: number;
    newBalance: number;
    transactionId?: string;
    error?: 'insufficient_credits' | 'service_error';
    message?: string;
  }

  /**
   * Credits availability check
   */
  export interface AvailabilityCheck {
    available: boolean;
    currentBalance: number;
    required: number;
    shortfall: number;
    message?: string;
  }

  /**
   * Transaction list filters
   */
  export interface TransactionFilters {
    page?: number;
    pageSize?: number;
    type?: TransactionType;
    serviceType?: ServiceType;
    from?: string;
    to?: string;
  }

  /**
   * Paginated transaction response
   */
  export interface TransactionListResponse {
    success: boolean;
    data: Transaction[];
    pagination: {
      page: number;
      pageSize: number;
      totalCount: number;
      totalPages: number;
      hasMore: boolean;
    };
  }
}
