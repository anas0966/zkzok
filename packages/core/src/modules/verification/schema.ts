/**
 * Tables of the business verification (P5-03): a store's verification with its business
 * details and order limit, its owners with their identity checks, and its documents. The
 * bank account is the store's payment settings (P4-03b). Documents live in private storage
 * under `stores/<store>/verification/`; only the platform's reviewers read them (P5-04).
 * @module verification
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import {
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type {
  BusinessType,
  DocumentKind,
  DocumentStatus,
  IdentityStatus,
  MonthlySalesBand,
  OwnerRole,
  VerificationStatus,
} from './catalog.ts';

/** A store's verification. A store without one is limited from its creation. */
export const storeVerifications = pgTable(
  'store_verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    status: text('status').$type<VerificationStatus>().notNull().default('draft'),
    businessType: text('business_type').$type<BusinessType>(),
    /** Country of registration (ISO 3166-1). */
    country: text('country'),
    legalName: text('legal_name'),
    registrationNumber: text('registration_number'),
    taxNumber: text('tax_number'),
    industry: text('industry'),
    monthlySales: text('monthly_sales').$type<MonthlySalesBand>(),
    registeredAddress: text('registered_address'),
    incorporatedOn: date('incorporated_on'),
    /** What the reviewer asked to fix, beyond a document (screen 157). */
    reviewNote: text('review_note'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    recheckDueAt: timestamp('recheck_due_at', { withTimezone: true }),
    /** When the monthly order limit starts to apply (existing stores: 30 days of grace). */
    orderLimitStartsAt: timestamp('order_limit_starts_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('store_verifications_store_unique').on(table.storeId),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** An owner of 25% or more, or the manager, with their identity check. */
export const verificationOwners = pgTable(
  'verification_owners',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    fullName: text('full_name').notNull(),
    role: text('role').$type<OwnerRole>().notNull(),
    ownershipPercent: integer('ownership_percent').notNull().default(0),
    /** Nationality (ISO 3166-1). */
    nationality: text('nationality').notNull(),
    identityStatus: text('identity_status').$type<IdentityStatus>().notNull().default('notStarted'),
    /** The provider's id for the check; the photos stay at the provider. */
    identityCheckId: text('identity_check_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('verification_owners_store_idx').on(table.storeId),
    uniqueIndex('verification_owners_check_unique').on(table.identityCheckId),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A document of the verification: one per kind, replaced by a new upload. */
export const verificationDocuments = pgTable(
  'verification_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<DocumentKind>().notNull(),
    /** As given, for the merchant; never a path. */
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    storageKey: text('storage_key').notNull(),
    status: text('status').$type<DocumentStatus>().notNull().default('uploading'),
    rejectionReason: text('rejection_reason'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('verification_documents_kind_unique').on(table.storeId, table.kind),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
