/**
 * Public entry of the events module (P4-02a, ADR-0028): the outbox services write events in,
 * and the dispatcher the worker runs.
 * @module events
 */
export * from './rules.ts';
export {
  OUTBOX_EVENT_CHANNEL,
  reserveOutboxDeliveries,
  recordOutboxDeliveryResult,
  listOutboxDeliveries,
  deleteSettledOutboxEvents,
  recordOutboxEvent,
  registerOutboxConsumer,
  disableOutboxConsumersExcept,
  type OutboxDelivery,
  type OutboxDeliveryState,
  type OutboxEventInput,
} from './service.ts';
export {
  PermanentDeliveryError,
  runOutboxConsumerPass,
  startOutboxDispatcher,
  type OutboxConsumer,
  type OutboxPassResult,
} from './dispatcher.ts';
export { outboxConsumers, outboxDeliveries, outboxEvents } from './schema.ts';
