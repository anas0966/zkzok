/**
 * The actions an order allows (P6-04), shared by the admin and the phone.
 */
import { describe, expect, it } from 'vitest';
import { listOrderActions } from '../src/modules/orders/actions.ts';

describe('listOrderActions', () => {
  it('offers what each status allows, the main action first', () => {
    const actions = (
      status: Parameters<typeof listOrderActions>[0]['status'],
      shipped = 'unfulfilled' as const,
    ) => listOrderActions({ status, fulfillmentStatus: shipped }, true);
    expect(actions('unconfirmed')).toEqual(['confirm', 'cancel']);
    expect(actions('awaiting_payment')).toEqual(['markPaid', 'cancel']);
    expect(actions('confirmed')).toEqual(['fulfill', 'cancel']);
    // Once anything ships, the order is returned, not cancelled (as the server refuses).
    expect(listOrderActions({ status: 'confirmed', fulfillmentStatus: 'partial' }, true)).toEqual([
      'fulfill',
    ]);
    expect(listOrderActions({ status: 'confirmed', fulfillmentStatus: 'fulfilled' }, true)).toEqual(
      [],
    );
    expect(actions('cancelled')).toEqual([]);
  });

  it('offers nothing to someone who may not edit orders', () => {
    expect(
      listOrderActions({ status: 'unconfirmed', fulfillmentStatus: 'unfulfilled' }, false),
    ).toEqual([]);
  });
});
