/**
 * The business verification in the admin's GraphQL schema (P5-03): screens 150–158's reads
 * and steps. Read with settings: view; changed with settings: edit and recorded in the activity
 * log. The platform's review is not here (P5-04).
 * @module verification
 */
import {
  builder,
  listUploadFields,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
  UploadFieldType,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  BUSINESS_TYPES,
  DOCUMENT_KINDS,
  DOCUMENT_STATUSES,
  IDENTITY_STATUSES,
  MONTHLY_SALES_BANDS,
  OWNER_ROLES,
  VERIFICATION_STATUSES,
} from './catalog.ts';
import type { verificationOwners } from './schema.ts';
import {
  confirmVerificationDocument,
  deleteVerificationOwner,
  readStoreVerification,
  requestVerificationDocumentUpload,
  saveVerificationBusiness,
  saveVerificationOwner,
  startOwnerIdentityCheck,
  submitStoreVerification,
  type StoreVerificationRecord,
  type VerificationDocumentRecord,
  type VerificationDocumentUpload,
} from './service.ts';

const VerificationStatusEnum = builder.enumType('VerificationStatus', {
  values: VERIFICATION_STATUSES,
});
const BusinessTypeEnum = builder.enumType('BusinessType', { values: BUSINESS_TYPES });
const MonthlySalesBandEnum = builder.enumType('MonthlySalesBand', { values: MONTHLY_SALES_BANDS });
const OwnerRoleEnum = builder.enumType('VerificationOwnerRole', { values: OWNER_ROLES });
const IdentityStatusEnum = builder.enumType('IdentityStatus', { values: IDENTITY_STATUSES });
const DocumentKindEnum = builder.enumType('VerificationDocumentKind', { values: DOCUMENT_KINDS });
const DocumentStatusEnum = builder.enumType('VerificationDocumentStatus', {
  values: DOCUMENT_STATUSES,
});

const VerificationOwnerType = builder
  .objectRef<typeof verificationOwners.$inferSelect>('VerificationOwner')
  .implement({
    description: 'An owner of 25% or more, or the manager, with their identity check (152).',
    fields: (t) => ({
      id: t.exposeID('id'),
      fullName: t.exposeString('fullName'),
      role: t.expose('role', { type: OwnerRoleEnum }),
      ownershipPercent: t.exposeInt('ownershipPercent'),
      nationality: t.exposeString('nationality'),
      identityStatus: t.expose('identityStatus', { type: IdentityStatusEnum }),
    }),
  });

const VerificationDocumentType = builder
  .objectRef<VerificationDocumentRecord>('VerificationDocument')
  .implement({
    description: 'A document of the verification: its name and state, never its content (153).',
    fields: (t) => ({
      id: t.exposeID('id'),
      kind: t.expose('kind', { type: DocumentKindEnum }),
      fileName: t.exposeString('fileName'),
      byteSize: t.exposeInt('byteSize'),
      status: t.expose('status', { type: DocumentStatusEnum }),
      rejectionReason: t.exposeString('rejectionReason', { nullable: true }),
      uploadedAt: t.expose('uploadedAt', { type: 'DateTime', nullable: true }),
    }),
  });

const StoreVerificationType = builder
  .objectRef<StoreVerificationRecord>('StoreVerification')
  .implement({
    description: 'The store’s business verification (150–158).',
    fields: (t) => ({
      status: t.expose('status', { type: VerificationStatusEnum }),
      businessType: t.field({
        type: BusinessTypeEnum,
        nullable: true,
        resolve: (record) => record.business.businessType,
      }),
      country: t.string({ nullable: true, resolve: (record) => record.business.country }),
      legalName: t.string({ nullable: true, resolve: (record) => record.business.legalName }),
      registrationNumber: t.string({
        nullable: true,
        resolve: (record) => record.business.registrationNumber,
      }),
      taxNumber: t.string({ nullable: true, resolve: (record) => record.business.taxNumber }),
      industry: t.string({ nullable: true, resolve: (record) => record.business.industry }),
      monthlySales: t.field({
        type: MonthlySalesBandEnum,
        nullable: true,
        resolve: (record) => record.business.monthlySales,
      }),
      registeredAddress: t.string({
        nullable: true,
        resolve: (record) => record.business.registeredAddress,
      }),
      incorporatedOn: t.string({
        description: 'YYYY-MM-DD.',
        nullable: true,
        resolve: (record) => record.business.incorporatedOn,
      }),
      owners: t.field({ type: [VerificationOwnerType], resolve: (record) => [...record.owners] }),
      documents: t.field({
        type: [VerificationDocumentType],
        resolve: (record) => [...record.documents],
      }),
      hasBankAccount: t.exposeBoolean('hasBankAccount'),
      missing: t.stringList({
        description: 'What a submission still lacks: `business`, `owners`, `identity`, …',
        resolve: (record) => [...record.missing],
      }),
      reviewNote: t.exposeString('reviewNote', { nullable: true }),
      submittedAt: t.expose('submittedAt', { type: 'DateTime', nullable: true }),
      verifiedAt: t.expose('verifiedAt', { type: 'DateTime', nullable: true }),
      recheckDueAt: t.expose('recheckDueAt', { type: 'DateTime', nullable: true }),
    }),
  });

