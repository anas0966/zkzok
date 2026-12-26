/**
 * The platform admin's GraphQL schema (P5-04, ADR-0029), apart from the merchants' schema:
 * its own builder, served on `/platform/graphql`. Every field needs a passkey session
 * (default deny); the services then check the person is active staff with the right role.
 * @module platform
 */
import SchemaBuilder from '@pothos/core';
import ScopeAuthPlugin from '@pothos/plugin-scope-auth';
import type { DatabaseClient } from '@zkzok/db';
import { GraphQLError, parse, validate, type GraphQLSchema } from 'graphql';
import type { FieldCipher } from '../../field-cipher.ts';
import { UNAUTHENTICATED_ERROR_CODE, rethrowAsGraphqlError } from '../../graphql/builder.ts';
import type { SignedInUser } from '../identity/index.ts';
import type { MediaStorage } from '../media/index.ts';
import { DOCUMENT_KINDS } from '../verification/index.ts';
import { MERCHANT_TABS, PLATFORM_ACTIONS, PLATFORM_PAGE_SIZE } from './catalog.ts';
import {
  approvePlatformVerification,
  markPlatformDocument,
  findPlatformMerchant,
  listPlatformAuditEvents,
  listPlatformMerchants,
  openPlatformDocument,
  readPlatformStoreReview,
  rejectPlatformVerification,
  requirePlatformStaff,
  startPlatformReview,
  type PlatformAuditRow,
  type PlatformMerchant,
  type PlatformMerchantRow,
  type PlatformMerchantStore,
  type PlatformStoreReview,
} from './service.ts';

/** What every platform resolver can reach for one request. */
export interface PlatformGraphqlContext {
  /** Who is signed in with a passkey, or `null` (any other session counts as none). */
  readonly viewer: SignedInUser | null;
  /** Database client (app role). */
  readonly database: DatabaseClient;
  /** Opens sealed fields; the review shows the IBAN masked only. */
  readonly cipher: FieldCipher;
  /** Where the verification documents are kept. */
  readonly storage: MediaStorage;
}

type SignedInPlatformContext = PlatformGraphqlContext & { readonly viewer: SignedInUser };

/**
 * Narrows a context to a signed-in one behind the `staff` scope.
 *
 * @param context - The request context.
 * @returns The same context, with a viewer.
 * @throws GraphQLError `UNAUTHENTICATED`.
 */
function requirePlatformViewer(context: PlatformGraphqlContext): SignedInPlatformContext {
  if (!context.viewer) {
    throw new GraphQLError('Sign in with a passkey to continue.', {
      extensions: { code: UNAUTHENTICATED_ERROR_CODE },
    });
  }
  return context as SignedInPlatformContext;
}

/**
 * Runs a service call for the signed-in staff member, its refusals as GraphQL errors.
 *
 * @param context - The request context.
 * @param call - The service call, given the viewer's id.
 * @returns What the call returns.
 * @throws GraphQLError for a refusal (`FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE`…).
 */
async function runPlatformCall<T>(
  context: PlatformGraphqlContext,
  call: (userId: string, context: SignedInPlatformContext) => Promise<T>,
): Promise<T> {
  const signedIn = requirePlatformViewer(context);
  try {
    return await call(signedIn.viewer.userId, signedIn);
  } catch (error) {
    return rethrowAsGraphqlError(error);
  }
}

/**
 * Builds the platform schema: a new builder each call, so the schema stays apart from the
 * merchants' shared builder.
 *
 * @returns The executable schema.
 * @see createGraphqlSchema - the merchants' schema.
 */
