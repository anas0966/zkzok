/**
 * The platform's billing in its GraphQL schema (P5-12, screens 130 and 131): the plans with
 * their drafts, saving and publishing a draft (ops and finance), the stores whose payment
 * failed, and the subscriptions' totals.
 * @module platform
 */
import {
  listPlatformBillingPlans,
  listPlatformDunning,
  publishPlatformPlan,
  readPlatformBillingSummary,
  savePlatformPlanDraft,
  type PlatformBillingPlan,
  type PlatformBillingSummary,
  type PlatformDunningRow,
  type PlatformPlanTerms,
} from './billing.ts';
import {
  runPlatformCall,
  type PlatformBuilder,
  type PlatformObjectFields,
} from './graphql-shared.ts';
import type { PlatformPage } from './service.ts';

/**
 * Adds the billing types, queries and mutations to the platform schema.
 *
 * @param builder - The platform's builder, after its root types.
 * @see createPlatformGraphqlSchema - its caller.
 */
export function registerPlatformBillingGraphql(builder: PlatformBuilder): void {
  const staffOnly = { staff: true } as const;
  const buildTermsFields = (t: PlatformObjectFields<PlatformPlanTerms>) => ({
    monthlyCents: t.exposeInt('monthlyCents'),
    yearlyCents: t.exposeInt('yearlyCents'),
    trialDays: t.exposeInt('trialDays'),
    staffSeats: t.exposeInt('staffSeats', { nullable: true }),
    locations: t.exposeInt('locations', { nullable: true }),
  });
  const TermsType = builder.objectRef<PlatformPlanTerms>('PlatformPlanTerms');
  TermsType.implement({ fields: buildTermsFields });
  const PlanType = builder.objectRef<PlatformBillingPlan>('PlatformBillingPlan');
  PlanType.implement({
    description: 'A plan as published, with its unpublished draft (130).',
    fields: (t) => ({
      id: t.exposeID('id'),
      ...buildTermsFields(t),
      draft: t.field({ type: TermsType, nullable: true, resolve: (plan) => plan.draft }),
      publishedAt: t.field({ type: 'DateTime', resolve: (plan) => plan.publishedAt }),
      subscribers: t.exposeInt('subscribers'),
    }),
  });
  const TermsInput = builder.inputType('PlatformPlanTermsInput', {
    fields: (t) => ({
      monthlyCents: t.int({ required: true }),
      yearlyCents: t.int({ required: true }),
      trialDays: t.int({ required: true }),
      staffSeats: t.int(),
      locations: t.int(),
    }),
  });
  const DunningRowType = builder.objectRef<PlatformDunningRow>('PlatformDunningRow');
  DunningRowType.implement({
    description: 'A store whose payment failed (131).',
    fields: (t) => ({
      storeId: t.exposeID('storeId'),
      storeName: t.exposeString('storeName'),
      accountId: t.exposeID('accountId'),
      ownerEmail: t.exposeString('ownerEmail', { nullable: true }),
      status: t.exposeString('status'),
      planId: t.exposeString('planId'),
      invoiceNumber: t.exposeString('invoiceNumber'),
      totalCents: t.exposeInt('totalCents'),
      failedAt: t.field({ type: 'DateTime', nullable: true, resolve: (row) => row.failedAt }),
      attempts: t.exposeInt('attempts'),
      declineCode: t.exposeString('declineCode', { nullable: true }),
    }),
  });
  const DunningPageType =
    builder.objectRef<PlatformPage<PlatformDunningRow>>('PlatformDunningPage');
  DunningPageType.implement({
    fields: (t) => ({
      total: t.exposeInt('total'),
      rows: t.field({ type: [DunningRowType], resolve: (page) => page.rows }),
    }),
  });
  const StatusCountType = builder.objectRef<PlatformBillingSummary['byStatus'][number]>(
    'PlatformSubscriptionCount',
  );
  StatusCountType.implement({
    fields: (t) => ({
      status: t.exposeString('status'),
      subscriptions: t.exposeInt('subscriptions'),
    }),
  });
  const SummaryType = builder.objectRef<PlatformBillingSummary>('PlatformBillingSummary');
  SummaryType.implement({
    fields: (t) => ({
      byStatus: t.field({ type: [StatusCountType], resolve: (summary) => summary.byStatus }),
      monthlyRecurringCents: t.exposeInt('monthlyRecurringCents'),
    }),
  });

  builder.queryFields((t) => ({
    platformBillingPlans: t.field({
      type: [PlanType],
      authScopes: staffOnly,
      resolve: (_root, _args, context) =>
        runPlatformCall(context, (userId, signedIn) =>
          listPlatformBillingPlans(signedIn.database, userId),
        ),
    }),
    platformDunning: t.field({
      type: DunningPageType,
      authScopes: staffOnly,
      args: { page: t.arg.int({ required: true }) },
      resolve: (_root, args, context) =>
        runPlatformCall(context, (userId, signedIn) =>
          listPlatformDunning(signedIn.database, userId, args.page),
        ),
    }),
    platformBillingSummary: t.field({
      type: SummaryType,
      authScopes: staffOnly,
      resolve: (_root, _args, context) =>
        runPlatformCall(context, (userId, signedIn) =>
          readPlatformBillingSummary(signedIn.database, userId),
        ),
    }),
  }));
  builder.mutationFields((t) => ({
    savePlatformPlanDraft: t.field({
      type: [PlanType],
      description: 'Saves a plan’s draft; stores pay it only once published (ops, finance).',
      authScopes: staffOnly,
      args: {
        planId: t.arg.id({ required: true }),
        terms: t.arg({ type: TermsInput, required: true }),
      },
      resolve: (_root, args, context) =>
        runPlatformCall(context, (userId, signedIn) =>
          savePlatformPlanDraft(signedIn.database, userId, args.planId, {
            ...args.terms,
            staffSeats: args.terms.staffSeats ?? null,
            locations: args.terms.locations ?? null,
          }),
        ),
    }),
    publishPlatformPlan: t.field({
      type: [PlanType],
      description: 'Publishes a plan’s draft; subscribers keep their price for 12 months.',
      authScopes: staffOnly,
      args: { planId: t.arg.id({ required: true }) },
      resolve: (_root, args, context) =>
        runPlatformCall(context, (userId, signedIn) =>
          publishPlatformPlan(signedIn.database, userId, args.planId),
        ),
    }),
  }));
}
