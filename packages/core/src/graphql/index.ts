/**
 * Public entry of the admin GraphQL API (ADR-0013): the schema, its request context, and
 * the query limits the API applies.
 * @module graphql
 */
export {
  UNAUTHENTICATED_ERROR_CODE,
  type GraphqlAccessEvaluator,
  type GraphqlContext,
  type GraphqlRateLimitDecision,
} from './builder.ts';
export {
  QUERY_LIMITS,
  createAliasLimitRule,
  createCostLimitRule,
  createDepthLimitRule,
  createQueryLimitRules,
} from './limits.ts';
export { createGraphqlSchema } from './schema.ts';
export { renderGraphqlSchema, writeGraphqlSchema } from './schema-cli.ts';
