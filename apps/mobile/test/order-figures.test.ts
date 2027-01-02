/**
 * The orders' calculations on the phone (P6-04).
 */
import { describe, expect, it } from '@jest/globals';
import { GraphqlRequestError } from '@zkzok/graphql';
import {
  groupOrdersByDay,
  isMaskedContact,
  listUnitsLeft,
  readOrderBadge,
  readOrderFailure,
  suggestFulfillmentLocation,
} from '../src/orders/order-figures.ts';

describe('the orders’ figures', () => {
  it('gives each order the one badge that matters most', () => {
    const badge = (status: string, shipped = 'unfulfilled') =>
      readOrderBadge({ status, fulfillmentStatus: shipped } as never).kind;
    expect(badge('cancelled', 'fulfilled')).toBe('cancelled');
    expect(badge('unconfirmed')).toBe('toConfirm');
    expect(badge('awaiting_payment')).toBe('unpaid');
    expect(badge('confirmed')).toBe('unfulfilled');
    expect(badge('confirmed', 'partial')).toBe('partial');
    expect(badge('confirmed', 'fulfilled')).toBe('fulfilled');
  });

  it('groups by the phone’s day: today, yesterday, then dates', () => {
    const now = new Date(2027, 0, 5, 18);
    const at = (day: number, hour: number) => ({
      id: `${String(day)}-${String(hour)}`,
      createdAt: new Date(2027, 0, day, hour).toISOString(),
    });
    const groups = groupOrdersByDay([at(5, 10), at(5, 9), at(4, 23), at(2, 8)], now);
    expect(groups.map((group) => [group.day.kind, group.orders.length])).toEqual([
      ['today', 2],
      ['yesterday', 1],
      ['date', 1],
    ]);
  });

  it('works out what is left to ship, and where it all is', () => {
    const order = {
      lines: [
        { id: 'a', quantity: 2, fulfilledQuantity: 1 },
        { id: 'b', quantity: 1, fulfilledQuantity: 1 },
        { id: 'c', quantity: 3, fulfilledQuantity: 0 },
      ],
    };
    const left = listUnitsLeft(order);
    expect(left).toEqual([
      { orderLineId: 'a', quantity: 1 },
      { orderLineId: 'c', quantity: 3 },
    ]);
    const amman = {
      locationId: 'amman',
      name: 'Amman',
      lines: [
        { orderLineId: 'a', onHand: 5 },
        { orderLineId: 'c', onHand: 2 },
      ],
    };
    const dubai = {
      locationId: 'dubai',
      name: 'Dubai',
      lines: [
        { orderLineId: 'a', onHand: 1 },
        // A line that counts no stock always fits.
        { orderLineId: 'c', onHand: null },
      ],
    };
    expect(suggestFulfillmentLocation([amman, dubai], left)).toBe('dubai');
    // None holds everything: the first, the store's priority.
    expect(suggestFulfillmentLocation([amman], left)).toBe('amman');
    expect(suggestFulfillmentLocation([], left)).toBeNull();
  });

  it('knows a masked contact, and words a refusal', () => {
    expect(isMaskedContact('+962•••••4567')).toBe(true);
    expect(isMaskedContact('+962791234567')).toBe(false);
    expect(isMaskedContact(null)).toBe(false);
    expect(readOrderFailure(new GraphqlRequestError('INVALID_STATE'))).toBe('state');
    expect(readOrderFailure(new GraphqlRequestError('OUT_OF_STOCK'))).toBe('stock');
    expect(readOrderFailure(new GraphqlRequestError('FORBIDDEN'))).toBe('forbidden');
    expect(readOrderFailure(new GraphqlRequestError('NETWORK'))).toBe('network');
    expect(readOrderFailure(new GraphqlRequestError('VALIDATION'))).toBe('other');
    expect(readOrderFailure(new Error('x'))).toBe('other');
  });
});
