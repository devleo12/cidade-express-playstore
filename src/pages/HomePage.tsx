import { matchesCatalogSearch, productSearchScore } from '@/lib/catalog-search';
import { AdaptiveProductImage } from '@/components/catalog/AdaptiveProductImage';
import { CustomerCampaigns } from '@/components/market/CustomerCampaigns';
import { campaignCategory } from '@/lib/customer-campaigns';
import { MarketExperience } from '@/components/market/MarketExperience';
import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search, X, Clock, Star, Truck, Store, ShoppingBasket, UtensilsCrossed, Pill, PawPrint, Shirt, Flower2, Tags,
  ShoppingBag, ChevronRight, ChevronLeft, Mic, MicOff
} from 'lucide-react';
import { companiesApi, productsApi } from '@/lib/api/client';
import { BUSINESS_CATEGORIES, CATEGORY_ICONS, CATEGORY_LABELS, matchesBusinessCategory, type BusinessCategory, type Company } from '@/lib/types';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useGeolocation } from '@/hooks/use-geolocation';
import { CityScope, getCompanyScope, getCurrentUserScope, isSameCity } from '@/lib/geo';
import { CitySwitcher } from '@/components/CitySwitcher';
import { SafeImage } from '@/components/SafeImage';
import type { LocationAnchor } from '@/lib/nearby-stores';

