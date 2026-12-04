import { computed, withAsyncData, wrap } from '@reatom/core';
import catalogJson from '@/content/catalog.json';

export type CatalogItem = { id: string; title: string; note: string };
export type Catalog = { course: string; sample: boolean; items: CatalogItem[] };

export const catalog = computed(async (): Promise<Catalog> => {
  return await wrap(Promise.resolve(catalogJson));
}, 'catalog').extend(withAsyncData({ status: true }));
