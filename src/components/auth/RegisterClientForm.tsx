import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Mail, Lock, Eye, EyeOff, User, Phone, Loader2, FileText } from 'lucide-react';
import { CityStateSelect } from '@/components/CityStateSelect';
import { useCepSearch } from '@/hooks/use-cep-search';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { isStrongPassword, passwordPolicyMessage } from '@/lib/password-policy';

interface RegisterClientFormProps {
  onSubmit: (data: ClientFormData) => Promise<void>;
  isLoading: boolean;
}

export interface ClientFormData {
  name: string;
  email: string;
  phone: string;
  cpf: string;
  city: string;
  state: string;
  cep: string;
  address: string;
  addressNumber: string;
  neighborhood: string;
  addressComplement: string;
  password: string;
  confirmPassword: string;
}

export default function RegisterClientForm({ onSubmit, isLoading }: RegisterClientFormProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [cpf, setCpf] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [cep, setCep] = useState('');
  const [address, setAddress] = useState('');
  const [addressNumber, setAddressNumber] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [addressComplement, setAddressComplement] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const { handleCepChange, isLoading: cepLoading } = useCepSearch({
    onCepFound: data => {
      setAddress(data.address);
      setNeighborhood(data.neighborhood);
      setCity(data.city);
      setState(data.state);
      setAddressComplement(data.complement);
    },
  });

  const formatCPF = (value: string) => {
    const numbers = value.replace(/\D/g, '');
    if (numbers.length <= 3) return numbers;
    if (numbers.length <= 6) return numbers.replace(/^(\d{3})(\d{1,3})/, '$1.$2');
    if (numbers.length <= 9) return numbers.replace(/^(\d{3})(\d{3})(\d{1,3})/, '$1.$2.$3');
    return numbers.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4').slice(0, 14);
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

    if (!state || !city) {
      setError('Selecione sua cidade e estado para ver apenas lojas da sua regiao');
      return;
    }

    if (cep.replace(/\D/g, '').length !== 8 || !address.trim() || !addressNumber.trim()) {
      setError('Informe um CEP válido, endereço e número');
      return;
    }

    try {
      await onSubmit({
        name,
        email,
        phone,
        cpf,
        city,
        state,
        cep,
        address,
        addressNumber,
        neighborhood,
        addressComplement,
        password,
        confirmPassword,
      });
    } catch (err: any) {
      setError(err.message || 'Erro ao criar conta');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="client-name" className="text-slate-300">Nome completo *</Label>
          <div className="relative">
            <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input
              id="client-name"
              type="text"
              placeholder="João Silva"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20"
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="client-email" className="text-slate-300">Email *</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                id="client-email"
                type="email"
                placeholder="seu@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20"
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="client-phone" className="text-slate-300">Telefone</Label>
            <div className="relative">
              <Phone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                id="client-phone"
                type="tel"
                placeholder="(11) 99999-0000"
                value={phone}
                onChange={(e) => setPhone(formatPhone(e.target.value))}
                className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20"
              />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="client-cpf" className="text-slate-300">CPF *</Label>
          <div className="relative">
            <FileText className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input
              id="client-cpf"
              type="text"
              placeholder="000.000.000-00"
              value={cpf}
              onChange={(e) => setCpf(formatCPF(e.target.value))}
              className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20"
              required
            />
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-900/30 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="client-cep" className="text-slate-300">CEP *</Label>
              <Input id="client-cep" value={cep} onChange={event => handleCepChange(event.target.value, setCep)} placeholder="00000-000" maxLength={9} required />
              {cepLoading && <p className="text-xs text-orange-400">Buscando endereço...</p>}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="client-address" className="text-slate-300">Endereço *</Label>
              <Input id="client-address" value={address} onChange={event => setAddress(event.target.value)} placeholder="Rua ou avenida" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="client-address-number" className="text-slate-300">Número *</Label>
              <Input id="client-address-number" value={addressNumber} onChange={event => setAddressNumber(event.target.value)} placeholder="123" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="client-neighborhood" className="text-slate-300">Bairro</Label>
              <Input id="client-neighborhood" value={neighborhood} onChange={event => setNeighborhood(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="client-complement" className="text-slate-300">Complemento</Label>
              <Input id="client-complement" value={addressComplement} onChange={event => setAddressComplement(event.target.value)} />
            </div>
          </div>
          <div>
            <Label className="text-slate-300">Cidade do endereço *</Label>
            <p className="mt-1 text-xs text-slate-500">A cidade do endereço define quais lojas você pode ver.</p>
          </div>
          <CityStateSelect
            city={city}
            state={state}
            onCityChange={setCity}
            onStateChange={setState}
            required
          />
        </div>
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="client-password" className="text-slate-300">Senha *</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                id="client-password"
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-10 pr-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20"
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
            <Label htmlFor="client-confirm-password" className="text-slate-300">Confirmar senha *</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                id="client-confirm-password"
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="pl-10 bg-slate-900/50 border-slate-700 text-white placeholder:text-slate-500 focus:border-orange-500 focus:ring-orange-500/20"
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
        className="w-full bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white font-medium py-2.5 rounded-xl shadow-lg shadow-orange-500/25 transition-all" 
        disabled={isLoading}
      >
        {isLoading ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Criando conta...
          </>
        ) : (
          'Criar conta'
        )}
      </Button>
    </form>
  );
}
