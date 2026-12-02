import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/lib/auth-context';
import { User, Store, Bike, ShoppingBag, Utensils, Pill, Flower2, PawPrint, Coffee, Pizza, CheckCircle2 } from 'lucide-react';
import { Logo, LogoAuth } from '@/components/Logo';
import RegisterClientForm, { ClientFormData } from '@/components/auth/RegisterClientForm';
import RegisterCompanyForm, { CompanyFormData } from '@/components/auth/RegisterCompanyForm';
import RegisterCourierForm, { CourierFormData } from '@/components/auth/RegisterCourierForm';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';
import { TurnstileChallenge } from '@/components/security/TurnstileChallenge';
import { friendlyRegistrationError, isDatabaseSignupError } from '@/lib/registration-error';

type UserType = 'client' | 'company' | 'courier';

type CnpjAvailabilityPayload = {
  available?: boolean;
  code?: string;
  error?: string;
};

async function readFunctionPayload(error: unknown): Promise<CnpjAvailabilityPayload> {
  const response = (error as { context?: Response })?.context;
  if (!response) return {};
  try {
    return await response.clone().json();
  } catch {
    return {};
  }
}

async function ensureCompanyCnpjAvailable(cnpj: string): Promise<void> {
  const normalizedCnpj = cnpj.replace(/\D/g, '');
  const { data, error } = await supabase.functions.invoke<CnpjAvailabilityPayload>('lookup-cnpj', {
    body: { cnpj: normalizedCnpj, checkOnly: true },
  });

  if (error) {
    const payload = await readFunctionPayload(error);
    if (payload.code === 'CNPJ_ALREADY_REGISTERED') {
      throw new Error('Este CNPJ já possui uma loja cadastrada. Entre na conta existente ou fale com o suporte.');
    }
    throw new Error(payload.error || 'Não foi possível confirmar o CNPJ agora. Aguarde alguns instantes e tente novamente.');
  }
  if (data?.available === false || data?.code === 'CNPJ_ALREADY_REGISTERED') {
    throw new Error('Este CNPJ já possui uma loja cadastrada. Entre na conta existente ou fale com o suporte.');
  }
}

const features = [
  { icon: ShoppingBag, title: 'Compras Fáceis', description: 'Peça de qualquer lugar' },
  { icon: Bike, title: 'Entregas Rápidas', description: 'Entregadores verificados' },
  { icon: Store, title: 'Lojas Variadas', description: 'Restaurantes, mercados e mais' },
  { icon: Utensils, title: 'Qualidade', description: 'Produtos frescos e de qualidade' },
];

