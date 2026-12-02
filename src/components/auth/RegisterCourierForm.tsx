import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Mail, Lock, Eye, EyeOff, User, Phone, FileText, Truck, CreditCard, Loader2, ChevronDown, ChevronUp, MapPin } from 'lucide-react';
import { CityStateSelect } from '@/components/CityStateSelect';
import { useGeolocation } from '@/hooks/use-geolocation';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { isStrongPassword, passwordPolicyMessage } from '@/lib/password-policy';
import { useCepSearch } from '@/hooks/use-cep-search';

interface RegisterCourierFormProps {
  onSubmit: (data: CourierFormData) => Promise<void>;
  isLoading: boolean;
}

export interface CourierFormData {
  name: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  cpf: string;
  cnhNumber: string;
  cnhCategory: string;
  cnhExpiry: string;
  vehicleType: string;
  vehicleModel: string;
  vehicleYear: string;
  vehicleColor: string;
  vehiclePlate: string;
  bankName: string;
  bankCode: string;
  bankAgency: string;
  bankAccount: string;
  bankAccountType: string;
  pixKeyType: string;
  pixKey: string;
  city: string;
  state: string;
  cep: string;
  address: string;
  addressNumber: string;
  neighborhood: string;
  addressComplement: string;
  latitude?: number | null;
  longitude?: number | null;
}

const vehicleTypes = [
  { value: 'motorcycle', label: 'Motocicleta' },
  { value: 'car', label: 'Carro' },
  { value: 'bicycle', label: 'Bicicleta' },
  { value: 'scooter', label: 'Patinete Elétrico' },
];

const cnhCategories = [
  { value: 'A', label: 'A - Motocicletas' },
  { value: 'B', label: 'B - Carros' },
  { value: 'AB', label: 'AB - Motos e Carros' },
  { value: 'C', label: 'C - Caminhões' },
  { value: 'D', label: 'D - Ônibus' },
  { value: 'E', label: 'E - Veículos com reboque' },
];

const accountTypes = [
  { value: 'checking', label: 'Conta Corrente' },
  { value: 'savings', label: 'Conta Poupança' },
];

const pixKeyTypes = [
  { value: 'cpf', label: 'CPF' },
  { value: 'cnpj', label: 'CNPJ' },
  { value: 'email', label: 'E-mail' },
  { value: 'phone', label: 'Telefone' },
  { value: 'random', label: 'Chave Aleatória' },
];

const popularBanks = [
  { code: '001', name: 'Banco do Brasil' },
  { code: '033', name: 'Santander' },
  { code: '104', name: 'Caixa' },
  { code: '237', name: 'Bradesco' },
  { code: '341', name: 'Itaú' },
  { code: '756', name: 'Sicoob' },
  { code: '748', name: 'Sicredi' },
  { code: '260', name: 'Nubank' },
  { code: '077', name: 'Banco Inter' },
  { code: '323', name: 'Mercado Pago' },
];

