/** Restaurant menus use manual availability, not inventory decrements. Keep aligned with SQL helper. */
export const FOOD_BUSINESS_CATEGORIES = new Set([
  'restaurante','marmitaria','lanchonete','pizzaria','padaria','cafeteria',
  'bar','bares','sorveteria','açaiteria','acaiteria','delivery','comida',
  'alimentacao','alimentação','hamburgueria','esfiharia','churrascaria','doceria','confeitaria',
]);
export function usesManualFoodAvailability(category?: string | null): boolean {
  return FOOD_BUSINESS_CATEGORIES.has((category ?? '').trim().toLowerCase());
}

/** Returns true for catalog products that must be sold by manual availability. */
export function usesFoodProductAvailability(
  storeCategory?: string | null,
  imageMeta?: { provider?: string; meal?: unknown; upsell_category?: string | null } | null,
): boolean {
  return usesManualFoodAvailability(storeCategory) ||
    (imageMeta?.provider === 'comzyra' && (imageMeta?.meal != null ||
      ['refeicao', 'bebida', 'sobremesa', 'acompanhamento'].includes(imageMeta?.upsell_category ?? '')));
}
