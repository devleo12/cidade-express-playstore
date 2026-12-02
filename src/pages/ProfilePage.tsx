import { ChangePasswordCard } from '@/components/security/ChangePasswordCard';
import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  User,
  Mail,
  Phone,
  MapPin,
  Camera,
  Save,
  ArrowLeft,
  AlertCircle,
  CheckCircle,
  Home,
  Building,
  Edit3,
  Trash2
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Separator } from '@/components/ui/separator';
import AvatarUpload from '@/components/AvatarUpload';
import { AccountDeletionDialog } from '@/components/AccountDeletionDialog';

interface UserProfile {
  id: string;
  name: string;
  email: string;
  phone?: string;
  cpf?: string;
  avatar_url?: string;
}

interface ProfileData {
  first_name?: string;
  last_name?: string;
  phone?: string;
  cpf?: string;
  postal_code?: string;
  address?: string;
  address_number?: string;
  address_complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  avatar_url?: string;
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

  // Verificar se todos os dígitos são iguais
  if (/^(\d)\1+$/.test(numbers)) return false;

  // Validar dígitos verificadores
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

export default function ProfilePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const finishCheckout = searchParams.get('checkout') === '1';
  const [tab, setTab] = useState('personal');
  const [birthDate, setBirthDate] = useState('');
  const [birthDateChanged, setBirthDateChanged] = useState(false);
  const [customerProfile, setCustomerProfile] = useState(false);
  const [checkoutMissing, setCheckoutMissing] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [profile, setProfile] = useState<ProfileData>({});
  const [savedCards, setSavedCards] = useState<Array<{id:string;brand:string;last4:string;expiry_month:string;expiry_year:string}>>([]);
  const [cardsLoading, setCardsLoading] = useState(false);

  // Validation state
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [cepLoading, setCepLoading] = useState(false);

  useEffect(() => {
    loadProfile();
    void loadSavedCards();
  }, []);

  const loadSavedCards = async () => {
    setCardsLoading(true);
    try {
      const {data,error}=await supabase.functions.invoke('manage-saved-cards',{body:{action:'list'}});
      if(error||!Array.isArray(data?.cards)) throw new Error('Cartões indisponíveis');
      setSavedCards(data.cards);
    } catch { setSavedCards([]); } finally { setCardsLoading(false); }
  };
  const removeSavedCard = async (id: string) => {
    if (!window.confirm('Remover este cartão salvo?')) return;
    try {
      const {data,error}=await supabase.functions.invoke('manage-saved-cards',{body:{action:'delete',id}});
      if(error||!data?.ok) throw new Error('Falha ao remover cartão');
      setSavedCards(cards=>cards.filter(card=>card.id!==id));
      toast.success('Cartão removido.');
    } catch { toast.error('Não foi possível remover o cartão.'); }
  };

  const loadProfile = async () => {
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) {
        navigate('/login');
        return;
      }

      // Load user data from users table
      const { data: userData, error: userError } = await supabase
        .from('users')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();

      if (userError) throw userError;

      // Se usuário não existe na tabela users, usa dados do auth
      const user = userData || {
        id: authUser.id,
        name: authUser.user_metadata?.name || authUser.email?.split('@')[0] || 'Usuário',
        email: authUser.email,
        phone: authUser.user_metadata?.phone,
        cpf: authUser.user_metadata?.cpf,
        avatar_url: null
      };

      // Load profile data
      const { data: profileData } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();

      const isCustomer = userData?.user_type === 'client' || finishCheckout;
      setCustomerProfile(isCustomer);
      if (isCustomer) {
        const { data, error } = await supabase.rpc('ce_my_birth_date');
        if (error) throw error;
        setBirthDate(data || '');
        if (finishCheckout) {
          const { data: missing, error: missingError } = await supabase.rpc('ce_my_checkout_missing_fields');
          if (missingError) throw missingError;
          setCheckoutMissing(missing || []);
          if (missing?.length === 1 && missing[0] === 'Endereço completo') setTab('address');
        }
      }

      setUser({
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        cpf: user.cpf,
        avatar_url: user.avatar_url || profileData?.avatar_url
      });

