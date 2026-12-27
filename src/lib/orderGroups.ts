import { Order, OrderItem, OrderStatus, ReturnedOrderItemSummary } from '../types';

export interface OrderGroup {
  key: string;
  primaryOrder: Order;
  orders: Order[];
  isMultiShop: boolean;
  shopNames: string[];
  totalItemsCount: number;
  totalWeightKg: number;
  totalSubtotal: number;
  totalDeliveryCharge: number;
  totalPlatformFee: number;
  totalRiderIncome: number;
  totalFinalAmount: number;
  earliestExpiresAtMs?: number;
}

export const getSafeOrderRiderIncome = (o: Order): number =>
  typeof o.riderAllocation === 'number' && Number.isFinite(o.riderAllocation) && o.riderAllocation >= 0
    ? Number(o.riderAllocation)
    : 18;

export const getSafeOrderPlatformFee = (o: Order): number =>
  typeof o.platformFee === 'number' && Number.isFinite(o.platformFee) && o.platformFee >= 0
    ? Number(o.platformFee)
    : 7;

/**
 * Returns true only when delivery income should unlock into the rider's dashboard,
 * withdrawable pending balance, and admin settlement counts.
 * Income unlocks after the rider clicks shop due paid (shopPaymentStatus === 'paid'),
 * or immediately if there is no shop due (full return or zero subtotal).
 */
export const isOrderIncomeUnlocked = (o: Order): boolean => {
  const isDeliveredOrCollectedReturn =
    o.status === 'Delivered' ||
    (o.status === 'Returned' && o.paymentStatus === 'collected');
  if (!isDeliveredOrCollectedReturn) return false;
  if (o.returnType === 'full' || (Number(o.subtotal) || 0) <= 0) return true;
  return o.shopPaymentStatus === 'paid';
};

export const getOrderCreatedMs = (o: Order): number => {
  const created = (o as unknown as { createdAt?: { toMillis?: () => number } | number }).createdAt;
  if (typeof created === 'number' && Number.isFinite(created)) return created;
  if (created && typeof created === 'object' && typeof created.toMillis === 'function') {
    return created.toMillis();
  }
  return 0;
};

/**
 * Timestamp when income became unlocked (prefers shopPaidAtMs, falls back to deliveredAtMs).
 */
export const getOrderUnlockMs = (o: Order): number => {
  const paidMs = Number(o.shopPaidAtMs) || 0;
  if (paidMs > 0) return paidMs;
  const delMs = Number(o.deliveredAtMs) || 0;
  if (delMs > 0) return delMs;
  return 0;
};

export const getOrderSortMs = (o: Order): number => {
  const ms =
    Math.max(
      Number(o.shopPaidAtMs) || 0,
      Number(o.deliveredAtMs) || 0,
      getOrderCreatedMs(o)
    );
  return ms;
};

export const getCheckoutGroupKey = (ord: Order): string =>
  ord.parentCheckoutId && ord.parentCheckoutId.trim()
    ? `chk:${ord.parentCheckoutId.trim()}`
    : `ord:${ord.orderId}`;

export const groupOrdersByCheckout = (orders: Order[]): OrderGroup[] => {
  const map = new Map<string, Order[]>();
  const keyOrder: string[] = [];
  for (const ord of orders) {
    const key = getCheckoutGroupKey(ord);
    const existing = map.get(key);
    if (existing) {
      existing.push(ord);
    } else {
      map.set(key, [ord]);
      keyOrder.push(key);
    }
  }
  return keyOrder.map((key) => {
    const list = (map.get(key) || []).slice().sort((a, b) => {
      const aFee = getSafeOrderPlatformFee(a);
      const bFee = getSafeOrderPlatformFee(b);
      if (bFee !== aFee) return bFee - aFee;
      return a.orderId.localeCompare(b.orderId);
    });
    const shopNames: string[] = [];
    for (const o of list) {
      if (o.shopName && !shopNames.includes(o.shopName)) {
        shopNames.push(o.shopName);
      }
    }
    const expiresList = list
      .map((o) => o.expiresAtMs)
      .filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms > 0);
    return {
      key,
      primaryOrder: list[0],
      orders: list,
      isMultiShop: list.length > 1,
      shopNames,
      totalItemsCount: list.reduce((s, o) => s + (o.items?.length || 0), 0),
      totalWeightKg: Math.round(list.reduce((s, o) => s + (Number(o.totalWeightKg) || 0), 0) * 1000) / 1000,
      totalSubtotal: Math.round(list.reduce((s, o) => s + (Number(o.subtotal) || 0), 0) * 100) / 100,
      totalDeliveryCharge: Math.round(list.reduce((s, o) => s + (Number(o.deliveryCharge) || 0), 0) * 100) / 100,
      totalPlatformFee: Math.round(list.reduce((s, o) => s + getSafeOrderPlatformFee(o), 0) * 100) / 100,
      totalRiderIncome: Math.round(list.reduce((s, o) => s + getSafeOrderRiderIncome(o), 0) * 100) / 100,
      totalFinalAmount: Math.round(list.reduce((s, o) => s + (Number(o.finalAmount) || 0), 0) * 100) / 100,
      earliestExpiresAtMs: expiresList.length > 0 ? Math.min(...expiresList) : undefined,
    };
  });
};

