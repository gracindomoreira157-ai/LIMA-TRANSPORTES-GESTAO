/**
 * Security & Tenant Isolation Verification Suite for LIMA TRANSPORTES GESTÃO.
 * Covers the "Dirty Dozen" adversarial payloads and multi-tenant isolation invariants.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  collectionPath: string;
  expectedOutcome: 'PERMISSION_DENIED' | 'ALLOWED';
  description: string;
}

export const DIRTY_DOZEN_SECURITY_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Privilege Escalation on Signup',
    collectionPath: '/users/{uid}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Subscriber attempting to create profile with role: "superadmin".',
  },
  {
    id: 'DD-02',
    name: 'Role Mutation on Profile Update',
    collectionPath: '/users/{uid}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Subscriber attempting to update own user document to elevate role.',
  },
  {
    id: 'DD-03',
    name: 'Tenant Self-Activation',
    collectionPath: '/tenants/{tenantId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Subscriber attempting to create tenant with status: "active" or distant trial.',
  },
  {
    id: 'DD-04',
    name: 'Tenant Billing Tampering',
    collectionPath: '/tenants/{tenantId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Subscriber attempting to update own tenant status, planId, or accessExpiresAt.',
  },
  {
    id: 'DD-05',
    name: 'Cross-Tenant Client Access',
    collectionPath: '/tenants/{otherTenantId}/clients/{clientId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Subscriber A attempting to read, list, or write inside Tenant B subcollection.',
  },
  {
    id: 'DD-06',
    name: 'Cross-Tenant Owner Spoofing',
    collectionPath: '/tenants/{tenantId}/freights/{freightId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Subscriber writing freight with mismatched tenantId or ownerUid.',
  },
  {
    id: 'DD-07',
    name: 'Blocked Tenant Operational Write',
    collectionPath: '/tenants/{blockedTenantId}/quotes/{quoteId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Blocked or expired tenant attempting to write operational data.',
  },
  {
    id: 'DD-08',
    name: 'Shadow/Ghost Field Injection',
    collectionPath: '/tenants/{tenantId}/clients/{clientId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Payload containing undeclared ghost field such as adminBypass: true.',
  },
  {
    id: 'DD-09',
    name: 'Unverified Email Spoofing',
    collectionPath: '/plans/profissional',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'User with email_verified: false attempting write operations.',
  },
  {
    id: 'DD-10',
    name: 'Path ID Poisoning',
    collectionPath: '/tenants/{oversized_id}/clients/{clientId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Document ID exceeding 128 chars or containing illegal characters.',
  },
  {
    id: 'DD-11',
    name: 'Timestamp Forgery',
    collectionPath: '/tenants/{tenantId}/freights/{freightId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Client-supplied createdAt/updatedAt not matching server request.time.',
  },
  {
    id: 'DD-12',
    name: 'Invoice Forgery & Plan Tampering',
    collectionPath: '/subscriptionInvoices/{invoiceId}',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Non-superadmin attempting to forge paid invoice or alter plan pricing.',
  },
];
