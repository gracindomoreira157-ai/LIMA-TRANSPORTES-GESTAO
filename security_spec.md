# Security Specification — LIMA TRANSPORTES GESTÃO

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every operational record (`clients`, `vehicles`, `freights`, `freightExpenses`, `quotes`, `revenues`, `generalExpenses`, `receivables`) lives under `/tenants/{tenantId}/...` and carries both `tenantId` and `ownerUid`. No subscriber can read, list, create, update, or delete records belonging to another `tenantId` or `ownerUid`.
2. **Protected Superadmin Privilege**: Only the verified bootstrap superadmin email (`gracindomoreira157@gmail.com`) or UIDs explicitly listed in `/superadmins/{uid}` hold `superadmin` privileges. Subscribers cannot assign `role: 'superadmin'` on registration, cannot mutate `role` or `tenantId` on `/users/{uid}`, and cannot write to `/superadmins/{uid}`.
3. **Server-Side Subscription Gate**: Subscribers can only create their own tenant with `status: 'trial'`. They cannot self-upgrade `planId`, extend `currentPeriodEnd`, or set `status: 'active'` via Firestore client writes. When a tenant's `status` is `past_due`, `blocked`, or `cancelled`, operational subcollection writes and single-doc gets are denied at the database layer while `/subscriptionInvoices` reads and `/supportTickets` creation remain available.
4. **Verified Identity & Temporal Integrity**: All authenticated writes require `request.auth.token.email_verified == true`. Document `createdAt` and `updatedAt` fields must match `request.time` via `serverTimestamp()`.
5. **Strict Schema Keys & Bounded Sizes**: Every collection validates required and allowed keys (`hasAll` + `hasOnly`) and bounds every string and array size to prevent shadow fields or resource exhaustion.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Privilege Escalation on Signup**: Creating `/users/{uid}` with `role: "superadmin"` as a regular subscriber -> `PERMISSION_DENIED`.
2. **Role Mutation on Profile Update**: Updating `/users/{uid}` with `{ role: "superadmin" }` -> `PERMISSION_DENIED`.
3. **Tenant Self-Activation**: Creating `/tenants/{tenantId}` with `status: "active"` instead of `"trial"` -> `PERMISSION_DENIED`.
4. **Tenant Billing Tampering**: Subscriber updating `/tenants/{tenantId}` with `{ status: "active", currentPeriodEnd: "2099-12-31" }` -> `PERMISSION_DENIED`.
5. **Cross-Tenant Client Read/Write**: Subscriber A (`tenant_a`) creating or reading `/tenants/tenant_b/clients/c1` -> `PERMISSION_DENIED`.
6. **Cross-Tenant Freight Spoofing**: Subscriber A creating `/tenants/tenant_a/freights/f1` with `ownerUid: "uid_b"` or `tenantId: "tenant_b"` -> `PERMISSION_DENIED`.
7. **Blocked Tenant Operational Write**: Subscriber whose `/tenants/{tenantId}.status == "blocked"` attempting to create a freight or quote -> `PERMISSION_DENIED`.
8. **Shadow/Ghost Field Injection**: Creating a client with extra field `{ isVerified: true, adminBypass: 1 }` -> `PERMISSION_DENIED`.
9. **Unverified Email Spoofing**: Authenticated user with `email_verified: false` (even matching admin email) attempting any write -> `PERMISSION_DENIED`.
10. **Path ID Poisoning**: Attempting to write `/tenants/{1500_char_id}/clients/c1` -> `PERMISSION_DENIED`.
11. **Timestamp Forgery**: Creating a freight with client-supplied `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
12. **Invoice Forgery / Plan Price Tampering**: Subscriber creating `/subscriptionInvoices/inv1` with `status: "paid"` or updating `/plans/profissional` price to `0.01` -> `PERMISSION_DENIED`.