function formatPrice(v: number | null | undefined) {
  return (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function normalizeSearch(value: string | null | undefined) {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .trim();
}

export default function HomePage() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [filtered, setFiltered] = useState<Company[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [params, setParams] = useSearchParams();
  const category = campaignCategory(params.get('category'));
  const setCategory = (value: string | null) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (value) next.set('category', value);
      else next.delete('category');
      return next;
    }, { replace: true });
  };
  const [userScope, setUserScope] = useState<CityScope | null>(null);
  const [firstName, setFirstName] = useState('você');
  const [baseDeliveryFee, setBaseDeliveryFee] = useState<number | null>(null);
  const [productSearchByCompany, setProductSearchByCompany] = useState<Record<string, string>>({});
  const { getLocation } = useGeolocation();
  const [coords,setCoords] = useState<{latitude:number;longitude:number}|null>(null);
  const [locationAnchor,setLocationAnchor] = useState<LocationAnchor|null>(null);
  const [listening,setListening] = useState(false);
  const voiceRef=useRef<any>(null);
  const startVoice=()=>{const w=window as any;const Speech=w.SpeechRecognition||w.webkitSpeechRecognition;if(!Speech){toast.info('Pesquisa por voz indisponível neste navegador.');return;}const r=new Speech();voiceRef.current=r;r.lang='pt-BR';r.interimResults=false;r.onresult=(e:any)=>setSearch(e.results[0][0].transcript);r.onerror=()=>{setListening(false);toast.error('Não foi possível reconhecer a voz.');};r.onend=()=>setListening(false);try{r.start();setListening(true)}catch{setListening(false)}};
  const categoriesRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef<number | null>(null);

  const scrollCategories = (direction: -1 | 1, amount = 280) => {
    categoriesRef.current?.scrollBy({ left: direction * amount, behavior: 'smooth' });
  };

  const startCategoryScroll = (direction: -1 | 1) => {
    if (autoScrollRef.current) window.clearInterval(autoScrollRef.current);
    autoScrollRef.current = window.setInterval(() => {
      categoriesRef.current?.scrollBy({ left: direction * 7, behavior: 'auto' });
    }, 16);
  };

  const stopCategoryScroll = () => {
    if (autoScrollRef.current) window.clearInterval(autoScrollRef.current);
    autoScrollRef.current = null;
  };

  useEffect(() => stopCategoryScroll, []);

  useEffect(() => {
    async function load() {
      try {
        const [{ data: { user: authUser } }, companiesRes, productsRes] = await Promise.all([
          supabase.auth.getUser(),
          companiesApi.getAll(),
          productsApi.getSearchCatalog(),
        ]);
        const productIndex = (productsRes.data || []).reduce<Record<string, string>>((index, product: any) => {
          const companyId = product.company_id || product.companyId;
          if (!companyId) return index;
          index[companyId] = normalizeSearch(`${index[companyId] || ''} ${product.name || ''} ${product.description || ''} ${product.category || ''}`);
          return index;
        }, {});
        setProductSearchByCompany(productIndex);
        setProducts(productsRes.data || []);
        const { data: pricing } = await supabase.from('platform_settings').select('base_delivery_fee').limit(1).maybeSingle();
        if (pricing?.base_delivery_fee != null) setBaseDeliveryFee(Number(pricing.base_delivery_fee));

        let scope: CityScope | null = null;
        if (authUser) {
          const { data: profile } = await supabase
            .from('users')
            .select('name, city, state, city_locked, address, address_number, neighborhood, cep')
            .eq('id', authUser.id)
            .maybeSingle();
          scope = await getCurrentUserScope();
          setLocationAnchor({ address: profile?.address, addressNumber: profile?.address_number,
            neighborhood: profile?.neighborhood, postalCode: profile?.cep, city: profile?.city, state: profile?.state });
          if (authUser) { const {data:position}=await supabase.from('users').select('latitude,longitude').eq('id',authUser.id).maybeSingle();if(Number.isFinite(Number(position?.latitude))&&Number.isFinite(Number(position?.longitude))&&position?.latitude!=null&&position?.longitude!=null)setCoords({latitude:Number(position.latitude),longitude:Number(position.longitude)}); }
          setFirstName(profile?.name?.trim().split(' ')[0] || authUser.user_metadata?.name?.trim().split(' ')[0] || 'você');

          // Só usa a localização automática se o cliente NÃO travou a cidade na mão.
          // (Nominatim erra muito em cidades menores; a escolha manual tem prioridade.)
          if (!profile?.city_locked) {
            try {
              const location = await getLocation();
              if (location.latitude!=null && location.longitude!=null) setCoords({latitude:location.latitude,longitude:location.longitude});
              if (location.city || location.address || location.postalCode) setLocationAnchor(current => ({ ...current,
                address: location.address || current?.address, addressNumber: location.addressNumber || current?.addressNumber,
                neighborhood: location.neighborhood || current?.neighborhood, postalCode: location.postalCode || current?.postalCode,
                city: location.city || current?.city, state: location.state || current?.state }));
              if (location.city && location.state) {
                scope = { city: location.city, state: location.state };
                await supabase
                  .from('users')
                  .update({
                    city: location.city,
                    state: location.state,
                    latitude: location.latitude,
                    longitude: location.longitude,
                  })
                  .eq('id', authUser.id);
              }
            } catch {
              // A cidade cadastrada continua valendo quando a permissao de localizacao nao for concedida.
            }
          }
        }

        setUserScope(scope);
        setCompanies(companiesRes.data || []);
      } catch {
        toast.error('Erro ao carregar lojas');
      } finally {
        setIsLoading(false);
      }
    }

    load();
  }, []);

  useEffect(() => {
    let list = companies;
    if (userScope?.city) {
      list = list.filter(c => isSameCity(userScope, getCompanyScope(c)));
    } else {
      list = [];
    }
    if (category) list = list.filter(c => matchesBusinessCategory(c.category, category));
    if (search) {
      const term = normalizeSearch(search);
      list = list.filter(c =>
        matchesCatalogSearch(c.name, term) ||
        matchesCatalogSearch(c.description, term) ||
        matchesCatalogSearch(productSearchByCompany[c.id], term)
      );
    }
    setFiltered(list);
  }, [search, category, companies, userScope, productSearchByCompany]);

  const matchedProducts = search.trim()
    ? products
        .filter((product) => {
          const companyId = product.company_id || product.companyId;
          const company = companies.find((item) => item.id === companyId);
          return company
            && isSameCity(userScope, getCompanyScope(company))
            && (!category || matchesBusinessCategory(company.category, category))
            && productSearchScore(product, search) > 0;
        })
        .sort((a, b) => productSearchScore(b, search) - productSearchScore(a, search))
    : [];

  return (
    <div className="ce-market-home min-h-screen bg-white">

      {/* ── Hero ── */}
      <div className="ce-market-hero px-4 pt-6 pb-8">
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} className="mb-5">
          <p className="text-sm text-slate-600 mb-0.5">Olá, {firstName} 👋</p>
          <h1 className="text-3xl font-extrabold text-[#111b39] leading-tight">
            O que vamos pedir hoje?
          </h1>
          <div className="mt-2">
            <CitySwitcher scope={userScope} onChange={setUserScope} variant="inline" />
          </div>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }} className="relative">
          <Search className="absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground" style={{ width: 18, height: 18 }} />
          <Input
            placeholder="Buscar lojas e produtos..."
            value={search}
            aria-label="Buscar lojas e produtos"
            onChange={e => setSearch(e.target.value)}
            className="h-14 rounded-2xl bg-white border border-orange-100 pl-11 pr-14 text-sm shadow-sm"
          />
          <button type="button" aria-label={listening?'Parar pesquisa por voz':'Pesquisar por voz'} onClick={()=>{if(listening){voiceRef.current?.stop();setListening(false)}else startVoice()}} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-xl bg-orange-500 p-2.5 text-white hover:bg-orange-600">{listening?<MicOff size={19}/>:<Mic size={19}/>}</button>
          {search && (
            <button type="button" aria-label="Limpar busca" onClick={() => setSearch('')} className="absolute right-14 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          )}
        </motion.div>
      </div>

      {/* ── Categories ── */}
      <div className="px-4 pt-5 pb-2">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-foreground">Categorias</h2>
          {(search || category) && (
            <Button variant="ghost" size="sm" className="h-7 text-xs text-primary px-2"
              onClick={() => { setSearch(''); setCategory(null); }}>
              Limpar
            </Button>
          )}
        </div>
        <div className="relative -mx-4 group/categories">
        <button type="button" aria-label="Ver categorias anteriores"
          onClick={() => scrollCategories(-1)} onMouseEnter={() => startCategoryScroll(-1)} onMouseLeave={stopCategoryScroll}
          className="absolute left-1 top-1/2 z-20 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border bg-background/95 text-foreground shadow-lg transition hover:bg-primary hover:text-primary-foreground md:flex">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div ref={categoriesRef} className="flex touch-pan-x snap-x snap-mandatory gap-2 overflow-x-auto scroll-smooth pb-2 hide-scrollbar px-4 overscroll-x-contain">
          {BUSINESS_CATEGORIES.map((cat, i) => (
            <motion.button
              key={cat.value}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: i * 0.025 }}
              type="button" aria-pressed={category === cat.value}
              onClick={() => setCategory(category === cat.value ? null : cat.value)}
              className={`flex shrink-0 snap-start flex-col items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition-all ${
                category === cat.value
                  ? 'border-primary bg-primary/8 text-primary'
                  : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground'
              }`}
              style={category === cat.value ? { background: 'hsl(var(--primary)/0.08)' } : {}}
            >
              <span className="ce-category-icon">{cat.value === 'mercado' ? <ShoppingBasket/> : cat.value === 'restaurante'||cat.value==='lanchonete' ? <UtensilsCrossed/> : cat.value === 'farmacia' ? <Pill/> : cat.value === 'petshop'?<PawPrint/>:cat.value==='vestuario'?<Shirt/>:cat.value==='flores'?<Flower2/>:cat.value==='outro'?<Store/>:CATEGORY_ICONS[cat.value] || '🏬'}</span>
              <span>{cat.label}</span>
            </motion.button>
          ))}
        </div>
        <button type="button" aria-label="Ver próximas categorias"
          onClick={() => scrollCategories(1)} onMouseEnter={() => startCategoryScroll(1)} onMouseLeave={stopCategoryScroll}
          className="absolute right-1 top-1/2 z-20 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border bg-background/95 text-foreground shadow-lg transition hover:bg-primary hover:text-primary-foreground md:flex">
          <ChevronRight className="h-5 w-5" />
        </button>
        </div>
      </div>

      {!search && <div className="mx-auto max-w-7xl px-4">
        <CustomerCampaigns placement="home_hero" category={category} />
        <CustomerCampaigns placement="home_cards" category={category} />
      </div>}
      {!search && !category && !isLoading && <div className="mx-auto max-w-7xl px-4 pt-5"><MarketExperience companies={filtered} products={products} coords={coords} locationAnchor={locationAnchor} /></div>}

      {/* ── Stores list ── */}
      <div className="mx-auto mt-3 max-w-7xl px-4 pb-8">
        {matchedProducts.length > 0 && (
          <section className="mb-7">
            <h2 className="mb-3 text-sm font-semibold text-foreground">Produtos</h2>
            <div className="space-y-2.5">
              {matchedProducts.map((product) => {
                const companyId = product.company_id || product.companyId;
                const company = companies.find((item) => item.id === companyId);
                return (
                  <Link
                    key={product.id}
                    to={`/store/${companyId}?product=${product.id}`}
                    className="flex min-h-[88px] gap-3 overflow-hidden rounded-xl border bg-card p-3 transition-all hover:border-primary/40 hover:shadow-sm"
                  >
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted text-3xl">
                      {product.image || product.image_url
                        ? <AdaptiveProductImage src={product.image || product.image_url} alt={product.name} />
                        : '🛍️'}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col justify-center">
                      <p className="truncate text-sm font-semibold text-foreground">{product.name}</p>
                      <p className="mt-1 text-sm font-bold text-primary">{formatPrice(Number(product.price || 0))}</p>
                      <p className="mt-1 truncate text-xs text-muted-foreground">{company?.name || 'Ver na loja'}</p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-foreground">
            {category ? CATEGORY_LABELS[category] : search ? 'Estabelecimentos' : 'Lojas próximas'}
          </h2>
          <span className="text-xs text-muted-foreground">
            {!isLoading && `${filtered.length} resultado${filtered.length !== 1 ? 's' : ''}`}
          </span>
        </div>

        {isLoading ? (
          <div className="space-y-3">
            {[1,2,3].map(i => (
              <div key={i} className="flex gap-3 rounded-xl border bg-card p-3">
                <Skeleton className="h-20 w-20 rounded-xl shrink-0" />
                <div className="flex-1 space-y-2 pt-1">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-3 w-3/4" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className="flex flex-col items-center justify-center py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-muted mb-4 text-4xl">
              🏪
            </div>
            <h3 className="text-base font-semibold mb-1">Nenhuma loja encontrada</h3>
            <p className="text-sm text-muted-foreground max-w-xs">
              {search || category
                ? 'Tente outros termos ou categorias'
                : 'Talvez sua cidade esteja errada. Confira ou troque a cidade abaixo.'}
            </p>
            {!search && !category && (
              <div className="mt-4">
                <CitySwitcher scope={userScope} onChange={setUserScope} variant="inline" />
              </div>
            )}
          </motion.div>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <AnimatePresence>
              {filtered.map((company, i) => (
                <motion.div
                  key={company.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.03 }}
                >
                  <Link to={`/store/${company.id}`} className="block group">
                    <div className="ce-store-list-card flex h-full min-h-[108px] w-full min-w-0 gap-3 rounded-2xl border bg-card p-3 transition-all hover:border-orange-300 hover:shadow-md">
                      {/* Logo */}
                      <div className="relative shrink-0">
                        <div className="flex h-20 w-20 items-center justify-center rounded-xl bg-muted text-3xl overflow-hidden">
                          <SafeImage src={company.logoUrl} alt={company.name} className="h-full w-full bg-muted object-contain p-1"
                            fallback={<span>{CATEGORY_ICONS[company.category as BusinessCategory] || '🏪'}</span>} />
                        </div>
                        <span className={`absolute -bottom-1 -right-1 flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          company.isCurrentlyOpen
                            ? 'bg-success text-success-foreground'
                            : 'bg-muted text-muted-foreground'
                        }`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${company.isCurrentlyOpen ? 'bg-success-foreground animate-pulse' : 'bg-muted-foreground'}`} />
                          {company.isCurrentlyOpen ? 'Aberto' : 'Fechado'}
                        </span>
                      </div>

                      {/* Info */}
                      <div className="flex-1 min-w-0 py-0.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="min-w-0 flex-1 line-clamp-2 break-words text-sm font-semibold leading-snug group-hover:text-primary transition-colors">
                            {company.name}
                          </h3>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50 mt-0.5 group-hover:text-primary transition-colors" />
                        </div>
                        <p className="mt-1 truncate text-xs capitalize text-muted-foreground">
                          {CATEGORY_LABELS[company.category] || company.category}
                        </p>

                        <div className="flex min-w-0 items-center gap-x-3 gap-y-1.5 mt-2 flex-wrap">
                          {company.rating > 0 && (
                            <span className="ce-store-fact text-warning font-medium">
                              <Star className="h-3 w-3 fill-warning" />
                              {company.rating.toFixed(1)}
                            </span>
                          )}
                          {company.deliveryTime && (
                            <span className="ce-store-fact text-muted-foreground">
                              <Clock className="h-3 w-3" />
                              {company.deliveryTime}
                            </span>
                          )}
                          <span className="ce-store-fact text-muted-foreground">
                            <Truck className="h-3 w-3" />
                            {(baseDeliveryFee ?? company.deliveryFee) === 0 ? (
                              <span className="text-success font-medium">Grátis</span>
                            ) : `A partir de ${formatPrice(baseDeliveryFee ?? company.deliveryFee)}`}
                          </span>
                          {company.minOrder && company.minOrder > 0 && (
                            <span className="ce-store-fact text-muted-foreground">
                              Mín. {formatPrice(company.minOrder)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </Link>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}
