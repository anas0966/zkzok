// The menu editor's form (docs/tasks/P3-06c-navigation-menus.md): items with one level of
// children, moving them up, down, in and out, editing and removing, and the input it sends
// (titles required in the store's language, emptied texts dropped, keys left out).
import { describe, expect, it } from 'vitest';
import {
  convertMenuFormToInput,
  convertMenuToForm,
  createEmptyMenuForm,
  moveMenuItem,
  moveMenuItemUnder,
  removeMenuItem,
  moveMenuItemOut,
  writeMenuItem,
  type MenuItemForm,
} from '../src/menu-form.ts';

/**
 * An item with a home link.
 *
 * @param title - Its Arabic title.
 * @returns The item.
 */
function createItem(title: string): MenuItemForm {
  return { key: title, title: { ar: title }, link: { type: 'home' }, children: [] };
}

const titles = (items: readonly MenuItemForm[]): unknown[] =>
  items.map((item) =>
    item.children.length > 0 ? [item.title['ar'], titles(item.children)] : item.title['ar'],
  );

describe('the menu form', () => {
  it('adds, edits, moves, nests and removes items without changing the form', () => {
    let form = createEmptyMenuForm();
    for (const name of ['أ', 'ب', 'ج']) form = writeMenuItem(form, null, createItem(name));
    const start = form;
    form = moveMenuItem(form, [2], -1);
    expect(titles(form.items)).toEqual(['أ', 'ج', 'ب']);
    expect(titles(start.items)).toEqual(['أ', 'ب', 'ج']);
    // Nesting puts an item under the one before it; un-nesting puts it right after its parent.
    form = moveMenuItemUnder(form, [1]);
    form = moveMenuItemUnder(form, [1]);
    expect(titles(form.items)).toEqual([['أ', ['ج', 'ب']]]);
    form = moveMenuItem(form, [0, 1], -1);
    expect(titles(form.items)).toEqual([['أ', ['ب', 'ج']]]);
    form = moveMenuItemOut(form, [0, 0]);
    expect(titles(form.items)).toEqual([['أ', ['ج']], 'ب']);
    // Moving past either end changes nothing; an item with children does not nest.
    expect(moveMenuItem(form, [0], -1)).toBe(form);
    expect(moveMenuItemUnder(form, [0])).toBe(form);
    form = writeMenuItem(form, [1], { ...createItem('د'), key: 'ب' });
    expect(titles(form.items)).toEqual([['أ', ['ج']], 'د']);
    form = removeMenuItem(form, [0, 0]);
    expect(titles(form.items)).toEqual(['أ', 'د']);
  });

  it('sends titles in the store’s language, with items’ keys left out', () => {
    const form = {
      ...createEmptyMenuForm(),
      title: { ar: ' القائمة ', en: '' },
      placement: 'header' as const,
      items: [
        {
          key: 'k1',
          title: { ar: 'نساء', en: 'Women' },
          link: { type: 'collection' as const, id: 'c-1' },
          children: [{ ...createItem('قمصان'), link: { type: 'url' as const, url: ' /search ' } }],
        },
      ],
    };
    expect(convertMenuFormToInput(form, 'ar')).toEqual({
      input: {
        title: { ar: 'القائمة' },
        placement: 'header',
        items: [
          {
            title: { ar: 'نساء', en: 'Women' },
            link: { type: 'collection', id: 'c-1' },
            children: [{ title: { ar: 'قمصان' }, link: { type: 'url', url: '/search' } }],
          },
        ],
      },
    });
    const untitled = { ...form, items: [{ ...createItem(''), children: [] }] };
    expect(convertMenuFormToInput(untitled, 'ar')).toEqual({
      errors: { 'items.0.title.ar': 'required' },
    });
    expect(convertMenuFormToInput({ ...form, title: {} }, 'ar')).toEqual({
      errors: { 'title.ar': 'required' },
    });
  });

  it('reads a saved menu into the form', () => {
    const form = convertMenuToForm({
      title: { ar: 'التذييل' },
      placement: 'footer',
      items: [
        {
          title: { ar: 'من نحن' },
          link: { type: 'page', id: 'p-1' },
          children: [{ title: { ar: 'فريقنا' }, link: { type: 'home' } }],
        },
      ],
    });
    expect(form.placement).toBe('footer');
    expect(titles(form.items)).toEqual([['من نحن', ['فريقنا']]]);
    expect(form.items[0]?.key).toEqual(expect.any(String));
  });
});
