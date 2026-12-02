import { BusinessCategorySelect } from '@/components/BusinessCategorySelect';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Mail, Lock, Eye, EyeOff, User, Phone, Building, MapPin, FileText, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { useCepSearch } from '@/hooks/use-cep-search';
import { CityStateSelect } from '@/components/CityStateSelect';
import { supabase } from '@/integrations/supabase/client';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { isStrongPassword, passwordPolicyMessage } from '@/lib/password-policy';

interface RegisterCompanyFormProps {
  onSubmit: (data: CompanyFormData) => Promise<void>;
  isLoading: boolean;
}

export interface CompanyFormData {
  name: string;
  cpf: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  companyName: string;
  companyDocumentType: 'cpf' | 'cnpj';
  cnpj: string;
  companyPhone: string;
  companyEmail: string;
  address: string;
  addressNumber: string;
  neighborhood: string;
  addressComplement: string;
  city: string;
  state: string;
  cep: string;
  category: string;
  deliveryPayer: 'client' | 'company';
}

export default function RegisterCompanyForm({ onSubmit, isLoading }: RegisterCompanyFormProps) {
  const [name, setName] = useState('');
  const [cpf, setCpf] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [companyName, setCompanyName] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [companyDocumentType, setCompanyDocumentType] = useState<'cpf' | 'cnpj'>('cnpj');
  const [companyPhone, setCompanyPhone] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [address, setAddress] = useState('');
  const [addressNumber, setAddressNumber] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [addressComplement, setAddressComplement] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [cep, setCep] = useState('');
  const [category, setCategory] = useState('');
  const [deliveryPayer, setDeliveryPayer] = useState<'client' | 'company'>('client');
  const [error, setError] = useState('');
  const [showAddressFields, setShowAddressFields] = useState(false);
  const [cnpjLoading, setCnpjLoading] = useState(false);
  const [cnpjVerified, setCnpjVerified] = useState(false);
  const [manualCnpjAllowed, setManualCnpjAllowed] = useState(false);
  const [manualCnpjMode, setManualCnpjMode] = useState(false);

  const { handleCepChange, isLoading: cepLoading } = useCepSearch({
    onCepFound: (data) => {
      setAddress(data.address);
      setNeighborhood(data.neighborhood);
      setAddressComplement(data.complement);
      setCity(data.city);
      setState(data.state);
    },
  });

  const formatCNPJ = (value: string) => {
    const numbers = value.replace(/\D/g, '');
    return numbers
      .replace(/^(\d{2})(\d)/, '$1.$2')
      .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/\.(\d{3})(\d)/, '.$1/$2')
      .replace(/(\d{4})(\d)/, '$1-$2')
      .slice(0, 18);
  };

  const formatCPF = (value: string) => {
    return value
      .replace(/\D/g, '')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2')
      .slice(0, 14);
  };

  const formatPhone = (value: string) => {
    const numbers = value.replace(/\D/g, '');
    if (numbers.length <= 10) {
      return numbers.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2').slice(0, 14);
    }
    return numbers.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2').slice(0, 15);
  };

  const lookupCnpj = async () => {
    const normalized = cnpj.replace(/\D/g, '');
    if (normalized.length !== 14) return setError('Informe os 14 dígitos do CNPJ');
    setCnpjLoading(true); setError(''); setCnpjVerified(false); setManualCnpjAllowed(false); setManualCnpjMode(false);
    try {
      const { data, error } = await supabase.functions.invoke('lookup-cnpj', { body: { cnpj: normalized } });
      if (error) {
        let payload: { error?: string; code?: string; manualEntryAllowed?: boolean } = {};
        const context = (error as { context?: Response }).context;
        try { if (context) payload = await context.clone().json(); } catch { /* resposta sem JSON */ }
        if (payload.manualEntryAllowed) setManualCnpjAllowed(true);
        throw new Error(payload.error || 'Consulta temporariamente indisponível');
      }
      if (data?.error) throw new Error(data.error);
      setCompanyName(data.tradeName || data.legalName || '');
      setCompanyPhone(formatPhone(data.phone || '')); setCompanyEmail(data.email || '');
      setAddress(data.address || ''); setCep(data.cep || ''); setCity(data.city || ''); setState(data.state || '');
      setShowAddressFields(true); setCnpjVerified(true);
    } catch (e: any) { setError(e.message || 'Não foi possível consultar o CNPJ'); }
    finally { setCnpjLoading(false); }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password !== confirmPassword) return setError('As senhas nao coincidem');
    if (!isStrongPassword(password)) return setError(passwordPolicyMessage);
    if (!name.trim() || !companyName.trim()) return setError('Nome do responsavel e nome da empresa sao obrigatorios');
    if (!companyEmail.trim()) return setError('Informe o e-mail comercial que será usado para entrar na conta da empresa');
    if (cpf.replace(/\D/g, '').length !== 11) return setError('Informe um CPF válido para o responsável');
    if (companyDocumentType === 'cnpj') {
      if (!cnpj.trim() || cnpj.replace(/\D/g, '').length !== 14) return setError('CNPJ inválido');
      if (!cnpjVerified && !manualCnpjMode) return setError('Consulte o CNPJ ou escolha o preenchimento manual quando o serviço estiver indisponível');
    }
    if (!category) return setError('Selecione uma categoria');
    if (!state || !city) return setError('Selecione a cidade e estado de atendimento da empresa');
    if (cep.replace(/\D/g, '').length !== 8 || !address.trim() || !addressNumber.trim()) return setError('Informe o CEP e o número do estabelecimento');

    await onSubmit({
      name,
      cpf,
      email,
      phone,
      password,
      confirmPassword,
      companyName,
      companyDocumentType,
      cnpj: companyDocumentType === 'cnpj' ? cnpj : '',
      companyPhone,
      companyEmail,
      address,
      addressNumber,
      neighborhood,
      addressComplement,
      city,
      state,
      cep,
      category,
      deliveryPayer,
    }).catch((err: any) => setError(err.message || 'Erro ao criar conta'));
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="rounded-xl border border-orange-500/30 bg-orange-500/5 p-4 space-y-2">
        <Label className="text-slate-200">Como deseja cadastrar o estabelecimento? *</Label>
        <Select value={companyDocumentType} onValueChange={(value) => { setCompanyDocumentType(value === 'cpf' ? 'cpf' : 'cnpj'); setCnpj(''); setCnpjVerified(false); setManualCnpjAllowed(false); setManualCnpjMode(false); setError(''); }}>
          <SelectTrigger className="bg-slate-900/50 border-slate-700 text-white"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="cnpj">Empresa com CNPJ</SelectItem><SelectItem value="cpf">Pessoa física / revendedor (CPF)</SelectItem></SelectContent>
        </Select>
        {companyDocumentType === 'cnpj' ? <>
          <Label htmlFor="company-cnpj" className="text-slate-300">CNPJ *</Label>
          <div className="flex gap-2"><Input id="company-cnpj" value={cnpj} onChange={(e) => { setCnpj(formatCNPJ(e.target.value)); setCnpjVerified(false); setManualCnpjAllowed(false); setManualCnpjMode(false); }} placeholder="00.000.000/0000-00" className="bg-slate-900/50 border-slate-700 text-white" required /><Button type="button" onClick={lookupCnpj} disabled={cnpjLoading}>{cnpjLoading ? <Loader2 className="h-4 w-4 animate-spin"/> : 'Buscar'}</Button></div>
          <p className="text-xs text-slate-400">{cnpjVerified ? 'CNPJ localizado. Confira os dados preenchidos automaticamente.' : manualCnpjMode ? 'Preenchimento manual habilitado. O cadastro continuará sujeito à análise.' : 'Buscaremos os dados cadastrais públicos da empresa.'}</p>
          {manualCnpjAllowed && !manualCnpjMode && <Button type="button" variant="outline" size="sm" onClick={() => { setManualCnpjMode(true); setShowAddressFields(true); setError(''); }}>Continuar preenchendo manualmente</Button>}
        </> : <p className="text-xs text-slate-300">Use o CPF do responsável informado abaixo. O cadastro ficará sujeito à aprovação do Cidade Express, e os saques somente poderão ser enviados para a chave Pix desse mesmo CPF. Não é necessário CNPJ para solicitar o cadastro.</p>}
      </div>
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-orange-400 uppercase tracking-wide">Dados do Responsavel</h3>
        <div className="space-y-2">
          <Label htmlFor="company-owner-name" className="text-slate-300">Nome completo *</Label>
          <div className="relative">
            <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input id="company-owner-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Joao Silva" className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" required />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="company-owner-cpf" className="text-slate-300">CPF do responsável *</Label>
          <div className="relative">
            <FileText className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input id="company-owner-cpf" value={cpf} onChange={(e) => setCpf(formatCPF(e.target.value))} placeholder="000.000.000-00" inputMode="numeric" className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" required />
          </div>
          <p className="text-xs text-slate-500">O mesmo CPF pode ter uma conta de cliente, uma de entregador e uma de empresa.</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="company-owner-email" className="text-slate-300">E-mail do responsável *</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input id="company-owner-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="seu@email.com" className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" required />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="company-owner-phone" className="text-slate-300">Telefone</Label>
            <div className="relative">
              <Phone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input id="company-owner-phone" type="tel" value={phone} onChange={(e) => setPhone(formatPhone(e.target.value))} placeholder="(11) 99999-0000" className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" />
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-orange-400 uppercase tracking-wide">Dados da Empresa</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="company-name" className="text-slate-300">Nome da empresa *</Label>
            <div className="relative">
              <Building className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input id="company-name" value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Minha Empresa" className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" required />
            </div>
          </div>
          <div className="space-y-2"><Label className="text-slate-300">Situação cadastral</Label><div className="h-10 rounded-md border border-slate-700 bg-slate-900/50 px-3 flex items-center text-sm text-slate-300">{companyDocumentType === 'cpf' ? 'Pessoa física — sujeito à aprovação' : cnpjVerified ? 'Consultado — sujeito à aprovação' : 'Aguardando consulta do CNPJ'}</div></div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="company-phone" className="text-slate-300">Telefone comercial</Label>
            <Input id="company-phone" type="tel" value={companyPhone} onChange={(e) => setCompanyPhone(formatPhone(e.target.value))} placeholder="(11) 3333-0000" className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="company-email" className="text-slate-300">E-mail comercial e de acesso *</Label>
            <Input id="company-email" type="email" value={companyEmail} onChange={(e) => setCompanyEmail(e.target.value)} placeholder="contato@empresa.com" className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" required />
            <p className="text-xs text-slate-500">Este será o e-mail usado para confirmar e entrar na conta da empresa.</p>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="company-category" className="text-slate-300">Categoria *</Label>
          <BusinessCategorySelect id="company-category" value={category} onChange={setCategory}
            className="border-slate-700 bg-slate-900 text-white focus-visible:ring-orange-500" />
        </div>

        <div className="space-y-2">
          <Label className="text-slate-300">Quem paga a entrega? *</Label>
          <Select value={deliveryPayer} onValueChange={(value) => setDeliveryPayer(value as 'client' | 'company')}>
            <SelectTrigger className="bg-slate-900/50 border-slate-700 text-white"><SelectValue /></SelectTrigger>
            <SelectContent className="bg-slate-800 border-slate-700">
              <SelectItem value="client" className="text-white">Cliente paga a entrega</SelectItem>
              <SelectItem value="company" className="text-white">Loja paga a entrega</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-slate-500">Você poderá alterar essa escolha depois nas configurações da loja.</p>
        </div>

        <CityStateSelect
          city={city}
          state={state}
          onCityChange={setCity}
          onStateChange={setState}
          required
          accentClass="focus:border-orange-500 focus:ring-orange-500/20"
        />
      </div>

      <div className="space-y-3">
        <button type="button" onClick={() => setShowAddressFields(!showAddressFields)} className="flex items-center gap-2 text-sm font-semibold text-orange-400 uppercase tracking-wide">
          <MapPin className="h-4 w-4" />
          Endereço Comercial *
          {showAddressFields ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>

        {showAddressFields && (
          <div className="space-y-3 pl-6 border-l-2 border-slate-700">
            <div className="space-y-2">
              <Label htmlFor="company-address" className="text-slate-300">Rua *</Label>
              <Input id="company-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Rua ou avenida" className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="company-cep" className="text-slate-300">CEP</Label>
              <Input id="company-cep" value={cep} onChange={(e) => handleCepChange(e.target.value, setCep)} placeholder="00000-000" className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" />
              {cepLoading && <p className="text-xs text-orange-400">Buscando CEP...</p>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2"><Label htmlFor="company-address-number" className="text-slate-300">Número *</Label><Input id="company-address-number" value={addressNumber} onChange={(e) => setAddressNumber(e.target.value)} placeholder="123" className="bg-slate-900/50 border-slate-700 text-white" required /></div>
              <div className="space-y-2"><Label htmlFor="company-neighborhood" className="text-slate-300">Bairro</Label><Input id="company-neighborhood" value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} className="bg-slate-900/50 border-slate-700 text-white" /></div>
            </div>
            <div className="space-y-2"><Label htmlFor="company-address-complement" className="text-slate-300">Complemento</Label><Input id="company-address-complement" value={addressComplement} onChange={(e) => setAddressComplement(e.target.value)} placeholder="Sala, bloco..." className="bg-slate-900/50 border-slate-700 text-white" /></div>
          </div>
        )}
      </div>

      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-orange-400 uppercase tracking-wide">Senha de Acesso</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="company-password" className="text-slate-300">Senha *</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input id="company-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="********" className="pl-10 pr-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" required />
              <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300">
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="company-confirm-password" className="text-slate-300">Confirmar senha *</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input id="company-confirm-password" type={showPassword ? 'text' : 'password'} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="********" className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20" required />
            </div>
          </div>
        </div>
        <PasswordStrength password={password} />
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20">
          <p className="text-sm text-red-400">{error}</p>
        </div>
      )}

      <Button type="submit" className="w-full bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white font-medium py-2.5 rounded-xl shadow-lg shadow-orange-500/25 transition-all" disabled={isLoading}>
        {isLoading ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Criando conta...
          </>
        ) : (
          'Criar conta de empresa'
        )}
      </Button>
    </form>
  );
}
