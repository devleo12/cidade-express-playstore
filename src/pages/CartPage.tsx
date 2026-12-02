import { AdaptiveProductImage } from '@/components/catalog/AdaptiveProductImage';
import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShoppingCart, Trash2, Plus, Minus, ArrowLeft, ArrowRight,
  MapPin, CreditCard, QrCode, CheckCircle, User,
  Phone, Home, Building, Lock, Eye, EyeOff, Truck, Store,
  AlertCircle, ChevronRight, CalendarDays, Clock3
} from 'lucide-react';
import { toast } from 'sonner';
import { useCart } from '@/lib/cart-context';
import { usesFoodProductAvailability } from '@/lib/food-availability';
import { productsApi, companiesApi } from '@/lib/api/client';
import type { Product } from '@/lib/types';
import { getPrecisePosition, locationAccuracyMessage } from '@/lib/precise-geolocation';
import { supabase } from '@/integrations/supabase/client';
import platformService, { type PlatformSettings } from '@/services/platformService';
import { type Coordinates, type DeliveryQuote } from '@/lib/deliveryPricing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import orderService from '@/services/orderService';
import { isCompanyCurrentlyOpen } from '@/lib/businessHours';
import { edgeFunctionErrorMessage } from '@/lib/edge-function-error';

interface UserProfile {
  id: string;
  name: string;
  email: string;
  phone?: string;
  cpf?: string;
  user_type: string;
}

interface AddressData {
  postal_code: string;
  address: string;
  address_number: string;
  address_complement?: string;
  neighborhood: string;
  city: string;
  state: string;
}

interface CepResponse {
  cep: string;
  logradouro: string;
  complemento: string;
  bairro: string;
  localidade: string;
  uf: string;
  erro?: boolean;
}

function formatCPF(value: string): string {
  const numbers = value.replace(/\D/g, '');
  if (numbers.length <= 11) {
    return numbers
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }
  return value;
}

function formatPhone(value: string): string {
  const numbers = value.replace(/\D/g, '');
  if (numbers.length <= 11) {
    return numbers
      .replace(/(\d{2})(\d)/, '($1) $2')
      .replace(/(\d{5})(\d)/, '$1-$2');
  }
  return value;
}

function formatCEP(value: string): string {
  const numbers = value.replace(/\D/g, '');
  return numbers.replace(/(\d{5})(\d)/, '$1-$2');
}

