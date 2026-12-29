export type UserRole = 'customer' | 'rider' | 'admin';
export type AppLang = 'bn' | 'en';
export type PortalView = 'customer' | 'rider' | 'admin';

export type LocationType =
  | 'country'
  | 'division'
  | 'district'
  | 'upazila'
  | 'union_village'
  | 'neighborhood';

export type OrderStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Accepted'
  | 'Shopping / Preparing'
  | 'Picked Up'
  | 'On The Way'
  | 'Delivered'
  | 'Cancelled'
  | 'Return Requested'
  | 'Return Approved'
  | 'Returned'
  | 'Refund Processing'
  | 'Refunded';

export type PaymentMethod = 'cod' | 'bkash' | 'nagad';
export type PaymentStatus = 'pending' | 'collected' | 'refunded' | 'awaiting_gateway';
export type VehicleType = 'bicycle' | 'motorbike' | 'van' | 'ebike';
export type FaultType = 'voluntary' | 'damaged_item' | 'wrong_item' | 'delivery_issue';

export interface SelectedLocationChain {
  districtId: string;
  upazilaId: string;
  unionVillageId: string;
  neighborhoodId: string;
}

export interface LocationNode {
  locationId: string;
  name: string;
  nameBn: string;
  type: LocationType;
  parentId: string | null;
  isActive: boolean;
  countryId?: string;
  divisionId?: string;
  districtId?: string;
  upazilaId?: string;
  unionVillageId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CustomerPhotoCategory = 'house' | 'road1' | 'road2';

export interface CustomerPrivatePhoto {
  customerId: string;
  category: CustomerPhotoCategory;
  dataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  updatedAt?: unknown;
}

/** Stored at /orders/{orderId}/private/deliveryPhotos — readable ONLY by customer, currently assigned rider, or Admin. */
export interface OrderDeliveryPhotos {
  orderId: string;
  customerId: string;
  housePhotoDataUrl: string;
  roadSidePhoto1DataUrl: string;
  roadSidePhoto2DataUrl: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  normalizedPhone?: string;
  photoURL: string;
  role: UserRole;
  language: AppLang;
  status: 'active' | 'pending' | 'suspended';
  residentialAddress?: string;
  selectedLocation?: SelectedLocationChain | null;
  locationLabel?: string;
  homeLocation?: SelectedLocationChain | null;
  homeLocationLabel?: string;
  locationConfirmedAt?: unknown;
  emailVerified?: boolean;
  phoneVerified?: boolean;
  housePhotoUrl?: string;
  roadSidePhoto1Url?: string;
  roadSidePhoto2Url?: string;
  hasHousePhoto?: boolean;
  hasRoadSidePhoto1?: boolean;
  hasRoadSidePhoto2?: boolean;
  registrationComplete?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CategoryScope = 'shop' | 'product' | 'both';

export interface Category {
  categoryId: string;
  name: string;
  nameBn: string;
  scope?: CategoryScope;
  isActive: boolean;
  updatedAt?: unknown;
}

export interface HeroSlide {
  slideId: string;
  title: string;
  description: string;
  buttonLabel: string;
  targetCategory: string; // 'All' or exact shop category name
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortalBranding {
  brandingId: string; // 'global'
  customerLogoUrl?: string;
  riderLogoUrl?: string;
  adminLogoUrl?: string;
  showBrandText?: boolean;
  updatedAt?: unknown;
}

export interface Shop {
  shopId: string;
  managedByAdminId: string;
  countryId?: string;
  divisionId?: string;
  districtId: string;
  upazilaId: string;
  unionVillageId: string;
  neighborhoodId: string;
  locationId: string; // Exact leaf assigned location (neighborhoodId)
  locationLabel: string;
  name: string;
  nameBn: string;
  ownerName?: string;
  category: string;
  address: string;
  phone: string;
  openingHours: string;
  imageUrl: string;
  rating: number;
  etaMinutes: number;
  isFeatured: boolean;
  isAvailable: boolean;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ProductUnitType =
  | 'kg'
  | 'gram'
  | 'piece'
  | 'yard'
  | 'meter'
  | 'liter'
  | 'ml'
  | 'dozen'
  | 'packet'
  | 'bottle'
  | 'box'
  | 'bundle'
  | 'custom';

export interface ProductVariant {
  variantId: string;
  label: string;
  price: number;
  discountPercent?: number;
  weightKg: number;
  stock: number;
  imageUrl: string;
}

export interface Product {
  productId: string;
  masterProductId?: string;
  shopId: string;
  locationId: string; // Matches shop.locationId
  name: string;
  nameBn: string;
  category: string;
  description: string;
  price: number;
  discountPercent: number;
  unit: string;
  unitType?: ProductUnitType;
  allowCustomAmount?: boolean;
  minCustomAmountBDT?: number;
  hasVariants?: boolean;
  useSingleImageForVariants?: boolean;
  variants?: ProductVariant[];
  hasMinOrderQty?: boolean;
  minOrderQty?: number;
  requireEvenQty?: boolean;
  weightKg: number;
  stock: number;
  imageUrl: string;
  isPopular: boolean;
  isActive: boolean;
  updatedAt?: unknown;
}

export type RiderFeePaymentMethod = 'cash' | 'bkash' | 'nagad' | 'rocket' | 'other';

export type RiderPortalTab =
  | 'dashboard'
  | 'requests'
  | 'active'
  | 'earnings'
  | 'payoutHistory'
  | 'history'
  | 'account'
  | 'reviews';

export interface RiderFeeSubmission {
  submissionId: string;
  deliveries: number;
  platformFee: number;
  riderIncome: number;
  method: RiderFeePaymentMethod;
  proofNote: string;
  proofImageDataUrl?: string;
  submittedAtMs: number;
  status: 'ongoing' | 'rejected';
  reviewedAtMs?: number;
  adminNote?: string;
}

export interface RiderFeeApproval {
  approvalId: string;
  deliveries: number;
  platformFee: number;
  riderIncome?: number;
  method?: RiderFeePaymentMethod;
  proofNote?: string;
  submittedAtMs?: number;
  approvedAtMs: number;
}

export interface DeliveryPersonnel {
  riderId: string;
  uid: string;
  fullName: string;
  phone: string;
  email: string;
  locationId: string; // Primary assigned leaf location ID
  assignedLocationIds: string[]; // One or more Admin-authorized location IDs
  vehicleType: VehicleType;
  presentAddress: string;
  emergencyContact: string;
  nidLastFour: string;
  approvalStatus: 'pending' | 'approved' | 'suspended';
  isOnline: boolean;
  rating: number;
  completedDeliveries: number;
  totalEarnings: number;
  approvedDeliveredCount?: number;
  paidPlatformFeeTotal?: number;
  lastFeeApprovedAtMs?: number;
  pendingFeeSubmission?: RiderFeeSubmission | null;
  feeApprovals?: RiderFeeApproval[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** Non-PII rider dispatch & public profile record synced by Admin so customers can inspect rider stats safely. */
export interface PublicRiderDispatch {
  riderId: string;
  displayName: string;
  phone?: string;
  vehicleType?: VehicleType;
  ratingAvg?: number;
  ratingCount?: number;
  completedDeliveries?: number;
  assignedLocationIds: string[];
  approvalStatus: 'approved' | 'suspended';
  isOnline: boolean;
  updatedAt?: unknown;
}

export interface OrderItem {
  productId: string;
  name: string;
  nameBn: string;
  price: number;
  discountPercent: number;
  unit: string;
  unitType?: ProductUnitType;
  variantId?: string;
  weightKg: number;
  quantity: number;
  customAmount?: number;
  measureLabel?: string;
  imageUrl: string;
}

export type ShopPaymentStatus = 'due' | 'paid';
export type ShopPaymentMethod = 'cash' | 'bkash' | 'nagad' | 'rocket' | 'bank';

export interface ReturnedOrderItemSummary {
  productId: string;
  name: string;
  nameBn?: string;
  returnedQty: number;
  orderedQty: number;
  unit: string;
  unitPrice: number;
  returnedAmount: number;
}

/**
 * Main order document — contains NO deliveryOtp, NO customerPhone, and NO full street address
 * so unassigned riders or riders who ignore an order never receive private customer PII or OTP.
 */
export interface Order {
  orderId: string;
  parentCheckoutId: string;
  customerId: string;
  shopId: string;
  shopName: string;
  shopCategory?: string;
  shopAddress: string;
  districtId: string;
  upazilaId: string;
  unionVillageId: string;
  neighborhoodId: string;
  locationId: string;
  locationLabel: string;
  homeUnionVillageId?: string;
  homeLocationLabel?: string;
  isCrossUnion?: boolean;
  crossUnionSurcharge?: number;
  riderId: string;
  riderName: string;
  riderPhone: string;
  riderVehicle: string;
  ignoredByRiderIds: string[];
  items: OrderItem[];
  totalWeightKg: number;
  subtotal: number;
  originalSubtotal?: number;
  deliveryCharge: number;
  riderAllocation: number;
  platformFee: number;
  statutoryTax: number;
  finalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  shopPaymentStatus?: ShopPaymentStatus;
  shopPaymentMethod?: ShopPaymentMethod;
  shopPaidAmount?: number;
  shopPaidNote?: string;
  shopPaidAtMs?: number;
  returnType?: 'none' | 'partial' | 'full';
  returnedItems?: ReturnedOrderItemSummary[];
  returnedSubtotal?: number;
  returnReason?: string;
  deliveryChargeOnlyReturn?: boolean;
  returnHandoverStatus?: 'pending' | 'handed_over';
  returnHandoverNote?: string;
  returnHandoverAtMs?: number;
  pickedUpAtMs?: number;
  deliveredAtMs?: number;
  status: OrderStatus;
  cancelReason?: string;
  expiresAtMs?: number;
  timeoutMinutes?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** Stored at /orders/{orderId}/private/contact — readable ONLY by customer, assigned rider, or Admin. */
export interface OrderPrivateContact {
  orderId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  deliveryInstructions: string;
}

/** Stored at /orders/{orderId}/security/otp — readable ONLY by customer, assigned rider, or Admin. */
export interface OrderOtpSecret {
  orderId: string;
  customerId: string;
  otp: string;
}

export interface ChatMessage {
  messageId: string;
  orderId: string;
  senderId: string;
  senderRole: 'customer' | 'rider' | 'admin';
  senderName: string;
  text: string;
  readBy: string[];
  createdAt?: unknown;
}

export interface AppNotification {
  notificationId: string;
  recipientId: string;
  title: string;
  body: string;
  type: 'order_placed' | 'order_request' | 'rider_accepted' | 'order_update' | 'chat';
  orderId?: string;
  isRead: boolean;
  createdAt?: unknown;
}

export interface ReturnItem {
  productId: string;
  name: string;
  unit: string;
  weightKg: number;
  unitPrice: number;
  quantity: number;
  lineWeightKg: number;
  lineSubtotal: number;
}

export interface ReturnRequest {
  returnId: string;
  orderId: string;
  customerId: string;
  shopId: string;
  faultType: FaultType;
  reason: string;
  isPartialReturn: boolean;
  returnedItems: ReturnItem[];
  returnedWeightKg: number;
  returnedSubtotal: number;
  returnTierLabel: string;
  returnFeeCharged: number;
  refundAmount: number;
  status: 'Return Requested' | 'Return Approved' | 'Rejected' | 'Returned' | 'Refund Processing' | 'Refunded';
  adminNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TransactionLedger {
  txId: string;
  orderId: string;
  type: 'order_charge' | 'refund' | 'adjustment' | 'rider_payout';
  productSubtotal: number;
  deliveryFee: number;
  platformFee: number;
  statutoryTax: number;
  riderEarnings: number;
  note: string;
  recordedBy: string;
  createdAt?: unknown;
}

export interface WeightTier {
  id: string;
  label: string;
  minKg: number;
  maxKg: number | null;
  customerCharge: number;
  riderAllocation: number;
  platformFee: number;
}

export interface PaymentMethodConfig {
  id: PaymentMethod;
  label: string;
  labelBn: string;
  enabled: boolean;
  requiresGateway: boolean;
}

export interface PlatformSettings {
  settingsId: string;
  weightTiers: WeightTier[];
  statutoryTaxPercent: number;
  taxLabel: string;
  multiShopCheckoutEnabled: boolean;
  orderTimeoutMinutes?: number;
  minCustomAmountBDT?: number;
  supportWhatsApp?: string;
  facebookPageUrl?: string;
  paymentMethods: PaymentMethodConfig[];
  updatedAt?: unknown;
}

export interface SavedAddress {
  addressId: string;
  customerId: string;
  label: string;
  street: string;
  districtId: string;
  upazilaId: string;
  unionVillageId: string;
  neighborhoodId: string;
  locationId: string;
  locationLabel: string;
}

export interface AuditLog {
  logId: string;
  actorId: string;
  actorEmail: string;
  action: string;
  targetPath: string;
  details: string;
  createdAt?: unknown;
}

export interface ShopReview {
  reviewId: string;
  shopId: string;
  customerId: string;
  customerName: string;
  rating: number;
  comment: string;
  createdAt?: unknown;
}

export interface RiderReview {
  reviewId: string;
  orderId: string;
  riderId: string;
  riderName: string;
  customerId: string;
  customerName: string;
  rating: number;
  comment: string;
  createdAt?: unknown;
}

/** Non-PII completed delivery summary visible to signed-in customers viewing a rider's profile. */
export interface RiderDeliveryHistory {
  orderId: string;
  riderId: string;
  shopName: string;
  locationLabel: string;
  itemCount: number;
  totalWeightKg: number;
  finalAmount: number;
  deliveredAt?: unknown;
  deliveredAtMs: number;
}

export type RiderReportReason =
  | 'late_delivery'
  | 'rude_behavior'
  | 'wrong_or_damaged'
  | 'overcharging'
  | 'unsafe_driving'
  | 'other';

export type RiderReportStatus = 'Open' | 'Reviewed' | 'Resolved' | 'Dismissed';

export interface RiderReport {
  reportId: string;
  riderId: string;
  riderName: string;
  orderId?: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  reason: RiderReportReason;
  details: string;
  status: RiderReportStatus;
  adminNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CartItem {
  product: Product;
  shop: Shop;
  quantity: number;
  variantId?: string;
  variantLabel?: string;
  customAmount?: number;
  measureLabel?: string;
}
