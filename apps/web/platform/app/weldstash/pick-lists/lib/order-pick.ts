import { normalizeAppCode } from '@weldsuite/permissions';
import type { OrderSummary } from '@/hooks/queries/use-commerce-orders-queries';

/** Fulfillment statuses with something left to pick; `picking` already has an open pick list. */
export const PICKABLE_FULFILLMENT = ['unfulfilled', 'partial'] as const;

/** Whether a pick list can be generated for the order (the server refuses the others). */
export function isOrderPickable(
  order: Pick<OrderSummary, 'status' | 'fulfillmentStatus' | 'approvalStatus'>,
): boolean {
  return (
    order.status !== 'cancelled' &&
    (PICKABLE_FULFILLMENT as readonly string[]).includes(order.fulfillmentStatus) &&
    order.approvalStatus !== 'pending' &&
    order.approvalStatus !== 'rejected'
  );
}

/** Whether the workspace has the app, under its current or a legacy code. */
export function hasApp(apps: ReadonlyArray<{ appCode: string }> | undefined, appCode: string): boolean {
  return !!apps?.some((app) => normalizeAppCode(app.appCode) === appCode);
}
