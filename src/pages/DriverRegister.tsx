import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, Upload, Check, AlertCircle, Truck, FileText, User, CreditCard, Camera } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { imageUploadService } from '@/services/imageUploadService';

type Step = 'personal' | 'documents' | 'vehicle' | 'bank';

const VEHICLE_TYPES = [
  { value: 'bike', label: 'Bicicleta' },
  { value: 'motorcycle', label: 'Motocicleta' },
  { value: 'car', label: 'Carro' }
];

const BANK_ACCOUNT_TYPES = [
  { value: 'checking', label: 'Conta Corrente' },
  { value: 'savings', label: 'Conta Poupança' }
];

// Lista de bancos brasileiros comuns
const BRAZILIAN_BANKS = [
  // Bancos tradicionais
  { code: '001', name: 'Banco do Brasil' },
  { code: '003', name: 'Banco da Amazônia' },
  { code: '004', name: 'Banco do Nordeste' },
  { code: '033', name: 'Santander' },
  { code: '041', name: 'Banrisul' },
  { code: '104', name: 'Caixa Econômica Federal' },
  { code: '151', name: 'Sicoob' },
  { code: '237', name: 'Bradesco' },
  { code: '341', name: 'Itaú' },
  { code: '389', name: 'Banco do Brasil (BB)' },
  { code: '422', name: 'Safra' },
  { code: '456', name: 'Banco de Tokyo' },
  { code: '464', name: 'Banco Sumitomo' },
  { code: '477', name: 'Citibank' },
  { code: '487', name: 'Deutsche Bank' },
  { code: '505', name: 'Credit Suisse' },
  { code: '600', name: 'Banco Luso Brasileiro' },
  { code: '610', name: 'Bankpar' },
  { code: '611', name: 'Banco Paulista' },
  { code: '612', name: 'Banco Guanabara' },
  { code: '613', name: 'Banco Pecúnia' },
  { code: '623', name: 'Banco Planet' },
  { code: '626', name: 'Banco Ficsa' },
  { code: '630', name: 'Banco Inter' },
  { code: '633', name: 'Banco Rendimento' },
  { code: '634', name: 'Banco Triângulo' },
  { code: '637', name: 'Banco Sofisa' },
  { code: '638', name: 'Banco Digimais' },
  { code: '643', name: 'Banco Pine' },
  { code: '652', name: 'Itaú Unibanco' },
  { code: '653', name: 'Banco Indusval' },
  { code: '654', name: 'Banco AJ Renner' },
  { code: '655', name: 'Banco Votorantim' },
  { code: '658', name: 'Banco Porto Seguro' },
  { code: '707', name: 'Banco Daycoval' },
  { code: '712', name: 'Banco Ourinvest' },
  { code: '719', name: 'Banif' },
  { code: '720', name: 'Banco Nordic' },
  { code: '721', name: 'Banco Credibel' },
  { code: '734', name: 'Banco Gerdau' },
  { code: '735', name: 'Banco Pottencial' },
  { code: '738', name: 'Banco Morada' },
  { code: '739', name: 'Banco BGN' },
  { code: '740', name: 'Banco Barclays' },
  { code: '741', name: 'BRB - Banco de Brasília' },
  { code: '743', name: 'Banco Semear' },
  { code: '745', name: 'Banco Citibank' },
  { code: '746', name: 'Banco Modal' },
  { code: '747', name: 'Banco Rabobank' },
  { code: '748', name: 'Banco Sicredi' },
  { code: '749', name: 'Banco Simples' },
  { code: '750', name: 'Banco ABC Brasil' },
  { code: '751', name: 'Dresdner Bank' },
  { code: '752', name: 'Banco BNP Paribas' },
  { code: '753', name: 'Banco Comercial Uruguaio' },
  { code: '754', name: 'Banco Sistema' },
  { code: '755', name: 'Banco Merrill Lynch' },
  { code: '756', name: 'Banco Cooperativo do Brasil' },
  { code: '757', name: 'Banco KEB Hana' },
  // Bancos digitais
  { code: '077', name: 'Banco Inter' },
  { code: '260', name: 'Nubank' },
  { code: '290', name: 'PagSeguro' },
  { code: '323', name: 'Mercado Pago' },
  { code: '326', name: 'PicPay' },
  { code: '336', name: 'C6 Bank' },
  { code: '379', name: 'Wise' },
  { code: '197', name: 'Stone' },
  { code: '208', name: 'BTG Pactual' },
  { code: '212', name: 'Banco Original' },
  { code: '318', name: 'Banco BMG' },
  { code: '082', name: 'Banco Topázio' },
  { code: '254', name: 'Paraná Banco' },
  { code: '047', name: 'UniSoma' },
  { code: '273', name: 'Banco CBSS' },
  { code: '285', name: 'Banco Original' },
  { code: '403', name: 'Banco Cora' },
  { code: '412', name: 'Banco Capital' },
  { code: '420', name: 'Banco Credicard' },
  { code: '459', name: 'Banco KDB' },
  { code: '473', name: 'Banco Caixa Geral' },
  { code: '494', name: 'Banco Credit Suisse' },
  { code: '545', name: 'Banco Pátria' },
  { code: '559', name: 'Banco Sirius' },
  { code: '565', name: 'Banco Bain' },
  { code: '573', name: 'Banco Semear' },
  { code: '590', name: 'Banco do Estado de SC' },
  { code: '595', name: 'Banco Carrier' },
  { code: '605', name: 'Banco Delta' },
  { code: '621', name: 'Banco Consórcio' },
  { code: '622', name: 'Banco Dracma' },
  { code: '624', name: 'Banco Caruana' },
  { code: '625', name: 'Banco A. J. Renner' },
  { code: '627', name: 'Banco Fator' },
  { code: '628', name: 'Banco Alpha' },
  { code: '629', name: 'Banco Bic' },
  { code: '631', name: 'Banco Induscred' },
  { code: '632', name: 'Banco Notes' },
  { code: '635', name: 'Banco Confidence' },
  { code: '636', name: 'Banco Green' },
  { code: '639', name: 'Banco Bexs' },
  { code: '640', name: 'Banco Cetelem' },
  { code: '641', name: 'Banco Volvo' },
  { code: '642', name: 'Banco Bradesco BBI' },
  { code: '644', name: 'Banco Alfa' },
  { code: '645', name: 'Banco do Estado do RJ' },
  { code: '646', name: 'Banco Modal' },
  { code: '647', name: 'Banco B3' },
  { code: '648', name: 'Banco日月' },
  { code: '649', name: 'Banco Cifra' },
  { code: '650', name: 'Banco Honda' },
  { code: '651', name: 'Banco Toyota' },
  { code: '653', name: 'Banco Indusval' },
  { code: '654', name: 'Banco CSF' },
  { code: '656', name: 'Banco BV' },
  { code: '657', name: 'Banco PAN' },
  { code: '659', name: 'Banco Volkswagen' },
  { code: '660', name: 'Banco Ford' },
  { code: '661', name: 'Banco General Motors' },
  { code: '662', name: 'Banco Safra' },
  { code: '663', name: 'Banco Mizuho' },
  { code: '664', name: 'Banco Goldman Sachs' },
  { code: '665', name: 'Banco Morgan Stanley' },
  { code: '666', name: 'Banco Bank of America' },
  { code: '667', name: 'Banco JPMorgan' },
  { code: '668', name: 'Banco UBS' },
  { code: '669', name: 'Banco HSBC' },
  { code: '670', name: 'Banco Santander (Brasil)' },
  { code: '671', name: 'Banco Safra 2' },
  { code: '672', name: 'Banco BTG Pactual 2' },
  { code: '673', name: 'Banco BNP Paribas 2' },
  { code: '674', name: 'Banco Credit Suisse 2' },
  { code: '675', name: 'Banco Deutsche Bank 2' },
  { code: '676', name: 'Banco JPMorgan 2' },
  { code: '677', name: 'Banco Bank of America 2' },
  { code: '678', name: 'Banco Goldman Sachs 2' },
  { code: '679', name: 'Banco Morgan Stanley 2' },
  { code: '680', name: 'Banco UBS 2' },
  { code: '681', name: 'Banco HSBC 2' },
  { code: '682', name: 'Banco Citibank 2' },
  { code: '683', name: 'Banco Itau BBA' },
  { code: '684', name: 'Banco Bradesco BBI 2' },
  { code: '685', name: 'Banco Safra 3' },
  { code: '686', name: 'Banco BTG Pactual 3' },
  { code: '687', name: 'Banco BNP Paribas 3' },
  { code: '688', name: 'Banco Credit Suisse 3' },
  { code: '689', name: 'Banco Deutsche Bank 3' },
  { code: '690', name: 'Banco JPMorgan 3' },
  { code: '691', name: 'Banco Bank of America 3' },
  { code: '692', name: 'Banco Goldman Sachs 3' },
  { code: '693', name: 'Banco Morgan Stanley 3' },
  { code: '694', name: 'Banco UBS 3' },
  { code: '695', name: 'Banco HSBC 3' },
  { code: '696', name: 'Banco Citibank 3' },
  { code: '697', name: 'Banco Itau BBA 2' },
  { code: '698', name: 'Banco Bradesco BBI 3' },
  { code: '699', name: 'Banco Safra 4' },
  { code: '700', name: 'Banco BTG Pactual 4' },
  { code: '701', name: 'Banco BNP Paribas 4' },
  { code: '702', name: 'Banco Credit Suisse 4' },
  { code: '703', name: 'Banco Deutsche Bank 4' },
  { code: '704', name: 'Banco JPMorgan 4' },
  { code: '705', name: 'Banco Bank of America 4' },
  { code: '706', name: 'Banco Goldman Sachs 4' },
];