export default function RegisterCourierForm({ onSubmit, isLoading }: RegisterCourierFormProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [cpf, setCPF] = useState('');
  const [cnhNumber, setCnhNumber] = useState('');
  const [cnhCategory, setCnhCategory] = useState('');
  const [cnhExpiry, setCnhExpiry] = useState('');
  const [vehicleType, setVehicleType] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [vehicleYear, setVehicleYear] = useState('');
  const [vehicleColor, setVehicleColor] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankCode, setBankCode] = useState('');
  const [bankAgency, setBankAgency] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [bankAccountType, setBankAccountType] = useState('checking');
  const [pixKeyType, setPixKeyType] = useState('');
  const [pixKey, setPixKey] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [cep, setCep] = useState('');
  const [address, setAddress] = useState('');
  const [addressNumber, setAddressNumber] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [addressComplement, setAddressComplement] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [showBankFields, setShowBankFields] = useState(false);
  const { getLocation, loading: locationLoading } = useGeolocation();
  const { handleCepChange, isLoading: cepLoading } = useCepSearch({
    onCepFound: (data) => {
      setAddress(data.address);
      setNeighborhood(data.neighborhood);
      setCity(data.city);
      setState(data.state);
      setAddressComplement(data.complement);
    },
  });

  const formatCPF = (value: string) => {
    const numbers = value.replace(/\D/g, '');
    return numbers
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/\.(\d{3})(\d)/, '.$1-$2')
      .slice(0, 14);
  };

  const formatCNH = (value: string) => {
    const numbers = value.replace(/\D/g, '');
    return numbers.slice(0, 11);
  };

  const formatPhone = (value: string) => {
    const numbers = value.replace(/\D/g, '');
    if (numbers.length <= 10) {
      return numbers
        .replace(/^(\d{2})(\d)/, '($1) $2')
        .replace(/(\d{4})(\d)/, '$1-$2')
        .slice(0, 14);
    }
    return numbers
      .replace(/^(\d{2})(\d)/, '($1) $2')
      .replace(/(\d{5})(\d)/, '$1-$2')
      .slice(0, 15);
  };

  const formatPlate = (value: string) => {
    return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
  };

  const handleBankSelect = (code: string) => {
    setBankCode(code);
    const bank = popularBanks.find(b => b.code === code);
    if (bank) {
      setBankName(bank.name);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password !== confirmPassword) {
      setError('As senhas não coincidem');
      return;
    }

    if (!isStrongPassword(password)) {
      setError(passwordPolicyMessage);
      return;
    }

    if (!name.trim()) {
      setError('Nome é obrigatório');
      return;
    }

    if (!cpf.trim() || cpf.replace(/\D/g, '').length !== 11) {
      setError('CPF inválido');
      return;
    }

    if (!cnhNumber.trim() || cnhNumber.length < 9) {
      setError('Número da CNH inválido');
      return;
    }

    if (!cnhCategory) {
      setError('Selecione a categoria da CNH');
      return;
    }

    if (!vehicleType) {
      setError('Selecione o tipo de veículo');
      return;
    }

    if (!state || !city) {
      setError('Selecione sua cidade e estado de atendimento');
      return;
    }

    if (cep.replace(/\D/g, '').length !== 8 || !address.trim() || !addressNumber.trim()) {
      setError('Informe o CEP e o número da residência');
      return;
    }

    if (latitude == null || longitude == null) {
      setError('Autorize a localização do aparelho para receber entregas na sua região.');
      return;
    }

    if (vehicleType !== 'bicycle' && !vehiclePlate.trim()) {
      setError('Placa do veículo é obrigatória');
      return;
    }

    try {
      await onSubmit({
        name,
        email,
        phone,
        password,
        confirmPassword,
        cpf,
        cnhNumber,
        cnhCategory,
        cnhExpiry,
        vehicleType,
        vehicleModel,
        vehicleYear,
        vehicleColor,
        vehiclePlate,
        bankName,
        bankCode,
        bankAgency,
        bankAccount,
        bankAccountType,
        pixKeyType,
        pixKey,
        city,
        state,
        cep,
        address,
        addressNumber,
        neighborhood,
        addressComplement,
        latitude,
        longitude,
      });
    } catch (err: any) {
      setError(err.message || 'Erro ao criar conta');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Dados Pessoais */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-green-400 uppercase tracking-wide">Dados Pessoais</h3>
        
        <div className="space-y-2">
          <Label htmlFor="courier-name" className="text-slate-300">Nome completo *</Label>
          <div className="relative">
            <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input
              id="courier-name"
              type="text"
              placeholder="João Silva"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="courier-email" className="text-slate-300">Email *</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                id="courier-email"
                type="email"
                placeholder="seu@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="courier-phone" className="text-slate-300">Telefone *</Label>
            <div className="relative">
              <Phone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                id="courier-phone"
                type="tel"
                placeholder="(11) 99999-0000"
                value={phone}
                onChange={(e) => setPhone(formatPhone(e.target.value))}
                className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                required
              />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="courier-cpf" className="text-slate-300">CPF *</Label>
          <div className="relative">
            <FileText className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input
              id="courier-cpf"
              type="text"
              placeholder="000.000.000-00"
              value={cpf}
              onChange={(e) => setCPF(formatCPF(e.target.value))}
              className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
              required
            />
          </div>
        </div>

        <div className="space-y-3 rounded-lg border border-green-500/20 bg-green-500/5 p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <Label className="text-slate-300">Cidade de atendimento *</Label>
              <p className="mt-1 text-xs text-slate-500">Pedidos disponiveis serao filtrados pela sua cidade.</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={locationLoading}
              onClick={async () => {
                const location = await getLocation();
                if (location.city) setCity(location.city);
                if (location.state) setState(location.state);
                setLatitude(location.latitude);
                setLongitude(location.longitude);
              }}
              className="border-green-500/30 text-green-300 hover:bg-green-500/10"
            >
              {locationLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
              Usar local
            </Button>
          </div>
          <CityStateSelect
            city={city}
            state={state}
            onCityChange={setCity}
            onStateChange={setState}
            required
            accentClass="focus:border-green-500 focus:ring-green-500/20"
          />
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <div className="space-y-2">
              <Label htmlFor="courier-cep" className="text-slate-300">CEP *</Label>
              <Input id="courier-cep" value={cep} onChange={(e) => handleCepChange(e.target.value, setCep)} placeholder="00000-000" inputMode="numeric" className="bg-slate-900/50 border-slate-700 text-white" required />
              {cepLoading && <p className="text-xs text-green-400">Buscando endereço...</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="courier-address-number" className="text-slate-300">Número *</Label>
              <Input id="courier-address-number" value={addressNumber} onChange={(e) => setAddressNumber(e.target.value)} placeholder="123" className="bg-slate-900/50 border-slate-700 text-white" required />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="courier-address" className="text-slate-300">Rua *</Label>
            <Input id="courier-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Rua ou avenida" className="bg-slate-900/50 border-slate-700 text-white" required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2"><Label htmlFor="courier-neighborhood" className="text-slate-300">Bairro</Label><Input id="courier-neighborhood" value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} className="bg-slate-900/50 border-slate-700 text-white" /></div>
            <div className="space-y-2"><Label htmlFor="courier-complement" className="text-slate-300">Complemento</Label><Input id="courier-complement" value={addressComplement} onChange={(e) => setAddressComplement(e.target.value)} placeholder="Apto, bloco..." className="bg-slate-900/50 border-slate-700 text-white" /></div>
          </div>
        </div>
      </div>

      {/* CNH */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-green-400 uppercase tracking-wide">CNH - Carteira Nacional de Habilitação</h3>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="courier-cnh-number" className="text-slate-300">Número da CNH *</Label>
            <Input
              id="courier-cnh-number"
              type="text"
              placeholder="00000000000"
              value={cnhNumber}
              onChange={(e) => setCnhNumber(formatCNH(e.target.value))}
              className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="courier-cnh-category" className="text-slate-300">Categoria *</Label>
            <Select value={cnhCategory} onValueChange={setCnhCategory}>
              <SelectTrigger className="bg-slate-900/50 border-slate-700 text-white focus:border-green-500 focus:ring-green-500/20">
                <SelectValue placeholder="Selecione" />
              </SelectTrigger>
              <SelectContent className="bg-slate-800 border-slate-700">
                {cnhCategories.map((cat) => (
                  <SelectItem key={cat.value} value={cat.value} className="text-white hover:bg-slate-700 focus:bg-slate-700">
                    {cat.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="courier-cnh-expiry" className="text-slate-300">Data de validade</Label>
          <Input
            id="courier-cnh-expiry"
            type="date"
            value={cnhExpiry}
            onChange={(e) => setCnhExpiry(e.target.value)}
            className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
          />
        </div>
      </div>

      {/* Veículo */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-green-400 uppercase tracking-wide">Veículo</h3>

        <div className="space-y-2">
          <Label htmlFor="courier-vehicle-type" className="text-slate-300">Tipo de veículo *</Label>
          <Select value={vehicleType} onValueChange={setVehicleType}>
            <SelectTrigger className="bg-slate-900/50 border-slate-700 text-white focus:border-green-500 focus:ring-green-500/20">
              <SelectValue placeholder="Selecione o tipo" />
            </SelectTrigger>
            <SelectContent className="bg-slate-800 border-slate-700">
              {vehicleTypes.map((type) => (
                <SelectItem key={type.value} value={type.value} className="text-white hover:bg-slate-700 focus:bg-slate-700">
                  {type.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {vehicleType && vehicleType !== 'bicycle' && (
          <div className="space-y-3 pl-4 border-l-2 border-green-500/30">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="courier-vehicle-model" className="text-slate-300">Modelo</Label>
                <Input
                  id="courier-vehicle-model"
                  type="text"
                  placeholder="Honda CG 160"
                  value={vehicleModel}
                  onChange={(e) => setVehicleModel(e.target.value)}
                  className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="courier-vehicle-year" className="text-slate-300">Ano</Label>
                <Input
                  id="courier-vehicle-year"
                  type="number"
                  placeholder="2023"
                  value={vehicleYear}
                  onChange={(e) => setVehicleYear(e.target.value)}
                  min="1990"
                  max={new Date().getFullYear() + 1}
                  className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="courier-vehicle-color" className="text-slate-300">Cor</Label>
                <Input
                  id="courier-vehicle-color"
                  type="text"
                  placeholder="Vermelho"
                  value={vehicleColor}
                  onChange={(e) => setVehicleColor(e.target.value)}
                  className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="courier-vehicle-plate" className="text-slate-300">Placa *</Label>
                <div className="relative">
                  <Truck className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <Input
                    id="courier-vehicle-plate"
                    type="text"
                    placeholder="ABC1234"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(formatPlate(e.target.value))}
                    className="pl-10 uppercase bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                    required
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Dados Bancários - Colapsável */}
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setShowBankFields(!showBankFields)}
          className="flex items-center gap-2 text-sm font-semibold text-green-400 uppercase tracking-wide"
        >
          <CreditCard className="h-4 w-4" />
          Dados Bancários (opcional)
          {showBankFields ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>

        {showBankFields && (
          <div className="space-y-3 pl-4 border-l-2 border-green-500/30">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="courier-bank" className="text-slate-300">Banco</Label>
                <Select value={bankCode} onValueChange={handleBankSelect}>
                  <SelectTrigger className="bg-slate-900/50 border-slate-700 text-white focus:border-green-500 focus:ring-green-500/20">
                    <SelectValue placeholder="Selecione o banco" />
                  </SelectTrigger>
                  <SelectContent className="bg-slate-800 border-slate-700">
                    {popularBanks.map((bank) => (
                      <SelectItem key={bank.code} value={bank.code} className="text-white hover:bg-slate-700 focus:bg-slate-700">
                        {bank.code} - {bank.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="courier-bank-agency" className="text-slate-300">Agência</Label>
                <Input
                  id="courier-bank-agency"
                  type="text"
                  placeholder="0000"
                  value={bankAgency}
                  onChange={(e) => setBankAgency(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="courier-bank-account" className="text-slate-300">Conta</Label>
                <Input
                  id="courier-bank-account"
                  type="text"
                  placeholder="00000-0"
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                  className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="courier-bank-account-type" className="text-slate-300">Tipo de conta</Label>
                <Select value={bankAccountType} onValueChange={setBankAccountType}>
                  <SelectTrigger className="bg-slate-900/50 border-slate-700 text-white focus:border-green-500 focus:ring-green-500/20">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-slate-800 border-slate-700">
                    {accountTypes.map((type) => (
                      <SelectItem key={type.value} value={type.value} className="text-white hover:bg-slate-700 focus:bg-slate-700">
                        {type.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="courier-pix-key-type" className="text-slate-300">Tipo de chave PIX</Label>
              <Select value={pixKeyType} onValueChange={setPixKeyType}>
                <SelectTrigger className="bg-slate-900/50 border-slate-700 text-white focus:border-green-500 focus:ring-green-500/20">
                  <SelectValue placeholder="Selecione o tipo" />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  {pixKeyTypes.map((type) => (
                    <SelectItem key={type.value} value={type.value} className="text-white hover:bg-slate-700 focus:bg-slate-700">
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {pixKeyType && (
              <div className="space-y-2">
                <Label htmlFor="courier-pix-key" className="text-slate-300">Chave PIX</Label>
                <Input
                  id="courier-pix-key"
                  type={pixKeyType === 'email' ? 'email' : pixKeyType === 'phone' ? 'tel' : 'text'}
                  placeholder={
                    pixKeyType === 'cpf' ? '000.000.000-00' :
                    pixKeyType === 'email' ? 'seu@email.com' :
                    pixKeyType === 'phone' ? '(11) 99999-0000' :
                    'Chave aleatória'
                  }
                  value={pixKey}
                  onChange={(e) => setPixKey(e.target.value)}
                  className="bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Senha */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-green-400 uppercase tracking-wide">Senha de Acesso</h3>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="courier-password" className="text-slate-300">Senha *</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                id="courier-password"
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-10 pr-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="courier-confirm-password" className="text-slate-300">Confirmar senha *</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                id="courier-confirm-password"
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-green-500 focus:ring-green-500/20"
                required
              />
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

      <Button 
        type="submit" 
        className="w-full bg-gradient-to-r from-green-500 to-emerald-500 hover:from-green-600 hover:to-emerald-600 text-white font-medium py-2.5 rounded-xl shadow-lg shadow-green-500/25 transition-all" 
        disabled={isLoading}
      >
        {isLoading ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Criando conta...
          </>
        ) : (
          'Criar conta de entregador'
        )}
      </Button>
    </form>
  );
}
