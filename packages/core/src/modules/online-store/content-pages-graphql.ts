/**
 * Content pages in the admin GraphQL API (P3-06b, screen 94 and the page editor): the list,
 * one page, saving, showing or hiding, and deleting (recorded in the audit log). Pages belong
 * to the `onlineStore` area (P3-10), as the theme does.
 * @module online-store
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { buildAuditNameList } from '../audit/index.ts';
import { isCollectionVisible } from '../catalog/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  createContentPage,
  deleteContentPages,
  findContentPage,
  listContentPages,
  setContentPagesPublished,
  updateContentPage,
  type ContentPage,
} from './content-pages.ts';
import type { ContentPageInput } from './page-rules.ts';

const ContentPageType = builder.objectRef<ContentPage>('ContentPage').implement({
  description: 'A content page of the online store (screen 94): texts by language.',
  fields: (t) => ({
    id: t.exposeID('id'),
    handle: t.exposeString('handle', { description: 'Its address: `/pages/<handle>`.' }),
    template: t.exposeString('template', { description: 'Its layout (only `page` for now).' }),
    title: t.field({
      type: 'JSON',
      description: 'Titles by language (`{ ar, en }`); the store’s language always has one.',
      resolve: (page) => page.title,
    }),
    bodyHtml: t.field({
      type: 'JSON',
      description: 'Sanitized contents by language.',
      resolve: (page) => page.bodyHtml,
    }),
    seoTitle: t.field({
      type: 'JSON',
      description: 'Search listing titles by language.',
      resolve: (page) => page.seoTitle,
    }),
    seoDescription: t.field({
      type: 'JSON',
      description: 'Search listing descriptions by language.',
      resolve: (page) => page.seoDescription,
    }),
    published: t.exposeBoolean('published'),
    publishAt: t.field({
      type: 'DateTime',
      nullable: true,
      description: 'When it shows, if scheduled.',
      resolve: (page) => page.publishAt,
    }),
    visible: t.boolean({
      description: 'Whether shoppers see it now (shown, and its time has come).',
      resolve: (page) => isCollectionVisible(page),
    }),
    createdAt: t.field({ type: 'DateTime', resolve: (page) => page.createdAt }),
    updatedAt: t.field({ type: 'DateTime', resolve: (page) => page.updatedAt }),
  }),
});

const ContentPageInputType = builder.inputType('ContentPageInput', {
  fields: (t) => ({
    title: t.field({ type: 'JSON', required: true, description: 'Titles by language.' }),
    bodyHtml: t.field({ type: 'JSON', description: 'Contents by language (sanitized).' }),
    handle: t.string({ description: 'The address; built from the title when absent.' }),
    published: t.boolean(),
    publishAt: t.field({ type: 'DateTime' }),
    seoTitle: t.field({ type: 'JSON' }),
    seoDescription: t.field({ type: 'JSON' }),
  }),
});

/**
 * Turns the GraphQL input into the service's: absent fields stay absent (no `null`), and the
 * texts by language go as sent for the service to check.
 *
 * @param input - As GraphQL parsed it.
 * @returns The service's input.
 */
function convertContentPageInput(input: typeof ContentPageInputType.$inferInput): ContentPageInput {
  return {
    title: input.title as ContentPageInput['title'],
    ...(input.bodyHtml == null ? {} : { bodyHtml: input.bodyHtml as ContentPageInput['bodyHtml'] }),
    ...(input.handle == null ? {} : { handle: input.handle }),
    ...(input.published == null ? {} : { published: input.published }),
    publishAt: input.publishAt ?? null,
    ...(input.seoTitle == null ? {} : { seoTitle: input.seoTitle as ContentPageInput['seoTitle'] }),
    ...(input.seoDescription == null
      ? {}
      : { seoDescription: input.seoDescription as ContentPageInput['seoDescription'] }),
  };
}

/**
 * Adds the content page queries and mutations to the schema.
 *
 * @see registerOnlineStoreGraphql - its caller.
 */
export function registerContentPageGraphql(): void {
  const readScope = requireStoreArea('onlineStore', 'view');
  const writeScope = requireStoreArea('onlineStore', 'edit');
  builder.queryFields((t) => ({
    contentPages: t.field({
      type: [ContentPageType],
      description: 'The store’s content pages, newest change first (screen 94).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return listContentPages(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    contentPage: t.field({
      type: ContentPageType,
      description: 'One page, for the editor.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, id }, context) => {
        const signedIn = requireViewer(context);
        return findContentPage(signedIn.database, signedIn.viewer.userId, storeId, id).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
  }));
  builder.mutationFields((t) => ({
    createContentPage: t.field({
      type: ContentPageType,
      description: 'Creates a page; a taken address gets a number appended.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: ContentPageInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) => {
        const signedIn = requireViewer(context);
        return createContentPage(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          convertContentPageInput(input),
        ).catch(rethrowAsGraphqlError);
      },
    }),
    updateContentPage: t.field({
      type: ContentPageType,
      description: 'Saves a page as sent; a taken address is refused (`HANDLE_TAKEN`).',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        id: t.arg.id({ required: true }),
        input: t.arg({ type: ContentPageInputType, required: true }),
      },
      resolve: (_root, { storeId, id, input }, context) => {
        const signedIn = requireViewer(context);
        return updateContentPage(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          id,
          convertContentPageInput(input),
        ).catch(rethrowAsGraphqlError);
      },
    }),
    setContentPagesPublished: t.int({
      description: 'Shows or hides pages on the online store; returns how many changed.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        ids: t.arg.idList({ required: true }),
        published: t.arg.boolean({ required: true }),
      },
      resolve: (_root, { storeId, ids, published }, context) => {
        const signedIn = requireViewer(context);
        return setContentPagesPublished(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          ids.map(String),
          published,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    deleteContentPages: t.int({
      description: 'Deletes pages; returns how many. Recorded in the activity log.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), ids: t.arg.idList({ required: true }) },
      resolve: async (_root, { storeId, ids }, context) => {
        const deletion = await runStoreAudited(
          context,
          storeId,
          (client, userId) => deleteContentPages(client, userId, storeId, ids.map(String)),
          (result) =>
            result.deleted === 0
              ? null
              : { action: 'onlineStore.pagesDeleted', details: buildAuditNameList(result.titles) },
        );
        return deletion.deleted;
      },
    }),
  }));
}
