import { AppLang } from '../types';

export const SUPER_ADMIN_EMAIL = 'naeem62.official@gmail.com';

export function formatBDT(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `৳${safe.toLocaleString('en-BD', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatKg(weightKg: number): string {
  const safe = Number.isFinite(weightKg) ? weightKg : 0;
  return `${safe.toLocaleString('en-BD', { maximumFractionDigits: 2 })} kg`;
}

export const COPY: Record<
  AppLang,
  {
    brand: string;
    customerPortal: string;
    riderPortal: string;
    adminPortal: string;
    signIn: string;
    signOut: string;
    cart: string;
    locationPickerTitle: string;
    locationPickerDesc: string;
    selectDistrict: string;
    selectUpazila: string;
    selectUnionVillage: string;
    selectNeighborhood: string;
    continueWithLocation: string;
    clearLocation: string;
    activeLocationsHeading: string;
    searchPlaceholder: string;
    allCategories: string;
    nearbyShops: string;
    popularProducts: string;
    addToCart: string;
    inStock: string;
    outOfStock: string;
    checkout: string;
    placeOrder: string;
    deliveryFee: string;
    platformFee: string;
    statutoryTax: string;
    riderAllocation: string;
    totalWeight: string;
    subtotal: string;
    finalTotal: string;
    deliveryAddress: string;
    deliveryInstructions: string;
    myOrders: string;
    savedAddresses: string;
    account: string;
    notifications: string;
    noOrders: string;
    chatTitle: string;
    sendMessage: string;
    returnPolicyNote: string;
    requestReturn: string;
    cancelOrder: string;
    acceptOrder: string;
    ignoreOrder: string;
    online: string;
    offline: string;
  }
> = {
  bn: {
    brand: 'SuperFast',
    customerPortal: 'ক্রেতা',
    riderPortal: 'ডেলিভারি',
    adminPortal: 'অ্যাডমিন',
    signIn: 'সাইন ইন',
    signOut: 'সাইন আউট',
    cart: 'কার্ট',
    locationPickerTitle: 'আপনার ডেলিভারি লোকেশন নির্বাচন করুন',
    locationPickerDesc:
      'SuperFast শুধুমাত্র অ্যাডমিন কর্তৃক চালু করা সক্রিয় এলাকার দোকান ও পণ্য দেখায়। নিচ থেকে ধাপে ধাপে আপনার জেলা, উপজেলা, গ্রাম/ইউনিয়ন ও পাড়া/মহল্লা নির্বাচন করুন।',
    selectDistrict: 'জেলা নির্বাচন করুন',
    selectUpazila: 'উপজেলা নির্বাচন করুন',
    selectUnionVillage: 'গ্রাম / ইউনিয়ন নির্বাচন করুন',
    selectNeighborhood: 'পাড়া / মহল্লা নির্বাচন করুন',
    continueWithLocation: 'এই এলাকায় কেনাকাটা করুন',
    clearLocation: 'রিসেট করুন',
    activeLocationsHeading: 'বর্তমানে চালু থাকা সক্রিয় লোকেশন',
    searchPlaceholder: 'দোকান বা পণ্য খুঁজুন...',
    allCategories: 'সব ক্যাটাগরি',
    nearbyShops: 'আপনার এলাকার দোকান',
    popularProducts: 'জনপ্রিয় পণ্য',
    addToCart: 'কার্টে যোগ করুন',
    inStock: 'স্টকে আছে',
    outOfStock: 'স্টক শেষ',
    checkout: 'চেকআউট করুন',
    placeOrder: 'অর্ডার নিশ্চিত করুন',
    deliveryFee: 'ডেলিভারি চার্জ',
    platformFee: 'প্ল্যাটফর্ম ফি',
    statutoryTax: 'ভ্যাট / কর (আলাদা)',
    riderAllocation: 'রাইডার আয়',
    totalWeight: 'মোট ওজন',
    subtotal: 'পণ্যের মূল্য',
    finalTotal: 'সর্বমোট প্রদেয়',
    deliveryAddress: 'ডেলিভারি ঠিকানা (বাড়ি/রাস্তা/ফ্ল্যাট)',
    deliveryInstructions: 'ডেলিভারি নির্দেশনা (ঐচ্ছিক)',
    myOrders: 'আমার অর্ডার',
    savedAddresses: 'সংরক্ষিত ঠিকানা',
    account: 'অ্যাকাউন্ট',
    notifications: 'নোটিফিকেশন',
    noOrders: 'এখনো কোনো অর্ডার নেই।',
    chatTitle: 'ক্রেতা ও রাইডার চ্যাট',
    sendMessage: 'পাঠান',
    returnPolicyNote:
      'স্বেচ্ছায় রিটার্নের চার্জ শুধুমাত্র ফেরত দেওয়া পণ্যের মোট ওজন অনুযায়ী আলাদাভাবে নির্ধারিত হয়: ০–৩০ কেজি = ৳২০, ৩০–৬০ কেজি = ৳৪০, ৬০–৮০ কেজি = ৳৫০, ৮০ কেজির বেশি = ৳৮০। ভুল বা ক্ষতিগ্রস্ত পণ্য হলে ৳০।',
    requestReturn: 'রিটার্ন আবেদন',
    cancelOrder: 'অর্ডার বাতিল',
    acceptOrder: 'অর্ডার গ্রহণ করুন',
    ignoreOrder: 'উপেক্ষা করুন',
    online: 'অনলাইন',
    offline: 'অফলাইন',
  },
  en: {
    brand: 'SuperFast',
    customerPortal: 'Customer',
    riderPortal: 'Delivery',
    adminPortal: 'Admin',
    signIn: 'Sign in',
    signOut: 'Sign out',
    cart: 'Cart',
    locationPickerTitle: 'Select your delivery location',
    locationPickerDesc:
      'SuperFast only serves locations created and activated by the Admin. Choose your District, Upazila, Village/Union, and Neighborhood/Mohalla below.',
    selectDistrict: 'Select district',
    selectUpazila: 'Select upazila',
    selectUnionVillage: 'Select village / union',
    selectNeighborhood: 'Select neighborhood / mohalla',
    continueWithLocation: 'Shop in selected location',
    clearLocation: 'Reset selection',
    activeLocationsHeading: 'Published active locations',
    searchPlaceholder: 'Search shops or products...',
    allCategories: 'All',
    nearbyShops: 'Shops in your location',
    popularProducts: 'Popular products',
    addToCart: 'Add to cart',
    inStock: 'In stock',
    outOfStock: 'Out of stock',
    checkout: 'Checkout',
    placeOrder: 'Confirm order',
    deliveryFee: 'Delivery charge',
    platformFee: 'Platform fee',
    statutoryTax: 'Statutory VAT / Tax',
    riderAllocation: 'Rider allocation',
    totalWeight: 'Total weight',
    subtotal: 'Subtotal',
    finalTotal: 'Final payable',
    deliveryAddress: 'Full delivery address (House / Road / Flat)',
    deliveryInstructions: 'Delivery instructions (optional)',
    myOrders: 'Orders',
    savedAddresses: 'Addresses',
    account: 'Account',
    notifications: 'Notifications',
    noOrders: 'No orders yet.',
    chatTitle: 'Customer & Rider Chat',
    sendMessage: 'Send',
    returnPolicyNote:
      'Voluntary return charges are calculated separately from your refund based on the actual returned weight only: 0–30 kg = ৳20, >30–60 kg = ৳40, >60–80 kg = ৳50, >80 kg = ৳80. Damaged, wrong, or delivery-fault returns carry ৳0 fee.',
    requestReturn: 'Request return',
    cancelOrder: 'Cancel order',
    acceptOrder: 'Accept order',
    ignoreOrder: 'Ignore order',
    online: 'Online',
    offline: 'Offline',
  },
};
