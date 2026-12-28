/**
 * The shipping apps' connector registry (P5-08): a type of its own, so the GraphQL context
 * can name it without loading the carrier services.
 * @module shipping
 */
import type { ShippingAppConnector } from '@zkzok/app-sdk/shipping';

/** Each shipping app's connector: the adapters (P5-09), or the simulator's. */
export type ShippingAppRegistry = (appId: string) => ShippingAppConnector | null;
