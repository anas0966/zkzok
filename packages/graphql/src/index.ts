/**
 * The API's GraphQL for its clients: typed documents and reading answers.
 * @module graphql
 */
export { GraphqlRequestError, readGraphqlAnswer } from './answer.ts';
export { parseGraphql, readGraphqlText, type ResultOf, type VariablesOf } from './tada.ts';