const ACTIVE_STATUS_PRIORITY: OrderStatus[] = [
  'Pending',
  'Confirmed',
  'Accepted',
  'Shopping / Preparing',
  'Picked Up',
  'On The Way',
];

export const getGroupOverallStatus = (group: OrderGroup): OrderStatus => {
  const list = group.orders;
  if (list.length === 1) return list[0].status;
  for (const s of ACTIVE_STATUS_PRIORITY) {
    if (list.some((o) => o.status === s)) return s;
  }
  if (list.every((o) => o.status === 'Delivered')) return 'Delivered';
  if (list.every((o) => o.status === 'Cancelled')) return 'Cancelled';
  if (list.every((o) => o.status === 'Returned')) return 'Returned';
  if (list.some((o) => o.status === 'Delivered')) return 'Delivered';
  if (list.some((o) => o.status === 'Returned')) return 'Returned';
  return list[0].status;
};

export const isGroupOngoing = (group: OrderGroup): boolean =>
  group.orders.some((o) => ACTIVE_STATUS_PRIORITY.includes(o.status));

export const isGroupReturned = (group: OrderGroup): boolean =>
  group.orders.some(
    (o) =>
      ['Return Requested', 'Return Approved', 'Returned', 'Refund Processing', 'Refunded'].includes(
        o.status
      ) ||
      o.returnType === 'partial' ||
      o.returnType === 'full'
  );

export const buildCombinedMemoOrder = (group: OrderGroup): Order => {
  if (!group.isMultiShop) return group.primaryOrder;
  const primary = group.primaryOrder;
  const uniqueAddresses = Array.from(
    new Set(group.orders.map((o) => o.shopAddress?.trim()).filter((a): a is string => Boolean(a)))
  );
  const combinedItems: OrderItem[] = [];
  const combinedReturned: ReturnedOrderItemSummary[] = [];

  for (const ord of group.orders) {
    const shopTag = ord.shopName ? ` (${ord.shopName})` : '';
    for (const it of ord.items || []) {
      const uidKey = `${ord.orderId}__${it.productId}`;
      combinedItems.push({
        ...it,
        productId: uidKey,
        name: `${it.name}${shopTag}`,
        nameBn: `${it.nameBn || it.name}${shopTag}`,
      });
    }
    for (const r of ord.returnedItems || []) {
      combinedReturned.push({
        ...r,
        productId: `${ord.orderId}__${r.productId}`,
        name: `${r.name}${shopTag}`,
      });
    }
  }

  const allPaid = group.orders
    .filter((o) => o.status !== 'Cancelled' && o.subtotal > 0)
    .every((o) => o.shopPaymentStatus === 'paid');
  const anyDue = group.orders.some((o) => o.shopPaymentStatus === 'due' && o.subtotal > 0);
  const totalOriginalSubtotal = Math.round(
    group.orders.reduce((s, o) => s + (o.originalSubtotal ?? o.subtotal), 0) * 100
  ) / 100;
  const totalReturnedSubtotal = Math.round(
    group.orders.reduce((s, o) => s + (o.returnedSubtotal || 0), 0) * 100
  ) / 100;
  const totalTax = Math.round(
    group.orders.reduce((s, o) => s + (Number(o.statutoryTax) || 0), 0) * 100
  ) / 100;

  return {
    ...primary,
    orderId: primary.parentCheckoutId || primary.orderId,
    shopName: group.shopNames.join(' + '),
    shopAddress: uniqueAddresses.join(' · ') || primary.locationLabel,
    items: combinedItems,
    totalWeightKg: group.totalWeightKg,
    subtotal: group.totalSubtotal,
    ...(totalOriginalSubtotal > group.totalSubtotal ? { originalSubtotal: totalOriginalSubtotal } : {}),
    ...(totalReturnedSubtotal > 0 ? { returnedSubtotal: totalReturnedSubtotal } : {}),
    deliveryCharge: group.totalDeliveryCharge,
    platformFee: group.totalPlatformFee,
    riderAllocation: group.totalRiderIncome,
    statutoryTax: totalTax,
    finalAmount: group.totalFinalAmount,
    status: getGroupOverallStatus(group),
    paymentStatus: group.orders.every((o) => o.paymentStatus === 'collected')
      ? 'collected'
      : primary.paymentStatus,
    ...(anyDue
      ? { shopPaymentStatus: 'due' as const }
      : allPaid
        ? { shopPaymentStatus: 'paid' as const, shopPaidAmount: group.totalSubtotal }
        : {}),
    ...(combinedReturned.length > 0 ? { returnedItems: combinedReturned } : {}),
    returnType:
      group.orders.every((o) => o.returnType === 'full')
        ? 'full'
        : group.orders.some((o) => o.returnType === 'partial' || o.returnType === 'full')
          ? 'partial'
          : undefined,
  };
};