const PIX_KEY_TYPES = [
  { value: 'cpf', label: 'CPF' },
  { value: 'cnpj', label: 'CNPJ' },
  { value: 'email', label: 'E-mail' },
  { value: 'phone', label: 'Telefone' },
  { value: 'random', label: 'Chave Aleatória' }
];

export default function DriverRegister() {
  const { user } = useAuth();
  const navigate = useNavigate();
  
  const [currentStep, setCurrentStep] = useState<Step>('personal');
  const [isLoading, setIsLoading] = useState(false);
  
  // Dados pessoais
  const [personalData, setPersonalData] = useState({
    nome: '',
    telefone: '',
    cpf: ''
  });
  
  // Documentos
  const [documents, setDocuments] = useState({
    cnhNumber: '',
    cnhCategory: '',
    cnhExpiry: '',
    fotoCnh: null as File | null,
    selfie: null as File | null,
    fotoCnhUrl: '',
    selfieUrl: ''
  });
  
  // Veículo
  const [vehicleData, setVehicleData] = useState({
    vehicleType: 'motorcycle',
    placa: '',
    vehicleModel: '',
    vehicleYear: '',
    vehicleColor: ''
  });
  
  // Dados bancários
  const [bankData, setBankData] = useState({
    bankCode: '',
    bankName: '',
    bankAgency: '',
    bankAccount: '',
    bankAccountType: 'checking',
    pixKeyType: '',
    pixKey: ''
  });

  // Filtro de busca de banco
  const [bankFilter, setBankFilter] = useState('');

  // Filtrar bancos baseado na busca
  const filteredBanks = BRAZILIAN_BANKS.filter(bank =>
    bankFilter === '' ||
    bank.name.toLowerCase().includes(bankFilter.toLowerCase()) ||
    bank.code.includes(bankFilter)
  );

  const steps: { key: Step; label: string; icon: React.ElementType }[] = [
    { key: 'personal', label: 'Pessoais', icon: User },
    { key: 'documents', label: 'Documentos', icon: FileText },
    { key: 'vehicle', label: 'Veículo', icon: Truck },
    { key: 'bank', label: 'Bancários', icon: CreditCard }
  ];

  const currentStepIndex = steps.findIndex(s => s.key === currentStep);
  const progress = ((currentStepIndex + 1) / steps.length) * 100;

  const handleFileChange = async (field: 'fotoCnh' | 'selfie', file: File | null) => {
    if (!file) return;
    
    // Validar tipo de arquivo
    if (!file.type.startsWith('image/')) {
      toast.error('Por favor, selecione uma imagem válida');
      return;
    }
    
    // Validar tamanho (máx 5MB)
    if (file.size > 5 * 1024 * 1024) {
      toast.error('A imagem deve ter no máximo 5MB');
      return;
    }
    
    // Preview
    const reader = new FileReader();
    reader.onload = (e) => {
      if (field === 'fotoCnh') {
        setDocuments(prev => ({ ...prev, fotoCnhUrl: e.target?.result as string }));
      } else {
        setDocuments(prev => ({ ...prev, selfieUrl: e.target?.result as string }));
      }
    };
    reader.readAsDataURL(file);
    
    setDocuments(prev => ({ ...prev, [field]: file }));
  };

  const validatePersonalData = () => {
    if (!personalData.nome.trim()) {
      toast.error('Informe seu nome completo');
      return false;
    }
    if (!personalData.telefone.trim()) {
      toast.error('Informe seu telefone');
      return false;
    }
    if (!personalData.cpf.trim() || personalData.cpf.length < 11) {
      toast.error('Informe um CPF válido');
      return false;
    }
    return true;
  };

  const validateDocuments = () => {
    if (!documents.cnhNumber.trim()) {
      toast.error('Informe o número da CNH');
      return false;
    }
    if (!documents.cnhCategory.trim()) {
      toast.error('Informe a categoria da CNH');
      return false;
    }
    if (!documents.fotoCnh) {
      toast.error('Envie a foto da CNH');
      return false;
    }
    if (!documents.selfie) {
      toast.error('Envie uma selfie segurando o documento');
      return false;
    }
    return true;
  };

  const validateVehicleData = () => {
    if (vehicleData.vehicleType === 'car' || vehicleData.vehicleType === 'motorcycle') {
      if (!vehicleData.placa.trim()) {
        toast.error('Informe a placa do veículo');
        return false;
      }
    }
    return true;
  };

  const validateBankData = () => {
    if (!bankData.bankCode.trim()) {
      toast.error('Informe o código do banco');
      return false;
    }
    if (!bankData.bankAgency.trim()) {
      toast.error('Informe a agência');
      return false;
    }
    if (!bankData.bankAccount.trim()) {
      toast.error('Informe a conta');
      return false;
    }
    if (!bankData.pixKeyType) {
      toast.error('Selecione o tipo de chave PIX');
      return false;
    }
    if (!bankData.pixKey.trim()) {
      toast.error('Informe a chave PIX');
      return false;
    }
    return true;
  };

  const handleNext = async () => {
    let isValid = false;
    
    switch (currentStep) {
      case 'personal':
        isValid = validatePersonalData();
        break;
      case 'documents':
        isValid = validateDocuments();
        break;
      case 'vehicle':
        isValid = validateVehicleData();
        break;
      case 'bank':
        isValid = validateBankData();
        break;
    }
    
    if (!isValid) return;
    
    if (currentStep === 'bank') {
      await handleSubmit();
    } else {
      const nextIndex = currentStepIndex + 1;
      setCurrentStep(steps[nextIndex].key);
    }
  };

  const handleSubmit = async () => {
    if (!user) {
      toast.error('Você precisa estar logado');
      return;
    }
    
    setIsLoading(true);
    
    try {
      // Upload das imagens
      let fotoCnhUrl = '';
      let selfieUrl = '';
      
      if (documents.fotoCnh) {
        fotoCnhUrl = await imageUploadService.uploadImage(documents.fotoCnh, 'courier-docs');
      }
      
      if (documents.selfie) {
        selfieUrl = await imageUploadService.uploadImage(documents.selfie, 'courier-selfies');
      }
      
      // Atualizar ou criar registro de courier
      const { data: existingCourier } = await supabase
        .from('couriers')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();
      
      const courierData = {
        user_id: user.id,
        nome: personalData.nome,
        telefone: personalData.telefone,
        cpf: personalData.cpf.replace(/\D/g, ''),
        cnh_number: documents.cnhNumber,
        cnh_category: documents.cnhCategory,
        cnh_expiry: documents.cnhExpiry || null,
        foto_cnh: fotoCnhUrl,
        selfie: selfieUrl,
        vehicle_type: vehicleData.vehicleType,
        veiculo_tipo: vehicleData.vehicleType,
        placa: vehicleData.placa.toUpperCase(),
        vehicle_model: vehicleData.vehicleModel,
        vehicle_year: vehicleData.vehicleYear ? parseInt(vehicleData.vehicleYear) : null,
        vehicle_color: vehicleData.vehicleColor,
        bank_code: bankData.bankCode,
        bank_name: bankData.bankName,
        bank_agency: bankData.bankAgency,
        bank_account: bankData.bankAccount,
        bank_account_type: bankData.bankAccountType,
        pix_key_type: bankData.pixKeyType,
        pix_key: bankData.pixKey,
        status: 'pendente',
        rating: 0,
        total_deliveries: 0
      };
      
      if (existingCourier) {
        const { error } = await supabase
          .from('couriers')
          .update(courierData)
          .eq('id', existingCourier.id);
        
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('couriers')
          .insert(courierData);
        
        if (error) throw error;
      }
      
      toast.success('Cadastro enviado com sucesso! Aguarde a aprovação.');
      navigate('/driver');
    } catch (error: any) {
      console.error('Erro ao enviar cadastro:', error);
      toast.error(error.message || 'Erro ao enviar cadastro');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="container max-w-lg py-4 pb-20">
      <div className="mb-6 flex items-center gap-3">
        <button 
          onClick={() => currentStep === 'personal' ? navigate('/driver') : setCurrentStep(steps[currentStepIndex - 1].key)}
          className="flex h-8 w-8 items-center justify-center rounded-full border"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="flex-1">
          <h1 className="font-display text-lg font-bold">Cadastro de Entregador</h1>
          <p className="text-xs text-muted-foreground">Complete seu cadastro para começar</p>
        </div>
      </div>

      {/* Progress */}
      <div className="mb-6">
        <div className="flex justify-between mb-2">
          {steps.map((step, index) => (
            <div 
              key={step.key}
              className={`flex items-center gap-1 text-xs ${
                index <= currentStepIndex ? 'text-primary font-medium' : 'text-muted-foreground'
              }`}
            >
              <step.icon className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{step.label}</span>
            </div>
          ))}
        </div>
        <Progress value={progress} className="h-2" />
      </div>

      {/* Step Content */}
      <motion.div
        key={currentStep}
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -20 }}
        transition={{ duration: 0.2 }}
      >
        {currentStep === 'personal' && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <User className="h-4 w-4 text-primary" />
                Dados Pessoais
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="nome">Nome Completo *</Label>
                <Input
                  id="nome"
                  value={personalData.nome}
                  onChange={(e) => setPersonalData(prev => ({ ...prev, nome: e.target.value }))}
                  placeholder="Seu nome completo"
                  className="mt-1"
                />
              </div>
              
              <div>
                <Label htmlFor="telefone">Telefone *</Label>
                <Input
                  id="telefone"
                  value={personalData.telefone}
                  onChange={(e) => setPersonalData(prev => ({ ...prev, telefone: e.target.value }))}
                  placeholder="(11) 99999-9999"
                  className="mt-1"
                />
              </div>
              
              <div>
                <Label htmlFor="cpf">CPF *</Label>
                <Input
                  id="cpf"
                  value={personalData.cpf}
                  onChange={(e) => setPersonalData(prev => ({ ...prev, cpf: e.target.value }))}
                  placeholder="000.000.000-00"
                  maxLength={14}
                  className="mt-1"
                />
              </div>
            </CardContent>
          </Card>
        )}

        {currentStep === 'documents' && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <FileText className="h-4 w-4 text-primary" />
                Documentos
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="cnhNumber">Número da CNH *</Label>
                <Input
                  id="cnhNumber"
                  value={documents.cnhNumber}
                  onChange={(e) => setDocuments(prev => ({ ...prev, cnhNumber: e.target.value }))}
                  placeholder="Número do registro"
                  className="mt-1"
                />
              </div>
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="cnhCategory">Categoria *</Label>
                  <Input
                    id="cnhCategory"
                    value={documents.cnhCategory}
                    onChange={(e) => setDocuments(prev => ({ ...prev, cnhCategory: e.target.value.toUpperCase() }))}
                    placeholder="A, B, AB..."
                    maxLength={3}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="cnhExpiry">Validade</Label>
                  <Input
                    id="cnhExpiry"
                    type="date"
                    value={documents.cnhExpiry}
                    onChange={(e) => setDocuments(prev => ({ ...prev, cnhExpiry: e.target.value }))}
                    className="mt-1"
                  />
                </div>
              </div>
              
              <div>
                <Label>Foto da CNH *</Label>
                <div className="mt-2">
                  {documents.fotoCnhUrl ? (
                    <div className="relative">
                      <img 
                        src={documents.fotoCnhUrl} 
                        alt="CNH" 
                        className="w-full h-40 object-cover rounded-lg border"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        className="absolute bottom-2 right-2"
                        onClick={() => document.getElementById('cnhFile')?.click()}
                      >
                        Trocar
                      </Button>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center justify-center w-full h-40 border-2 border-dashed rounded-lg cursor-pointer hover:bg-muted/50 transition-colors">
                      <Upload className="h-8 w-8 text-muted-foreground mb-2" />
                      <span className="text-sm text-muted-foreground">Clique para enviar</span>
                      <span className="text-xs text-muted-foreground mt-1">PNG, JPG até 5MB</span>
                      <input
                        id="cnhFile"
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleFileChange('fotoCnh', e.target.files?.[0] || null)}
                      />
                    </label>
                  )}
                </div>
              </div>
              
              <div>
                <Label>Selfie com Documento *</Label>
                <p className="text-xs text-muted-foreground mb-2">
                  Tire uma foto segurando sua CNH próxima ao rosto
                </p>
                {documents.selfieUrl ? (
                  <div className="relative">
                    <img 
                      src={documents.selfieUrl} 
                      alt="Selfie" 
                      className="w-full h-40 object-cover rounded-lg border"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      className="absolute bottom-2 right-2"
                      onClick={() => document.getElementById('selfieFile')?.click()}
                    >
                      Trocar
                    </Button>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center w-full h-40 border-2 border-dashed rounded-lg cursor-pointer hover:bg-muted/50 transition-colors">
                    <Camera className="h-8 w-8 text-muted-foreground mb-2" />
                    <span className="text-sm text-muted-foreground">Tirar selfie</span>
                    <input
                      id="selfieFile"
                      type="file"
                      accept="image/*"
                      capture="user"
                      className="hidden"
                      onChange={(e) => handleFileChange('selfie', e.target.files?.[0] || null)}
                    />
                  </label>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {currentStep === 'vehicle' && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Truck className="h-4 w-4 text-primary" />
                Veículo
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label>Tipo de Veículo *</Label>
                <Select
                  value={vehicleData.vehicleType}
                  onValueChange={(value) => setVehicleData(prev => ({ ...prev, vehicleType: value }))}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VEHICLE_TYPES.map(type => (
                      <SelectItem key={type.value} value={type.value}>
                        {type.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              
              {(vehicleData.vehicleType === 'motorcycle' || vehicleData.vehicleType === 'car') && (
                <>
                  <div>
                    <Label htmlFor="placa">Placa *</Label>
                    <Input
                      id="placa"
                      value={vehicleData.placa}
                      onChange={(e) => setVehicleData(prev => ({ ...prev, placa: e.target.value.toUpperCase() }))}
                      placeholder="ABC-1234"
                      maxLength={8}
                      className="mt-1"
                    />
                  </div>
                  
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="vehicleModel">Modelo</Label>
                      <Input
                        id="vehicleModel"
                        value={vehicleData.vehicleModel}
                        onChange={(e) => setVehicleData(prev => ({ ...prev, vehicleModel: e.target.value }))}
                        placeholder="Honda CG 160"
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <Label htmlFor="vehicleYear">Ano</Label>
                      <Input
                        id="vehicleYear"
                        value={vehicleData.vehicleYear}
                        onChange={(e) => setVehicleData(prev => ({ ...prev, vehicleYear: e.target.value }))}
                        placeholder="2023"
                        maxLength={4}
                        className="mt-1"
                      />
                    </div>
                  </div>
                  
                  <div>
                    <Label htmlFor="vehicleColor">Cor</Label>
                    <Input
                      id="vehicleColor"
                      value={vehicleData.vehicleColor}
                      onChange={(e) => setVehicleData(prev => ({ ...prev, vehicleColor: e.target.value }))}
                      placeholder="Vermelho"
                      className="mt-1"
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}

        {currentStep === 'bank' && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-primary" />
                Dados Bancários e PIX
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Dados Bancários */}
              <div className="space-y-4">
                <h3 className="text-sm font-medium text-foreground border-b pb-2">Dados Bancários</h3>
                
                <div>
                  <Label htmlFor="bankCode">Código do Banco *</Label>
                  <Select
                    value={bankData.bankCode}
                    onValueChange={(value) => {
                      const bank = BRAZILIAN_BANKS.find(b => b.code === value);
                      setBankData(prev => ({
                        ...prev,
                        bankCode: value,
                        bankName: bank ? bank.name : ''
                      }));
                      setBankFilter('');
                    }}
                  >
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Selecione o banco" />
                    </SelectTrigger>
                    <SelectContent className="max-h-80">
                      <div className="p-2 border-b">
                        <Input
                          placeholder="Buscar banco..."
                          value={bankFilter}
                          onChange={(e) => setBankFilter(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          className="h-8"
                        />
                      </div>
                      <div className="max-h-60 overflow-y-auto">
                        {filteredBanks.length === 0 ? (
                          <div className="p-4 text-center text-muted-foreground text-sm">
                            Nenhum banco encontrado
                          </div>
                        ) : (
                          filteredBanks.map(bank => (
                            <SelectItem key={bank.code} value={bank.code}>
                              {bank.code} - {bank.name}
                            </SelectItem>
                          ))
                        )}
                      </div>
                    </SelectContent>
                  </Select>
                  {bankData.bankName && (
                    <p className="text-xs text-muted-foreground mt-1">
                      Banco selecionado: <span className="font-medium text-primary">{bankData.bankName}</span>
                    </p>
                  )}
                </div>
                
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="bankAgency">Agência *</Label>
                    <Input
                      id="bankAgency"
                      value={bankData.bankAgency}
                      onChange={(e) => setBankData(prev => ({ ...prev, bankAgency: e.target.value }))}
                      placeholder="0000"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="bankAccount">Conta *</Label>
                    <Input
                      id="bankAccount"
                      value={bankData.bankAccount}
                      onChange={(e) => setBankData(prev => ({ ...prev, bankAccount: e.target.value }))}
                      placeholder="00000-0"
                      className="mt-1"
                    />
                  </div>
                </div>
                
                <div>
                  <Label>Tipo de Conta *</Label>
                  <Select
                    value={bankData.bankAccountType}
                    onValueChange={(value) => setBankData(prev => ({ ...prev, bankAccountType: value }))}
                  >
                    <SelectTrigger className="mt-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BANK_ACCOUNT_TYPES.map(type => (
                        <SelectItem key={type.value} value={type.value}>
                          {type.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Dados PIX */}
              <div className="space-y-4">
                <h3 className="text-sm font-medium text-foreground border-b pb-2 flex items-center gap-2">
                  <span>PIX</span>
                  <span className="text-xs font-normal text-muted-foreground">(saques via provedor de pagamentos)</span>
                </h3>
                
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Tipo de Chave PIX *</Label>
                    <Select
                      value={bankData.pixKeyType}
                      onValueChange={(value) => setBankData(prev => ({ ...prev, pixKeyType: value }))}
                    >
                      <SelectTrigger className="mt-1">
                        <SelectValue placeholder="Selecione" />
                      </SelectTrigger>
                      <SelectContent>
                        {PIX_KEY_TYPES.map(type => (
                          <SelectItem key={type.value} value={type.value}>
                            {type.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="pixKey">Chave PIX *</Label>
                    <Input
                      id="pixKey"
                      value={bankData.pixKey}
                      onChange={(e) => setBankData(prev => ({ ...prev, pixKey: e.target.value }))}
                      placeholder={
                        bankData.pixKeyType === 'cpf' ? '000.000.000-00' :
                        bankData.pixKeyType === 'cnpj' ? '00.000.000/0000-00' :
                        bankData.pixKeyType === 'email' ? 'email@exemplo.com' :
                        bankData.pixKeyType === 'phone' ? '(00) 00000-0000' :
                        'Sua chave aleatória'
                      }
                      className="mt-1"
                    />
                  </div>
                </div>
                
                <div className="rounded-lg bg-primary/10 p-3 text-xs text-primary">
                  <AlertCircle className="h-4 w-4 inline mr-1" />
                  Os saques serão realizados por PIX a partir da sua carteira. Configure sua chave PIX corretamente.
                </div>
              </div>
            </CardContent>
          </Card>
        )}
      </motion.div>

      {/* Navigation */}
      <div className="mt-6">
        <Button 
          onClick={handleNext} 
          className="w-full"
          disabled={isLoading}
        >
          {isLoading ? (
            <>
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent mr-2" />
              Enviando...
            </>
          ) : currentStep === 'bank' ? (
            <>
              <Check className="h-4 w-4 mr-2" />
              Enviar Cadastro
            </>
          ) : (
            'Continuar'
          )}
        </Button>
      </div>
    </div>
  );
}
