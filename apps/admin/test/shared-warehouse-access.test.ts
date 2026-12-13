// What the invite (screen 10) says about shared warehouses (docs/tasks/
// P2-11-permissions-audit.md): the highest level the chosen roles give, and the shared,
// active warehouses linked to the chosen stores.
import { describe, expect, it } from 'vitest';
import { describeSharedWarehouseAccess } from '../src/permission-matrix.tsx';

const warehouses = (level: 'none' | 'view' | 'edit') => [
  { area: 'warehouses' as const, level, export: false },
];

const LOCATIONS = [
  { name: 'Amman Central', shared: true, archived: false, stores: [{ storeId: 'store-a' }] },
  { name: 'Irbid Hub', shared: true, archived: false, stores: [{ storeId: 'store-b' }] },
  { name: 'Abdoun Shop', shared: false, archived: false, stores: [{ storeId: 'store-a' }] },
  { name: 'Old Depot', shared: true, archived: true, stores: [{ storeId: 'store-a' }] },
];

describe('describeSharedWarehouseAccess', () => {
  it('takes the highest level among the chosen roles', () => {
    expect(
      describeSharedWarehouseAccess(
        [
          { storeId: 'store-a', permissions: warehouses('view') },
          { storeId: 'store-b', permissions: warehouses('edit') },
        ],
        LOCATIONS,
      ),
    ).toEqual({ level: 'edit', names: ['Amman Central', 'Irbid Hub'] });
  });

  it('lists only shared, active warehouses of the chosen stores', () => {
    expect(
      describeSharedWarehouseAccess(
        [{ storeId: 'store-a', permissions: warehouses('view') }],
        LOCATIONS,
      ),
    ).toEqual({ level: 'view', names: ['Amman Central'] });
  });

  it('gives nothing when no chosen role reaches warehouses, or no store is chosen', () => {
    expect(
      describeSharedWarehouseAccess(
        [{ storeId: 'store-a', permissions: warehouses('none') }],
        LOCATIONS,
      ),
    ).toEqual({ level: 'none', names: [] });
    expect(describeSharedWarehouseAccess([], LOCATIONS)).toEqual({ level: 'none', names: [] });
  });
});
