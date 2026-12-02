import { matchesCatalogSearch, productSearchScore } from '@/lib/catalog-search';
import { useState, useEffect, useRef } from 'react';
import { Search, Star, Clock, X, PackageSearch } from 'lucide-react';
import { CustomerCampaigns } from '@/components/market/CustomerCampaigns';
import { getCompanyScope, getCurrentUserScope, isSameCity } from '@/lib/geo';
import { AdaptiveProductImage } from '@/components/catalog/AdaptiveProductImage';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { companiesApi, productsApi } from '@/lib/api/client';
import { CATEGORY_ICONS, CATEGORY_LABELS, BusinessCategory } from '@/lib/types';
import { toast } from 'sonner';

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function SearchPage() {
  const [query, setQuery] = useState('');
  const [filteredProducts, setFilteredProducts] = useState<any[]>([]);
  const [filteredStores, setFilteredStores] = useState<any[]>([]);
  const [storeNames, setStoreNames] = useState<Record<string,string>>({});
  const [isLoading, setIsLoading] = useState(false);
  const term = query.trim();
  const catalogRequest = useRef<ReturnType<typeof productsApi.getSearchCatalog> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const search = async () => {
      if (term.length < 2) {
        setFilteredProducts([]);
        setFilteredStores([]);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      try {
        const [scope, companiesRes, productsRes] = await Promise.all([
          getCurrentUserScope(),
          companiesApi.getAll(),
          (catalogRequest.current ??= productsApi.getSearchCatalog().catch(error => { catalogRequest.current = null; throw error; })),
        ]);
        if (cancelled) return;
        const matches = (name?: string) => matchesCatalogSearch(name, term);
        const companies = companiesRes.data.filter(company => isSameCity(scope, getCompanyScope(company)));
        const names = Object.fromEntries(companies.map(company => [company.id, company.name]));
        setStoreNames(names);
        setFilteredStores(companies.filter(company => matches(company.name)));
        setFilteredProducts(productsRes.data.filter(product => !!names[product.company_id] && productSearchScore(product, term) > 0)
          .sort((a, b) => productSearchScore(b, term) - productSearchScore(a, term))
          .map(product => ({ ...product, companyId: product.company_id })));
      } catch (error) {
        console.error('Erro na busca:', error);
        if (!cancelled) {
          setFilteredProducts([]);
          setFilteredStores([]);
          toast.error('Erro ao buscar');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    if (term.length < 2) { void search(); return; }
    setFilteredProducts([]);
    setFilteredStores([]);
    setIsLoading(true);
    const debounce = setTimeout(search, 300);
    return () => { cancelled = true; clearTimeout(debounce); };
  }, [term]);

  return (
    <div className="container py-4">
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="text"
          placeholder="Buscar produtos, lojas..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Buscar lojas e produtos"
          className="h-11 w-full rounded-xl border bg-card pl-10 pr-4 text-sm outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary"
        />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="Limpar busca" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-muted-foreground hover:bg-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><X className="h-4 w-4"/></button>}
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-8">
          <div className="h-6 w-6 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      )}

      {term.length < 2 && <CustomerCampaigns placement="search" />}
      {term.length < 2 && !isLoading && (
        <div className="flex min-h-24 items-center justify-center">
          <p className="text-sm text-muted-foreground">Digite para buscar...</p>
        </div>
      )}

      {filteredStores.length > 0 && (
        <div className="mb-6">
          <h2 className="mb-3 font-display text-sm font-semibold text-foreground">Lojas</h2>
          <div className="space-y-2">
            {filteredStores.map((b) => (
              <Link key={b.id} to={`/store/${b.id}`} className="flex items-center gap-3 rounded-xl border bg-card p-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary text-lg">
                  {CATEGORY_ICONS[b.category as BusinessCategory] || '🏪'}
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">{b.name}</p>
                  <p className="text-xs text-muted-foreground">{CATEGORY_LABELS[b.category as BusinessCategory] || b.category} · ⭐ {b.rating || '0'}</p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {filteredProducts.length > 0 && (
        <div>
          <h2 className="mb-3 font-display text-sm font-semibold text-foreground">Produtos</h2>
          <div className="space-y-2">
            {filteredProducts.map((p) => {
              const store = filteredStores.find((b) => b.id === p.company_id);
              return (
                <Link key={p.id} to={`/store/${p.company_id}?product=${p.id}`} className="flex items-center gap-3 rounded-xl border bg-card p-3">
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-muted">
                    <AdaptiveProductImage src={p.image || p.image_url} alt={p.name} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">{p.name}</p>
                    <p className="text-xs text-muted-foreground">{storeNames[p.company_id] || store?.name || 'Loja'}</p>
                    <p className="text-xs font-bold text-primary">{formatPrice(p.price)}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {term.length >= 2 && !isLoading && filteredStores.length === 0 && filteredProducts.length === 0 && (
        <div className="flex min-h-24 items-center justify-center">
          <p className="text-sm text-muted-foreground">Nenhum resultado para "{query}"</p>
        </div>
      )}
    </div>
  );
}