import { BUSINESS_DAYS, businessHoursForWeek, type WeeklyHours } from '@/lib/businessHours';
import { productSearchScore } from '@/lib/catalog-search';
import { STORE_SECTIONS, useStoreSections } from '@/lib/store-sections';
import { AdaptiveProductImage } from '@/components/catalog/AdaptiveProductImage';
import { StoreExtras, ProductMedia } from '@/components/market/StoreExtras';
import { useState, useEffect } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Star, Clock, Truck, MapPin, Phone, ChevronLeft, 
  ShoppingCart, Plus, Minus, Search, Filter, Heart,
  X, ShoppingBag, Check, AlertCircle, Share2, BadgePercent, ChevronDown, UtensilsCrossed
} from 'lucide-react';
import { companiesApi, productsApi } from '@/lib/api/client';
import { useCart } from '@/lib/cart-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { 
  Dialog, DialogContent, DialogPortal, DialogOverlay, DialogHeader, DialogTitle, DialogDescription, DialogFooter 
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Product, ProductVariation, ProductAddon } from '@/lib/types';
import { cityScopeLabel, getCompanyScope, getCurrentUserScope, isSameCity } from '@/lib/geo';
import { supabase } from '@/integrations/supabase/client';
import { usesFoodProductAvailability } from '@/lib/food-availability';

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function isFoodContext(category?: string | null, imageMeta?: Product['imageMeta'] | null) {
  return usesFoodProductAvailability(category, imageMeta);
}

function genericProductDescription(category?: string | null, imageMeta?: Product['imageMeta'] | null) {
  return isFoodContext(category, imageMeta)
    ? 'Monte seu pedido do seu jeito.'
    : 'Personalize o item do seu jeito antes de adicionar ao carrinho.';
}

function genericObservationLabel(category?: string | null, imageMeta?: Product['imageMeta'] | null) {
  return isFoodContext(category, imageMeta) ? 'Observações do pedido' : 'Observações sobre o item';
}

function genericObservationPlaceholder(category?: string | null, imageMeta?: Product['imageMeta'] | null) {
  return isFoodContext(category, imageMeta)
    ? 'Ex.: sem cebola, molho separado, ponto da carne...'
    : 'Ex.: cor desejada, tamanho, referência, detalhe ou instrução para este item...';
}

function capitalizeFirstLetter(str: string) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}

interface StoreCompany {
  id: string;
  name: string;
  description?: string;
  category: string;
  address?: string;
  phone?: string;
  rating: number;
  review_count: number;
  delivery_fee: number;
  delivery_time?: string;
  min_order?: number;
  is_open: boolean;
  status?: string;
  isCurrentlyOpen?: boolean;
  accept_orders_outside_hours?: boolean;
  city?: string;
  state?: string;
  logo_url?: string;
  banner_url?: string;
  logoUrl?: string;
  bannerUrl?: string;
  openingTime?: string;
  closingTime?: string;
  daysOpen?: number[];
  weeklyHours?: WeeklyHours | null;

}