const VerificationDocumentUploadType = builder
  .objectRef<VerificationDocumentUpload>('VerificationDocumentUpload')
  .implement({
    description: 'Where to send the document: its fields, then the file as `file`, to `url`.',
    fields: (t) => ({
      fields: t.field({ type: [UploadFieldType], resolve: ({ form }) => listUploadFields(form) }),
      url: t.string({ resolve: ({ form }) => form.url }),
      document: t.field({ type: VerificationDocumentType, resolve: (upload) => upload.document }),
    }),
  });

const VerificationBusinessInputType = builder.inputType('VerificationBusinessInput', {
  fields: (t) => ({
    businessType: t.field({ type: BusinessTypeEnum, required: true }),
    country: t.string({ required: true }),
    legalName: t.string({ required: true }),
    registrationNumber: t.string({ required: true }),
    taxNumber: t.string(),
    industry: t.string({ required: true }),
    monthlySales: t.field({ type: MonthlySalesBandEnum, required: true }),
    registeredAddress: t.string({ required: true }),
    incorporatedOn: t.string({ description: 'YYYY-MM-DD, not in the future.', required: true }),
  }),
});

const VerificationOwnerInputType = builder.inputType('VerificationOwnerInput', {
  fields: (t) => ({
    fullName: t.string({ required: true }),
    role: t.field({ type: OwnerRoleEnum, required: true }),
    ownershipPercent: t.int({ required: true }),
    nationality: t.string({ required: true }),
  }),
});

const VerificationDocumentInputType = builder.inputType('VerificationDocumentInput', {
  fields: (t) => ({
    kind: t.field({ type: DocumentKindEnum, required: true }),
    fileName: t.string({ required: true }),
    byteSize: t.int({ required: true }),
  }),
});

/**
 * Adds the verification's query and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerVerificationGraphql(): void {
  const writeScope = requireStoreArea('settings', 'edit');
  const buildStepAudit = (step: string) => () => ({
    action: 'store.verificationUpdated' as const,
    details: { step },
  });
  builder.queryFields((t) => ({
    storeVerification: t.field({
      type: StoreVerificationType,
      description: 'The store’s business verification (150–158).',
      authScopes: requireStoreArea('settings', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        readStoreVerification(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  builder.mutationFields((t) => ({
    saveVerificationBusiness: t.field({
      type: StoreVerificationType,
      description: 'Saves step 1: the business as registered (151).',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: VerificationBusinessInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) => saveVerificationBusiness(database, userId, storeId, input),
          buildStepAudit('business'),
        ),
    }),
    saveVerificationOwner: t.field({
      type: VerificationOwnerType,
      description: 'Saves an owner or the manager (152); a new one without `ownerId`.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        ownerId: t.arg.id(),
        input: t.arg({ type: VerificationOwnerInputType, required: true }),
      },
      resolve: (_root, { storeId, ownerId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            saveVerificationOwner(database, userId, storeId, ownerId ?? null, input),
          buildStepAudit('owners'),
        ),
    }),
    deleteVerificationOwner: t.field({
      type: 'ID',
      description: 'Removes an owner; answers their id.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), ownerId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId, ownerId }, context) =>
        (
          await runStoreAudited(
            context,
            storeId,
            (database, userId) => deleteVerificationOwner(database, userId, storeId, ownerId),
            buildStepAudit('owners'),
          )
        ).id,
    }),
    startOwnerIdentityCheck: t.field({
      type: 'String',
      description: 'Starts an owner’s identity check; answers the link for their phone (152).',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), ownerId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, ownerId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            startOwnerIdentityCheck(database, context.identity, userId, storeId, ownerId),
          buildStepAudit('identity'),
        ),
    }),
    requestVerificationDocumentUpload: t.field({
      type: VerificationDocumentUploadType,
      description: 'Signs a document’s upload to private storage (153, 154).',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: VerificationDocumentInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) =>
        requestVerificationDocumentUpload(
          context.database,
          context.media.storage,
          requireViewer(context).viewer.userId,
          storeId,
          input,
        ).catch(rethrowAsGraphqlError),
    }),
    confirmVerificationDocument: t.field({
      type: VerificationDocumentType,
      description: 'Confirms an uploaded document: a PDF, JPEG or PNG of 10 MB at most.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        kind: t.arg({ type: DocumentKindEnum, required: true }),
      },
      resolve: (_root, { storeId, kind }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            confirmVerificationDocument(database, context.media.storage, userId, storeId, kind),
          buildStepAudit('documents'),
        ),
    }),
    submitStoreVerification: t.field({
      type: StoreVerificationType,
      description: 'Sends the verification for review once nothing is missing (155).',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) => submitStoreVerification(database, userId, storeId),
          () => ({ action: 'store.verificationSubmitted', details: {} }),
        ),
    }),
  }));
}