export default function Register() {
  const [searchParams] = useSearchParams();
  const requestedType = searchParams.get('type');
  const [userType, setUserType] = useState<UserType>(requestedType === 'company' || requestedType === 'courier' ? requestedType : 'client');
  const [isLoading, setIsLoading] = useState(false);
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetSignal, setCaptchaResetSignal] = useState(0);
  const { register } = useAuth();
  const navigate = useNavigate();

  const handleClientSubmit = async (data: ClientFormData) => {
    if (!acceptedLegal) { toast.error('Aceite os Termos de Uso, a Política de Privacidade e os Termos de Adesão do Lojista para continuar.'); return; }
    if (!captchaToken) { toast.error('Conclua a verificação de segurança para continuar.'); return; }
    setIsLoading(true);
    try {
      await register({
        name: data.name,
        email: data.email,
        password: data.password,
        phone: data.phone,
        cpf: data.cpf,
        user_type: 'client',
        captchaToken,
        city: data.city,
        state: data.state,
        cep: data.cep,
        address: data.address,
        addressNumber: data.addressNumber,
        neighborhood: data.neighborhood,
        addressComplement: data.addressComplement,
      });
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        toast.success('Cadastro recebido. Confirme seu email para entrar; seus dados já foram salvos.');
        navigate('/login');
      } else {
        navigate('/');
      }
    } finally {
      setCaptchaToken(null);
      setCaptchaResetSignal(value => value + 1);
      setIsLoading(false);
    }
  };

  const handleCompanySubmit = async (data: CompanyFormData) => {
    if (!acceptedLegal) { toast.error('Aceite os Termos de Uso e a Política de Privacidade para continuar.'); return; }
    if (!captchaToken) { toast.error('Conclua a verificação de segurança para continuar.'); return; }
    setIsLoading(true);
    try {
      const companyLoginEmail = data.companyEmail.trim().toLowerCase();

      // O Auth oculta falhas de trigger sob a mensagem genérica
      // "Database error saving new user". Esta verificação informa a causa real
      // antes de iniciar o cadastro e também protege contra tentativas repetidas.
      if (data.companyDocumentType === 'cnpj') await ensureCompanyCnpjAvailable(data.cnpj);
      
      // 1. Criar usuário no Auth
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: companyLoginEmail,
        password: data.password,
        options: {
          captchaToken,
          data: {
            name: data.name,
            cpf: data.cpf.replace(/\D/g, ''),
            phone: data.phone,
            user_type: 'company',
            city: data.city,
            state: data.state,
            cep: data.cep,
            address: data.address,
            address_number: data.addressNumber,
            neighborhood: data.neighborhood,
            address_complement: data.addressComplement,
            company_name: data.companyName,
            cnpj: data.companyDocumentType === 'cnpj' ? data.cnpj.replace(/\D/g, '') : null,
            company_document_type: data.companyDocumentType,
            company_phone: data.companyPhone,
            company_email: data.companyEmail,
            responsible_email: data.email,
            category: data.category,
            delivery_payer: data.deliveryPayer,
            merchant_terms_accepted: true,
            merchant_terms_version: '1.0-2026-11-03',
          }
        }
      });

      if (authError) {
        console.error('[Register] Erro no signUp');
        
        // Uma corrida entre a verificação e o cadastro ainda pode gerar a
        // mensagem genérica do Auth. Verifique novamente para recuperar a causa.
        if (isDatabaseSignupError(authError)) {
          try {
            if (data.companyDocumentType === 'cnpj') await ensureCompanyCnpjAvailable(data.cnpj);
          } catch (availabilityError) {
            if ((availabilityError as Error).message.includes('já possui uma loja')) {
              throw availabilityError;
            }
          }
        }

        throw friendlyRegistrationError(authError, 'company');
      }
      
      if (!authData.user) {
        console.error('[Register] Usuário não retornado após signUp');
        throw new Error('Erro ao criar usuário - dados não retornados');
      }


      if (!authData.session) {
        toast.success('Cadastro recebido. Confirme seu email para entrar; os dados da empresa já foram salvos.');
        navigate('/login');
        return;
      }

      // A sessão retornada pelo signUp já está ativa. Fazer um novo login aqui
      // consumiria outro token CAPTCHA e falharia com a proteção habilitada.
      // Aguardar o trigger criar o registro na tabela users e companies.
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 4. Verificar se o registro na tabela users foi criado
      const { data: userData, error: userError } = await supabase
        .from('users')
        .select('id, user_type')
        .eq('id', authData.user.id)
        .maybeSingle();

      if (userError) {
        console.error('[Register] Erro ao verificar usuário');
        throw new Error('Erro ao verificar cadastro do usuário. Tente novamente.');
      }

      if (!userData) {
        console.error('[Register] Usuário não encontrado na tabela users após cadastro');
        throw new Error('Erro ao verificar cadastro do usuário. Tente novamente.');
      }


      // 5. Atualizar empresa com dados completos
      await supabase
        .from('users')
        .update({
          city: data.city,
          state: data.state,
          cep: data.cep,
          address: data.address,
          address_number: data.addressNumber,
          neighborhood: data.neighborhood,
          address_complement: data.addressComplement,
        })
        .eq('id', authData.user.id);

      const { error: companyError } = await (supabase as any)
        .from('companies')
        .update({
          name: data.companyName,
          cnpj: data.companyDocumentType === 'cnpj' ? data.cnpj.replace(/\D/g, '') : null,
          registration_document_type: data.companyDocumentType,
          phone: data.companyPhone,
          email: data.companyEmail,
          address: [data.address, data.addressNumber, data.neighborhood, data.addressComplement].filter(Boolean).join(', '),
          city: data.city,
          state: data.state,
          cep: data.cep,
          category: data.category,
          delivery_payer: data.deliveryPayer,
        })
        .eq('owner_id', authData.user.id);

      if (companyError) {
        console.error('[Register] Erro ao atualizar empresa');
        
        // Traduzir erros comuns
        if (companyError.code === '23505') {
          if (companyError.message.includes('cnpj')) {
            throw new Error('CNPJ já cadastrado. Use outro CNPJ.');
          }
          if (companyError.message.includes('email')) {
            throw new Error('Email já cadastrado. Use outro email.');
          }
        }
        
        if (companyError.code === '42501') {
          throw new Error('Erro de permissão. Entre em contato com o suporte.');
        }
        
        throw new Error(companyError.message || 'Erro ao salvar dados da empresa');
      }


      // Atualizar o contexto sem repetir login nem consumir outro CAPTCHA.
      await supabase.auth.refreshSession();
      
      toast.success('Cadastro recebido. A loja aguardará análise; os ganhos serão registrados na carteira interna.');
      navigate('/business');
    } finally {
      setCaptchaToken(null);
      setCaptchaResetSignal(value => value + 1);
      setIsLoading(false);
    }
  };

  const handleCourierSubmit = async (data: CourierFormData) => {
    if (!acceptedLegal) { toast.error('Aceite os Termos de Uso e a Política de Privacidade para continuar.'); return; }
    if (!captchaToken) { toast.error('Conclua a verificação de segurança para continuar.'); return; }
    setIsLoading(true);
    try {
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: data.email,
        password: data.password,
        options: {
          captchaToken,
          data: {
            name: data.name,
            phone: data.phone,
            user_type: 'courier',
            cpf: data.cpf.replace(/\D/g, ''),
            city: data.city,
            state: data.state,
            latitude: data.latitude,
            longitude: data.longitude,
            vehicle_type: data.vehicleType,
            cnh_number: data.cnhNumber,
            cnh_category: data.cnhCategory,
            cnh_expiry: data.cnhExpiry,
            vehicle_model: data.vehicleModel,
            vehicle_year: data.vehicleYear,
            vehicle_color: data.vehicleColor,
            placa: data.vehiclePlate,
            bank_name: data.bankName,
            bank_code: data.bankCode,
            bank_agency: data.bankAgency,
            bank_account: data.bankAccount,
            bank_account_type: data.bankAccountType,
            pix_key_type: data.pixKeyType,
            pix_key: data.pixKey,
          }
        }
      });

      if (authError) throw friendlyRegistrationError(authError, 'courier');
      if (!authData.user) throw new Error('Erro ao criar usuário');

      if (!authData.session) {
        toast.success('Cadastro recebido. Confirme seu email para continuar; seus dados já foram salvos.');
        navigate('/login');
        return;
      }

      await new Promise(resolve => setTimeout(resolve, 2000));

      const { error: courierError } = await supabase
        .from('couriers')
        .update({
          nome: data.name,
          telefone: data.phone,
          cpf: data.cpf,
          cnh_number: data.cnhNumber,
          cnh_category: data.cnhCategory,
          cnh_expiry: data.cnhExpiry || null,
          vehicle_type: data.vehicleType,
          vehicle_model: data.vehicleModel,
          vehicle_year: data.vehicleYear ? parseInt(data.vehicleYear) : null,
          vehicle_color: data.vehicleColor,
          placa: data.vehiclePlate,
          bank_name: data.bankName,
          bank_code: data.bankCode,
          bank_agency: data.bankAgency,
          bank_account: data.bankAccount,
          bank_account_type: data.bankAccountType,
          pix_key_type: data.pixKeyType,
          pix_key: data.pixKey,
          city: data.city,
          state: data.state,
          latitude: data.latitude,
          longitude: data.longitude,
          cep: data.cep,
          address: data.address,
          address_number: data.addressNumber,
          neighborhood: data.neighborhood,
          address_complement: data.addressComplement,
        })
        .eq('user_id', authData.user.id);

      if (courierError) throw courierError;

      await supabase
        .from('users')
        .update({
          city: data.city,
          state: data.state,
          latitude: data.latitude,
          longitude: data.longitude,
        })
        .eq('id', authData.user.id);

      // Atualizar o contexto sem repetir login nem consumir outro CAPTCHA.
      await supabase.auth.refreshSession();
      
      toast.warning('Cadastro inicial concluído. Envie os documentos e crie sua carteira antes de solicitar saques.');
      navigate('/driver/documents');
    } finally {
      setCaptchaToken(null);
      setCaptchaResetSignal(value => value + 1);
      setIsLoading(false);
    }
  };

  const userTypes = [
    { 
      value: 'client', 
      label: 'Cliente', 
      icon: User, 
      description: 'Comprar e fazer pedidos',
    },
    { 
      value: 'company', 
      label: 'Empresa', 
      icon: Store, 
      description: 'Vender produtos',
    },
    { 
      value: 'courier', 
      label: 'Entregador', 
      icon: Bike, 
      description: 'Fazer entregas',
    },
  ];

  return (
    <div className="min-h-screen flex bg-background">

      {/* ── Painel esquerdo — form ── */}
      <div className="w-full lg:w-[55%] flex flex-col">

        {/* Top bar */}
        <div className="flex items-center justify-between px-6 py-5 lg:px-10">
          <Logo size="sm" />
          <Link to="/login" className="text-xs font-medium text-muted-foreground hover:text-primary transition-colors">
            Já tenho conta →
          </Link>
        </div>

        {/* Form area */}
        <div className="flex-1 flex items-start justify-center px-6 lg:px-12 py-6 overflow-y-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="w-full max-w-md"
          >
            <div className="mb-6">
              <h1 className="text-2xl font-bold text-foreground font-display">Criar conta</h1>
              <p className="text-sm text-muted-foreground mt-1">Junte-se ao Cidade Express</p>
            </div>

            {/* Tipo de conta */}
            <div className="mb-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Tipo de conta</p>
              <div className="grid grid-cols-3 gap-2.5">
                {userTypes.map((type) => (
                  <button
                    key={type.value}
                    type="button"
                    onClick={() => setUserType(type.value as any)}
                    className={`relative flex flex-col items-center gap-2 rounded-xl border-2 p-3.5 text-center transition-all ${
                      userType === type.value
                        ? 'border-primary bg-primary/8 shadow-sm'
                        : 'border-border bg-card hover:border-primary/40'
                    }`}
                    style={userType === type.value ? { background: 'hsl(var(--primary)/0.08)' } : {}}
                  >
                    {userType === type.value && (
                      <motion.span
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary"
                      >
                        <CheckCircle2 className="h-3 w-3 text-primary-foreground" />
                      </motion.span>
                    )}
                    <div className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
                      userType === type.value ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'
                    }`}>
                      <type.icon className="h-4.5 w-4.5" style={{ width: 18, height: 18 }} />
                    </div>
                    <div>
                      <span className="block text-xs font-semibold text-foreground">{type.label}</span>
                      <span className="block text-[10px] text-muted-foreground leading-tight mt-0.5">{type.description}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Formulário */}
            <div className="auth-system rounded-2xl border bg-card p-5">
              <AnimatePresence mode="wait">
                <motion.div
                  key={userType}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.15 }}
                  className="min-w-0"
                >
                  {userType === 'client'  && <RegisterClientForm  onSubmit={handleClientSubmit}  isLoading={isLoading} />}
                  {userType === 'company' && <RegisterCompanyForm onSubmit={handleCompanySubmit} isLoading={isLoading} />}
                  {userType === 'courier' && <RegisterCourierForm onSubmit={handleCourierSubmit} isLoading={isLoading} />}
                </motion.div>
              </AnimatePresence>
              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
                <input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={acceptedLegal} onChange={event => setAcceptedLegal(event.target.checked)} />
                <span>
                  Li e aceito os <Link className="font-semibold text-primary underline" to="/termos" target="_blank">Termos de Uso</Link> e a <Link className="font-semibold text-primary underline" to="/privacidade" target="_blank">Política de Privacidade</Link>
                  {userType === 'company' && <>; como lojista, também declaro estar ciente e de acordo com os <Link className="font-semibold text-primary underline" to="/termos-lojista" target="_blank">Termos de Adesão do Lojista</Link></>}, incluindo o tratamento descrito na área de <Link className="font-semibold text-primary underline" to="/lgpd" target="_blank">LGPD</Link>.
                </span>
              </label>
              <div className="mt-4">
                <TurnstileChallenge action="signup" onToken={setCaptchaToken} resetSignal={captchaResetSignal} />
              </div>
            </div>

            <p className="mt-5 text-center text-sm text-muted-foreground">
              Já tem uma conta?{' '}
              <Link to="/login" className="font-semibold text-primary hover:underline">
                Entrar
              </Link>
            </p>
          </motion.div>
        </div>
      </div>

      {/* ── Painel direito — brand ── */}
      <div className="hidden lg:flex lg:w-[45%] gradient-brand relative overflow-hidden">
        <div className="absolute inset-0 opacity-10">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="absolute rounded-full border-2 border-white"
              style={{
                width: `${100 + i * 90}px`, height: `${100 + i * 90}px`,
                top: `calc(50% - ${(100 + i * 90) / 2}px)`,
                left: `calc(50% - ${(100 + i * 90) / 2}px)`,
              }}
            />
          ))}
        </div>

        <div className="relative z-10 flex flex-col items-center justify-center w-full p-14 text-white">
          <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.2 }} className="text-center max-w-xs">
            <div className="flex justify-center mb-8">
              <LogoAuth />
            </div>
            <p className="text-white/80 text-sm leading-relaxed">
              Marketplace local completo. Conecte sua loja, comece a entregar ou faça pedidos agora mesmo.
            </p>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