export default function StorePage() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedProductId = searchParams.get('product');
  const { addItem, items } = useCart();
  
  const [company, setCompany] = useState<StoreCompany | null>(null);
  const [extrasReady, setExtrasReady] = useState(false);
  const [baseDeliveryFee, setBaseDeliveryFee] = useState<number | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [filteredProducts, setFilteredProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [cityBlockMessage, setCityBlockMessage] = useState('');
  
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [selectedVariation, setSelectedVariation] = useState<ProductVariation | null>(null);
  const [selectedAddons, setSelectedAddons] = useState<ProductAddon[]>([]);
  const [expandedAddonGroups, setExpandedAddonGroups] = useState<string[]>([]);
  const [productNotes, setProductNotes] = useState('');

  const { pageRef, headerRef, activeSection } = useStoreSections(id, !isLoading && Boolean(company), extrasReady);

  useEffect(() => {
    let current = true;
    const loadData = async () => {
      if (!id) return;
      setIsLoading(true);
      setExtrasReady(false);
      setCompany(null);
      setCityBlockMessage('');
      setSearchQuery('');
      setSelectedCategory(null);
      
      try {
        const companyRes = await companiesApi.getById(id);
        if (!current) return;
        if (companyRes.data) {
          setCompany(companyRes.data);
          const { data: pricing } = await supabase.from('platform_settings').select('base_delivery_fee').limit(1).maybeSingle();
          if (!current) return;
          if (pricing?.base_delivery_fee != null) setBaseDeliveryFee(Number(pricing.base_delivery_fee));
          const userScope = await getCurrentUserScope();
          if (!current) return;
          if (!isSameCity(userScope, getCompanyScope(companyRes.data))) {
            setCityBlockMessage(`Esta loja atende ${cityScopeLabel(getCompanyScope(companyRes.data))}, mas seu perfil esta em ${cityScopeLabel(userScope)}.`);
            setProducts([]);
            setFilteredProducts([]);
            return;
          }
        }

        const productsRes = await productsApi.getByCompany(id);
        if (!current) return;
        // Mapear dados do Supabase (snake_case) para o tipo Product (camelCase)
        const productsData = (productsRes.data || []).filter((p: any) => p.is_available === true).map((p: any) => ({
          ...p,
          companyId: p.company_id,
          imageMeta: p.image_meta,
          isAvailable: p.is_available === true,
          stock: p.stock ?? 0,
          itemType: p.item_type || 'product',
          unitLabel: p.unit_label,
          serviceDurationMinutes: p.service_duration_minutes,
          variations: (p.variations || []).map((v: any) => ({
            id: v.id, productId: v.product_id, name: v.name,
            priceAdjustment: Number(v.price_adjustment),
            stock: v.stock == null ? null : Number(v.stock),
            isAvailable: v.is_available, position: v.position,
          })).filter((v: ProductVariation) => v.isAvailable),
          addons: (p.addons || []).map((a: any) => ({
            id: a.id, productId: a.product_id, name: a.name,
            price: Number(a.price), isAvailable: a.is_available, position: a.position,
          })).filter((a: ProductAddon) => a.isAvailable),
        }));
        setProducts(productsData);
        setFilteredProducts(productsData);

        // Get unique categories
        const uniqueCategories = [...new Set(productsData.map((p: Product) => p.category).filter(Boolean))];
        setCategories(uniqueCategories as string[]);
      } catch (error) {
        if (!current) return;
        console.error('Erro ao carregar dados:', error);
        toast.error('Erro ao carregar loja');
      } finally {
        if (current) setIsLoading(false);
      }
    };

    loadData();
    return () => { current = false; };
  }, [id]);

  useEffect(() => {
    let filtered = products;
    
    if (selectedCategory) {
      filtered = filtered.filter(p =>
        p.category?.toLowerCase() === selectedCategory.toLowerCase()
      );
    }
    
    if (searchQuery) {
      filtered = filtered.filter(p =>
        productSearchScore(p, searchQuery) > 0
      );
    }
    
    setFilteredProducts(filtered);
  }, [searchQuery, selectedCategory, products]);

  // Deep-link de produto: busca/home/vitrine apontam para /store/:id?product=:productId.
  // Abre o item após o catálogo carregar, inclusive para consulta fora do horário.
  useEffect(() => {
    if (!linkedProductId || isLoading || cityBlockMessage) return;
    const linkedProduct = products.find((item) => item.id === linkedProductId);
    if (!linkedProduct) {
      toast.error('Este produto não está disponível nesta loja.');
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.delete('product');
        return next;
      }, { replace: true });
      return;
    }
    setSelectedCategory(null);
    setSearchQuery('');

    setSelectedProduct(linkedProduct);
    setQuantity(1);
    setSelectedVariation(linkedProduct.variations?.find(v=>linkedProduct.itemType==='service'||usesFoodProductAvailability(company?.category,linkedProduct.imageMeta)||v.stock==null||v.stock>0) || null);
    setSelectedAddons([]);
    setExpandedAddonGroups(['mistura']);
    setProductNotes('');
  }, [linkedProductId, isLoading, products, cityBlockMessage, setSearchParams]);

  // Fonte única na UI: loja aberta agora (já calculado pelo companiesApi via lib/businessHours).
  const isStoreOpen = !!(company?.isCurrentlyOpen ?? company?.is_open);
  const allowAdvanceOrders = !isStoreOpen && company?.status === 'aprovado' && company?.accept_orders_outside_hours === true;

  const openProductDialog = (product: Product) => {
    // Ver detalhes é permitido mesmo com a loja fechada; compras continuam bloqueadas.
    setSelectedProduct(product);
    setQuantity(1);
    setSelectedVariation(product.variations?.find(v=>product.itemType==='service'||usesFoodProductAvailability(company?.category,product.imageMeta)||v.stock==null||v.stock>0) || null);
    setSelectedAddons([]);
    setExpandedAddonGroups(['mistura']);
    setProductNotes('');
  };

  const closeProductDialog = () => {
    if (linkedProductId) {
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.delete('product');
        return next;
      }, { replace: true });
    }
    setSelectedProduct(null);
    setQuantity(1);
    setSelectedVariation(null);
    setSelectedAddons([]);
    setExpandedAddonGroups(['mistura']);
    setProductNotes('');
  };

  // Grupos do Comzyra mapeados por IDs locais (sincronização v3). Sem mapa,
  // a mistura continua protegida pela lista do produto; os demais vão para
  // "Outros adicionais" para evitar classificações incorretas por nome.
  const addonGroups = (() => {
    if (!selectedProduct?.addons?.length) return [] as Array<{
      key:string; name:string; minimum:number; maximum:number; items:ProductAddon[]; isMixture:boolean;
    }>;
    const meal = selectedProduct.imageMeta?.meal;
    const groups = ((selectedProduct.imageMeta?.groups || []) as Array<any>);
    const assigned = new Set<string>();
    const result: Array<{key:string; name:string; minimum:number; maximum:number; items:ProductAddon[]; isMixture:boolean}> = [];
    for (const group of groups) {
      const isMixture = meal?.enabled === true &&
        (group.id === meal.mix_group_id || group.type === 'mistura');
      const validIds: string[] = Array.isArray(group.addon_ids) ? group.addon_ids
        : isMixture && Array.isArray(meal?.addon_ids) ? meal.addon_ids : [];
      const options = (selectedProduct.addons || []).filter(a => validIds.includes(a.id) && !assigned.has(a.id));
      if (!options.length) continue;
      options.forEach(a => assigned.add(a.id));
      const maxRaw = Number(group.maximum ?? options.length);
      result.push({
        key: isMixture ? 'mistura' : String(group.id),
        name: isMixture ? 'Misturas / proteínas' : String(group.name || 'Complementos'),
        minimum: isMixture ? Number(meal?.required_mixtures || 0) : Math.max(0, Number(group.minimum || 0)),
        maximum: isMixture ? Number(meal?.required_mixtures || 0) :
          (Number.isFinite(maxRaw) && maxRaw > 0 ? maxRaw : options.length),
        items: options, isMixture,
      });
    }
    if (meal?.enabled && Array.isArray(meal.addon_ids) && !result.some(g => g.isMixture)) {
      const options = (selectedProduct.addons || []).filter(a => meal.addon_ids!.includes(a.id));
      options.forEach(a => assigned.add(a.id));
      if (options.length) result.unshift({key:'mistura',name:'Misturas / proteínas',
        minimum:Number(meal.required_mixtures||1),maximum:Number(meal.required_mixtures||1),items:options,isMixture:true});
    }
    const remainder=(selectedProduct.addons||[]).filter(a=>!assigned.has(a.id));
    if(remainder.length) result.push({key:'outros',name:'Outros adicionais',minimum:0,maximum:remainder.length,items:remainder,isMixture:false});
    return result.sort((a,b)=>Number(b.isMixture)-Number(a.isMixture));
  })();

  const chosenInGroup = (group: {items:ProductAddon[]}) =>
    selectedAddons.filter(addon => group.items.some(item => item.id===addon.id)).length;

  const missingGroup = addonGroups.find(g => chosenInGroup(g) < g.minimum);

  // Mantém uma entrada por porção no carrinho, mesmo quando as duas porções
  // são da mesma proteína. Isso preserva os cálculos de preço e o recibo.
  const setAddonServings = (addon: ProductAddon, group: (typeof addonGroups)[number], delta: -1 | 1) => {
    setSelectedAddons(prev => {
      const current=prev.filter(a=>group.items.some(v=>v.id===a.id));
      const count=prev.filter(a=>a.id===addon.id).length;
      if(delta<0){
        if(!count) return prev;
        const updated=[...prev];
        updated.splice(updated.findIndex(a=>a.id===addon.id),1);
        return updated;
      }
      if(group.maximum===1){
        return [...prev.filter(a=>!group.items.some(v=>v.id===a.id)),addon];
      }
      if(current.length>=group.maximum){
        toast.error(`Limite de ${group.maximum} ${group.isMixture?'porções de proteína':'opções'} atingido.`);
        return prev;
      }
      // Quantidade repetida só é liberada em misturas de marmitas GG.
      if(count>0&&!group.isMixture) return prev;
      return [...prev,addon];
    });
  };

  const toggleAddon = (addon: ProductAddon, group: (typeof addonGroups)[number]) => {
    const count=selectedAddons.filter(a=>a.id===addon.id).length;
    if(group.maximum===1){setAddonServings(addon,group,1);return;}
    if(count>0){setAddonServings(addon,group,-1);return;}
    setAddonServings(addon,group,1);
  };

  const toggleGroup = (key:string) => setExpandedAddonGroups(prev =>
    prev.includes(key)?prev.filter(v=>v!==key):[...prev,key]);

  const calculateTotalPrice = () => {
    if (!selectedProduct) return 0;
    
    let basePrice = selectedProduct.price;
    if (selectedVariation) {
      basePrice += selectedVariation.priceAdjustment;
    }
    
    const addonsTotal = selectedAddons.reduce((sum, a) => sum + a.price, 0);
    
    return (basePrice + addonsTotal) * quantity;
  };

  const handleAddToCart = () => {
    if (!company || !selectedProduct) return;
    if (!isStoreOpen && !allowAdvanceOrders && selectedProduct.itemType !== 'service') {
      toast.error('A loja está fechada no momento e não está recebendo pedidos.');
      return;
    }
    if (cityBlockMessage) {
      toast.error(cityBlockMessage);
      return;
    }
    
    if (selectedProduct.variations?.length && !selectedVariation) {
      toast.error('Escolha uma variação disponível para continuar.'); return;
    }
    if (selectedVariation?.stock != null && selectedProduct.itemType!=='service' && !usesFoodProductAvailability(company?.category,selectedProduct.imageMeta)) {
      const alreadyInCart=items.filter(item=>item.selectedVariation?.id===selectedVariation.id).reduce((n,item)=>n+item.quantity,0);
      if (selectedVariation.stock < quantity+alreadyInCart) {
        toast.error(`Estoque insuficiente de ${selectedVariation.name}: ${selectedVariation.stock} unidade(s) disponíveis.`); return;
      }
    }
    if (missingGroup) {
      setExpandedAddonGroups(prev => prev.includes(missingGroup.key) ? prev : [...prev,missingGroup.key]);
      toast.error(`Complete ${missingGroup.name}: escolha pelo menos ${missingGroup.minimum} opção(ões).`);
      document.getElementById(`addon-group-${missingGroup.key}`)?.scrollIntoView({behavior:'smooth',block:'nearest'});
      return;
    }
    const meal = selectedProduct.imageMeta?.meal;
    if(meal?.enabled){
      const chosen=selectedAddons.filter(a=>meal.addon_ids?.includes(a.id));
      if(chosen.length !== meal.required_mixtures){
        toast.error(`Selecione exatamente ${meal.required_mixtures} ${meal.required_mixtures===1?'mistura':'misturas'} para sua marmita ${meal.size||''}.`);
        return;
      }
    }
    addItem(
      selectedProduct,
      selectedVariation || undefined,
      selectedAddons,
      quantity,
      productNotes
    );
    
    const productName = selectedProduct.name;
    toast.success(`${productName} adicionado ao carrinho`);
    closeProductDialog();
  };

  // Alimentação usa disponibilidade manual; comércio convencional conserva o estoque.
  const isProductAvailable = (product: Product) => {
    return product.isAvailable && (usesFoodProductAvailability(company?.category, product.imageMeta) || product.itemType === 'service' || (product.variations?.some(v=>v.stock!==null&&v.stock!==undefined) ? product.variations.some(v=>v.isAvailable&&(v.stock==null||v.stock>0)) : product.stock===undefined || product.stock>0));
  };

  const cartItem = (productId: string) => items.find(item => item.product.id === productId);
  const cartQuantity = (productId: string) => cartItem(productId)?.quantity || 0;

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!company) {
    return (
      <div className="container mx-auto px-4 py-8">
        <Button variant="ghost" onClick={() => navigate('/')} className="mb-4">
          <ChevronLeft className="mr-2 h-4 w-4" />
          Voltar
        </Button>
        <div className="text-center py-12">
          <div className="flex h-20 w-20 mx-auto items-center justify-center rounded-full bg-muted mb-4">
            <AlertCircle className="h-10 w-10 text-muted-foreground" />
          </div>
          <h2 className="text-xl font-semibold">Loja não encontrada</h2>
          <p className="text-muted-foreground mt-1">Esta loja pode ter sido removida ou está indisponível.</p>
          <Button className="mt-4" asChild>
            <Link to="/">Ver outras lojas</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (cityBlockMessage) {
    return (
      <div className="container mx-auto px-4 py-8">
        <Button variant="ghost" onClick={() => navigate('/')} className="mb-4">
          <ChevronLeft className="mr-2 h-4 w-4" />
          Voltar
        </Button>
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-6 text-center">
          <AlertCircle className="mx-auto mb-3 h-10 w-10 text-destructive" />
          <h2 className="text-lg font-semibold">Compra bloqueada por cidade</h2>
          <p className="mt-2 text-sm text-muted-foreground">{cityBlockMessage}</p>
          <Button className="mt-4" asChild>
            <Link to="/">Ver lojas da minha cidade</Link>
          </Button>
        </div>
      </div>
    );
  }

  const weeklyHours = businessHoursForWeek(company);

  return (
    <div ref={pageRef} className="ce-store-page min-h-screen bg-background text-foreground">
      <div className="ce-store-cover">{(company.bannerUrl||company.banner_url)?<img src={company.bannerUrl||company.banner_url} alt={`Capa da loja ${company.name}`}/>:<div className="ce-store-cover-fallback"><ShoppingBag size={42}/></div>}</div>
      {/* Header */}
      <div ref={headerRef} className="ce-store-sticky sticky z-30 border-b bg-background/95 backdrop-blur-xl">
        <div className="container mx-auto px-4 py-3 lg:py-4">
          <div className="ce-store-summary flex items-center gap-3 lg:gap-4">
            <Button variant="ghost" size="icon" onClick={() => navigate('/')}>
              <ChevronLeft className="h-5 w-5" />
            </Button>
            {(company.logoUrl||company.logo_url)&&<img className="ce-store-logo" src={company.logoUrl||company.logo_url} alt={`Logo da loja ${company.name}`}/>}
            <div className="flex-1 min-w-0">
              <h1 className="text-xl font-bold truncate">{company.name}</h1>
              <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
                <span className="flex items-center gap-1">
                  <Star className="h-4 w-4 fill-warning text-warning" />
                  {company.rating?.toFixed(1) || '0'} ({company.review_count || 0})
                </span>
                <span className="flex items-center gap-1"><MapPin size={14}/>{company.city||''}{company.state?` - ${company.state}`:''}</span>
                {company.delivery_time && (
                  <span className="flex items-center gap-1">
                    <Clock className="h-4 w-4" />
                    {company.delivery_time}
                  </span>
                )}
                <span className="flex items-center gap-1">
                  <Truck className="h-4 w-4" />
                  {(baseDeliveryFee ?? company.delivery_fee) === 0 ? 'Grátis' : `A partir de ${formatPrice(baseDeliveryFee ?? company.delivery_fee)}`}
                </span>
              </div>
            </div>
            {(company.isCurrentlyOpen ?? company.is_open) ? (
              <Badge className="bg-success">Aberto</Badge>
            ) : (
              <Badge variant="secondary">Fechado</Badge>
            )}
          </div>

          <nav className="ce-store-tabs" aria-label="Seções da loja">
            {STORE_SECTIONS.map(section => (
              <Link key={section.key} to={{ hash: `#${section.id}` }} replace
                aria-current={activeSection === section.key ? 'location' : undefined}
                className={activeSection === section.key ? 'active' : ''}
                onClick={() => {
                  if (window.location.hash === `#${section.id}`) {
                    document.getElementById(section.id)?.scrollIntoView({ block: 'start', behavior: 'instant' });
                  }
                }}>
                {section.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <section id="ce-products" aria-labelledby="ce-products-title" className="ce-store-section">
      <div className="ce-store-tools border-b bg-background">
        <div className="container mx-auto px-4 pt-3">
          <div className="mb-3 flex gap-2"><Button variant="outline" size="sm" onClick={()=>{if(navigator.share){void navigator.share({title:company.name,url:window.location.href}).catch(()=>{})}else{void navigator.clipboard?.writeText(window.location.href);toast.success('Link copiado')}}}><Share2 size={16}/> Compartilhar loja</Button></div>
          <div className="mb-3"><Button variant="outline" onClick={() => navigate(`/messages?company=${encodeURIComponent(id || '')}`)}>💬 Conversar com a loja antes de comprar</Button></div>
          {!isStoreOpen && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{allowAdvanceOrders ? 'Loja fechada agora, mas aceita pedidos antecipados. Após o pagamento, o pedido aguardará a próxima abertura e a confirmação da loja antes do preparo ou da entrega.' : 'Estabelecimento fechado agora. Produtos físicos ficam indisponíveis, mas serviços podem ser agendados nos próximos horários livres.'}</span>
            </div>
          )}

          {/* Search */}
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              aria-label="Buscar produtos nesta loja"
              placeholder="Buscar produtos..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-10 pl-10 bg-muted border-0"
            />
          </div>
        </div>

        {/* Categories */}
        <div className="container mx-auto px-4 pb-3">
          <div className="ce-store-categories flex gap-2 overflow-x-auto pb-2 scrollbar-hide" role="group" aria-label="Categorias de produtos">
            <button
              type="button"
              aria-pressed={selectedCategory === null}
              onClick={() => setSelectedCategory(null)}
              className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                selectedCategory === null
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              Todos
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                aria-pressed={selectedCategory === cat}
                onClick={() => setSelectedCategory(cat === selectedCategory ? null : cat)}
                className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  selectedCategory === cat
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                }`}
              >
                {capitalizeFirstLetter(cat)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Products */}
      <div className="container mx-auto px-4 py-4">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="ce-products-title" className="font-semibold">Produtos</h2>
          <span className="text-sm text-muted-foreground">{filteredProducts.length} produtos</span>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="text-center py-12">
            <div className="flex h-20 w-20 mx-auto items-center justify-center rounded-full bg-muted mb-4">
              <ShoppingBag className="h-10 w-10 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-semibold">Nenhum produto encontrado</h3>
            <p className="text-muted-foreground mt-1">Tente buscar por outros termos</p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filteredProducts.map((product, index) => (
              <motion.div
                key={product.id}
                className="h-full"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.03 }}
              >
                <Card
                  className="ce-product-card h-full overflow-hidden cursor-pointer hover:shadow-xl transition-all"
                  onClick={() => isProductAvailable(product) && openProductDialog(product)}
                >
                  <CardContent className="flex h-full flex-col p-0">
                    <div className="aspect-square w-full overflow-hidden bg-muted flex items-center justify-center text-4xl">
                      {product.image ? (
                        <AdaptiveProductImage src={product.image} alt={product.name} />
                      ) : (
                        '🍽️'
                      )}
                    </div>
                    <div className="flex flex-1 flex-col p-3">
                      <h3 className="line-clamp-2 break-words font-medium leading-snug">{product.name}</h3>
                      {product.description && (
                        <p className="mt-1 text-sm text-muted-foreground line-clamp-2">{product.description}</p>
                      )}
                      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
                        <span className="min-w-0 break-words font-bold text-primary">{formatPrice(product.price)}</span>
                        {isProductAvailable(product) ? (
                          <Button
                            size="sm"
                            className="h-8 bg-primary hover:bg-primary/90"
                            onClick={(e) => {
                              e.stopPropagation();
                              openProductDialog(product);
                            }}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        ) : (
                          <Badge variant="secondary">
                            {!usesFoodProductAvailability(company?.category, product.imageMeta) && !isProductAvailable(product) ? 'Sem estoque' : 'Indisponível'}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      </section>

      <section id="ce-offers" aria-labelledby="ce-offers-title" className="ce-store-section container mx-auto px-4 py-6">
        <h2 id="ce-offers-title" className="ce-extra-title flex items-center gap-2"><BadgePercent size={20} />Promoções da loja</h2>
        <p className="text-sm text-muted-foreground">Esta loja está sem promoções disponíveis no momento.</p>
      </section>

      {id && <StoreExtras key={id} companyId={id} onLoaded={setExtrasReady} />}

      <section id="ce-about" aria-labelledby="ce-about-title" className="ce-store-section ce-store-about container mx-auto px-4 py-6">
        <h2 id="ce-about-title" className="ce-extra-title">Sobre a loja</h2>
        <div className="space-y-4 rounded-xl border bg-card p-4 text-sm">
          <h3 className="font-semibold">{company.name}</h3>
          <p className="whitespace-pre-line break-words text-muted-foreground">{company.description || 'A loja ainda não cadastrou uma apresentação.'}</p>
          <dl className="grid gap-4 sm:grid-cols-2">
            <div><dt className="font-medium">Endereço</dt><dd className="mt-1 text-muted-foreground">{[company.address, company.city, company.state].filter(Boolean).join(' · ') || 'Endereço não informado pela loja.'}</dd></div>
            <div><dt className="font-medium">Contato</dt><dd className="mt-1 text-muted-foreground">{company.phone ? <a className="text-primary underline" href={`tel:${company.phone.replace(/[^+0-9]/g, '')}`}>{company.phone}</a> : 'Use o botão Conversar para falar com a loja.'}</dd></div>
            <div><dt className="font-medium">Funcionamento</dt><dd className="mt-1 text-muted-foreground">
              {weeklyHours ? (
                <ul className="space-y-1">
                  {BUSINESS_DAYS.map(({ day, label }) => {
                    const hours = weeklyHours[day];
                    return <li key={day}>{label} · {hours
                      ? `${hours.open.slice(0, 5)} às ${hours.close.slice(0, 5)}${hours.close.slice(0, 5) <= hours.open.slice(0, 5) ? ' do dia seguinte' : ''}`
                      : 'Fechado'}</li>;
                  })}
                </ul>
              ) : 'Horários não informados pela loja.'}
            </dd></div>
            <div><dt className="font-medium">Pedido mínimo</dt><dd className="mt-1 text-muted-foreground">{company.min_order ? formatPrice(Number(company.min_order)) : 'Sem pedido mínimo informado.'}</dd></div>
          </dl>
        </div>
      </section>

      {/* Produto: mobile-first com corpo rolável e confirmação permanentemente visível. */}
      <Dialog open={!!selectedProduct} onOpenChange={(open) => !open && closeProductDialog()}>
        {/* Modal independente: o DialogContent genérico aplica translate(-50%) e animações
            que deslocavam metade da largura da tela no iOS. O Portal Radix conserva foco/aria. */}
        <DialogPortal>
          <DialogOverlay className="ce-meal-overlay" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="ce-meal-panel flex min-w-0 flex-col gap-0 border bg-background p-0 shadow-2xl"
            onOpenAutoFocus={(event) => { event.preventDefault(); }}
          >
            <DialogPrimitive.Close
              aria-label="Fechar personalização"
              className="ce-meal-close absolute right-3 top-[max(10px,env(safe-area-inset-top))] z-30 flex h-11 w-11 items-center justify-center rounded-full border bg-background shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:right-4 sm:top-4"
            ><X className="h-5 w-5" /></DialogPrimitive.Close>
          {selectedProduct && (
            <>
              <div className="sticky top-0 z-20 min-w-0 shrink-0 border-b bg-background px-4 pb-3 pt-[max(16px,env(safe-area-inset-top))] sm:px-6 sm:pt-6">
                <DialogHeader className="pr-10 text-left">
                  <DialogTitle className="text-lg sm:text-xl">{selectedProduct.name}</DialogTitle>
                  <DialogDescription className="line-clamp-2 text-sm">{selectedProduct.description || genericProductDescription(company?.category, selectedProduct.imageMeta)}</DialogDescription>
                </DialogHeader>
                {selectedProduct.imageMeta?.meal?.enabled && (
                  <p className="mt-3 rounded-lg bg-primary/10 px-3 py-2 text-xs font-medium text-foreground">
                    {selectedProduct.imageMeta.meal.size === 'GG' ? 'Marmita GG' : `Marmita ${selectedProduct.imageMeta.meal.size}`}: escolha exatamente {selectedProduct.imageMeta.meal.required_mixtures} {Number(selectedProduct.imageMeta.meal.required_mixtures) === 1 ? 'mistura' : 'misturas'}.
                  </p>
                )}
              </div>
              <div className="ce-meal-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-4 [-webkit-overflow-scrolling:touch] sm:px-6" style={{touchAction:'pan-y'}}>
                <div className="space-y-5">
                  <div className="mx-auto max-w-[360px] overflow-hidden rounded-xl">
                    <ProductMedia productId={selectedProduct.id} fallback={selectedProduct.image} />
                  </div>
                  {selectedProduct.variations && selectedProduct.variations.length > 0 && (
                    <section className="space-y-2">
                      <h4 className="font-semibold">Tamanho / opção</h4>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {selectedProduct.variations.map(variation => (
                          <button type="button" key={variation.id} disabled={selectedProduct.itemType!=='service'&&!usesFoodProductAvailability(company?.category,selectedProduct.imageMeta)&&variation.stock != null && variation.stock<=0} onClick={() => setSelectedVariation(variation)}
                            className={`flex min-h-12 items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left ${selectedVariation?.id===variation.id?'border-primary bg-primary/10':'border-border'} ${selectedProduct.itemType!=='service'&&!usesFoodProductAvailability(company?.category,selectedProduct.imageMeta)&&variation.stock != null && variation.stock<=0?'cursor-not-allowed opacity-45':''}`}>
                            <span className="text-sm font-medium">{variation.name}</span>
                            <span className="text-right text-xs text-muted-foreground">{selectedProduct.itemType==='service'||usesFoodProductAvailability(company?.category,selectedProduct.imageMeta)?'Disponível':variation.stock != null ? (variation.stock>0?`${variation.stock} disponíveis`:'Esgotado') : 'Estoque geral'}<span className="block">{variation.priceAdjustment > 0 ? `+${formatPrice(variation.priceAdjustment)}` : 'Incluso'}</span></span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {addonGroups.length > 0 && (
                    <section aria-label="Personalize seu pedido" className="space-y-3">
                      <h4 className="text-base font-bold">Personalize seu pedido</h4>
                      {addonGroups.map(group => {
                        const count=chosenInGroup(group);
                        const expanded=expandedAddonGroups.includes(group.key);
                        const valid=count>=group.minimum && count<=group.maximum;
                        return (
                          <div key={group.key} id={`addon-group-${group.key}`} className="scroll-mt-4 overflow-hidden rounded-xl border bg-card">
                            <button type="button" aria-expanded={expanded} aria-controls={`addon-options-${group.key}`}
                              onClick={()=>toggleGroup(group.key)} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left">
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-semibold">{group.name}</span>
                                <span className="mt-1 block text-xs text-muted-foreground">
                                  {group.minimum===group.maximum ? `Escolha ${group.minimum}` : group.minimum>0 ? `Escolha de ${group.minimum} até ${group.maximum}` : `Até ${group.maximum} opções`}
                                  {group.minimum>0?' · Obrigatório':' · Opcional'}
                                </span>
                              </span>
                              <span className="flex shrink-0 items-center gap-2">
                                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${valid && count>0?'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300':'bg-muted text-muted-foreground'}`}>
                                  {count}/{group.maximum}
                                </span>
                                <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${expanded?'rotate-180':''}`} />
                              </span>
                            </button>
                            {expanded && (
                              <div id={`addon-options-${group.key}`} role="group" aria-label={group.name} className="space-y-2 border-t px-3 py-3 sm:px-4">
                                {group.isMixture && group.maximum>1 && <p className="text-xs text-muted-foreground">Use + para repetir a mesma proteína (ex.: 2× frango), ou escolha duas diferentes.</p>}
                                {group.items.map(addon=>{
                                  const portions=selectedAddons.filter(a=>a.id===addon.id).length;
                                  const checked=portions>0;
                                  const single=group.maximum===1;
                                  const stepper=group.isMixture && group.maximum>1;
                                  return (
                                    <div key={addon.id} className={`flex min-h-12 min-w-0 w-full items-center gap-2 rounded-lg border p-2.5 transition-colors ${checked?'border-primary bg-primary/10':'border-border'}`}>
                                      <button type="button" onClick={()=>toggleAddon(addon,group)}
                                        aria-label={`${addon.name}${checked?', selecionado':''}`}
                                        className="flex min-w-0 flex-1 items-center gap-3 text-left">
                                        <span className={`flex h-5 w-5 shrink-0 items-center justify-center border-2 ${single?'rounded-full':'rounded-md'} ${checked?'border-primary bg-primary':'border-muted-foreground/60'}`}>
                                          {checked && (single ? <span className="h-2 w-2 rounded-full bg-primary-foreground"/> : <Check className="h-3.5 w-3.5 text-primary-foreground"/>)}
                                        </span>
                                        <span className="min-w-0 flex-1 break-words text-sm font-medium">{addon.name}</span>
                                      </button>
                                      <span className="shrink-0 text-xs text-muted-foreground">{addon.price>0?`+${formatPrice(addon.price)}`:'Incluso'}</span>
                                      {stepper && (
                                        <div className="flex shrink-0 items-center gap-1" aria-label={`Porções de ${addon.name}`}>
                                          <button type="button" onClick={()=>setAddonServings(addon,group,-1)} disabled={!portions}
                                            aria-label={`Remover uma porção de ${addon.name}`}
                                            className="flex h-10 w-10 items-center justify-center rounded-lg border bg-background disabled:opacity-35"><Minus size={17}/></button>
                                          <span className="w-6 text-center text-sm font-bold tabular-nums" aria-live="polite">{portions}</span>
                                          <button type="button" onClick={()=>setAddonServings(addon,group,1)} disabled={count>=group.maximum}
                                            aria-label={`Adicionar uma porção de ${addon.name}`}
                                            className="flex h-10 w-10 items-center justify-center rounded-lg border bg-background disabled:opacity-35"><Plus size={17}/></button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </section>
                  )}
                  <section className="space-y-2">
                    <label htmlFor="meal-notes" className="text-sm font-semibold">{genericObservationLabel(company?.category, selectedProduct.imageMeta)}</label>
                    <textarea id="meal-notes" value={productNotes} onChange={e=>setProductNotes(e.target.value.slice(0,500))}
                      placeholder={genericObservationPlaceholder(company?.category, selectedProduct.imageMeta)} className="min-h-24 w-full resize-y rounded-xl border border-input bg-background p-3 text-sm"/>
                    <p className="text-right text-xs text-muted-foreground">{productNotes.length}/500</p>
                  </section>
                  <div className="flex min-w-0 items-center justify-between gap-3 pb-3">
                    <span className="text-sm font-semibold">Quantidade</span>
                    <div className="flex items-center gap-3">
                      <Button type="button" variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label="Diminuir quantidade" onClick={()=>setQuantity(Math.max(1,quantity-1))}><Minus className="h-4 w-4"/></Button>
                      <span className="w-6 text-center font-semibold" aria-live="polite">{quantity}</span>
                      <Button type="button" variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label="Aumentar quantidade" onClick={()=>setQuantity(Math.min(99,quantity+1))}><Plus className="h-4 w-4"/></Button>
                    </div>
                  </div>
                </div>
              </div>
              <div className="ce-meal-footer z-20 min-w-0 shrink-0 border-t bg-background px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] sm:px-6 sm:pb-5">
                {missingGroup && <p className="mb-2 text-xs font-medium text-destructive">Falta completar: {missingGroup.name} ({chosenInGroup(missingGroup)}/{missingGroup.minimum})</p>}
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <span className="min-w-0 text-left"><span className="block text-xs text-muted-foreground">Total do pedido</span><strong className="text-lg">{formatPrice(calculateTotalPrice())}</strong></span>
                  <Button type="button" onClick={handleAddToCart} disabled={!isProductAvailable(selectedProduct)||!!missingGroup||(!!selectedProduct.variations?.length&&!selectedVariation)||(selectedProduct.itemType!=='service'&&!usesFoodProductAvailability(company?.category,selectedProduct.imageMeta)&&selectedVariation?.stock!=null&&selectedVariation.stock<quantity)}
                    className="h-12 min-w-0 flex-1 rounded-xl px-4 text-sm font-semibold sm:flex-none sm:min-w-[250px]">
                    <ShoppingCart className="mr-2 h-4 w-4 shrink-0" />
                    {missingGroup?'Complete as escolhas':'Adicionar ao carrinho'}
                  </Button>
                </div>
              </div>
            </>
          )}
                  </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>

    </div>
  );
}
