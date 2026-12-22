# SuperFast — Hyperlocal Multi-Vendor Marketplace & Delivery Platform

Bangladesh-focused hyperlocal commerce and delivery platform built with React, TypeScript, Tailwind CSS, Express, and Firebase (Auth + Firestore).

**Zero Google Maps or GPS dependency.** All service coverage uses an Admin-controlled manual 6-level hierarchical location system with searchable Bengali + English cascading dropdowns.

All shops, products, categories, locations, pricing, and delivery personnel assignments are centrally managed by the Super Admin.

## Three Role-Based Portals

1. **Customer Portal**: Manual 4-tier cascading location gate (`District → Upazila → Village/Union → Neighborhood/Mohalla`), active-location-scoped shops and weighted product catalog, configurable multi-shop split checkout, backend location & pricing validation (`/api/location/validate-order` and `/api/pricing/calculate`), saved manual addresses, isolated delivery OTP view, real-time Customer ↔ Rider chat with read receipts, and return requests.
2. **Delivery Man Portal**: Onboarding with searchable manual location selection, online/offline toggle synced to non-PII dispatch directory (`publicRiders`), real-time order requests strictly for Admin-assigned locations, **ACCEPT ORDER** (atomic `runTransaction`) and **IGNORE ORDER** (`ignoredByRiderIds`) actions with zero customer PII or OTP exposed beforehand, post-acceptance private contact access, secure OTP verification on delivery, real-time chat, and earnings summary.
3. **Super Admin Portal**: Centralized control with Recharts analytics, unified 6-level **Manual Location Management** (`Country → Division → District → Upazila → Village/Union → Neighborhood/Mohalla`) with create/edit/activate/deactivate/safe-delete (new locations always start inactive), **Shop / Product / Category Management**, multi-location **Delivery Personnel** approval & assignment, **Order Reassignment** (immediately revoking the old rider's access to contact PII, OTP, and chat), read-only **Chat Monitoring** for dispute resolution, pricing & tax configurator, returns/refunds, immutable financial ledger, and audit logs.

## Initial Draft Launch Hierarchy

SuperFast launches from:

- **Country**: Bangladesh
- **Division**: Rajshahi
- **District**: Bogura
- **Upazila**: Bogura Sadar
- **Village / Union**: Matidali (`মাটিডালী`)
- **Neighborhood / Mohalla**: Matidali Bazar (`মাটিডালী বাজার`)

Use **Super Admin → Create Bogura / Matidali Draft Hierarchy** to create this 6-level structure in Firestore. Every node starts **inactive** (`isActive: false`) and no fake shops, customers, or riders are created. Activate nodes manually in **Locations** when ready.

## Default Delivery Charge Tiers

| Total Order Weight | Customer Charge | Default Rider Allocation | Platform Fee (Separate from Tax) |
| --- | ---: | ---: | ---: |
| 0–30 kg | ৳20 | ৳15 | ৳5 |
| Above 30–60 kg | ৳40 | ৳30 | ৳10 |
| Above 60–80 kg | ৳50 | ৳38 | ৳12 |
| Above 80 kg | ৳80 | ৳60 | ৳20 |

All tiers, rider/platform splits, statutory VAT/tax %, voluntary return fee (৳20 default), and multi-shop checkout mode are configurable inside **Super Admin → System Settings**.

## Privacy & Security Isolation

- Main `/orders/{orderId}` documents contain **no** `customerPhone`, **no** `deliveryAddress`, and **no** `deliveryOtp`.
- Customer contact info lives in `/orders/{orderId}/private/contact` (readable only by the customer, currently assigned rider, or Admin).
- 4-digit delivery OTPs live in `/orders/{orderId}/security/otp` (readable only by the customer, currently assigned rider, or Admin; never placed in notifications or displayed in the rider UI).
- Order chat messages auto-lock for new writes once an order is no longer active (Delivered/Cancelled), while history remains immutable for dispute review.

## Environment Variables

Copy `.env.example` to `.env` if configuring payment gateways (no Google Maps or GPS keys required):

- `BKASH_APP_KEY`, `BKASH_APP_SECRET`, `NAGAD_MERCHANT_ID`: Placeholders for future live payment gateway integrations (Cash on Delivery is active by default).

## Running Locally & Deployment

```bash
npm install
npm run dev      # Full-stack Express + Vite server on port 3000
npm run build    # Production Vite build into dist/
npm run lint     # TypeScript check
```

Firebase config is loaded from `firebase-applet-config.json` and security rules live in `firestore.rules`. Before deploying broadly, review and harden `firestore.rules` in your Firebase Console.