      setProfile({
        first_name: profileData?.first_name || authUser.user_metadata?.first_name || '',
        last_name: profileData?.last_name || authUser.user_metadata?.last_name || '',
        phone: profileData?.phone || user.phone || '',
        cpf: profileData?.cpf || user.cpf || '',
        postal_code: profileData?.postal_code || authUser.user_metadata?.cep || '',
        address: profileData?.address || userData?.address || authUser.user_metadata?.address || '',
        address_number: profileData?.address_number || authUser.user_metadata?.address_number || '',
        address_complement: profileData?.address_complement || authUser.user_metadata?.address_complement || '',
        neighborhood: profileData?.neighborhood || authUser.user_metadata?.neighborhood || '',
        city: profileData?.city || userData?.city || authUser.user_metadata?.city || '',
        state: profileData?.state || userData?.state || authUser.user_metadata?.state || '',
        avatar_url: profileData?.avatar_url || ''
      });
    } catch (error) {
      console.error('Error loading profile:', error);
      toast.error('Erro ao carregar perfil');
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

      setProfile(prev => ({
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
    setProfile(prev => ({ ...prev, postal_code: formatted }));

    if (formatted.replace(/\D/g, '').length === 8) {
      searchCep(formatted);
    }
  };

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!user?.name?.trim()) {
      newErrors.name = 'Nome é obrigatório';
    }

    if (customerProfile && birthDateChanged && (!birthDate || birthDate < '1900-01-01')) {
      newErrors.birthDate = 'Informe uma data de nascimento válida';
    }

    if (profile.cpf) {
      const cpfNumbers = profile.cpf.replace(/\D/g, '');
      if (cpfNumbers.length !== 11) {
        newErrors.cpf = 'CPF deve ter 11 dígitos';
      } else if (!validateCPF(profile.cpf)) {
        newErrors.cpf = 'CPF inválido';
      }
    }

    if (profile.phone) {
      const phoneNumbers = profile.phone.replace(/\D/g, '');
      if (phoneNumbers.length < 10 || phoneNumbers.length > 11) {
        newErrors.phone = 'Telefone inválido';
      }
    }

    if (profile.postal_code) {
      const cepNumbers = profile.postal_code.replace(/\D/g, '');
      if (cepNumbers.length !== 8) {
        newErrors.postal_code = 'CEP deve ter 8 dígitos';
      }
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSaveProfile = async () => {
    if (!validateForm()) {
      toast.error('Verifique os campos em vermelho');
      return;
    }

    setIsSaving(true);
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) throw new Error('Usuário não autenticado');

      // Update users table
      const { error: userError } = await supabase
        .from('users')
        .update({
          name: user?.name,
          phone: profile.phone,
          cpf: profile.cpf,
          address: profile.address,
          city: profile.city,
          state: profile.state,
          city_locked: Boolean(profile.city && profile.state),
        })
        .eq('id', authUser.id);

      if (userError) throw userError;

      // Update or create profile
      const { error: profileError } = await supabase
        .from('profiles')
        .upsert({
          id: authUser.id,
          first_name: profile.first_name,
          last_name: profile.last_name,
          phone: profile.phone,
          cpf: profile.cpf,
          postal_code: profile.postal_code,
          address: profile.address,
          address_number: profile.address_number,
          address_complement: profile.address_complement,
          neighborhood: profile.neighborhood,
          city: profile.city,
          state: profile.state,
          avatar_url: profile.avatar_url,
          updated_at: new Date().toISOString()
        });

      if (profileError) throw profileError;

      if (customerProfile && birthDateChanged) {
        const { error } = await supabase.rpc('ce_save_my_birth_date', { p_birth_date: birthDate });
        if (error) throw error;
        setBirthDateChanged(false);
      }

      const { error: authError } = await supabase.auth.updateUser({
        data: {
          name: user?.name,
          avatar_url: profile.avatar_url,
          phone: profile.phone,
          city: profile.city,
          state: profile.state,
          cep: profile.postal_code,
          address: profile.address,
          address_number: profile.address_number,
          neighborhood: profile.neighborhood,
          address_complement: profile.address_complement,
        }
      });
      if (authError) throw authError;
      window.dispatchEvent(new Event('cidade-express:profile-updated'));

      toast.success('Perfil atualizado com sucesso!');
      if (finishCheckout) {
        const { data: missing, error } = await supabase.rpc('ce_my_checkout_missing_fields');
        if (error) throw error;
        setCheckoutMissing(missing || []);
        if (!missing?.length) navigate('/cart');
        else setTab(missing.includes('CPF') || missing.includes('Data de nascimento') ? 'personal' : 'address');
      }
    } catch (error) {
      console.error('Error saving profile:', error);
      toast.error('Erro ao salvar perfil');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAvatarUpload = async (url: string) => {
    setProfile(prev => ({ ...prev, avatar_url: url }));

    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) return;

      await supabase
        .from('profiles')
        .update({ avatar_url: url })
        .eq('id', authUser.id);
      await supabase.from('users').update({ avatar_url: url }).eq('id', authUser.id);
      window.dispatchEvent(new Event('cidade-express:profile-updated'));
    } catch (error) {
      console.error('Error updating avatar:', error);
    }
  };

  const isProfileComplete = (): boolean => {
    return !!(
      profile.cpf &&
      profile.postal_code &&
      profile.address &&
      profile.address_number &&
      profile.city &&
      profile.state
    );
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="container max-w-4xl py-8">
      <button
        onClick={() => navigate(-1)}
        className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Voltar
      </button>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-6"
      >
        {/* Profile Header */}
        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <div className="relative">
                <Avatar className="h-24 w-24">
                  <AvatarImage src={profile.avatar_url} />
                  <AvatarFallback className="text-2xl">
                    {user?.name?.charAt(0).toUpperCase() || 'U'}
                  </AvatarFallback>
                </Avatar>
                <div className="absolute -bottom-1 -right-1">
                  <AvatarUpload
                    currentAvatarUrl={profile.avatar_url}
                    onUpload={handleAvatarUpload}
                    userName={user?.name}
                  />
                </div>
              </div>
              <div className="flex-1 text-center sm:text-left">
                <h1 className="text-2xl font-bold">{user?.name}</h1>
                <p className="text-muted-foreground">{user?.email}</p>
                <div className="mt-2 flex flex-wrap justify-center gap-2 sm:justify-start">
                  {isProfileComplete() ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-3 py-1 text-xs font-medium text-success">
                      <CheckCircle className="h-3 w-3" />
                      Perfil completo
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-warning/10 px-3 py-1 text-xs font-medium text-warning">
                      <AlertCircle className="h-3 w-3" />
                      Complete seus dados pessoais
                    </span>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Tabs */}
        {finishCheckout && (
          <div className="rounded-lg border bg-muted p-4 text-sm" role="status">
            {checkoutMissing.length
              ? `Complete o cadastro para comprar. Falta preencher ${checkoutMissing.join(', ')}.`
              : 'Confira e salve seus dados para voltar ao carrinho.'}
          </div>
        )}
        <Tabs value={tab} onValueChange={setTab} className="w-full">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="personal">Dados Pessoais</TabsTrigger>
            <TabsTrigger value="address">Endereço</TabsTrigger>
            <TabsTrigger value="security">Segurança</TabsTrigger>
          </TabsList>

          {/* Personal Data Tab */}
          <TabsContent value="personal" className="mt-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <User className="h-5 w-5" />
                  Dados Pessoais
                </CardTitle>
                <CardDescription>
                  Mantenha seus dados atualizados para uma melhor experiência
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="name">Nome completo *</Label>
                    <Input
                      id="name"
                      value={user?.name || ''}
                      onChange={(e) => setUser(prev => prev ? { ...prev, name: e.target.value } : null)}
                      placeholder="Seu nome completo"
                    />
                    {errors.name && (
                      <p className="text-xs text-destructive">{errors.name}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      value={user?.email || ''}
                      disabled
                      className="bg-muted"
                    />
                    <p className="text-xs text-muted-foreground">
                      O email não pode ser alterado
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="phone">
                      <div className="flex items-center gap-2">
                        <Phone className="h-4 w-4" />
                        Telefone
                      </div>
                    </Label>
                    <Input
                      id="phone"
                      value={profile.phone || ''}
                      onChange={(e) => setProfile(prev => ({ ...prev, phone: formatPhone(e.target.value) }))}
                      placeholder="(00) 00000-0000"
                      maxLength={15}
                    />
                    {errors.phone && (
                      <p className="text-xs text-destructive">{errors.phone}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="cpf">
                      <div className="flex items-center gap-2">
                        <User className="h-4 w-4" />
                        CPF *
                      </div>
                    </Label>
                    <Input
                      id="cpf"
                      value={profile.cpf || ''}
                      onChange={(e) => setProfile(prev => ({ ...prev, cpf: formatCPF(e.target.value) }))}
                      placeholder="000.000.000-00"
                      maxLength={14}
                    />
                    {errors.cpf && (
                      <p className="text-xs text-destructive">{errors.cpf}</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Usado para identificação e segurança da conta
                    </p>
                  </div>
                </div>

                {customerProfile && (
                  <div className="space-y-2">
                    <Label htmlFor="birth-date">Data de nascimento *</Label>
                    <Input id="birth-date" type="date" min="1900-01-01" autoComplete="bday"
                      value={birthDate} onChange={event => {
                        setBirthDate(event.target.value);
                        setBirthDateChanged(true);
                      }} />
                    {errors.birthDate && <p className="text-xs text-destructive">{errors.birthDate}</p>}
                    <p className="text-xs text-muted-foreground">Usada para gerar seu código de recebimento de pedidos.</p>
                  </div>
                )}
                <Button
                  onClick={handleSaveProfile}
                  disabled={isSaving}
                  className="w-full sm:w-auto"
                >
                  {isSaving ? (
                    <>
                      <div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent" />
                      Salvando...
                    </>
                  ) : (
                    <>
                      <Save className="mr-2 h-4 w-4" />
                      Salvar Alterações
                    </>
                  )}
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Address Tab */}
          <TabsContent value="address" className="mt-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MapPin className="h-5 w-5" />
                  Endereço
                </CardTitle>
                <CardDescription>
                  Seu endereço de entrega principal
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="postal_code">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4" />
                        CEP *
                      </div>
                    </Label>
                    <div className="relative">
                      <Input
                        id="postal_code"
                        value={profile.postal_code || ''}
                        onChange={(e) => handleCepChange(e.target.value)}
                        placeholder="00000-000"
                        maxLength={9}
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
                    <p className="text-xs text-muted-foreground">
                      Digite o CEP para preencher automaticamente
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="city">Cidade</Label>
                    <Input
                      id="city"
                      value={profile.city || ''}
                      onChange={(e) => setProfile(prev => ({ ...prev, city: e.target.value }))}
                      placeholder="Sua cidade"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="address">
                    <div className="flex items-center gap-2">
                      <Home className="h-4 w-4" />
                      Endereço *
                    </div>
                  </Label>
                  <Input
                    id="address"
                    value={profile.address || ''}
                    onChange={(e) => setProfile(prev => ({ ...prev, address: e.target.value }))}
                    placeholder="Rua, Avenida, etc."
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="address_number">Número *</Label>
                    <Input
                      id="address_number"
                      value={profile.address_number || ''}
                      onChange={(e) => setProfile(prev => ({ ...prev, address_number: e.target.value }))}
                      placeholder="123"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="address_complement">Complemento</Label>
                    <Input
                      id="address_complement"
                      value={profile.address_complement || ''}
                      onChange={(e) => setProfile(prev => ({ ...prev, address_complement: e.target.value }))}
                      placeholder="Apto, Bloco..."
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="neighborhood">Bairro</Label>
                    <Input
                      id="neighborhood"
                      value={profile.neighborhood || ''}
                      onChange={(e) => setProfile(prev => ({ ...prev, neighborhood: e.target.value }))}
                      placeholder="Seu bairro"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="state">Estado</Label>
                    <Input
                      id="state"
                      value={profile.state || ''}
                      onChange={(e) => setProfile(prev => ({ ...prev, state: e.target.value }))}
                      placeholder="UF"
                      maxLength={2}
                    />
                  </div>
                </div>

                <Button
                  onClick={handleSaveProfile}
                  disabled={isSaving}
                  className="w-full sm:w-auto"
                >
                  {isSaving ? (
                    <>
                      <div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent" />
                      Salvando...
                    </>
                  ) : (
                    <>
                      <Save className="mr-2 h-4 w-4" />
                      Salvar Endereço
                    </>
                  )}
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Security Tab: shared password verification for every account role */}
          <TabsContent value="security" className="mt-6">
            <ChangePasswordCard />
            <Card className="mt-5"><CardHeader><CardTitle className="text-base">Cartões salvos</CardTitle><CardDescription>Somente os últimos quatro dígitos são exibidos. O Cidade Express não salva número completo nem CVV.</CardDescription></CardHeader><CardContent className="space-y-3">
              {cardsLoading ? <p className="text-sm text-muted-foreground">Carregando cartões…</p> : savedCards.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum cartão salvo. Para pagar com cartão, use o formulário seguro no fechamento do pedido.</p> : savedCards.map(card=><div key={card.id} className="flex items-center justify-between gap-3 rounded-lg border p-3"><span className="text-sm">{card.brand} •••• {card.last4} · {card.expiry_month}/{card.expiry_year}</span><Button type="button" variant="outline" size="sm" onClick={()=>void removeSavedCard(card.id)}><Trash2 className="h-4 w-4 mr-1"/>Remover</Button></div>)}
            </CardContent></Card>
          </TabsContent>
        </Tabs>
      </motion.div>
    </div>
  );
}
