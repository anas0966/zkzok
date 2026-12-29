/**
 * Assembles the admin GraphQL schema from the shared builder and every module's part.
 * @module graphql
 */
import { registerCustomersGraphql } from '../modules/customers/index.ts';
import { registerCartGraphql } from '../modules/cart/index.ts';
import { registerMessagesGraphql } from '../modules/messages/index.ts';
import type { GraphQLSchema } from 'graphql';
import { registerAccountGraphql } from '../modules/accounts/index.ts';
import { registerCatalogGraphql } from '../modules/catalog/index.ts';
import { registerInventoryGraphql } from '../modules/inventory/index.ts';
import { registerImportGraphql } from '../modules/imports/index.ts';
import { registerJobGraphql } from '../modules/jobs/index.ts';
import { registerCheckoutGraphql, registerTaxGraphql } from '../modules/checkout/index.ts';
import { registerOrdersGraphql } from '../modules/orders/index.ts';
import { registerAppConnectionsGraphql, registerAppsGraphql } from '../modules/apps/index.ts';
import { registerPaymentAppsGraphql, registerPaymentsGraphql } from '../modules/payments/index.ts';
import { registerVerificationGraphql } from '../modules/verification/index.ts';
import { registerShippingGraphql } from '../modules/shipping/index.ts';
import { registerDomainGraphql } from '../modules/domains/index.ts';
import { registerOnlineStoreGraphql } from '../modules/online-store/index.ts';
import { registerSearchGraphql } from '../modules/search/index.ts';
import { registerBillingGraphql } from '../modules/billing/index.ts';
import { registerPermissionGraphql } from '../modules/permissions/index.ts';
import { registerStoreGraphql } from '../modules/stores/index.ts';
import { registerTeamGraphql } from '../modules/team/index.ts';
import type { SignedInUser } from '../modules/identity/index.ts';
import { builder, requireViewer } from './builder.ts';

const ViewerType = builder.objectRef<SignedInUser>('Viewer');

builder.objectType(ViewerType, {
  description: 'The signed-in person.',
  fields: (t) => ({
    id: t.exposeID('userId'),
    name: t.exposeString('name'),
    email: t.exposeString('email'),
    locale: t.exposeString('locale'),
  }),
});

builder.queryField('viewer', (t) =>
  t.field({
    type: ViewerType,
    authScopes: { signedIn: true },
    resolve: (_root, _args, context) => requireViewer(context).viewer,
  }),
);

let schema: GraphQLSchema | null = null;

/**
 * Builds the schema once (the builder is shared), with every module's types.
 *
 * @returns The executable schema.
 * @see registerStoreGraphql - the stores module's part.
 */
export function createGraphqlSchema(): GraphQLSchema {
  if (!schema) {
    registerAccountGraphql();
    registerStoreGraphql();
    registerPermissionGraphql();
    registerTeamGraphql();
    registerCatalogGraphql();
    registerInventoryGraphql();
    registerJobGraphql();
    registerOnlineStoreGraphql();
    registerSearchGraphql();
    registerBillingGraphql();
    registerDomainGraphql();
    registerCheckoutGraphql();
    registerShippingGraphql();
    registerAppsGraphql();
    registerAppConnectionsGraphql();
    registerVerificationGraphql();
    registerTaxGraphql();
    // Card payments add their attempts to the order (P5-05).
    registerPaymentsGraphql(registerOrdersGraphql());
    registerPaymentAppsGraphql();
    registerCustomersGraphql();
    registerMessagesGraphql();
    registerCartGraphql();
    registerImportGraphql();
    schema = builder.toSchema();
  }
  return schema;
}
