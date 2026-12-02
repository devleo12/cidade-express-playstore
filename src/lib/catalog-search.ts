export function normalizeCatalogSearch(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
}
export function matchesCatalogSearch(value: unknown, query: string): boolean {
  const text = normalizeCatalogSearch(value);
  return normalizeCatalogSearch(query).split(/\s+/).every(token => text.includes(token));
}
export function productSearchScore(product: {name?: string; description?: string; category?: string}, query: string): number {
  const name = normalizeCatalogSearch(product.name), term = normalizeCatalogSearch(query);
  if (name === term) return 4;
  if (name.startsWith(term)) return 3;
  if (matchesCatalogSearch(name, term)) return 2;
  return matchesCatalogSearch(`${name} ${product.description ?? ''} ${product.category ?? ''}`, term) ? 1 : 0;
}
// Continue until an empty page, including when the server caps page size.
export async function readCatalogPages<T>(fetchPage: (from: number, to: number) => PromiseLike<{data: T[] | null; error: unknown}>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const {data, error} = await fetchPage(rows.length, rows.length + 499);
    if (error) throw error;
    if (!data?.length) return rows;
    rows.push(...data);
  }
}
