import { atom, computed, reatomSet } from '@reatom/core';
import { catalog, type CatalogItem } from '@/api/catalog';

const emptyItems: readonly CatalogItem[] = [];

export function reatomHome() {
  const filter = atom('', 'home.filter');
  const completed = reatomSet<string>([], 'home.completed');
  const items = computed(() => {
    const all = catalog.data()?.items ?? emptyItems;
    const needle = filter().trim().toLowerCase();
    return needle ? all.filter((item) => item.title.toLowerCase().includes(needle)) : all;
  }, 'home.items');
  const suggestions = computed(
    () => items().map(({ id, title }) => ({ id, label: title })),
    'home.suggestions',
  );

  return { filter, completed, items, suggestions };
}