function buildPlatformSchema(): GraphQLSchema {
  const builder = new SchemaBuilder<{
    Context: PlatformGraphqlContext;
    AuthScopes: { staff: boolean };
    DefaultFieldNullability: false;
    Scalars: { DateTime: { Input: Date; Output: Date } };
  }>({
    plugins: [ScopeAuthPlugin],
    defaultFieldNullability: false,
    scopeAuth: {
      authScopes: (context) => ({ staff: context.viewer !== null }),
      unauthorizedError: () =>
        new GraphQLError('Sign in with a passkey to continue.', {
          extensions: { code: UNAUTHENTICATED_ERROR_CODE },
        }),
    },
  });
  builder.scalarType('DateTime', {
    description: 'A moment in time, as an ISO 8601 string in UTC.',
    serialize: (value) => value.toISOString(),
    parseValue: (value) => new Date(String(value)),
  });
  const MerchantTabEnum = builder.enumType('PlatformMerchantTab', { values: MERCHANT_TABS });
  const ActionEnum = builder.enumType('PlatformAction', {
    values: Object.fromEntries(
      PLATFORM_ACTIONS.map((action) => [action.replace('.', '_'), { value: action }]),
    ),
  });
  const DocumentKindEnum = builder.enumType('PlatformDocumentKind', { values: DOCUMENT_KINDS });

  const StaffType = builder.objectRef<{
    userId: string;
    name: string;
    email: string;
    role: string;
  }>('PlatformStaff');
  StaffType.implement({
    fields: (t) => ({
      id: t.exposeID('userId'),
      name: t.exposeString('name'),
      email: t.exposeString('email'),
      role: t.exposeString('role'),
    }),
  });

  const MerchantRowType = builder.objectRef<PlatformMerchantRow>('PlatformMerchantRow');
  MerchantRowType.implement({
    fields: (t) => ({
      id: t.exposeID('accountId'),
      name: t.exposeString('name'),
      ownerName: t.exposeString('ownerName', { nullable: true }),
      ownerEmail: t.exposeString('ownerEmail', { nullable: true }),
      storeCount: t.exposeInt('storeCount'),
      plans: t.exposeStringList('plans'),
      countries: t.exposeStringList('countries'),
      createdAt: t.expose('createdAt', { type: 'DateTime' }),
      inTrial: t.exposeBoolean('inTrial'),
      closed: t.exposeBoolean('closed'),
      verificationStatuses: t.exposeStringList('verificationStatuses'),
    }),
  });
  const MerchantPageType = builder.objectRef<{
    rows: readonly PlatformMerchantRow[];
    total: number;
  }>('PlatformMerchantPage');
  MerchantPageType.implement({
    fields: (t) => ({
      rows: t.field({ type: [MerchantRowType], resolve: (page) => page.rows }),
      total: t.exposeInt('total'),
      pageSize: t.int({ resolve: () => PLATFORM_PAGE_SIZE }),
    }),
  });

  const MerchantStoreType = builder.objectRef<PlatformMerchantStore>('PlatformMerchantStore');
  MerchantStoreType.implement({
    fields: (t) => ({
      id: t.exposeID('storeId'),
      name: t.exposeString('name'),
      subdomain: t.exposeString('subdomain'),
      primaryHost: t.exposeString('primaryHost', { nullable: true }),
      country: t.exposeString('country'),
      plan: t.exposeString('plan', { nullable: true }),
      trialEndsAt: t.expose('trialEndsAt', { type: 'DateTime', nullable: true }),
      archivedAt: t.expose('archivedAt', { type: 'DateTime', nullable: true }),
      createdAt: t.expose('createdAt', { type: 'DateTime' }),
      verificationStatus: t.exposeString('verificationStatus'),
      submittedAt: t.expose('submittedAt', { type: 'DateTime', nullable: true }),
    }),
  });
  const MerchantType = builder.objectRef<PlatformMerchant>('PlatformMerchant');
  MerchantType.implement({
    fields: (t) => ({
      id: t.exposeID('accountId'),
      name: t.exposeString('name'),
      ownerName: t.exposeString('ownerName', { nullable: true }),
      ownerEmail: t.exposeString('ownerEmail', { nullable: true }),
      createdAt: t.expose('createdAt', { type: 'DateTime' }),
      stores: t.field({ type: [MerchantStoreType], resolve: (merchant) => merchant.stores }),
    }),
  });

  type Verification = PlatformStoreReview['verification'];
  const OwnerType = builder.objectRef<Verification['owners'][number]>('PlatformVerificationOwner');
  OwnerType.implement({
    fields: (t) => ({
      id: t.exposeID('id'),
      fullName: t.exposeString('fullName'),
      role: t.exposeString('role'),
      ownershipPercent: t.exposeInt('ownershipPercent'),
      nationality: t.exposeString('nationality'),
      identityStatus: t.exposeString('identityStatus'),
    }),
  });
  const DocumentType = builder.objectRef<Verification['documents'][number]>(
    'PlatformVerificationDocument',
  );
  DocumentType.implement({
    fields: (t) => ({
      kind: t.exposeString('kind'),
      fileName: t.exposeString('fileName'),
      byteSize: t.exposeInt('byteSize'),
      status: t.exposeString('status'),
      rejectionReason: t.exposeString('rejectionReason', { nullable: true }),
      uploadedAt: t.expose('uploadedAt', { type: 'DateTime', nullable: true }),
    }),
  });
  const BusinessType = builder.objectRef<Verification['business']>('PlatformVerificationBusiness');
  BusinessType.implement({
    fields: (t) => ({
      businessType: t.exposeString('businessType', { nullable: true }),
      country: t.exposeString('country', { nullable: true }),
      legalName: t.exposeString('legalName', { nullable: true }),
      registrationNumber: t.exposeString('registrationNumber', { nullable: true }),
      taxNumber: t.exposeString('taxNumber', { nullable: true }),
      industry: t.exposeString('industry', { nullable: true }),
      monthlySales: t.exposeString('monthlySales', { nullable: true }),
      registeredAddress: t.exposeString('registeredAddress', { nullable: true }),
      incorporatedOn: t.exposeString('incorporatedOn', { nullable: true }),
    }),
  });
  const ReviewType = builder.objectRef<PlatformStoreReview>('PlatformStoreReview');
  ReviewType.implement({
    fields: (t) => ({
      storeId: t.exposeID('storeId'),
      storeName: t.exposeString('storeName'),
      accountId: t.exposeID('accountId'),
      accountName: t.exposeString('accountName'),
      status: t.string({ resolve: (review) => review.verification.status }),
      business: t.field({ type: BusinessType, resolve: (review) => review.verification.business }),
      owners: t.field({ type: [OwnerType], resolve: (review) => review.verification.owners }),
      documents: t.field({
        type: [DocumentType],
        resolve: (review) => review.verification.documents,
      }),
      missing: t.stringList({ resolve: (review) => review.verification.missing }),
      bankName: t.string({
        nullable: true,
        resolve: (review) => review.verification.bankAccount?.bankName ?? null,
      }),
      ibanMasked: t.string({
        nullable: true,
        resolve: (review) => review.verification.bankAccount?.ibanMasked ?? null,
      }),
      reviewNote: t.string({ nullable: true, resolve: (review) => review.verification.reviewNote }),
      submittedAt: t.field({
        type: 'DateTime',
        nullable: true,
        resolve: (review) => review.verification.submittedAt,
      }),
      verifiedAt: t.field({
        type: 'DateTime',
        nullable: true,
        resolve: (review) => review.verification.verifiedAt,
      }),
      ordersThisMonth: t.int({ resolve: (review) => review.orderUsage.ordersThisMonth }),
      orderLimit: t.int({ nullable: true, resolve: (review) => review.orderUsage.limit }),
    }),
  });

  const AuditRowType = builder.objectRef<PlatformAuditRow>('PlatformAuditEvent');
  AuditRowType.implement({
    fields: (t) => ({
      id: t.exposeID('id'),
      createdAt: t.expose('createdAt', { type: 'DateTime' }),
      staffName: t.exposeString('staffName', { nullable: true }),
      action: t.exposeString('action'),
      targetType: t.exposeString('targetType'),
      targetId: t.exposeString('targetId'),
      targetLabel: t.exposeString('targetLabel'),
      reason: t.exposeString('reason', { nullable: true }),
    }),
  });
  const AuditPageType = builder.objectRef<{ rows: readonly PlatformAuditRow[]; total: number }>(
    'PlatformAuditPage',
  );
  AuditPageType.implement({
    fields: (t) => ({
      rows: t.field({ type: [AuditRowType], resolve: (page) => page.rows }),
      total: t.exposeInt('total'),
      pageSize: t.int({ resolve: () => PLATFORM_PAGE_SIZE }),
    }),
  });
  const DocumentLinkType = builder.objectRef<{ url: string; fileName: string }>(
    'PlatformDocumentLink',
  );
  DocumentLinkType.implement({
    fields: (t) => ({ url: t.exposeString('url'), fileName: t.exposeString('fileName') }),
  });

  const staffOnly = { staff: true } as const;
  const readReview = (context: SignedInPlatformContext, userId: string, storeId: string) =>
    readPlatformStoreReview(context, userId, storeId);

  // Every root field states the `staff` scope (default deny, ADR-0013); a test calls each
  // without a session.
  builder.queryType({
    fields: (t) => ({
      platformViewer: t.field({
        type: StaffType,
        authScopes: staffOnly,
        resolve: (_root, _args, context) =>
          runPlatformCall(context, async (userId, signedIn) => {
            const staff = await requirePlatformStaff(signedIn.database, userId, 'read');
            return { ...signedIn.viewer, role: staff.role };
          }),
      }),
      platformMerchants: t.field({
        type: MerchantPageType,
        authScopes: staffOnly,
        args: {
          search: t.arg.string(),
          tab: t.arg({ type: MerchantTabEnum, required: true }),
          page: t.arg.int({ required: true }),
        },
        resolve: (_root, args, context) =>
          runPlatformCall(context, (userId, signedIn) =>
            listPlatformMerchants(signedIn.database, userId, args),
          ),
      }),
      platformMerchant: t.field({
        type: MerchantType,
        nullable: true,
        authScopes: staffOnly,
        args: { id: t.arg.id({ required: true }) },
        resolve: (_root, args, context) =>
          runPlatformCall(context, (userId, signedIn) =>
            findPlatformMerchant(signedIn.database, userId, args.id),
          ),
      }),
      platformStoreReview: t.field({
        type: ReviewType,
        authScopes: staffOnly,
        args: { storeId: t.arg.id({ required: true }) },
        resolve: (_root, args, context) =>
          runPlatformCall(context, (userId, signedIn) =>
            readReview(signedIn, userId, args.storeId),
          ),
      }),
      platformAuditEvents: t.field({
        type: AuditPageType,
        authScopes: staffOnly,
        args: {
          search: t.arg.string(),
          action: t.arg({ type: ActionEnum }),
          page: t.arg.int({ required: true }),
        },
        resolve: (_root, args, context) =>
          runPlatformCall(context, (userId, signedIn) =>
            listPlatformAuditEvents(signedIn.database, userId, {
              search: args.search,
              action: args.action ?? null,
              page: args.page,
            }),
          ),
      }),
    }),
  });

  builder.mutationType({
    fields: (t) => ({
      startPlatformReview: t.field({
        type: ReviewType,
        authScopes: staffOnly,
        args: { storeId: t.arg.id({ required: true }) },
        resolve: (_root, args, context) =>
          runPlatformCall(context, async (userId, signedIn) => {
            await startPlatformReview(signedIn.database, userId, args.storeId);
            return readReview(signedIn, userId, args.storeId);
          }),
      }),
      markPlatformDocument: t.field({
        type: ReviewType,
        authScopes: staffOnly,
        args: {
          storeId: t.arg.id({ required: true }),
          kind: t.arg({ type: DocumentKindEnum, required: true }),
          approved: t.arg.boolean({ required: true }),
          reason: t.arg.string(),
        },
        resolve: (_root, args, context) =>
          runPlatformCall(context, async (userId, signedIn) => {
            const storeId = args.storeId;
            await markPlatformDocument(
              signedIn.database,
              userId,
              storeId,
              args.kind,
              args.approved ? { approved: true } : { approved: false, reason: args.reason ?? '' },
            );
            return readReview(signedIn, userId, storeId);
          }),
      }),
      approvePlatformVerification: t.field({
        type: ReviewType,
        authScopes: staffOnly,
        args: { storeId: t.arg.id({ required: true }) },
        resolve: (_root, args, context) =>
          runPlatformCall(context, async (userId, signedIn) => {
            await approvePlatformVerification(signedIn.database, userId, args.storeId);
            return readReview(signedIn, userId, args.storeId);
          }),
      }),
      rejectPlatformVerification: t.field({
        type: ReviewType,
        authScopes: staffOnly,
        args: { storeId: t.arg.id({ required: true }), reason: t.arg.string({ required: true }) },
        resolve: (_root, args, context) =>
          runPlatformCall(context, async (userId, signedIn) => {
            await rejectPlatformVerification(signedIn.database, userId, args.storeId, args.reason);
            return readReview(signedIn, userId, args.storeId);
          }),
      }),
      openPlatformDocument: t.field({
        type: DocumentLinkType,
        authScopes: staffOnly,
        args: {
          storeId: t.arg.id({ required: true }),
          kind: t.arg({ type: DocumentKindEnum, required: true }),
        },
        resolve: (_root, args, context) =>
          runPlatformCall(context, (userId, signedIn) =>
            openPlatformDocument(signedIn, userId, args.storeId, args.kind),
          ),
      }),
    }),
  });
  return builder.toSchema();
}

let platformSchema: GraphQLSchema | null = null;

/**
 * Returns the platform schema, built once.
 *
 * @returns The executable schema.
 * @see createGraphqlSchema - the merchants’ schema, kept apart.
 */
export function createPlatformGraphqlSchema(): GraphQLSchema {
  platformSchema ??= buildPlatformSchema();
  return platformSchema;
}

/**
 * Checks a document against the platform schema: what the platform admin sends must be valid
 * (its documents are plain strings, checked by its tests).
 *
 * @param source - The document.
 * @returns The problems, none when valid.
 * @see createPlatformGraphqlSchema - the schema.
 */
export function listPlatformDocumentErrors(source: string): string[] {
  try {
    return validate(createPlatformGraphqlSchema(), parse(source)).map((error) => error.message);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}
