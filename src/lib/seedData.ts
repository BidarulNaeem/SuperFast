import { Category, LocationNode } from '../types';

export const GENERATED_IMAGES = {
  heroGrocery: '/src/assets/images/hero_dhaka_grocery_1797911849432.jpg',
  shopFreshMart: '/src/assets/images/shop_fresh_mart_1797911850479.jpg',
  shopPharmacy: '/src/assets/images/shop_daily_pharmacy_1797911848745.jpg',
  shopBakery: '/src/assets/images/shop_spice_bakery_1797911852338.jpg',
  pantryBundle: '/src/assets/images/cat_pantry_bundle_1797911851703.jpg',
};

/**
 * Explicit Admin-only draft launch template for:
 * Bangladesh -> Rajshahi -> Bogura -> Bogura Sadar -> Matidali -> Matidali Bazar.
 * EVERY record starts INACTIVE (isActive: false) and is NEVER created automatically.
 * Zero fake shops, customers, or delivery personnel are included.
 */
export const BOGURA_MATIDALI_DRAFT_LOCATIONS: LocationNode[] = [
  {
    locationId: 'bangladesh',
    name: 'Bangladesh',
    nameBn: 'বাংলাদেশ',
    type: 'country',
    parentId: null,
    isActive: false,
  },
  {
    locationId: 'rajshahi',
    name: 'Rajshahi',
    nameBn: 'রাজশাহী',
    type: 'division',
    parentId: 'bangladesh',
    countryId: 'bangladesh',
    isActive: false,
  },
  {
    locationId: 'bogura',
    name: 'Bogura',
    nameBn: 'বগুড়া',
    type: 'district',
    parentId: 'rajshahi',
    countryId: 'bangladesh',
    divisionId: 'rajshahi',
    isActive: false,
  },
  {
    locationId: 'bogura-sadar',
    name: 'Bogura Sadar',
    nameBn: 'বগুড়া সদর',
    type: 'upazila',
    parentId: 'bogura',
    countryId: 'bangladesh',
    divisionId: 'rajshahi',
    districtId: 'bogura',
    isActive: false,
  },
  {
    locationId: 'bogura-sadar-matidali',
    name: 'Matidali',
    nameBn: 'মাটিডালী',
    type: 'union_village',
    parentId: 'bogura-sadar',
    countryId: 'bangladesh',
    divisionId: 'rajshahi',
    districtId: 'bogura',
    upazilaId: 'bogura-sadar',
    isActive: false,
  },
  {
    locationId: 'bogura-sadar-matidali-main',
    name: 'Matidali Bazar',
    nameBn: 'মাটিডালী বাজার',
    type: 'neighborhood',
    parentId: 'bogura-sadar-matidali',
    countryId: 'bangladesh',
    divisionId: 'rajshahi',
    districtId: 'bogura',
    upazilaId: 'bogura-sadar',
    unionVillageId: 'bogura-sadar-matidali',
    isActive: false,
  },
];

export const DEFAULT_CATEGORIES_TEMPLATE: Category[] = [
  { categoryId: 'groceries', name: 'Groceries', nameBn: 'মুদি পণ্য', isActive: true },
  { categoryId: 'fresh-produce', name: 'Fresh Produce', nameBn: 'তাজা শাকসবজি ও ফল', isActive: true },
  { categoryId: 'rice-grains', name: 'Rice & Grains', nameBn: 'চাল ও ডাল', isActive: true },
  { categoryId: 'oil-spices', name: 'Oil & Spices', nameBn: 'তেল ও মসলা', isActive: true },
  { categoryId: 'pharmacy', name: 'Pharmacy & Health', nameBn: 'ফার্মেসি ও স্বাস্থ্য', isActive: true },
  { categoryId: 'bakery', name: 'Bakery & Snacks', nameBn: 'বেকারি ও নাস্তা', isActive: true },
];
