import { WeeklyHoursFields } from '@/components/BusinessHoursEditor';
import { businessHoursForWeek, validWeeklyHours, type WeeklyHours } from '@/lib/businessHours';
import { BusinessCategorySelect } from '@/components/BusinessCategorySelect';
import { normalizeBusinessCategory } from '@/lib/types';
import { StoreDeliverySettings } from '@/components/StoreDelivery';
import QRCode from 'qrcode';
import { ChangePasswordCard } from '@/components/security/ChangePasswordCard';
import { getReceiptSettings, saveReceiptSettings, printReceipt, type ReceiptSettings, type PrintableOrder } from '@/lib/receipt-print';

import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Store, MapPin, Phone, Mail, FileText, Clock,
  DollarSign, Image, Loader2, Check, X, Printer
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import platformService from '@/services/platformService';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { useCepSearch } from '@/hooks/use-cep-search';
import { getPrecisePosition, locationAccuracyMessage } from '@/lib/precise-geolocation';
import { SafeImage } from '@/components/SafeImage';
import { Switch } from '@/components/ui/switch';
import { SmartImageUpload } from '@/components/images/SmartImageUpload';
import type { ImageSelection } from '@/lib/image-system';
import { uploadManagedImage } from '@/services/managedImageService';

interface Company {
  id: string;
  name: string;
  description: string;
  category: string;
  address: string;
  city: string;
  state: string;
  cep: string;
  phone: string;
  email: string;
  cnpj: string;
  registration_document_type?: 'cpf' | 'cnpj';
  logo_url: string;
  banner_url: string;
  delivery_fee: number;
  min_order: number;
  delivery_time: string;
  weekly_hours?: WeeklyHours | null;
  is_open: boolean;
  status: string;
  pix_key_type: string;
  pix_key: string;
  delivery_payer: 'client' | 'company';
  latitude?: number | null;
  longitude?: number | null;
  accept_orders_outside_hours: boolean;
}

const persistentMediaUrl = (value: string | null | undefined) =>
  value && !value.startsWith('blob:') ? value : '';

