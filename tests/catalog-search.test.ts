import { describe, it, expect } from 'vitest';
import { readCatalogPages, productSearchScore, matchesCatalogSearch } from '../src/lib/catalog-search';
describe('catalog search', () => {
  it('finds products beyond the first thousand even with a lower server cap', async () => {
    const rows = Array.from({length: 1301}, (_, i) => ({name: i === 1200 ? 'KIT CARREGADOR TURBO' : i === 1300 ? 'CABO USB-C' : 'Outro'}));
    const all = await readCatalogPages(async (from, to) => ({data: rows.slice(from, Math.min(to + 1, from + 200)), error: null}));
    expect(all).toHaveLength(1301);
    expect(all.filter(p => productSearchScore(p, 'carregador'))).toHaveLength(1);
    expect(all.filter(p => productSearchScore(p, 'cabo'))).toHaveLength(1);
  });
  it('normalizes accents and ranks names before descriptions', () => {
    expect(matchesCatalogSearch('Café torrado', 'CAFE')).toBe(true);
    expect(matchesCatalogSearch('KIT CARREGADOR TURBO', 'turbo carregador')).toBe(true);
    expect(productSearchScore({name:'CABO USB'}, 'cabo')).toBeGreaterThan(productSearchScore({name:'Kit',description:'cabo'}, 'cabo'));
  });
  it('does not silently truncate on error', async () => {
    await expect(readCatalogPages(async () => ({data:null,error:new Error('falha')}))).rejects.toThrow('falha');
  });
});