function validateCPF(cpf: string): boolean {
  const numbers = cpf.replace(/\D/g, '');
  if (numbers.length !== 11) return false;
  if (/^(\d)\1+$/.test(numbers)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += parseInt(numbers[i]) * (10 - i);
  }
  let remainder = (sum * 10) % 11;
  if (remainder === 10) remainder = 0;
  if (remainder !== parseInt(numbers[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += parseInt(numbers[i]) * (11 - i);
  }
  remainder = (sum * 10) % 11;
  if (remainder === 10) remainder = 0;
  if (remainder !== parseInt(numbers[10])) return false;

  return true;
}

function formatPrice(value: number) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

const steps = [
  { id: 'cart', label: 'Carrinho' },
  { id: 'address', label: 'Dados' },
  { id: 'payment', label: 'Pagamento' },
];

export default function CartPage() {
  const navigate = useNavigate();
  const { items, businessId, addItem, removeItem, updateQuantity, clearCart, subtotal } = useCart();
  const [upsellRecommendations,setUpsellRecommendations]=useState<Product[]>([]);
  const completedOrderRef = useRef(false);
  
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  
  const [user, setUser] = useState<UserProfile | null>(null);
  const [address, setAddress] = useState<AddressData>({
    postal_code: '',
    address: '',
    address_number: '',
    address_complement: '',
    neighborhood: '',
    city: '',
    state: ''
  });
  const [cpf, setCpf] = useState('');
  const [phone, setPhone] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  
  const [paymentMethod, setPaymentMethod] = useState<'pix' | 'card'>('pix');
  const [advanceConsent, setAdvanceConsent] = useState(false);
  const [advanceCheckout, setAdvanceCheckout] = useState(false);
  const [advanceEligible, setAdvanceEligible] = useState(false);
  const [fulfillmentChoice, setFulfillmentChoice] = useState<'delivery' | 'pickup'>('delivery');
  const [storeDetails, setStoreDetails] = useState<{name:string;address?:string;city?:string;state?:string;phone?:string}|null>(null);
  const [cartFeeError,setCartFeeError]=useState('');
  const [needsChange, setNeedsChange] = useState(false);
  const [changeFor, setChangeFor] = useState('');
  const [deliveryFee, setDeliveryFee] = useState(5.0);
  const [deliveryQuote, setDeliveryQuote] = useState<DeliveryQuote>({ fee: 5, estimatedRouteKm: null, source: 'base' });
  const [pricingSettings, setPricingSettings] = useState<PlatformSettings | null>(null);
  const [storeLocation, setStoreLocation] = useState<Coordinates | null>(null);
  const [deliveryLocation, setDeliveryLocation] = useState<Coordinates | null>(null);
  const [locating, setLocating] = useState(false);
  const [appointmentDate, setAppointmentDate] = useState('');
  const [appointmentSlots, setAppointmentSlots] = useState<Array<{ slot_start: string; slot_end: string }>>([]);
  const [selectedSlot, setSelectedSlot] = useState<{ slot_start: string; slot_end: string } | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  
  const [errors, setErrors] = useState<Record<string, string>>({});
  const hasServices = items.some(item => item.product.itemType === 'service');
  const hasProducts = items.some(item => item.product.itemType !== 'service');
  useEffect(() => {
    if (!businessId) return;
    let active = true;
    void supabase.from('public_companies').select('status,is_open,opening_time,closing_time,days_open,weekly_hours,accept_orders_outside_hours').eq('id', businessId).maybeSingle().then(({data}) => {
      if(active) setAdvanceEligible(Boolean(data?.status === 'aprovado' && data?.accept_orders_outside_hours && !isCompanyCurrentlyOpen(data)));
    });
    return () => { active = false; };
  }, [businessId]);
  const isServiceOrder = hasServices && !hasProducts;
  const isPickup = !isServiceOrder && fulfillmentChoice === 'pickup';
  const serviceDurationMinutes = items.reduce((total, item) =>
    total + (item.product.itemType === 'service' ? (item.product.serviceDurationMinutes || 60) * item.quantity : 0), 0);
  const effectiveDeliveryFee = isServiceOrder || isPickup ? 0 : deliveryFee;
  // Valor único e definitivo apresentado ao cliente: produtos + entrega + serviço.
  // O servidor usa tarifa PIX fixa e mantém a política atual de cartão.
  const cartBaseCents = Math.round(subtotal * 100) + Math.round(effectiveDeliveryFee * 100);
  // PIX: tarifa fixa divulgada pela AbacatePay. Cartão mantém a tarifa pré-existente até homologação por parcela.
  const serviceFeeCents = paymentMethod === 'pix' ? 80 : Math.round(cartBaseCents * 0.10);
  const checkoutTotalCents = cartBaseCents + serviceFeeCents;
  const onlinePaymentSelected = paymentMethod === 'pix' || paymentMethod === 'card';
  // As tarifas do processador são despesas internas da plataforma, não taxas ao consumidor.


  useEffect(() => {
    if (!isServiceOrder || !businessId || !appointmentDate || serviceDurationMinutes <= 0) {
      setAppointmentSlots([]);
      setSelectedSlot(null);
      return;
    }
    let active = true;
    setSlotsLoading(true);
    setSelectedSlot(null);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('get_service_available_slots', {
          p_company_id: businessId,
          p_date: appointmentDate,
          p_duration_minutes: serviceDurationMinutes,
        });
        if (!active) return;
        if (error) {
          toast.error(error.message || 'Não foi possível consultar os horários.');
          setAppointmentSlots([]);
        } else {
          setAppointmentSlots((data || []) as Array<{ slot_start: string; slot_end: string }>);
        }
      } finally {
        if (active) setSlotsLoading(false);
      }
    })();
    return () => { active = false; };
  }, [appointmentDate, businessId, isServiceOrder, serviceDurationMinutes]);

  useEffect(() => {
    loadUserData();
  }, []);
  // Recomendação determinística, sem rastreadores: só produtos da loja atual, disponíveis e ausentes do carrinho.
  useEffect(()=>{
    if(!businessId||!items.length){setUpsellRecommendations([]);return;}
    let active=true;
    Promise.all([productsApi.getByCompany(businessId), companiesApi.getById(businessId)]).then(([{data}, {data:upsellCompany}])=>{
      if(!active)return;
      const cartIds=new Set(items.map(item=>item.product.id));
      const hasMeal=items.some(i=>/marmita|refeiç|prato feito|almoço/i.test(i.product.name)||i.product.imageMeta?.upsell_category==='refeicao');
      const manualFood=usesFoodProductAvailability(upsellCompany?.category);
      const products=((data||[]) as any[]).filter(p=>p.is_available===true&&!cartIds.has(p.id)&&(manualFood||Number(p.stock||0)>0)&&p.item_type!=='service');
      const scored=products.map(p=>{
        const category=String(p.category||p.image_meta?.upsell_category||'').toLowerCase();
        const name=String(p.name||'').toLowerCase();
        const beverage=/bebida|suco|refrigerante|água|agua|coca|guaraná/.test(category+' '+name);
        const dessert=/sobremesa|doce|pudim|mousse|bolo|brigadeiro/.test(category+' '+name);
        return {...p,_score:hasMeal?(beverage?100:dessert?90:0):(beverage?60:dessert?45:0)};
      }).filter(p=>p._score>0).sort((a,b)=>b._score-a._score||Number(a.price)-Number(b.price)).slice(0,4)
       .map(p=>({id:p.id,companyId:p.company_id,name:p.name,description:p.description,price:Number(p.price),image:p.image,category:p.category,stock:Number(p.stock||0),isAvailable:true,itemType:'product' as const}));
      setUpsellRecommendations(scored);
    }).catch(()=>{if(active)setUpsellRecommendations([])});
    return()=>{active=false};
  },[businessId,items.map(i=>i.product.id).join('|')]);


  useEffect(() => {
    if (isServiceOrder || isPickup || !pricingSettings) return;
    // Não calcular distância localmente. A taxa por km deve vir sempre de rota viária real
    // calculada pela Edge Function quote-delivery.
    setDeliveryQuote({ fee: pricingSettings.base_delivery_fee, estimatedRouteKm: null, source: 'base' });
    setDeliveryFee(pricingSettings.base_delivery_fee);
  }, [pricingSettings, isServiceOrder, isPickup]);

  const fullDeliveryAddress = () =>
    `${address.address}, ${address.address_number}${address.address_complement ? `, ${address.address_complement}` : ''}, ${address.neighborhood}, ${address.city}/${address.state}, CEP ${address.postal_code}, Brasil`;

  const calculateRealRouteQuote = async () => {
    if (!businessId) throw new Error('Loja não identificada.');
    const body: Record<string, unknown> = {
      companyId: businessId,
      deliveryAddress: fullDeliveryAddress(),
      deliveryAddressParts: {
        street: address.address,
        housenumber: address.address_number,
        postcode: address.postal_code,
        city: address.city,
        state: address.state,
      },
    };
    // Coordenada GPS só é usada quando o cliente realmente confirmou o ponto.
    // Caso contrário a Edge Function geocodifica o endereço completo e roteia pelas vias.
    if (deliveryLocation) {
      body.latitude = deliveryLocation.latitude;
      body.longitude = deliveryLocation.longitude;
    }
    const { data, error } = await supabase.functions.invoke('quote-delivery', { body });
    if (error) throw new Error(await edgeFunctionErrorMessage(error, 'Não foi possível calcular a rota de entrega.'));
    if (!data || typeof data.fee !== 'number' || typeof data.distanceKm !== 'number') {
      throw new Error(data?.error || 'Não foi possível obter uma rota válida para este endereço.');
    }
    const quote: DeliveryQuote = { fee: Number(data.fee), estimatedRouteKm: Number(data.distanceKm), source: 'routing', locationPrecision: String(data.deliveryLocationPrecision || 'unknown') };
    setDeliveryQuote(quote);
    setDeliveryFee(quote.fee);
    if (!deliveryLocation && Number.isFinite(Number(data.deliveryLatitude)) && Number.isFinite(Number(data.deliveryLongitude))) {
      setDeliveryLocation({ latitude: Number(data.deliveryLatitude), longitude: Number(data.deliveryLongitude) });
    }
    return quote;
  };

  const confirmDeliveryLocation = async () => {
    if (!navigator.geolocation) {
      toast.error('Este aparelho não oferece geolocalização.');
      return;
    }
    setLocating(true);
    try {
      const position = await getPrecisePosition(40, 20000);
      if (position.accuracy > 120) {
        toast.error(locationAccuracyMessage(position.accuracy));
        return;
      }
      setDeliveryLocation({ latitude: position.latitude, longitude: position.longitude });
      toast.success(`Localização confirmada · margem de ${Math.round(position.accuracy)} m`);
    } catch {
      toast.error('Autorize a localização precisa no aparelho e tente novamente em uma área aberta.');
    } finally {
      setLocating(false);
    }
  };

  useEffect(() => {
    if (!completedOrderRef.current && items.length === 0 && currentStep !== 0) {
      navigate('/');
    }
  }, [items, currentStep, navigate]);

  const loadUserData = async () => {
    try {
      let { data: { user: authUser }, error: authError } = await supabase.auth.getUser();
      if (authError && (authError.status === 401 || authError.status === 403)) {
        const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
        if (!refreshError && refreshed.session) {
          const retried = await supabase.auth.getUser(refreshed.session.access_token);
          authUser = retried.data.user;
          authError = retried.error;
        }
      }
      if (authError) {
        if (authError.status === 401 || authError.status === 403) {
          await supabase.auth.signOut({ scope: 'local' });
          toast.error('Sua sessão expirou. Entre novamente para continuar a compra.');
          navigate('/login', { replace: true });
          return;
        }
        throw authError;
      }
      if (!authUser) {
        navigate('/login', { replace: true });
        return;
      }

      // Buscar taxa de entrega real do sistema
      const platformSettings = await platformService.getSettings().catch(() => null);
      if (platformSettings?.base_delivery_fee != null) {
        setDeliveryFee(platformSettings.base_delivery_fee);
        setPricingSettings(platformSettings);
      }

      if (businessId) {
        const { data: company } = await supabase.from('public_companies')
          .select('name,city,state').eq('id', businessId).maybeSingle();
        if (company) setStoreDetails(company);

      }

      const { data: userData } = await supabase
        .from('users')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();

      if (userData) {
        setUser(userData);
        setCpf(userData.cpf || '');
        setPhone(userData.phone || '');
      }

      const { data: profileData } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();

      if (profileData) {
        setAddress({
          postal_code: profileData.postal_code || '',
          address: profileData.address || '',
          address_number: profileData.address_number || '',
          address_complement: profileData.address_complement || '',
          neighborhood: profileData.neighborhood || '',
          city: profileData.city || '',
          state: profileData.state || ''
        });
        if (profileData.cpf) setCpf(profileData.cpf);
        if (profileData.phone) setPhone(profileData.phone);
      } else if (userData?.city || userData?.state) {
        setAddress(prev => ({
          ...prev,
          city: userData.city || '',
          state: userData.state || ''
        }));
      }
    } catch (error) {
      console.error('Error loading user data:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const searchCep = async (cep: string) => {
    const cepNumbers = cep.replace(/\D/g, '');
    if (cepNumbers.length !== 8) return;

    setCepLoading(true);
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cepNumbers}/json/`);
      const data: CepResponse = await response.json();

      if (data.erro) {
        toast.error('CEP não encontrado');
        return;
      }

      setAddress(prev => ({
        ...prev,
        address: data.logradouro || prev.address,
        neighborhood: data.bairro || prev.neighborhood,
        city: data.localidade || prev.city,
        state: data.uf || prev.state,
        address_complement: data.complemento || prev.address_complement
      }));

      toast.success('Endereço preenchido automaticamente');
    } catch (error) {
      console.error('Error searching CEP:', error);
      toast.error('Erro ao buscar CEP');
    } finally {
      setCepLoading(false);
    }
  };

  const handleCepChange = (value: string) => {
    const formatted = formatCEP(value);
    setAddress(prev => ({ ...prev, postal_code: formatted }));
    setErrors(prev => ({ ...prev, postal_code: '' }));

    if (formatted.replace(/\D/g, '').length === 8) {
      searchCep(formatted);
    }
  };

  const validateStep = (step: number): boolean => {
    const newErrors: Record<string, string> = {};

    if (step >= 1) {
      // Validar CPF
      const cpfNumbers = cpf.replace(/\D/g, '');
      if (!cpfNumbers) {
        newErrors.cpf = 'CPF é obrigatório';
      } else if (cpfNumbers.length !== 11) {
        newErrors.cpf = 'CPF deve ter 11 dígitos';
      } else if (!validateCPF(cpf)) {
        newErrors.cpf = 'CPF inválido';
      }

      // Validar telefone
      const phoneNumbers = phone.replace(/\D/g, '');
      if (!phoneNumbers) {
        newErrors.phone = 'Telefone é obrigatório';
      } else if (phoneNumbers.length < 10 || phoneNumbers.length > 11) {
        newErrors.phone = 'Telefone inválido';
      }
    }

    if (step >= 1 && !isServiceOrder && !isPickup) {
      // Validar endereço
      if (!address.postal_code) {
        newErrors.postal_code = 'CEP é obrigatório';
      } else if (address.postal_code.replace(/\D/g, '').length !== 8) {
        newErrors.postal_code = 'CEP inválido';
      }

      if (!address.address) {
        newErrors.address = 'Endereço é obrigatório';
      }

      if (!address.address_number) {
        newErrors.address_number = 'Número é obrigatório';
      }

      if (!address.city) {
        newErrors.city = 'Cidade é obrigatória';
      }

      if (!address.state) {
        newErrors.state = 'Estado é obrigatório';
      }
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const goToStep = (step: number) => {
    if (isServiceOrder && step === 1) return;
    if (step < currentStep) {
      setCurrentStep(step);
      return;
    }

    if (validateStep(step - 1)) {
      setCurrentStep(step);
    }
  };

  const [checkingProfile, setCheckingProfile] = useState(false);
  const ensureCheckoutProfile = async () => {
    try {
      const { data: missing, error } = await supabase.rpc('ce_my_checkout_missing_fields');
      if (error) throw error;
      if (missing?.length) {
        toast.info('Complete seu cadastro para continuar com o pedido.');
        navigate('/profile?checkout=1');
        return false;
      }
      return true;
    } catch {
      toast.error('Não foi possível verificar seu cadastro. Tente novamente.');
      return false;
    }
  };

  const handleContinueToAddress = async () => {
    if (checkingProfile) return;
    if (items.length === 0) {
      toast.error('Adicione itens ao carrinho');
      return;
    }
    if (hasServices && hasProducts) {
      toast.error('Finalize serviços e produtos físicos em pedidos separados.');
      return;
    }
    if (isServiceOrder && !selectedSlot) {
      toast.error('Escolha uma data e um horário disponível para o atendimento.');
      return;
    }
    setCheckingProfile(true);
    try {
      if (await ensureCheckoutProfile()) setCurrentStep(isServiceOrder ? 2 : 1);
    } finally {
      setCheckingProfile(false);
    }
  };

  const handleContinueToPayment = async () => {
    if (!await ensureCheckoutProfile()) return;
    if (!validateStep(1)) {
      toast.error('Preencha todos os campos obrigatórios');
      return;
    }
    if (!isServiceOrder && !isPickup && (pricingSettings?.extra_km_fee ?? 0) > 0) {
      try {
        await calculateRealRouteQuote();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Não foi possível calcular a rota real até este endereço.');
        return;
      }
    }

    // Salvar dados do perfil
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) return;

      await supabase
        .from('users')
        .update({
          cpf: cpf.replace(/\D/g, ''),
          phone: phone.replace(/\D/g, ''),
          city: address.city,
          state: address.state,
        })
        .eq('id', authUser.id);

      await supabase
        .from('profiles')
        .upsert({
          id: authUser.id,
          cpf: cpf.replace(/\D/g, ''),
          phone: phone.replace(/\D/g, ''),
          postal_code: address.postal_code,
          address: address.address,
          address_number: address.address_number,
          address_complement: address.address_complement,
          neighborhood: address.neighborhood,
          city: address.city,
          state: address.state,
          updated_at: new Date().toISOString()
        });

      setCurrentStep(2);
    } catch (error) {
      console.error('Error saving profile:', error);
      toast.error('Erro ao salvar dados');
    }
  };

  const ASAAS_MIN_VALUE = 5.00;

  const handleFinalizeOrder = async () => {
    if (!businessId) {
      toast.error('Erro ao identificar empresa');
      return;
    }

    if (onlinePaymentSelected && total < ASAAS_MIN_VALUE) {
      toast.error(`Valor mínimo do pedido é ${formatPrice(ASAAS_MIN_VALUE)}. Adicione mais itens ao carrinho.`);
      return;
    }

    if (false && needsChange) {
      const tendered = Number(changeFor.replace(',', '.'));
      const amountDue = subtotal + effectiveDeliveryFee;
      if (!Number.isFinite(tendered) || tendered < amountDue || tendered > 1000000) {
        toast.error(`Informe um valor para troco igual ou superior ao total de ${formatPrice(amountDue)}.`);
        return;
      }
    }
    setIsProcessing(true);
    try {
      if (!await ensureCheckoutProfile()) return;
      // Revalida se a loja ainda está aberta (pode ter fechado com o carrinho parado).
      const { data: store } = await supabase
        .from('public_companies')
        .select('status, category, is_open, opening_time, closing_time, days_open,weekly_hours, accept_orders_outside_hours')
        .eq('id', businessId)
        .maybeSingle();

      const advance = !isServiceOrder && !isCompanyCurrentlyOpen(store) && store?.status==='aprovado' && store?.accept_orders_outside_hours===true;
      if ((!isServiceOrder && !isCompanyCurrentlyOpen(store) && !advance) || (isServiceOrder && (store?.status !== 'aprovado' || !store?.is_open))) {
        toast.error('A loja está fechada e não recebe pedidos antecipados.');
        return;
      }
      if(advance && !advanceConsent) { setAdvanceCheckout(true); toast.error('Confirme o atendimento após a próxima abertura antes de continuar.'); return; }
      if (!isServiceOrder && !isPickup && (pricingSettings?.extra_km_fee ?? 0) > 0 && deliveryQuote.source === 'base') {
        throw new Error('Não foi possível calcular a distância de entrega. Confirme sua localização.');
      }

      const fullAddress = isServiceOrder
        ? 'Atendimento de serviço — detalhes combinados pelo chat do pedido'
        : isPickup ? ''
        : `${address.address}, ${address.address_number}${address.address_complement ? `, ${address.address_complement}` : ''} - ${address.neighborhood}, ${address.city}/${address.state}`;

      // Sonda leve antes de criar o pedido: evita uma etapa de checkout perdida
      // quando o último tamanho acabou enquanto o cliente montava o carrinho.
      // A garantia final continua no trigger atômico do PostgreSQL.
      const wantedVariants = new Map<string,number>();
      for (const item of items) {
        const variantId=item.selectedVariation?.id;
        if(!variantId || item.product.itemType==='service' || usesFoodProductAvailability(store?.category,item.product.imageMeta)) continue;
        wantedVariants.set(variantId,(wantedVariants.get(variantId)||0)+item.quantity);
      }
      if(wantedVariants.size){
        const {data:latestVariants,error:latestError}=await supabase.from('product_variations')
          .select('id,name,stock,is_available').in('id',[...wantedVariants.keys()]);
        if(latestError)throw new Error('Não foi possível conferir o estoque dos tamanhos. Tente novamente.');
        for (const [id,wanted] of wantedVariants) {
          const variant=(latestVariants||[]).find(v=>v.id===id);
          if(!variant || !variant.is_available || (variant.stock!=null && variant.stock<wanted)) {
            throw new Error(`A opção ${variant?.name||'selecionada'} está esgotada ou tem menos unidades disponíveis. Atualize o carrinho.`);
          }
        }
      }

      const order = await orderService.create({
        companyId: businessId,
        items: items.map(item => ({
          productId: item.product.id,
          quantity: item.quantity,
          price: item.totalPrice / item.quantity,
          variationId: item.selectedVariation?.id,
          addons: item.selectedAddons,
          notes: item.notes
        })),
        deliveryAddress: fullAddress,
        deliveryAddressParts: isServiceOrder || isPickup ? undefined : {
          street:address.address,number:address.address_number,complement:address.address_complement,
          neighborhood:address.neighborhood,postalCode:address.postal_code,city:address.city,state:address.state
        },
        deliveryLocation: isServiceOrder || isPickup ? null : deliveryLocation,
        deliveryFee: effectiveDeliveryFee,
        fulfillmentType: isServiceOrder ? 'service' : fulfillmentChoice,
        scheduledStartAt: isServiceOrder ? selectedSlot?.slot_start : undefined,
        scheduledEndAt: isServiceOrder ? selectedSlot?.slot_end : undefined,
        paymentMethod: paymentMethod,
        notes: undefined,
        advanceConsent: advance && advanceConsent
      });

      toast.success('Pedido criado com sucesso!');
      // Ao concluir, o carrinho precisa ser limpo sem acionar a proteção que
      // redireciona carrinhos vazios para o início antes da tela de pagamento.
      completedOrderRef.current = true;
      clearCart();
      navigate(`/payment/${order.id}`, { replace: true });
    } catch (error: any) {
      console.error('Error creating order:', error);
      toast.error(error.message || 'Erro ao criar pedido');
    } finally {
      setIsProcessing(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  const total = checkoutTotalCents / 100;

  return (
    <div className="container max-w-3xl mx-auto py-4 pb-24 lg:pb-4">
      {/* Progress Steps */}
      <div className="mb-8">
        <div className="flex items-center justify-between">
          {steps.map((step, index) => (
            <div key={step.id} className="flex items-center">
              <button
                onClick={() => goToStep(index)}
                disabled={index > currentStep}
                className={`flex items-center gap-2 ${
                  index <= currentStep ? 'cursor-pointer' : 'cursor-not-allowed'
                }`}
              >
                <div className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
                  index < currentStep 
                    ? 'bg-success text-foreground' 
                    : index === currentStep 
                      ? 'bg-primary text-foreground' 
                      : 'bg-muted text-muted-foreground'
                }`}>
                  {index < currentStep ? (
                    <CheckCircle className="h-5 w-5" />
                  ) : (
                    index + 1
                  )}
                </div>
                <span className={`hidden sm:block text-sm font-medium ${
                  index === currentStep ? 'text-foreground' : 'text-muted-foreground'
                }`}>
                  {step.label}
                </span>
              </button>
              {index < steps.length - 1 && (
                <div className={`mx-2 h-0.5 w-8 sm:w-16 rounded ${
                  index < currentStep ? 'bg-success' : 'bg-muted'
                }`} />
              )}
            </div>
          ))}
        </div>
      </div>

      <AnimatePresence mode="wait">
        {/* Step 1: Cart */}
        {currentStep === 0 && (
          <motion.div
            key="cart"
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className="space-y-4"
          >
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ShoppingCart className="h-5 w-5" />
                  Seu Carrinho
                </CardTitle>
              </CardHeader>
              <CardContent>
                {items.length === 0 ? (
                  <div className="py-12 text-center">
                    <div className="flex h-20 w-20 mx-auto items-center justify-center rounded-full bg-muted mb-4">
                      <ShoppingCart className="h-10 w-10 text-muted-foreground" />
                    </div>
                    <h3 className="text-lg font-semibold">Seu carrinho está vazio</h3>
                    <p className="text-muted-foreground mt-1">Adicione produtos de uma loja para continuar</p>
                    <Button className="mt-4" asChild>
                      <Link to="/">Ver lojas</Link>
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {items.map((item, index) => (
                      <div key={index} className="flex items-start gap-4 rounded-lg border p-4">
                        <div className="h-16 w-16 shrink-0 rounded-lg bg-muted flex items-center justify-center text-2xl">
                          {item.product.image ? (
                            <AdaptiveProductImage src={item.product.image} alt={item.product.name} className="rounded-lg" />
                          ) : (
                            '🍽️'
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="font-semibold truncate">{item.product.name}</h3>
                          {item.selectedVariation && (
                            <p className="text-sm text-muted-foreground">
                              {item.selectedVariation.name}
                            </p>
                          )}
                          {item.selectedAddons && item.selectedAddons.length > 0 && (
                            <p className="text-sm text-muted-foreground">
                              + {Object.entries(item.selectedAddons.reduce<Record<string, {name:string,qty:number}>>((acc,a)=>{acc[a.id]??={name:a.name,qty:0};acc[a.id].qty++;return acc;},{})).map(([,v])=>v.qty>1?`${v.qty}× ${v.name}`:v.name).join(', ')}
                            </p>
                          )}
                          {item.notes && (
                            <p className="mt-1 text-xs text-muted-foreground">Observação: {item.notes}</p>
                          )}
                          <p className="mt-1 font-bold text-primary">
                            {formatPrice(item.totalPrice)}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-2">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => removeItem(index)}
                            className="h-8 w-8 text-destructive hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-8 w-8"
                              onClick={() => updateQuantity(index, item.quantity - 1)}
                            >
                              <Minus className="h-3 w-3" />
                            </Button>
                            <span className="w-8 text-center text-sm font-medium">{item.quantity}</span>
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-8 w-8"
                              onClick={() => updateQuantity(index, item.quantity + 1)}
                            >
                              <Plus className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {!isServiceOrder && upsellRecommendations.length>0&&items.length>0&&(
              <Card className="overflow-hidden border-primary/20">
                <CardHeader><CardTitle className="text-lg">Que tal completar seu pedido?</CardTitle><CardDescription>Bebidas e sobremesas da mesma loja, Veja as opções e escolha como adicionar ao pedido.</CardDescription></CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2">
                  {upsellRecommendations.map(p=><div key={p.id} className="flex items-center gap-3 rounded-xl border p-3">
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-muted">{p.image?<AdaptiveProductImage src={p.image} alt={p.name} />:<span className="flex h-full items-center justify-center">🍹</span>}</div>
                    <div className="min-w-0 flex-1"><div className="line-clamp-2 text-sm font-semibold">{p.name}</div><div className="text-sm text-primary font-bold">{formatPrice(p.price)}</div></div>
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/store/${p.companyId}?product=${p.id}`} aria-label={`Ver opções de ${p.name}`}>Ver opções</Link>
                    </Button>
                  </div>)}
                </CardContent>
              </Card>
            )}
            {!isServiceOrder && items.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Como deseja receber?</CardTitle>
                  <CardDescription>Escolha a opção mais confortável antes de calcular o pagamento.</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2">
                  <button type="button" onClick={() => setFulfillmentChoice('delivery')} className={`rounded-2xl border-2 p-4 text-left transition ${fulfillmentChoice === 'delivery' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'}`}>
                    <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10"><Truck className="h-5 w-5 text-primary" /></span><div><p className="font-semibold">Receber no endereço</p><p className="text-sm text-muted-foreground">Entrega calculada pela rota</p></div></div>
                  </button>
                  <button type="button" onClick={() => { setFulfillmentChoice('pickup'); setDeliveryLocation(null); }} className={`rounded-2xl border-2 p-4 text-left transition ${fulfillmentChoice === 'pickup' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'}`}>
                    <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-500/10"><Store className="h-5 w-5 text-emerald-600" /></span><div><p className="font-semibold">Retirar no local</p><p className="text-sm text-muted-foreground">Sem taxa de entrega</p></div></div>
                  </button>
                </CardContent>
              </Card>
            )}

            {isServiceOrder && items.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><CalendarDays className="h-5 w-5" />Agendar atendimento</CardTitle>
                  <CardDescription>Somente horários livres dentro do funcionamento do estabelecimento são exibidos. Duração prevista: {serviceDurationMinutes} minutos.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="appointment-date">Data do atendimento *</Label>
                    <Input
                      id="appointment-date"
                      type="date"
                      min={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })}
                      value={appointmentDate}
                      onChange={event => setAppointmentDate(event.target.value)}
                    />
                  </div>
                  {slotsLoading ? (
                    <p className="text-sm text-muted-foreground">Consultando agenda...</p>
                  ) : appointmentDate && appointmentSlots.length === 0 ? (
                    <p className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">Não há horários disponíveis nesta data. Escolha outro dia.</p>
                  ) : (
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {appointmentSlots.map(slot => {
                        const label = new Date(slot.slot_start).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
                        const selected = selectedSlot?.slot_start === slot.slot_start;
                        return <Button key={slot.slot_start} type="button" size="sm" variant={selected ? 'default' : 'outline'} onClick={() => setSelectedSlot(slot)}>
                          <Clock3 className="mr-1 h-3.5 w-3.5" />{label}
                        </Button>;
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {items.length > 0 && (
              <>
                <Card>
                  <CardContent className="pt-6">
                    <div className="space-y-2">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span>{formatPrice(subtotal)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground flex items-center gap-1">
                          <Truck className="h-4 w-4" />
                          {isPickup ? 'Retirada no local' : 'Taxa de entrega'}
                        </span>
                        <span>{isServiceOrder ? 'Não se aplica' : isPickup ? 'Grátis' : formatPrice(effectiveDeliveryFee)}</span>
                      </div>
                      <div className="flex justify-between"><span className="text-muted-foreground">Tarifa de processamento</span><span>{formatPrice(serviceFeeCents / 100)}</span></div>
                      <Separator />
                      <div className="flex justify-between text-lg font-bold">
                        <span>Total a pagar</span>
                        <span className="text-primary">{formatPrice(total)}</span>
                      </div>
                    </div>

                    {onlinePaymentSelected && total < ASAAS_MIN_VALUE && (
                      <div className="mt-3 flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2.5 border border-warning/30">
                        <AlertCircle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                        <p className="text-xs text-warning-foreground">
                          Valor mínimo para pagamento é <strong>{formatPrice(ASAAS_MIN_VALUE)}</strong>.
                          Faltam <strong>{formatPrice(ASAAS_MIN_VALUE - total)}</strong> para atingir o mínimo.
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Button
                  onClick={handleContinueToAddress}
                  disabled={checkingProfile}
                  className="w-full"
                  size="lg"
                >
                  {isServiceOrder ? 'Continuar para Pagamento' : isPickup ? 'Continuar com a Retirada' : 'Continuar para Endereço'}
                  <ChevronRight className="ml-2 h-4 w-4" />
                </Button>
              </>
            )}
          </motion.div>
        )}

        {/* Step 2: Address */}
        {currentStep === 1 && (
          <motion.div
            key="address"
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className="space-y-4"
          >
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <User className="h-5 w-5" />
                  Dados Pessoais
                </CardTitle>
                <CardDescription>
                  Informações necessárias para realizar seu pedido
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="cpf">CPF *</Label>
                    <Input
                      id="cpf"
                      value={cpf}
                      onChange={(e) => {
                        setCpf(formatCPF(e.target.value));
                        setErrors(prev => ({ ...prev, cpf: '' }));
                      }}
                      placeholder="000.000.000-00"
                      maxLength={14}
                      className={errors.cpf ? 'border-destructive' : ''}
                    />
                    {errors.cpf && (
                      <p className="text-xs text-destructive">{errors.cpf}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="phone">Telefone *</Label>
                    <Input
                      id="phone"
                      value={phone}
                      onChange={(e) => {
                        setPhone(formatPhone(e.target.value));
                        setErrors(prev => ({ ...prev, phone: '' }));
                      }}
                      placeholder="(00) 00000-0000"
                      maxLength={15}
                      className={errors.phone ? 'border-destructive' : ''}
                    />
                    {errors.phone && (
                      <p className="text-xs text-destructive">{errors.phone}</p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {!isPickup ? <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MapPin className="h-5 w-5" />
                  Endereço de Entrega
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="postal_code">CEP *</Label>
                    <div className="relative">
                      <Input
                        id="postal_code"
                        value={address.postal_code}
                        onChange={(e) => handleCepChange(e.target.value)}
                        placeholder="00000-000"
                        maxLength={9}
                        className={errors.postal_code ? 'border-destructive' : ''}
                      />
                      {cepLoading && (
                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                          <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                        </div>
                      )}
                    </div>
                    {errors.postal_code && (
                      <p className="text-xs text-destructive">{errors.postal_code}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="city">Cidade *</Label>
                    <Input
                      id="city"
                      value={address.city}
                      onChange={(e) => setAddress(prev => ({ ...prev, city: e.target.value }))}
                      className={errors.city ? 'border-destructive' : ''}
                    />
                    {errors.city && (
                      <p className="text-xs text-destructive">{errors.city}</p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="address">Endereço *</Label>
                  <Input
                    id="address"
                    value={address.address}
                    onChange={(e) => {
                      setAddress(prev => ({ ...prev, address: e.target.value }));
                      setErrors(prev => ({ ...prev, address: '' }));
                    }}
                    placeholder="Rua, Avenida, etc."
                    className={errors.address ? 'border-destructive' : ''}
                  />
                  {errors.address && (
                    <p className="text-xs text-destructive">{errors.address}</p>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="address_number">Número *</Label>
                    <Input
                      id="address_number"
                      value={address.address_number}
                      onChange={(e) => {
                        setAddress(prev => ({ ...prev, address_number: e.target.value }));
                        setErrors(prev => ({ ...prev, address_number: '' }));
                      }}
                      placeholder="123"
                      className={errors.address_number ? 'border-destructive' : ''}
                    />
                    {errors.address_number && (
                      <p className="text-xs text-destructive">{errors.address_number}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="address_complement">Complemento</Label>
                    <Input
                      id="address_complement"
                      value={address.address_complement || ''}
                      onChange={(e) => setAddress(prev => ({ ...prev, address_complement: e.target.value }))}
                      placeholder="Apto, Bloco..."
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="neighborhood">Bairro</Label>
                    <Input
                      id="neighborhood"
                      value={address.neighborhood}
                      onChange={(e) => setAddress(prev => ({ ...prev, neighborhood: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="state">Estado *</Label>
                    <Input
                      id="state"
                      value={address.state}
                      onChange={(e) => {
                        setAddress(prev => ({ ...prev, state: e.target.value.toUpperCase() }));
                        setErrors(prev => ({ ...prev, state: '' }));
                      }}
                      placeholder="UF"
                      maxLength={2}
                      className={errors.state ? 'border-destructive' : ''}
                    />
                    {errors.state && (
                      <p className="text-xs text-destructive">{errors.state}</p>
                    )}
                  </div>
                </div>
                {!isServiceOrder && (
                  <div className="rounded-lg border p-3 space-y-2">
                    <p className="text-sm font-medium">Usar localização atual (opcional)</p>
                    <p className="text-xs text-muted-foreground">Não é necessário estar no endereço de entrega. Use esta opção somente se o pedido for entregue exatamente onde você está agora; caso contrário, o endereço preenchido acima será usado normalmente.</p>
                    <Button type="button" variant="outline" onClick={confirmDeliveryLocation} disabled={locating}>
                      {locating ? 'Localizando...' : deliveryLocation ? 'Localização confirmada · Atualizar' : 'Autorizar localização'}
                    </Button>
                    {deliveryQuote.estimatedRouteKm != null && <p className="text-xs text-muted-foreground">Distância pela rota: {deliveryQuote.estimatedRouteKm.toFixed(1)} km · <a className="underline" href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Powered by Geoapify</a></p>}
                    {deliveryQuote.estimatedRouteKm != null && ['street', 'postcode'].includes(deliveryQuote.locationPrecision || '') && <p className="text-xs text-amber-700">O provedor localizou a região da rua/CEP. O endereço completo continuará sendo enviado ao entregador.</p>}
                  </div>
                )}
              </CardContent>
            </Card> : <Card className="border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/10">
              <CardHeader><CardTitle className="flex items-center gap-2"><Store className="h-5 w-5 text-emerald-600" />Retirada no estabelecimento</CardTitle><CardDescription>Não é necessário informar endereço de entrega e nenhuma taxa de frete será cobrada.</CardDescription></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="font-semibold">{storeDetails?.name || 'Estabelecimento'}</p>
                <p className="text-muted-foreground">{[storeDetails?.address, storeDetails?.city, storeDetails?.state].filter(Boolean).join(' - ') || 'O endereço da loja aparecerá no acompanhamento do pedido.'}</p>
                {storeDetails?.phone && <p className="text-muted-foreground">Telefone: {storeDetails.phone}</p>}
                <p className="rounded-lg bg-background p-3 text-xs">Quando o pedido estiver pronto, apresente o código exibido no aplicativo. A loja somente concluirá a retirada com esse código.</p>
              </CardContent>
            </Card>}

            <div className="flex gap-3">
              <Button
                variant="outline"
                onClick={() => setCurrentStep(0)}
                className="flex-1"
              >
                <ArrowLeft className="mr-2 h-4 w-4" />
                Voltar
              </Button>
              <Button
                onClick={handleContinueToPayment}
                className="flex-1"
              >
                Continuar para Pagamento
                <ChevronRight className="ml-2 h-4 w-4" />
              </Button>
            </div>
          </motion.div>
        )}

        {/* Step 3: Payment */}
        {currentStep === 2 && (
          <motion.div
            key="payment"
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className="space-y-4"
          >
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CreditCard className="h-5 w-5" />
                  Forma de Pagamento
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <label className={`flex cursor-pointer items-center gap-4 rounded-xl border-2 p-4 transition-all ${
                  paymentMethod === 'pix' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'
                }`}>
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === 'pix'}
                    onChange={() => setPaymentMethod('pix')}
                    className="sr-only"
                  />
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-success/20">
                    <QrCode className="h-6 w-6 text-success" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold">PIX</p>
                    <p className="text-sm text-muted-foreground">Pagamento instantâneo</p>
                  </div>
                  {paymentMethod === 'pix' && (
                    <CheckCircle className="h-5 w-5 text-primary" />
                  )}
                </label>

                <label className={`flex cursor-pointer items-center gap-4 rounded-xl border-2 p-4 transition-all ${
                  paymentMethod === 'card' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'
                }`}>
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === 'card'}
                    onChange={() => setPaymentMethod('card')}
                    className="sr-only"
                  />
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-blue-500/20">
                    <CreditCard className="h-6 w-6 text-blue-500" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold">Cartão de Crédito/Débito</p>
                    <p className="text-sm text-muted-foreground">Aprovação imediata</p>
                  </div>
                  {paymentMethod === 'card' && (
                    <CheckCircle className="h-5 w-5 text-primary" />
                  )}
                </label>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Resumo do Pedido</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2 text-sm">
                  {items.map((item, index) => (
                    <div key={index} className="flex justify-between">
                      <span className="text-muted-foreground">
                        {item.quantity}x {item.product.name}
                      </span>
                      <span>{formatPrice(item.totalPrice)}</span>
                    </div>
                  ))}
                </div>
                <Separator />
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span>{formatPrice(subtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Taxa de entrega</span>
                    <span>{isServiceOrder ? 'Não se aplica' : formatPrice(effectiveDeliveryFee)}</span>
                  </div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Tarifa de processamento</span><span>{formatPrice(serviceFeeCents / 100)}</span></div>
                  <Separator />
                  <div className="flex justify-between text-lg font-bold">
                    <span>Total a pagar</span>
                    <span className="text-primary">{formatPrice(total)}</span>
                  </div>
                </div>

                {onlinePaymentSelected && total < ASAAS_MIN_VALUE && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2.5 border border-warning/30">
                    <AlertCircle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                    <p className="text-xs text-warning-foreground">
                      Valor mínimo é <strong>{formatPrice(ASAAS_MIN_VALUE)}</strong>.
                      Faltam <strong>{formatPrice(ASAAS_MIN_VALUE - total)}</strong>. Volte e adicione mais itens.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            {!isServiceOrder && (advanceEligible || advanceCheckout) && (
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input type="checkbox" checked={advanceConsent} onChange={e=>setAdvanceConsent(e.target.checked)} className="mt-1" />
                  <span>Se a loja estiver fechada e aceitar pedidos antecipados, autorizo o pagamento agora e entendo que o preparo e a entrega só ocorrerão depois da próxima abertura e da confirmação da loja.</span>
                </label>
                {advanceCheckout && !advanceConsent && <p className="mt-2 text-destructive">Marque esta confirmação para realizar o pedido antecipado.</p>}
              </div>
            )}
            <div className="flex gap-3">
              <Button
                variant="outline"
                onClick={() => setCurrentStep(isServiceOrder ? 0 : 1)}
                className="flex-1"
              >
                <ArrowLeft className="mr-2 h-4 w-4" />
                Voltar
              </Button>
              <Button
                onClick={handleFinalizeOrder}
                disabled={isProcessing || (onlinePaymentSelected && total < ASAAS_MIN_VALUE)}
                className="flex-1"
                size="lg"
              >
                {isProcessing ? (
                  <>
                    <div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent" />
                    Processando...
                  </>
                ) : onlinePaymentSelected && total < ASAAS_MIN_VALUE ? (
                  `Mínimo ${formatPrice(ASAAS_MIN_VALUE)}`
                ) : (
                  `Confirmar pedido - ${formatPrice(total)}`
                )}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