export default function BusinessSettings() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [company, setCompany] = useState<Company | null>(null);
  const [receiptSettings, setReceiptSettings] = useState<ReceiptSettings>({ enabled:false, paper:'80', copies:1 });
  const changeReceiptSettings = (next:ReceiptSettings) => {
    if (!company) return;
    saveReceiptSettings(company.id, next);
    setReceiptSettings(next);
  };
  const printTestReceipt = async () => {
    if (!company) return;
    const testOrder:PrintableOrder = {
      id:'00000000-0000-4000-8000-000000000001', created_at:new Date().toISOString(),
      total_price:105, delivery_fee:5, processing_fee:1.99, payment_total:106.99,
      payment_method:'pix', payment_status:'paid', fulfillment_type:'delivery',
      delivery_address:'Rua Exemplo de Nome Muito Comprido, número 1250, complemento Bloco B, Jardim das Flores, Santa Rosa de Viterbo - SP, CEP 14270-000',
      notes:'TESTE DE IMPRESSÃO — conferir se todas as linhas, margens, a logo e este rodapé estão visíveis. Nenhum pedido foi criado.',
      client:{name:'Cliente de teste (não é uma venda real)', phone:'(16) 99999-9999'},
      items:[{quantity:2,price:35,product:{name:'Produto de teste com nome grande para verificar a quebra de linha'}},{quantity:1,price:30,product:{name:'Segundo item de teste'}}],
    };
    // QR de amostra; não corresponde a nenhuma coleta válida no banco.
    try { testOrder.pickup_qr_svg=await QRCode.toString(`CEORDER:${testOrder.id}`,{type:'svg',width:156,margin:2,errorCorrectionLevel:'M'}); }
    catch { toast.error('Não foi possível gerar o QR Code de teste.'); return; }
    const details={name:company.name,address:company.address,city:company.city,state:company.state,phone:company.phone,cnpj:company.cnpj};
    const ok=printReceipt(testOrder,details,receiptSettings.paper);
    if (!ok) { toast.error('O navegador não conseguiu preparar o cupom de teste.'); return; }
    toast.info('Cupom de teste preparado. Confira a janela da impressora e o resultado impresso.');
  };
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTogglingOpen, setIsTogglingOpen] = useState(false);
  const [isLocatingStore, setIsLocatingStore] = useState(false);
  const [storeCoordinates, setStoreCoordinates] = useState<{ latitude: number; longitude: number; accuracy?: number } | null>(null);

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    category: '',
    address: '',
    city: '',
    state: '',
    cep: '',
    phone: '',
    email: '',
    cnpj: '',
    deliveryFee: '',
    minOrder: '',
    deliveryTime: '',
    weeklyHours: null as WeeklyHours | null,
    pix_key_type: '',
    pix_key: '',
    delivery_payer: 'client' as 'client' | 'company',
    acceptOrdersOutsideHours: false,
  });

  const [logoPreview, setLogoPreview] = useState('');
  const [bannerPreview, setBannerPreview] = useState('');
  const [logoSelection, setLogoSelection] = useState<ImageSelection | null>(null);
  const [bannerSelection, setBannerSelection] = useState<ImageSelection | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle');
  const hydratedRef = useRef(false);
  const savingRef = useRef(false);
  const lastSavedRef = useRef('');
  const lastFailedRef = useRef('');
  const currentOwnerRef = useRef<string | null>(null);
  // Only primitive image details are included in the comparison; never serialize files.
  const snapshotOf = (fields: typeof formData, coords: typeof storeCoordinates, logo: ImageSelection | null, cover: ImageSelection | null) =>
    JSON.stringify({ fields, coords: coords ? { latitude: coords.latitude, longitude: coords.longitude } : null,
      logo: logo ? { name: logo.file.name, size: logo.file.size, lastModified: logo.file.lastModified, crop: logo.crop } : null,
      cover: cover ? { name: cover.file.name, size: cover.file.size, lastModified: cover.file.lastModified, crop: cover.crop } : null });
  
    const { handleCepChange, isLoading: cepLoading } = useCepSearch({
      onCepFound: (data) => {
        setFormData(prev => ({
          ...prev,
          address: data.address,
          city: data.city,
          state: data.state,
        }));
      },
    });
  
    useEffect(() => {
    // Do not allow an earlier account's pending autosave to leak into a new session.
    hydratedRef.current = false;
    currentOwnerRef.current = user?.id || null;
    void loadCompany();
  }, [user?.id]);

  const loadCompany = async () => {
    if (!user) return;

    try {
      // Taxa de entrega vem do sistema (admin), não da empresa
      const platformSettings = await platformService.getSettings().catch(() => null);
      const platformDeliveryFee = platformSettings?.base_delivery_fee?.toString() || '5';

      const { data, error } = await supabase
        .from('companies')
        .select('*')
        .eq('owner_id', user.id)
        .single();

      if (error && error.code !== 'PGRST116') {
        throw error;
      }

      if (data) {
        setCompany(data);
        setReceiptSettings(getReceiptSettings(data.id));
      if (data?.latitude != null && data?.longitude != null) {
        setStoreCoordinates({ latitude: Number(data.latitude), longitude: Number(data.longitude) });
      }
        const initialFields = {
          name: data.name || '',
          description: data.description || '',
          category: normalizeBusinessCategory(data.category) ?? '',
          address: data.address || '',
          city: data.city || '',
          state: data.state || '',
          cep: data.cep || '',
          phone: data.phone || '',
          email: data.email || '',
          cnpj: data.cnpj || '',
          deliveryFee: platformDeliveryFee,
          minOrder: data.min_order?.toString() || '',
          deliveryTime: data.delivery_time || '',
          weeklyHours: businessHoursForWeek(data),
          pix_key_type: (data as any).registration_document_type === 'cpf' ? 'cpf' : 'cnpj',
          pix_key: (data as any).registration_document_type === 'cpf' ? '' : (data.cnpj || ''),
          delivery_payer: data.delivery_payer || 'client',
          acceptOrdersOutsideHours: data.accept_orders_outside_hours === true,
        };
        setFormData(initialFields);
        lastSavedRef.current = snapshotOf(initialFields, data?.latitude != null && data?.longitude != null
          ? { latitude: Number(data.latitude), longitude: Number(data.longitude) } : null, null, null);
        hydratedRef.current = true;
        setSaveStatus('saved');
        setLogoPreview(persistentMediaUrl(data.logo_url));
        setBannerPreview(persistentMediaUrl(data.banner_url));
        setLogoSelection(null);
        setBannerSelection(null);
      } else {
        hydratedRef.current = true;
      }
    } catch (error) {
      console.error('Erro ao carregar empresa:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const confirmStoreLocation = async () => {
    setIsLocatingStore(true);
    try {
      const position = await getPrecisePosition(25, 25000);
      if (position.accuracy > 60) {
        toast.error(locationAccuracyMessage(position.accuracy));
        return;
      }
      setStoreCoordinates({ latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy });
      toast.success(`Localização da loja confirmada · margem de ${Math.round(position.accuracy)} m`);
    } catch {
      toast.error('Não foi possível obter uma localização precisa. Ative a localização precisa do aparelho e tente novamente.');
    } finally {
      setIsLocatingStore(false);
    }
  };

  const handleSave = async (automatic = false) => {
    if (!user || (automatic && (!company || !hydratedRef.current))) return;
    if (savingRef.current) return;
    const ownerAtStart = user.id;
    const submittedForm = formData;
    const submittedCoords = storeCoordinates;
    const submittedLogo = logoSelection;
    const submittedBanner = bannerSelection;
    const submittedSnapshot = snapshotOf(submittedForm, submittedCoords, submittedLogo, submittedBanner);
    if (automatic && submittedSnapshot === lastSavedRef.current) return;

    const category = normalizeBusinessCategory(formData.category);
    if (!formData.name.trim() || !category) {
      if (!automatic) toast.error('Preencha os campos obrigatórios');
      return;
    }

    if (formData.weeklyHours && !validWeeklyHours(formData.weeklyHours)) {
      if (!automatic) toast.error('Confira os horários de funcionamento.');
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setSaveStatus('saving');
    try {
      let logoUrl = persistentMediaUrl(logoPreview);
      let bannerUrl = persistentMediaUrl(bannerPreview);

      const logoUpload = submittedLogo ? await uploadManagedImage(submittedLogo, 'store-logo', { companyId: company?.id }) : null;
      const bannerUpload = submittedBanner ? await uploadManagedImage(submittedBanner, 'store-cover', { companyId: company?.id }) : null;
      if (logoUpload) logoUrl = logoUpload.publicUrl;
      if (bannerUpload) bannerUrl = bannerUpload.publicUrl;

      const companyData = {
        name: formData.name,
        description: formData.description,
        category,
        address: formData.address,
        city: formData.city,
        state: formData.state,
        cep: formData.cep,
        phone: formData.phone,
        email: formData.email,
        cnpj: company?.registration_document_type === 'cpf' ? null : formData.cnpj,
        logo_url: logoUrl,
        banner_url: bannerUrl,
        ...(logoUpload ? { logo_image_meta: logoUpload.metadata } : {}),
        ...(bannerUpload ? { banner_image_meta: bannerUpload.metadata } : {}),
        min_order: formData.minOrder ? parseFloat(formData.minOrder) : null,
        delivery_time: formData.deliveryTime || null,
        ...(formData.weeklyHours === null ? {} : { weekly_hours: formData.weeklyHours }),
        pix_key_type: company?.registration_document_type === 'cpf' ? 'cpf' : 'cnpj',
        pix_key: company?.registration_document_type === 'cpf' ? null : formData.cnpj,
        delivery_payer: formData.delivery_payer,
        accept_orders_outside_hours: formData.acceptOrdersOutsideHours,
        ...(storeCoordinates ? { latitude: storeCoordinates.latitude, longitude: storeCoordinates.longitude } : {}),
      };

      // Nunca geocodificar no navegador ou aceitar resultado aproximado sem validação.
      // A Edge Function valida propriedade, município e precisão antes de persistir.
      const addressChanged = Boolean(company && (
        company.address !== formData.address || company.city !== formData.city
      ));
      if (addressChanged && !storeCoordinates) {
        (companyData as any).latitude = null;
        (companyData as any).longitude = null;
      }
      const needsGeocode = !storeCoordinates && Boolean(formData.address?.trim() && formData.city?.trim()) &&
        (!company || addressChanged || company.latitude == null || company.longitude == null);

      if (company) {
        // Update existing
        const { data: updated, error } = await supabase
          .from('companies')
          .update(companyData)
          .eq('id', company.id)
          .eq('owner_id', ownerAtStart)
          .select('id')
          .maybeSingle();

        if (error) throw error;
        if (!updated) throw new Error('A alteração não foi confirmada no banco. Verifique as permissões da loja.');
        if (!automatic) toast.success('Empresa atualizada!');
        if (needsGeocode) {
          const { error: geoError } = await supabase.functions.invoke('ce-company-geocode', {
            body: { companyId: company.id }
          });
          if (geoError) toast.warning('Endereço salvo, mas a localização precisa ser confirmada. Use Confirmar localização da loja ou configure a geocodificação.');
          else toast.success('Coordenadas da loja verificadas e atualizadas!');
        }
      } else {
        // Create new
        const { data: created, error } = await supabase
          .from('companies')
          .insert({
            ...companyData,
            owner_id: user.id,
            status: 'pendente',
            is_open: false,
            rating: 0,
            review_count: 0
          }).select('id').single();

        if (error) throw error;
        toast.success('Empresa criada com sucesso!');
        if (needsGeocode && created?.id) {
          const { error: geoError } = await supabase.functions.invoke('ce-company-geocode', {
            body: { companyId: created.id }
          });
          if (geoError) toast.warning('Empresa criada; confirme a localização no mapa antes de receber pedidos.');
        }
      }

      if (currentOwnerRef.current !== ownerAtStart) return;
      // Never reload the whole form here: a background fetch can revert the user's
      // edits that were typed while an upload or geocoding request was running.
      if (logoUpload) { setLogoPreview(logoUpload.publicUrl); setLogoSelection(prev => prev === submittedLogo ? null : prev); }
      if (bannerUpload) { setBannerPreview(bannerUpload.publicUrl); setBannerSelection(prev => prev === submittedBanner ? null : prev); }
      setCompany(prev => prev ? { ...prev, ...companyData, id: prev.id } as Company : prev);
      lastSavedRef.current = snapshotOf(submittedForm, submittedCoords, null, null);
      lastFailedRef.current = '';
      setSaveStatus('saved');
    } catch (error) {
      console.error('Erro ao salvar as configurações da loja:', error);
      lastFailedRef.current = submittedSnapshot;
      setSaveStatus('error');
      toast.error(error instanceof Error ? error.message : 'Não foi possível salvar. Tente novamente.');
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  // Existing stores autosave changes after a short idle period, including logo/capa.
  // A concurrent edit remains in the form and will be saved on the next pass.
  useEffect(() => {
    if (!hydratedRef.current || !company || !user || isSaving) return;
    const current = snapshotOf(formData, storeCoordinates, logoSelection, bannerSelection);
    if (current === lastSavedRef.current || current === lastFailedRef.current) return;
    setSaveStatus('pending');
    if (!formData.name.trim() || !formData.category) return;
    const timer = window.setTimeout(() => { void handleSave(true); }, 1100);
    return () => window.clearTimeout(timer);
  }, [formData, storeCoordinates, logoSelection, bannerSelection, company?.id, isSaving, user?.id]);

  const handleToggleOpen = async () => {
    if (!company) return;

    setIsTogglingOpen(true);
    try {
      const { error } = await supabase
        .from('companies')
        .update({ is_open: !company.is_open })
        .eq('id', company.id);

      if (error) throw error;
      
      setCompany(prev => prev ? { ...prev, is_open: !prev.is_open } : null);
      toast.success(company.is_open ? 'Estabelecimento fechado' : 'Estabelecimento aberto');
    } catch (error) {
      console.error('Erro:', error);
      toast.error('Erro ao alterar status');
    } finally {
      setIsTogglingOpen(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="container py-4 pb-24 lg:pb-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Configurações</h1>
          <p className="text-sm text-muted-foreground">Gerencie sua empresa · alterações salvas automaticamente</p>
          {company && <p role="status" aria-live="polite" className={`mt-1 text-xs ${saveStatus === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>
            {saveStatus === 'saving' ? 'Salvando alterações...' : saveStatus === 'pending' ? 'Alterações pendentes...' : saveStatus === 'saved' ? 'Alterações salvas' : saveStatus === 'error' ? 'Erro ao salvar — use Salvar alterações para tentar novamente' : ''}
          </p>}
        </div>
        {company && (
          <Button
            variant={company.is_open ? 'destructive' : 'default'}
            className={company.is_open ? '' : 'bg-green-500 hover:bg-green-600'}
            onClick={handleToggleOpen}
            disabled={isTogglingOpen}
          >
            {isTogglingOpen ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : company.is_open ? (
              <X className="h-4 w-4 mr-2" />
            ) : (
              <Check className="h-4 w-4 mr-2" />
            )}
            {company.is_open ? 'Fechar' : 'Abrir'} Loja
          </Button>
        )}
      </div>

      {/* Status Card */}
      {company && (
        <Card className={company.status === 'aprovado' ? 'border-green-500' : 'border-yellow-500'}>
          <CardContent className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className={`w-3 h-3 rounded-full ${company.status === 'aprovado' ? 'bg-green-500' : 'bg-yellow-500'}`} />
              <div>
                <p className="font-medium">
                  Status: {company.status === 'aprovado' ? 'Aprovado' : company.status === 'pendente' ? 'Pendente de aprovação' : company.status}
                </p>
                {company.status !== 'aprovado' && (
                  <p className="text-sm text-muted-foreground">
                    Sua empresa está em análise
                  </p>
                )}
              </div>
            </div>
            {company.is_open && (
              <span className="flex items-center gap-1 rounded-full bg-success px-3 py-1 text-sm font-medium text-success-foreground">
                <Check className="h-4 w-4" />
                Aberto
              </span>
            )}
          </CardContent>
        </Card>
      )}

      {/* Basic Info */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Store className="h-5 w-5" />
            Informações Básicas
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label>Nome da Empresa *</Label>
              <Input
                value={formData.name}
                onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                placeholder="Nome da sua empresa"
              />
            </div>
            <div>
              <Label htmlFor="business-category">Categoria da loja *</Label>
              <BusinessCategorySelect id="business-category" value={formData.category}
                onChange={category => setFormData(prev => ({ ...prev, category }))} />
            </div>
          </div>

          <div>
            <Label>Descrição</Label>
            <Textarea
              value={formData.description}
              onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
              placeholder="Descreva sua empresa..."
              rows={3}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label>{company?.registration_document_type === 'cpf' ? 'CPF do titular' : 'CNPJ do estabelecimento'}</Label>
              <p className="text-xs text-muted-foreground mb-1">Documento verificado na carteira interna; para trocar a titularidade, procure a administração.</p>
              <Input value={company?.registration_document_type === 'cpf' ? 'CPF validado no cadastro do titular' : formData.cnpj} readOnly className="bg-muted" />
            </div>
            <div>
              <Label>Telefone</Label>
              <Input
                value={formData.phone}
                onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="(00) 00000-0000"
              />
            </div>
          </div>

          {/* Dados PIX para saque */}
          <div className="rounded-lg border bg-muted/30 p-4 space-y-3">
            <p className="text-sm font-medium text-foreground">Dados PIX para saque</p>
            <p className="text-xs text-muted-foreground">Estes dados serão usados para receber saques da carteira via carteira.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Tipo de chave PIX</Label>
                <Select
                  value={company?.registration_document_type === 'cpf' ? 'cpf' : 'cnpj'}
                  disabled
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Selecione" />
                  </SelectTrigger>
                  <SelectContent>
                    {company?.registration_document_type === 'cpf' ? <SelectItem value="cpf">CPF do titular</SelectItem> : <SelectItem value="cnpj">CNPJ do titular</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Chave PIX</Label>
                <Input
                  className="mt-1"
                  value={company?.registration_document_type === 'cpf' ? 'CPF do titular (somente na carteira)' : (company?.cnpj || '')}
                  readOnly
                  placeholder="Sua chave PIX"
                />
              </div>
            </div>
          </div>

          <div>
            <Label>Email</Label>
            <Input
              type="email"
              value={formData.email}
              onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
              placeholder="email@exemplo.com"
            />
          </div>
        </CardContent>
      </Card>

      {/* Address */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MapPin className="h-5 w-5" />
            Endereço
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label>Endereço</Label>
            <Input
              value={formData.address}
              onChange={(e) => setFormData(prev => ({ ...prev, address: e.target.value }))}
              placeholder="Rua, número, bairro"
            />
          </div>

          <div className="rounded-lg border p-3 space-y-2">
            <p className="text-sm font-medium">Localização exata da loja</p>
            <p className="text-xs text-muted-foreground">Use este botão estando fisicamente na loja. O ponto confirmado será a origem da rota dos entregadores e do cálculo por km.</p>
            <Button type="button" variant="outline" onClick={confirmStoreLocation} disabled={isLocatingStore}>
              {isLocatingStore ? 'Obtendo GPS preciso...' : storeCoordinates ? 'Localização confirmada · Atualizar' : 'Confirmar localização da loja'}
            </Button>
            {storeCoordinates?.accuracy != null && (
              <p className="text-xs text-muted-foreground">Margem aproximada: {Math.round(storeCoordinates.accuracy)} m</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Label>Cidade</Label>
              <Input
                value={formData.city}
                onChange={(e) => setFormData(prev => ({ ...prev, city: e.target.value }))}
                placeholder="Cidade"
              />
            </div>
            <div>
              <Label>Estado</Label>
              <Input
                value={formData.state}
                onChange={(e) => setFormData(prev => ({ ...prev, state: e.target.value }))}
                placeholder="UF"
                maxLength={2}
              />
            </div>
            <div>
                          <Label>CEP</Label>
                          <Input
                            value={formData.cep}
                            onChange={(e) => handleCepChange(e.target.value, (value) => setFormData(prev => ({ ...prev, cep: value })))}
                            placeholder="00000-000"
                          />
                          {cepLoading && (
                            <p className="text-xs text-muted-foreground">Buscando CEP...</p>
                          )}
                        </div>
          </div>
        </CardContent>
      </Card>

      {/* Delivery Settings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <DollarSign className="h-5 w-5" />
            Entrega
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label>Taxa de Entrega (R$)</Label>
              <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2.5">
                <span className="text-sm text-foreground">
                  R$ {parseFloat(formData.deliveryFee || '0').toFixed(2)}
                </span>
                <span className="ml-auto text-xs text-muted-foreground">
                  Definida pelo administrador
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Para alterar a taxa de entrega, entre em contato com o suporte.
              </p>
            </div>
            <div>
              <Label>Pedido Mínimo (R$)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={formData.minOrder}
                onChange={(e) => setFormData(prev => ({ ...prev, minOrder: e.target.value }))}
                placeholder="Opcional"
              />
            </div>
          </div>

          <div>
            <Label>Tempo de Entrega (minutos)</Label>
            <Input
              value={formData.deliveryTime}
              onChange={(e) => setFormData(prev => ({ ...prev, deliveryTime: e.target.value }))}
              placeholder="Ex: 45-60"
            />
          </div>
          <div>
            <Label>Quem paga a entrega?</Label>
            <Select value={formData.delivery_payer} onValueChange={(v) => setFormData(prev => ({ ...prev, delivery_payer: v as 'client' | 'company' }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="client">Cliente paga a entrega</SelectItem>
                <SelectItem value="company">Loja paga a entrega</SelectItem>
              </SelectContent>
            </Select>
            <p className="mt-1 text-xs text-muted-foreground">Essa opção pode ser alterada quando necessário.</p>
          </div>
        </CardContent>
      </Card>

      {/* Hours */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5" />
            Horário de Funcionamento
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <WeeklyHoursFields value={formData.weeklyHours ?? {}}
            onChange={weeklyHours => setFormData(prev => ({ ...prev, weeklyHours }))} />
          <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
            <div>
              <Label htmlFor="accept-orders-outside-hours">Aceitar pedidos fora do horário de funcionamento</Label>
              <p className="mt-1 text-xs text-muted-foreground">
                Pedidos pagos ficarão aguardando sua confirmação após a próxima abertura. Eles nunca serão aceitos nem enviados a entregadores automaticamente.
              </p>
            </div>
            <Switch
              id="accept-orders-outside-hours"
              checked={formData.acceptOrdersOutsideHours}
              onCheckedChange={(checked) => setFormData(prev => ({ ...prev, acceptOrdersOutsideHours: checked }))}
            />
          </div>
        </CardContent>
      </Card>

      {/* Images */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Image className="h-5 w-5" />
            Imagens
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-2">
          <SmartImageUpload surface="store-logo" value={logoSelection} onChange={setLogoSelection} currentUrl={logoPreview} disabled={isSaving} />
          <SmartImageUpload surface="store-cover" value={bannerSelection} onChange={setBannerSelection} currentUrl={bannerPreview} disabled={isSaving} />
        </CardContent>
      </Card>

      <Card id="configuracoes-impressao" className="mb-6 min-w-0 overflow-hidden">
        <CardHeader><CardTitle className="flex items-center gap-2"><Printer className="h-5 w-5" /> Impressão de pedidos</CardTitle>
          <p className="text-sm text-muted-foreground">Sem impressora, use a comanda digital pelo botão Compartilhar na área de pedidos. Para impressoras Wi-Fi/Bluetooth, configure a impressora no celular ou computador e teste a impressão pelo sistema.</p>
        </CardHeader>
        <CardContent className="space-y-4 min-w-0">
          <label className="flex flex-wrap items-center gap-3 text-sm font-medium">
            <input aria-label="Ativar impressão automática" type="checkbox" checked={receiptSettings.enabled} onChange={e=>changeReceiptSettings({...receiptSettings,enabled:e.target.checked})} />
            Solicitar impressão automática de pedidos pagos (painel aberto)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">Tamanho da bobina
              <select aria-label="Tamanho da bobina" className="w-full min-w-0 rounded-md border bg-background p-2" value={receiptSettings.paper} onChange={e=>changeReceiptSettings({...receiptSettings,paper:e.target.value==='58'?'58':'80'})}>
                <option value="58">58 mm (POS / térmica pequena)</option><option value="80">80 mm (térmica maior)</option>
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">Quantidade de cópias por pedido
              <select aria-label="Quantidade de cópias" className="w-full min-w-0 rounded-md border bg-background p-2" value={receiptSettings.copies} onChange={e=>changeReceiptSettings({...receiptSettings,copies:Number(e.target.value)})}>
                <option value="1">1 cópia</option><option value="2">2 cópias</option><option value="3">3 cópias</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={printTestReceipt} variant="outline"><Printer className="mr-2 h-4 w-4" /> Testar impressão</Button>
            <span className="text-xs text-muted-foreground">Gera uma comanda fictícia, sem criar pedido ou cobrança.</span>
          </div>
          <p className="text-xs text-muted-foreground">Verifique logo oficial, margens, endereço longo, valores, taxa, total e rodapé. No celular, imprimir utiliza o serviço de impressão do Android/iOS e depende de compatibilidade com sua impressora. O navegador não garante impressão silenciosa nem confirma se o papel saiu. Impressão sem confirmação exige kiosk/agente local. Este documento é uma comanda não fiscal, NÃO é NFC-e ou documento tributário.</p>
        </CardContent>
      </Card>
      {company && <StoreDeliverySettings key={company.id} companyId={company.id} />}

      <ChangePasswordCard />

      {/* Save Button */}
      <div className="flex justify-end gap-3">
        <Button 
          className="bg-primary hover:bg-primary/90"
          onClick={() => { void handleSave(false); }}
          disabled={isSaving}
        >
          {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          {company ? 'Salvar Alterações' : 'Criar Empresa'}
        </Button>
      </div>
    </div>
  );
}
