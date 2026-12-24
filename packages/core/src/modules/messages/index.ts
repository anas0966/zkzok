/**
 * Public entry of the messages module (P4-09): the store's messages to shoppers and alerts to
 * its people, their content, preview, GraphQL and the worker's consumers.
 * @module messages
 */
export {
  buildCartReminderText,
  buildMessageValues,
  buildOrderMessageText,
  renderCartReminderEmail,
  renderOrderMessageEmail,
  renderStaffAlertEmail,
  type CartReminderFacts,
  type OrderMessageFacts,
  type OrderMessageOrder,
  type RenderedMessageEmail,
  type StaffAlertFacts,
} from './content.ts';
export {
  createMessageConsumers,
  handleCartReminderEvent,
  handleOrderMessageEvent,
  handleStaffAlertEvent,
  type MessageDependencies,
} from './consumers.ts';
export { registerMessagesGraphql } from './graphql.ts';
export { renderStoreMessagePreview } from './preview.ts';
