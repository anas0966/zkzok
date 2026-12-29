/**
 * A store's search synonyms in the admin GraphQL API (P5-11, screen 97b): its groups of words,
 * adding, editing and deleting them. They belong to the `onlineStore` area, like redirects;
 * deleting groups is recorded in the activity log.
 * @module search
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { buildAuditNameList } from '../audit/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  createSearchSynonyms,
  deleteSearchSynonyms,
  listSearchSynonyms,
  updateSearchSynonyms,
  type SearchSynonymGroup,
} from './synonyms.ts';

const SearchSynonymGroupType = builder
  .objectRef<SearchSynonymGroup>('SearchSynonymGroup')
  .implement({
    description: 'Words that find each other in the store’s search (screen 97b).',
    fields: (t) => ({
      id: t.exposeID('id'),
      words: t.exposeStringList('words', { description: 'Two to twenty words, as typed.' }),
      updatedAt: t.field({ type: 'DateTime', resolve: (group) => group.updatedAt }),
    }),
  });

/**
 * Adds the synonym queries and mutations to the schema.
 *
 * @see createGraphqlSchema - its caller.
 */
export function registerSearchGraphql(): void {
  const readScope = requireStoreArea('onlineStore', 'view');
  const writeScope = requireStoreArea('onlineStore', 'edit');
  builder.queryFields((t) => ({
    searchSynonyms: t.field({
      type: [SearchSynonymGroupType],
      description: 'The store’s synonym groups, last edited first (screen 97b).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return listSearchSynonyms(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
  }));
  builder.mutationFields((t) => ({
    createSearchSynonyms: t.field({
      type: SearchSynonymGroupType,
      description: 'Adds a group of two to twenty words; the store’s search has them in a minute.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        words: t.arg.stringList({ required: true }),
      },
      resolve: (_root, { storeId, words }, context) => {
        const signedIn = requireViewer(context);
        return createSearchSynonyms(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          words,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    updateSearchSynonyms: t.field({
      type: SearchSynonymGroupType,
      description: 'Saves a group’s words.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        id: t.arg.id({ required: true }),
        words: t.arg.stringList({ required: true }),
      },
      resolve: (_root, { storeId, id, words }, context) => {
        const signedIn = requireViewer(context);
        return updateSearchSynonyms(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          id,
          words,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    deleteSearchSynonyms: t.int({
      description: 'Deletes groups; returns how many. Recorded in the activity log.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), ids: t.arg.idList({ required: true }) },
      resolve: async (_root, { storeId, ids }, context) => {
        const deleted = await runStoreAudited(
          context,
          storeId,
          (client, userId) => deleteSearchSynonyms(client, userId, storeId, ids),
          (groups) =>
            groups.length === 0
              ? null
              : {
                  action: 'onlineStore.synonymsDeleted',
                  details: buildAuditNameList(groups.map((group) => group.words.join(' · '))),
                },
        );
        return deleted.length;
      },
    }),
  }));
}
