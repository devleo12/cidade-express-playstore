import { PromotionPanel } from '@/components/PromotionPanel';
import { AdaptiveProductImage } from '@/components/catalog/AdaptiveProductImage';
"use client";

import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Plus, Search, Edit2, Trash2, Package, 
  ChevronRight, Image, X, Check, Loader2, Minus, AlertTriangle, Sparkles
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { usesManualFoodAvailability } from '@/lib/food-availability';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { 
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter 
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { SmartImageUpload } from '@/components/images/SmartImageUpload';
import { imageFileToDataUrl, processImage, IMAGE_SPECS, type ImageSelection } from '@/lib/image-system';
import { edgeFunctionErrorMessage } from '@/lib/edge-function-error';
import { uploadManagedImage } from '@/services/managedImageService';
import { ProductMediaGalleryEditor, CatalogSizePresets, CATALOG_CATEGORIES, type CatalogMedia } from '@/components/catalog/ProductMediaGalleryEditor';

interface Product {
  id: string;
  name: string;
  description: string;
  short_description?: string;
  price: number;
  image: string;
  is_available: boolean;
  category: string;
  stock: number;
  low_stock_threshold?: number;
  company_id: string;
  created_at: string;
  item_type: 'product' | 'service';
  unit_label?: string;
  service_duration_minutes?: number;
  variations?: Array<{ id?: string; name: string; price_adjustment: number; is_available?: boolean; stock?: number | null }>;
  addons?: Array<{ id?: string; name: string; price: number; is_available?: boolean }>;
}

interface Company {
  id: string;
  name: string;
  category?: string | null;
}

// Presets de apresentação; os dados existentes continuam compatíveis com o catálogo.
const NICHE_PRESETS = [
  { id: 'food', match: /restaurante|marmita|lanche|pizz|hamb|comida|refei|padaria|aça[ií]|delivery/i, label: 'Alimentação', variation: 'Tamanho da porção / refeição', hint: 'Ex.: Marmita P, M ou G. Selecione uma opção obrigatória.', addons: 'Adicionais e acompanhamentos', addonHint: 'Ex.: queijo extra, bebida ou acompanhamento. O cliente pode escolher se deseja acrescentar.', sizes: ['Pequena', 'Média', 'Grande'] },
  { id: 'lingerie', match: /lingerie|roupa íntima|moda íntima|sutiã/i, label: 'Moda íntima', variation: 'Tamanho / bojo / faixa', hint: 'Ex.: 42B, 44C, P ou M. Cada opção pode ter estoque e preço próprios.', addons: 'Complementos opcionais', addonHint: 'Ex.: embalagem para presente.', sizes: ['40B', '42B', '44B', '42C', '44C'] },
  { id: 'shoes', match: /calçado|sapato|tênis|tenis|sapataria/i, label: 'Calçados', variation: 'Numeração / cor', hint: 'Ex.: 33, 34, 35. Informe o estoque por numeração.', addons: 'Itens complementares', addonHint: 'Ex.: palmilha ou kit de limpeza.', sizes: Array.from({length: 14}, (_, i) => String(i + 33)) },
  { id: 'fashion', match: /roupa|moda|vestuário|confec|boutique/i, label: 'Vestuário', variation: 'Tamanho / cor', hint: 'Ex.: P, M, G, GG ou numeração de calça.', addons: 'Personalizações opcionais', addonHint: 'Ex.: embalagem ou ajuste.', sizes: ['PP', 'P', 'M', 'G', 'GG', '36', '38', '40', '42', '44'] },
  { id: 'pharmacy', match: /farmácia|farmacia|drogaria/i, label: 'Farmácia', variation: 'Apresentação / quantidade', hint: 'Ex.: 10 unidades ou 20 unidades. Não misture apresentações distintas sem identificar.', addons: 'Itens opcionais', addonHint: 'Use somente complementos que não sejam medicamentos.', sizes: [] },
  { id: 'market', match: /mercado|supermercado|mercearia|hortifruti/i, label: 'Mercado', variation: 'Peso / volume / embalagem', hint: 'Ex.: 500 g, 1 kg, 1 L ou pacote com 6.', addons: 'Itens complementares', addonHint: 'Ex.: sacola reutilizável.', sizes: ['500 g', '1 kg', '1 L', '2 L'] },
  { id: 'general', match: /.*/, label: 'Produtos em geral', variation: 'Opções do produto', hint: 'Ex.: tamanho, cor, modelo ou embalagem. O cliente seleciona uma opção.', addons: 'Complementos opcionais', addonHint: 'Ex.: embalagem, acessório ou serviço adicional.', sizes: [] },
] as const;

export default function BusinessProducts() {
  const { user } = useAuth();
  const [nicheOverride, setNicheOverride] = useState('auto');
  const [products, setProducts] = useState<Product[]>([]);
  const [company, setCompany] = useState<Company | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isGeneratingContent, setIsGeneratingContent] = useState(false);
  const [gallery,setGallery]=useState<CatalogMedia[]>([]);
  const [galleryLoading,setGalleryLoading]=useState(false);
  const [customCategory,setCustomCategory]=useState(false);
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'empty'>('all');
  const [stockAdjustment, setStockAdjustment] = useState<{ product: Product; delta: number; reason: string } | null>(null);
  const [isAdjustingStock, setIsAdjustingStock] = useState(false);

  const [formData, setFormData] = useState({
    name: '',
    shortDescription: '',
    description: '',
    price: '',
    category: '',
    stock: 0,
    itemType: 'product' as 'product' | 'service',
    unitLabel: 'unidade',
    serviceDurationMinutes: '',
    variations: [] as Array<{ id?: string; name: string; priceAdjustment: string; stock: string }>,
    addons: [] as Array<{ name: string; price: string }>,
    image: null as ImageSelection | null,
    imagePreview: ''
  });

  const generalNiche = NICHE_PRESETS[NICHE_PRESETS.length - 1];
  const automaticNiche = NICHE_PRESETS.find(preset => preset.id !== 'general' && preset.match.test(formData.category))
    ?? NICHE_PRESETS.find(preset => preset.match.test(company?.category || ''))
    ?? generalNiche;
  const niche = NICHE_PRESETS.find(preset => preset.id === nicheOverride) ?? automaticNiche;
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const basePrice = Number(formData.price);
  const previewVariations = formData.variations.filter(option => option.name.trim());
  const previewAddons = formData.addons.filter(option => option.name.trim());

  const loadData = async () => {
    if (!user) return;
    
    try {
      // Get company
      const { data: companyData } = await supabase
        .from('companies')
        .select('id, name, category')
        .eq('owner_id', user.id)
        .maybeSingle();
      
      setCompany(companyData);

      if (!companyData) {
        setIsLoading(false);
        return;
      }

      // Get products
      const { data: productsData } = await supabase
        .from('products')
        .select('*, variations:product_variations(*), addons:product_addons(*)')
        .eq('company_id', companyData.id)
        .order('created_at', { ascending: false });

      setProducts(productsData || []);
    } catch (error) {
      console.error('Erro ao carregar dados:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [user]);

  const manualFoodAvailability = usesManualFoodAvailability(company?.category);
  const inventoryProducts = manualFoodAvailability ? [] : products.filter(p => p.item_type !== 'service');
  const availableStock = (product: Product) => {
    const tracked = (product.variations || []).filter(v => v.is_available !== false && v.stock != null);
    return tracked.length ? tracked.reduce((total,v)=>total+Number(v.stock||0),0) : Number(product.stock||0);
  };
  const usesVariationInventory = (product: Product) => (product.variations||[]).some(v=>v.stock!=null && v.is_available!==false);
  const lowStockCount = inventoryProducts.filter(p => availableStock(p) > 0 && availableStock(p) <= (p.low_stock_threshold ?? 5)).length;
  const emptyStockCount = inventoryProducts.filter(p => availableStock(p) <= 0).length;
  const filteredProducts = products.filter(p => {
    const matchesSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase()) || p.category?.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStock = manualFoodAvailability || stockFilter === 'all' || p.item_type === 'service' || (stockFilter === 'empty' ? availableStock(p) <= 0 : availableStock(p) > 0 && availableStock(p) <= (p.low_stock_threshold ?? 5));
    return matchesSearch && matchesStock;
  });

  const handleStockAdjustment = async () => {
    if (!stockAdjustment || stockAdjustment.delta === 0) return;
    if (usesVariationInventory(stockAdjustment.product)) {
      toast.error('Este produto possui estoque por tamanho. Edite o estoque de cada variação.');return;
    }
    setIsAdjustingStock(true);
    try {
      const { error } = await (supabase as any).rpc('ce_adjust_product_stock', {
        p_product_id: stockAdjustment.product.id,
        p_delta: stockAdjustment.delta,
        p_reason: stockAdjustment.reason.trim() || 'Ajuste manual pela loja',
      });
      if (error) throw error;
      toast.success(`Estoque de ${stockAdjustment.product.name} atualizado.`);
      setStockAdjustment(null); await loadData();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível ajustar o estoque.');
    } finally { setIsAdjustingStock(false); }
  };

  const handleOpenDialog = (product?: Product) => {
    setCustomCategory(false);
    setNicheOverride('auto');
    if (product) {
      setEditingProduct(product);
      setGalleryLoading(true);
      setGallery(product.image ? [{url:product.image,type:'image'}] : []);
      void supabase.from('ce_product_media').select('url,media_type,sort_order').eq('product_id',product.id).order('sort_order').then(({data})=>{
        if(data?.length) setGallery(data.map(m=>({url:m.url,type:m.media_type==='video'?'video':'image'} as CatalogMedia)));
        setGalleryLoading(false);
      });
      setFormData({
        name: product.name,
        shortDescription: product.short_description || '',
        description: product.description || '',
        price: product.price.toString(),
        category: product.category || '',
        stock: product.stock ?? 0,
        itemType: product.item_type || 'product',
        unitLabel: product.unit_label || (product.item_type === 'service' ? 'serviço' : 'unidade'),
        serviceDurationMinutes: product.service_duration_minutes?.toString() || '',
        variations: (product.variations || []).filter(v => v.is_available !== false).map(v => ({ id: v.id, name: v.name, priceAdjustment: String(v.price_adjustment), stock: v.stock == null ? '' : String(v.stock) })),
        addons: (product.addons || []).map(a => ({ name: a.name, price: String(a.price) })),
        image: null,
        imagePreview: product.image || ''
      });
    } else {
      setEditingProduct(null);
      setGalleryLoading(false);
      setGallery([]);
      setFormData({
        name: '',
        shortDescription: '',
        description: '',
        price: '',
        category: '',
        stock: 0,
        itemType: 'product',
        unitLabel: 'unidade',
        serviceDurationMinutes: '',
        variations: [],
        addons: [],
        image: null,
        imagePreview: ''
      });
    }
    setIsDialogOpen(true);
  };

  const handleGenerateContent = async () => {
    if (!formData.image && !formData.imagePreview && !gallery.some(m=>m.type==='image')) {
      toast.error('Selecione uma imagem para análise da IA.');
      return;
    }
    setIsGeneratingContent(true);
    try {
      // Use a versão otimizada e com MIME confirmado, não a foto original (que pode exceder 8 MB em base64).
      const analysisImage = formData.image
        ? await imageFileToDataUrl((await processImage(formData.image, IMAGE_SPECS.product)).file)
        : (gallery.find(m=>m.type==='image')?.url || formData.imagePreview);
      const { data, error } = await supabase.functions.invoke('generate-product-content', {
        body: { image: analysisImage, itemTypeHint: formData.itemType },
      });
      if (error) throw new Error(await edgeFunctionErrorMessage(error, 'Não foi possível conectar à IA.'));
      if (!data?.success || !data?.content) throw new Error(data?.error || 'A IA não retornou os dados do produto.');
      const content = data.content;
      setFormData(prev => ({
        ...prev,
        name: content.name || prev.name,
        shortDescription: content.shortDescription || prev.shortDescription,
        description: content.description || prev.description,
        category: content.category || prev.category,
        itemType: content.itemType === 'service' ? 'service' : 'product',
        unitLabel: content.unitLabel || prev.unitLabel,
        price: Number(content.price) > 0 ? Number(content.price).toFixed(2) : prev.price,
        stock: content.itemType === 'service' ? 999999 : (manualFoodAvailability ? prev.stock : Math.max(0, Number(content.stock) || prev.stock)),
        serviceDurationMinutes: Number(content.serviceDurationMinutes) > 0
          ? String(Math.trunc(content.serviceDurationMinutes)) : '',
        variations: Array.isArray(content.variations) ? content.variations.map((v: any)=>({name:String(v.name||''),priceAdjustment:String(v.priceAdjustment||'0'),stock:'0'})) : [],
        addons: Array.isArray(content.addons) ? content.addons : [],
      }));
      const notes = Array.isArray(content.reviewNotes) && content.reviewNotes.length
        ? ` Revise: ${content.reviewNotes.join(' • ')}` : '';
      toast.success(`Conteúdo sugerido e campos preenchidos.${notes}`, { duration: 8000 });
    } catch (error) {
      console.error('[generate-product-content]', error);
      toast.error(error instanceof Error ? error.message : 'Não foi possível analisar a imagem.', { duration: 8500 });
    } finally {
      setIsGeneratingContent(false);
    }
  };

  const handleSave = async () => {
    if (!company || !formData.name || !formData.price) {
      toast.error('Preencha os campos obrigatórios');
      return;
    }

    if(formData.variations.some(v=>v.name.trim()&&!v.id&&!String(v.stock).trim())){toast.error('Informe a quantidade de cada nova variação.');return;}
    setIsSaving(true);
    try {
      let imageUrl = gallery.find(m=>m.type==='image')?.url || formData.imagePreview;

      // Upload image if new one selected
      let imageUpload = null;
      if (formData.image) {
        try {
          imageUpload = await uploadManagedImage(formData.image, 'product', { companyId: company.id, productId: editingProduct?.id });
        } catch (uploadError) {
          throw new Error(`Imagem do produto não enviada: ${uploadError instanceof Error ? uploadError.message : 'falha desconhecida'}`);
        }
      }
      if (imageUpload) imageUrl = imageUpload.publicUrl;

      let savedProductId = editingProduct?.id;
      const productPayload = {
        name: formData.name,
        short_description: formData.shortDescription,
        description: formData.description,
        price: parseFloat(formData.price),
        category: formData.category,
        stock: formData.itemType === 'service' ? 999999 : (manualFoodAvailability ? (editingProduct?.stock ?? 0) : formData.variations.length ? formData.variations.reduce((sum,v)=>sum+Number(v.stock||0),0) : formData.stock),
        image: imageUrl,
        ...(imageUpload ? { image_meta: imageUpload.metadata } : {}),
        item_type: formData.itemType,
        unit_label: formData.unitLabel || null,
        service_duration_minutes: formData.itemType === 'service' && formData.serviceDurationMinutes
          ? parseInt(formData.serviceDurationMinutes)
          : null,
      };

      if (editingProduct) {
        // Update
        const { error } = await supabase
          .from('products')
          .update(productPayload)
          .eq('id', editingProduct.id);

        if (error) throw error;
        toast.success('Produto atualizado!');
      } else {
        // Create
        const { data: createdProduct, error } = await supabase
          .from('products')
          .insert({
            ...productPayload,
            company_id: company.id,
            is_available: true
          })
          .select('id')
          .single();

        if (error) throw error;
        savedProductId = createdProduct.id;
        toast.success('Produto criado!');
      }

      if (!savedProductId) throw new Error('Item não foi salvo');

      const { error: deleteAddonsError } = await supabase.from('product_addons').delete().eq('product_id', savedProductId);
      if (deleteAddonsError) throw deleteAddonsError;

      const variations = formData.variations
        .filter(option => option.name.trim())
        .map(option => ({
          ...(option.id ? { id: option.id } : {}),
          name: option.name.trim(),
          priceAdjustment: String(Number(option.priceAdjustment || 0)),
          ...(String(option.stock??'').trim() !== '' ? {stock: String(option.stock).trim()} : {}),
        }));
      const addons = formData.addons
        .filter(option => option.name.trim())
        .map((option, position) => ({
          product_id: savedProductId,
          name: option.name.trim(),
          price: Number(option.price || 0),
          position,
          is_available: true,
        }));
      if (addons.length) {
        const { error } = await supabase.from('product_addons').insert(addons);
        if (error) throw error;
      }

      const {error:galleryError}=await (supabase as any).rpc('ce_catalog_options_save',{
        p_product_id:savedProductId,p_media:gallery,p_variations:variations,p_session_id:null,
      });
      if(galleryError)throw new Error('Produto gravado, porém a galeria não foi atualizada: '+galleryError.message);
      setIsDialogOpen(false);
      loadData();
    } catch (error) {
      console.error('Erro ao salvar:', error);
      toast.error(error instanceof Error ? error.message : 'Não foi possível salvar o produto. Tente novamente.', { duration: 8000 });
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleAvailability = async (product: Product) => {
    // Se o produto está inativo e não tem estoque, não permite ativar
    if (!manualFoodAvailability && !product.is_available && product.item_type !== 'service' && availableStock(product) === 0) {
      toast.error('Adicione estoque para ativar o produto');
      return;
    }

    try {
      const { data: changed, error } = await supabase
        .from('products')
        .update({ is_available: !product.is_available })
        .eq('id', product.id)
        .eq('company_id', company!.id)
        .select('id')
        .maybeSingle();

      if (error) throw error;
      if (!changed) throw new Error('Produto não alterado. Verifique a permissão da loja.');
      loadData();
      toast.success(product.is_available ? 'Produto indisponível' : 'Produto disponível');
    } catch (error) {
      console.error('Erro:', error);
      toast.error(error instanceof Error ? error.message : 'Erro ao atualizar');
    }
  };

  const handleDelete = async (product: Product) => {
    if (!confirm('Tem certeza que deseja excluir este produto?')) return;

    try {
      const { data: removed, error } = await supabase
        .from('products')
        .delete()
        .eq('id', product.id)
        .eq('company_id', company!.id)
        .select('id')
        .maybeSingle();

      if (error) throw error;
      if (!removed) throw new Error('Produto não excluído. Verifique a permissão da loja.');
      loadData();
      toast.success('Produto excluído');
    } catch (error) {
      console.error('Erro:', error);
      toast.error(error instanceof Error ? `${error.message}. Produtos presentes em pedidos devem ser desativados.` : 'Erro ao excluir');
    }
  };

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
        <Card className="mx-auto max-w-md">
          <CardContent className="pt-6 text-center">
            <div className="flex h-20 w-20 mx-auto items-center justify-center rounded-full bg-muted mb-4">
              <Package className="h-10 w-10 text-muted-foreground" />
            </div>
            <h2 className="text-xl font-semibold">Configure sua empresa</h2>
            <p className="text-muted-foreground mt-2">
              Você precisa cadastrar sua empresa primeiro.
            </p>
            <Button className="mt-4 bg-primary hover:bg-primary/90" asChild>
              <Link to="/business/settings">Cadastrar Empresa</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container py-4 pb-24 lg:pb-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Produtos e Serviços</h1>
          <p className="text-sm text-muted-foreground">
            Configure produtos, tamanhos, complementos e serviços profissionais
          </p>
        </div>
        <Button 
          className="bg-primary hover:bg-primary/90"
          onClick={() => handleOpenDialog()}
        >
          <Plus className="h-4 w-4 mr-2" />
          Novo item
        </Button>
      </div>

      {manualFoodAvailability ? (
        <Card><CardContent className="p-4"><p className="font-semibold">Cardápio com disponibilidade manual</p><p className="text-sm text-muted-foreground">Marmitas, refeições, bebidas e complementos ficam disponíveis enquanto a loja não os pausar. Quantidade zero no estoque não bloqueia pedidos nem gera baixa automática. Em caso de falta, negocie pelo chat do pedido; só substitua após a confirmação do cliente.</p></CardContent></Card>
      ) : (
      <div className="grid grid-cols-3 gap-2">
        <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">Itens físicos</p><p className="text-xl font-bold">{inventoryProducts.length}</p></CardContent></Card>
        <Card className={lowStockCount ? 'border-amber-300' : ''}><CardContent className="p-3"><p className="text-xs text-muted-foreground">Estoque baixo</p><p className="text-xl font-bold text-amber-600">{lowStockCount}</p></CardContent></Card>
        <Card className={emptyStockCount ? 'border-red-300' : ''}><CardContent className="p-3"><p className="text-xs text-muted-foreground">Sem estoque</p><p className="text-xl font-bold text-red-600">{emptyStockCount}</p></CardContent></Card>
      </div>
      )}

      <PromotionPanel companyId={company.id} products={products} />
      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="Buscar produtos..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-10"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={stockFilter === 'all' ? 'default' : 'outline'} onClick={() => setStockFilter('all')}>Todos</Button>
        {!manualFoodAvailability && <><Button size="sm" variant={stockFilter === 'low' ? 'default' : 'outline'} onClick={() => setStockFilter('low')}><AlertTriangle className="mr-1 h-3.5 w-3.5" />Estoque baixo</Button>
        <Button size="sm" variant={stockFilter === 'empty' ? 'default' : 'outline'} onClick={() => setStockFilter('empty')}>Sem estoque</Button></>}
      </div>

      {/* Products Grid */}
      {filteredProducts.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Package className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium">Nenhum produto encontrado</h3>
            <p className="text-muted-foreground">
              {searchQuery ? 'Tente buscar por outro termo' : 'Adicione seu primeiro produto'}
            </p>
            {!searchQuery && (
              <Button 
                className="mt-4 bg-primary hover:bg-primary/90"
                onClick={() => handleOpenDialog()}
              >
                <Plus className="h-4 w-4 mr-2" />
                Adicionar Produto
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredProducts.map((product) => (
            <Card key={product.id} className="overflow-hidden">
              <div className="aspect-video relative bg-muted">
                <AdaptiveProductImage src={product.image} alt={product.name} fallback={<Image className="h-12 w-12 text-muted-foreground" />} />
                <Badge
                  className={`absolute top-2 right-2 ${
                    !product.is_available
                      ? 'bg-red-500'
                      : !manualFoodAvailability && product.item_type !== 'service' && availableStock(product) === 0
                        ? 'bg-yellow-500'
                        : 'bg-green-500'
                  }`}
                >
                  {!product.is_available ? 'Inativo' : !manualFoodAvailability && product.item_type !== 'service' && availableStock(product) === 0 ? 'Sem estoque' : product.item_type === 'service' ? 'Serviço' : 'Ativo'}
                </Badge>
              </div>
              <CardContent className="p-4">
                <h3 className="font-semibold truncate">{product.name}</h3>
                {(product.short_description || product.description) && (
                  <p className="text-sm text-muted-foreground line-clamp-2 mt-1">
                    {product.short_description || product.description}
                  </p>
                )}
                <div className="flex items-center justify-between mt-2">
                  <p className="font-bold text-primary">
                    R$ {product.price.toFixed(2).replace('.', ',')}
                  </p>
                  {product.item_type === 'service' ? (
                    <span className="text-sm text-muted-foreground">{product.unit_label || 'serviço'}</span>
                  ) : manualFoodAvailability ? (
                    <span className="text-sm text-muted-foreground">{product.is_available ? 'Disponível para pedidos' : 'Pausado'}</span>
                  ) : (
                    <button type="button" className={`rounded-full px-2 py-1 text-sm font-medium ${availableStock(product) <= 0 ? 'bg-red-50 text-red-600' : availableStock(product) <= (product.low_stock_threshold ?? 5) ? 'bg-amber-50 text-amber-700' : 'bg-green-50 text-green-700'}`} onClick={() => {if(usesVariationInventory(product)){handleOpenDialog(product);return;}setStockAdjustment({ product, delta: 1, reason: '' });}}>{usesVariationInventory(product)?'Estoque por tamanho: ':'Estoque: '}{availableStock(product)}</button>
                  )}
                </div>
                <div className="flex gap-2 mt-3">
                  {!manualFoodAvailability && product.item_type !== 'service' && <>
                    <Button variant="outline" size="sm" title="Registrar saída" onClick={() => setStockAdjustment({ product, delta: -1, reason: '' })}><Minus className="h-4 w-4" /></Button>
                    <Button variant="outline" size="sm" title="Registrar entrada" onClick={() => setStockAdjustment({ product, delta: 1, reason: '' })}><Plus className="h-4 w-4" /></Button>
                  </>}
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={() => handleOpenDialog(product)}
                  >
                    <Edit2 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className={product.is_available ? 'text-red-500 hover:text-red-600' : 'text-green-500 hover:text-green-600'}
                    onClick={() => handleToggleAvailability(product)}
                    title={product.is_available ? 'Desativar produto' : 'Ativar produto'}
                  >
                    {product.is_available ? 'Desativar' : <><Check className="h-4 w-4 mr-1" />Ativar</>}
                  </Button>
                  <Button variant="outline" size="sm" className="text-destructive" title="Excluir produto" onClick={() => handleDelete(product)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={Boolean(stockAdjustment)} onOpenChange={open => { if (!open) setStockAdjustment(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Ajustar estoque</DialogTitle></DialogHeader>
          {stockAdjustment && <div className="space-y-4">
            <div><p className="font-semibold">{stockAdjustment.product.name}</p><p className="text-sm text-muted-foreground">Saldo atual: {stockAdjustment.product.stock}. Novo saldo: {stockAdjustment.product.stock + stockAdjustment.delta}</p></div>
            <div><Label>Quantidade da movimentação</Label><div className="mt-2 flex items-center gap-2"><Button variant="outline" size="icon" onClick={() => setStockAdjustment(value => value ? ({ ...value, delta: value.delta - 1 }) : value)}><Minus className="h-4 w-4" /></Button><Input type="number" value={stockAdjustment.delta} onChange={event => setStockAdjustment(value => value ? ({ ...value, delta: Number(event.target.value) }) : value)} className="text-center" /><Button variant="outline" size="icon" onClick={() => setStockAdjustment(value => value ? ({ ...value, delta: value.delta + 1 }) : value)}><Plus className="h-4 w-4" /></Button></div><p className="mt-1 text-xs text-muted-foreground">Use número positivo para entrada e negativo para saída.</p></div>
            <div><Label>Motivo</Label><Textarea value={stockAdjustment.reason} onChange={event => setStockAdjustment(value => value ? ({ ...value, reason: event.target.value }) : value)} placeholder="Ex.: recebimento de fornecedor, perda ou contagem física" /></div>
            <DialogFooter><Button variant="outline" onClick={() => setStockAdjustment(null)}>Cancelar</Button><Button onClick={handleStockAdjustment} disabled={isAdjustingStock || stockAdjustment.delta === 0 || stockAdjustment.product.stock + stockAdjustment.delta < 0}>{isAdjustingStock && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Registrar</Button></DialogFooter>
          </div>}
        </DialogContent>
      </Dialog>

      {/* Product Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-h-[92dvh] w-[calc(100vw-1rem)] max-w-3xl overflow-x-hidden overflow-y-auto p-3 sm:p-6">
          <DialogHeader>
            <DialogTitle>
              {editingProduct ? 'Editar item' : 'Novo produto ou serviço'}
            </DialogTitle>
          </DialogHeader>
          
          <div className="space-y-4">
            <div>
              <Label>Nome *</Label>
              <Input
                value={formData.name}
                onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                placeholder="Nome do produto"
              />
            </div>
            
            <div>
              <Label>Descrição curta</Label>
              <Input
                value={formData.shortDescription}
                maxLength={140}
                onChange={(e) => setFormData(prev => ({ ...prev, shortDescription: e.target.value }))}
                placeholder="Resumo atraente para os cards"
              />
              <p className="mt-1 text-right text-xs text-muted-foreground">{formData.shortDescription.length}/140</p>
            </div>

            <div>
              <Label>Descrição completa</Label>
              <Textarea
                value={formData.description}
                onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                placeholder="Detalhes, diferenciais e informações importantes"
                rows={5}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Tipo de item *</Label>
                <select
                  value={formData.itemType}
                  onChange={(e) => setFormData(prev => ({
                    ...prev,
                    itemType: e.target.value as 'product' | 'service',
                    unitLabel: e.target.value === 'service' ? 'serviço' : 'unidade',
                  }))}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="product">Produto / alimento</option>
                  <option value="service">Serviço profissional</option>
                </select>
              </div>
              <div>
                <Label>Cobrado por</Label>
                <Input
                  value={formData.unitLabel}
                  onChange={(e) => setFormData(prev => ({ ...prev, unitLabel: e.target.value }))}
                  placeholder="unidade, hora, diária, consulta..."
                />
              </div>
            </div>

            {formData.itemType === 'service' && (
              <div>
                <Label>Duração estimada em minutos</Label>
                <Input
                  type="number"
                  min="1"
                  value={formData.serviceDurationMinutes}
                  onChange={(e) => setFormData(prev => ({ ...prev, serviceDurationMinutes: e.target.value }))}
                  placeholder="Ex.: 60"
                />
              </div>
            )}
            
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <Label>Preço *</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={formData.price}
                  onChange={(e) => setFormData(prev => ({ ...prev, price: e.target.value }))}
                  placeholder="0,00"
                />
              </div>
              {formData.itemType === 'product' && !manualFoodAvailability && formData.variations.length===0 && <div>
                <Label>Estoque geral (somente quando não há tamanhos)</Label>
                <Input
                  type="number"
                  min="0"
                  value={formData.stock}
                  onChange={(e) => setFormData(prev => ({ ...prev, stock: parseInt(e.target.value) || 0 }))}
                  placeholder="0"
                />
              </div>}
              <div>
                <Label>Categoria</Label>
                <select className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                  value={customCategory|| (!!formData.category&&!CATALOG_CATEGORIES.includes(formData.category))?'__other__':formData.category}
                  onChange={e=>{const custom=e.target.value==='__other__';setCustomCategory(custom);setFormData(prev=>({...prev,category:custom?'':e.target.value}));}}>
                  <option value="">Selecionar categoria</option>
                  {CATALOG_CATEGORIES.map(category=><option key={category} value={category}>{category}</option>)}
                  <option value="__other__">Outra categoria...</option>
                </select>
                {(customCategory || !!formData.category&&!CATALOG_CATEGORIES.includes(formData.category))&&<Input className="mt-2" value={formData.category} onChange={e=>setFormData(prev=>({...prev,category:e.target.value}))} placeholder="Digite a categoria"/>}
              </div>
            </div>

            <div className="rounded-lg border p-3 space-y-3">
              <details className="rounded-md border p-3 text-sm">
                <summary className="cursor-pointer font-medium">Prévia para o consumidor</summary>
                <div className="mt-3 space-y-2">
                  <p className="font-medium">{formData.name.trim() || 'Nome do produto'}</p>
                  {formData.price && Number.isFinite(basePrice) && <p>{currency.format(basePrice)}</p>}
                  {previewVariations.length > 0 && (
                    <ul className="space-y-1">
                      {previewVariations.map((option, index) => (
                        <li key={index} className="flex justify-between gap-2">
                          <span>{option.name.trim()}{option.stock.trim() && Number(option.stock) === 0 ? ' · Esgotado' : ''}</span>
                          <span>{currency.format(basePrice + Number(option.priceAdjustment || 0))}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {previewAddons.length > 0 && (
                    <ul className="space-y-1 border-t pt-2">
                      {previewAddons.map((option, index) => (
                        <li key={index} className="flex justify-between gap-2">
                          <span>{option.name.trim()} · Opcional</span>
                          <span>+ {currency.format(Number(option.price || 0))}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
              <div className="mb-3 rounded-md bg-muted/60 p-3 space-y-2">
                <Label htmlFor="niche-preset">Configuração para o tipo de produto</Label>
                <select id="niche-preset" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={nicheOverride} onChange={e => setNicheOverride(e.target.value)}>
                  <option value="auto">Automática pela categoria ({automaticNiche.label})</option>
                  {NICHE_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
                <p className="text-xs text-muted-foreground">As opções abaixo mudam conforme o segmento, sem alterar os produtos já cadastrados.</p>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label>{niche.variation} (escolha obrigatória)</Label>
                  <p className="text-xs text-muted-foreground">{niche.hint} A quantidade é definida por opção; zero significa esgotado.</p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => setFormData(prev => ({
                  ...prev, variations: [...prev.variations, { name: '', priceAdjustment: '0', stock: '0' }],
                }))}>Adicionar</Button>
              </div>
              {niche.sizes.length > 0 && <div className="flex flex-wrap gap-1">{niche.sizes.map(size => <Button key={size} type="button" variant="outline" size="sm" onClick={() => setFormData(prev => ({...prev, variations: prev.variations.some(v => v.name === size) ? prev.variations : [...prev.variations, {name: size, priceAdjustment: '0', stock: '0'}]}))}>{size}</Button>)}</div>}
              <CatalogSizePresets onAdd={sizes=>setFormData(prev=>({ ...prev,variations:[...prev.variations,...sizes.filter(name=>!prev.variations.some(v=>v.name===name)).map(name=>({name,priceAdjustment:'0',stock:'0'}))] }))}/>
              {formData.variations.length>0 && <p className="rounded-md bg-muted p-2 text-sm font-medium">{formData.variations.some(v=>String(v.stock).trim()==='')?'Há opções antigas com estoque compartilhado. Distribua as quantidades para ativar o controle individual.':`Estoque total das variações: ${formData.variations.reduce((sum,v)=>sum+Number(v.stock||0),0)} unidades`}</p>}
              {formData.variations.map((option, index) => (
                <div key={index} className="grid grid-cols-[minmax(0,1fr)_80px_80px_36px] gap-2 items-end">
                  <div><Label className="text-xs">Tamanho / cor</Label><Input value={option.name} placeholder="Ex.: G, 40"
                    onChange={(e) => setFormData(prev => ({ ...prev, variations: prev.variations.map((v, i) => i === index ? { ...v, name: e.target.value } : v) }))} /></div>
                  <div><Label className="text-xs">Adicional R$</Label><Input type="number" step="0.01" value={option.priceAdjustment} placeholder="+ R$"
                    onChange={(e) => setFormData(prev => ({ ...prev, variations: prev.variations.map((v, i) => i === index ? { ...v, priceAdjustment: e.target.value } : v) }))} /></div>
                  <div><Label className="text-xs">Qtd.</Label><Input type="number" min="0" step="1" aria-label={`Estoque de ${option.name || 'variação'}`} value={option.stock} placeholder="Qtd." onChange={e=>setFormData(prev=>({...prev,variations:prev.variations.map((v,i)=>i===index?{...v,stock:e.target.value}:v)}))}/></div>
                  <Button type="button" variant="ghost" size="icon" onClick={() => setFormData(prev => ({ ...prev, variations: prev.variations.filter((_, i) => i !== index) }))}><X className="h-4 w-4" /></Button>
                </div>
              ))}
            </div>

            <div className="rounded-lg border p-3 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <Label>{niche.addons}</Label>
                  <p className="text-xs text-muted-foreground">{niche.addonHint} O preço é somado ao pedido somente quando selecionado.</p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => setFormData(prev => ({
                  ...prev, addons: [...prev.addons, { name: '', price: '0' }],
                }))}>Adicionar</Button>
              </div>
              {formData.addons.map((option, index) => (
                <div key={index} className="grid grid-cols-[minmax(0,1fr)_110px_36px] gap-2">
                  <Input value={option.name} placeholder="Ex.: Bacon, embalagem, material"
                    onChange={(e) => setFormData(prev => ({ ...prev, addons: prev.addons.map((v, i) => i === index ? { ...v, name: e.target.value } : v) }))} />
                  <Input type="number" step="0.01" min="0" value={option.price} placeholder="+ R$"
                    onChange={(e) => setFormData(prev => ({ ...prev, addons: prev.addons.map((v, i) => i === index ? { ...v, price: e.target.value } : v) }))} />
                  <Button type="button" variant="ghost" size="icon" onClick={() => setFormData(prev => ({ ...prev, addons: prev.addons.filter((_, i) => i !== index) }))}><X className="h-4 w-4" /></Button>
                </div>
              ))}
            </div>
            
            {galleryLoading ? <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">Carregando galeria do produto...</p> : <ProductMediaGalleryEditor companyId={company?.id||''} value={gallery} onChange={setGallery} disabled={isSaving}/>}
            <Button type="button" variant="outline" className="w-full" disabled={isGeneratingContent||(!formData.image&&!formData.imagePreview&&!gallery.some(m=>m.type==='image'))} onClick={handleGenerateContent}>
              {isGeneratingContent?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<Sparkles className="mr-2 h-4 w-4"/>}
              {isGeneratingContent?'Analisando foto...':'Gerar nome e descrição com IA pela foto'}
            </Button>
            <p className="text-xs text-muted-foreground">A IA usa a primeira foto do produto. Confira tamanhos, categoria, estoque e preço antes de salvar.</p>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
              Cancelar
            </Button>
            <Button 
              className="bg-primary hover:bg-primary/90"
              onClick={handleSave}
              disabled={isSaving || galleryLoading || !formData.name || !formData.price}
            >
              {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {editingProduct ? 'Salvar' : 'Criar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
