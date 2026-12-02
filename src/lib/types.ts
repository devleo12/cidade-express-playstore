import type { WeeklyHours } from './businessHours';
import type { CourierApprovalStatus, CourierAvailabilityStatus } from './courier-status';
export type UserRole = 'client' | 'company' | 'courier' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  avatar?: string;
  createdAt?: string;
  address?: string;
  city?: string;
  state?: string;
  latitude?: number;
  longitude?: number;
  isBlocked?: boolean;
}

export interface Company {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  category: string;
  address?: string;
  city?: string;
  state?: string;
  cep?: string;
  phone?: string;
  email?: string;
  cnpj?: string;
  logoUrl?: string;
  bannerUrl?: string;
  rating: number;
  reviewCount: number;
  isOpen: boolean;
  isCurrentlyOpen?: boolean;
  /** Loja aceita novos pedidos pagos durante o fechamento, para confirmação na próxima abertura. */
  accept_orders_outside_hours?: boolean;
  /** Loja aceita novos pedidos pagos durante o fechamento, para confirmação na próxima abertura. */
  /** Loja aceita novos pedidos pagos durante o fechamento, para confirmação na próxima abertura. */
  deliveryTime?: string;
  deliveryFee: number;
  minOrder?: number;
  latitude?: number;
  longitude?: number;
  openingTime?: string;
  closingTime?: string;
  daysOpen?: number[];
  weeklyHours?: WeeklyHours | null;
  /** pendente | aprovado | bloqueado — ver migration 20250120. */
  status: 'pendente' | 'aprovado' | 'bloqueado';
  createdAt?: string;
}

export interface Product {
  id: string;
  companyId: string;
  name: string;
  description?: string;
  price: number;
  image?: string;
  images?: string[];
  category?: string;
  stock: number;
  isAvailable: boolean;
  itemType?: 'product' | 'service';
  unitLabel?: string;
  serviceDurationMinutes?: number;
  variations?: ProductVariation[];
  addons?: ProductAddon[];
  imageMeta?: { provider?: string; upsell_category?: string; meal?: { enabled?: boolean; size?: string; mix_group_id?: string; required_mixtures: number; addon_ids?: string[] } | null; groups?: Array<{id: string; name: string; type?: string; minimum?: number; maximum?: number; addon_ids?: string[]}> };
  createdAt?: string;
}

export interface ProductVariation {
  id: string;
  productId: string;
  name: string;
  priceAdjustment: number;
  stock?: number | null;
  isAvailable: boolean;
  position: number;
}

export interface ProductAddon {
  id: string;
  productId: string;
  name: string;
  price: number;
  isAvailable: boolean;
  position: number;
}

export interface CartItem {
  product: Product;
  quantity: number;
  selectedVariation?: ProductVariation;
  selectedAddons?: ProductAddon[];
  totalPrice: number;
  notes?: string;
}

export type OrderStatus =
  | 'pending'
  | 'paid'
  | 'accepted_by_store'
  | 'preparing'
  | 'ready'
  | 'waiting_courier'
  | 'on_delivery'
  | 'picked_up'
  | 'delivered'
  | 'cancelled';

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Pendente',
  paid: 'Pago',
  accepted_by_store: 'Aceito',
  preparing: 'Preparando',
  ready: 'Pronto',
  waiting_courier: 'Aguardando Entregador',
  on_delivery: 'Em Entrega',
  picked_up: 'Retirado',
  delivered: 'Entregue',
  cancelled: 'Cancelado'
};

export const ORDER_STATUS_COLORS: Record<OrderStatus, string> = {
  pending: 'bg-warning text-warning-foreground',
  paid: 'bg-info text-info-foreground',
  accepted_by_store: 'bg-info text-info-foreground',
  preparing: 'bg-primary/80 text-primary-foreground',
  ready: 'bg-success/80 text-success-foreground',
  waiting_courier: 'bg-warning text-warning-foreground',
  on_delivery: 'bg-primary text-primary-foreground',
  picked_up: 'bg-primary text-primary-foreground',
  delivered: 'bg-success text-success-foreground',
  cancelled: 'bg-destructive text-destructive-foreground'
};

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  product?: { name: string; image?: string };
  quantity: number;
  price: number;
  variationId?: string;
  addons?: any[];
  notes?: string;
}

export interface Order {
  id: string;
  clientId: string;
  companyId: string;
  courierId?: string;
  fulfillmentType?: 'delivery' | 'pickup' | 'service';
  serviceCompletedAt?: string;
  scheduledStartAt?: string;
  scheduledEndAt?: string;
  status: OrderStatus;
  payment_status?: 'pending' | 'paid' | 'failed' | 'overdue' | 'refunded' | 'cancelled';
  totalPrice: number;
  deliveryFee: number;
  deliveryAddress: string;
  notes?: string;
  cancellationReason?: string;
  cancelledBy?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt?: string;
  items: OrderItem[];
  company?: { name: string; address?: string; logoUrl?: string; phone?: string; latitude?: number; longitude?: number };
  client?: { name: string; phone?: string; latitude?: number; longitude?: number };
  courier?: { id?: string; name?: string; phone?: string; latitude?: number; longitude?: number; user?: { name: string; phone?: string } };
  total?: number;
}

export interface Courier {
  id: string;
  userId: string;
  user?: User;
  vehicleType: 'bike' | 'motorcycle' | 'car';
  /** Analise cadastral — so o admin altera. */
  approval_status: CourierApprovalStatus;
  /** Estado operacional — o entregador e o fluxo de entrega alteram. */
  availability_status: CourierAvailabilityStatus;
  /** @deprecated Espelha availability_status. Ver migration 20250124. */
  status?: string;
  isOnline: boolean;
  approved_at?: string;
  approved_by?: string;
  blocked_reason?: string;
  rejection_reason?: string;
  documents_submitted_at?: string;
  review_due_at?: string;
  rating: number;
  totalDeliveries: number;
  latitude?: number;
  longitude?: number;
  nome?: string;
  telefone?: string;
  cpf?: string;
  cnh?: string;
  cnhNumber?: string;
  cnhCategory?: string;
  cnhExpiry?: string;
  fotoCnh?: string;
  selfie?: string;
  veiculoTipo?: string;
  placa?: string;
  vehicleModel?: string;
  vehicleYear?: number;
  vehicleColor?: string;
  bankName?: string;
  bankAgency?: string;
  bankAccount?: string;
  bankAccountType?: string;
  city?: string;
  state?: string;
  createdAt?: string;
  todayEarnings?: number;
}

export interface Address {
  id: string;
  userId: string;
  label: string;
  address: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city: string;
  state?: string;
  cep?: string;
  latitude?: number;
  longitude?: number;
  isDefault: boolean;
  createdAt?: string;
}

export interface Review {
  id: string;
  orderId: string;
  clientId: string;
  companyId?: string;
  courierId?: string;
  companyRating?: number;
  courierRating?: number;
  comment?: string;
  createdAt?: string;
}

export interface Coupon {
  id: string;
  code: string;
  description?: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  minOrderValue?: number;
  maxDiscountValue?: number;
  startDate?: string;
  endDate?: string;
  maxUses?: number;
  usedCount: number;
  usesPerUser: number;
  companyId?: string;
  isActive: boolean;
  createdAt?: string;
}

export interface Wallet {
  id: string;
  userId: string;
  balance: number;
  updatedAt?: string;
}

export interface WalletTransaction {
  id: string;
  walletId: string;
  type: 'credit' | 'debit';
  amount: number;
  description?: string;
  orderId?: string;
  status?: string;
  createdAt?: string;
}

export interface Withdrawal {
  id: string;
  userId: string;
  amount: number;
  status: 'pending' | 'approved' | 'processing' | 'completed' | 'rejected' | 'failed';
  walletId?: string;
  requestedAt?: string;
  processedAt?: string;
  processedBy?: string;
  rejectionReason?: string;
  notes?: string;
}

// Labels para status de empresa
export const COMPANY_STATUS_LABELS: Record<string, string> = {
  pendente: 'Pendente',
  aprovado: 'Aprovado',
  rejected: 'Rejeitado',
  bloqueado: 'Bloqueado'
};

// Labels para status de entregador
export const COURIER_STATUS_LABELS: Record<string, string> = {
  pendente: 'Pendente',
  approved: 'Aprovado',
  rejected: 'Rejeitado',
  bloqueado: 'Bloqueado',
  online: 'Online',
  offline: 'Offline',
  busy: 'Ocupado'
};

// Labels para status de pedido da empresa
export const COMPANY_ORDER_STATUS: Record<string, { label: string; color: string }> = {
  pending_payment: { label: 'Aguardando Pagamento', color: 'bg-warning text-warning-foreground' },
  paid: { label: 'Novo Pedido', color: 'bg-warning text-warning-foreground' },
  accepted: { label: 'Aceito', color: 'bg-info text-info-foreground' },
  preparing: { label: 'Preparando', color: 'bg-primary/80 text-primary-foreground' },
  ready: { label: 'Pronto', color: 'bg-success/80 text-success-foreground' },
  waiting_courier: { label: 'Aguardando Entregador', color: 'bg-warning text-warning-foreground' },
  courier_assigned: { label: 'Entregador Atribuído', color: 'bg-primary text-primary-foreground' },
  on_delivery: { label: 'Em Entrega', color: 'bg-primary text-primary-foreground' },
  delivered: { label: 'Entregue', color: 'bg-success text-success-foreground' },
  cancelled: { label: 'Cancelado', color: 'bg-destructive text-destructive-foreground' }
};

export const PLATFORM_NAME = 'Cidade Express';

// Identificadores persistidos em companies.category e usados na vitrine.
const BUSINESS_CATEGORY_LABELS = {
  restaurante:  'Restaurante',
  lanchonete:   'Lanchonete',
  padaria:      'Padaria',
  confeitaria:  'Confeitaria / Doceria',
  mercado:      'Mercado / Supermercado',
  frios:        'Frios / Laticínios',
  farmacia:     'Farmácia',
  petshop:      'Pet Shop',
  agropecuaria: 'Agropecuária',
  eletronicos:  'Eletrônicos',
  vestuario:    'Vestuário / Moda',
  calcados:     'Calçados',
  brinquedos:   'Brinquedos',
  livraria:     'Livraria',
  papelaria:    'Papelaria',
  flores:       'Flores / Floricultura',
  presentes:    'Presentes',
  beleza:       'Beleza / Cosméticos',
  autopecas:    'Auto Peças',
  ferragens:    'Ferragens',
  materiais_eletricos: 'Materiais Elétricos',
  construcao:   'Material de Construção',
  esportes:     'Esportes',
  moveis:       'Móveis / Decoração',
  informatica:  'Informática',
  optica:       'Ótica',
  joias:        'Joias / Bijuterias',
  conveniencia: 'Conveniência',
  bebidas:      'Bebidas / Adega',
  tabacaria:    'Tabacaria',
  variedades:   'Variedades / Utilidades',
  acougue:      'Açougue / Peixaria',
  hortifruti:   'Hortifruti',
  sorvetes:     'Sorvetes / Açaí',
  combustivel:  'Posto / Combustível',
  servicos:     'Serviços',
  advocacia:    'Advocacia / Serviços Jurídicos',
  contabilidade:'Contabilidade',
  consultoria:  'Consultoria',
  encanador:    'Encanador',
  eletricista:  'Eletricista',
  manutencao:   'Manutenção / Reparos',
  limpeza:      'Limpeza / Diarista',
  profissional_liberal: 'Profissional Liberal',
  outro:        'Outros',
} as const;

export type BusinessCategory = keyof typeof BUSINESS_CATEGORY_LABELS;

const legacyBusinessCategories: Record<string, BusinessCategory> = {
  supermercado: 'mercado', minimercado: 'mercado', electronics: 'eletronicos',
  clothing: 'vestuario', flowers: 'flores', gifts: 'presentes', pets: 'petshop',
  autopcas: 'autopecas', moda: 'vestuario', adega: 'bebidas', doceria: 'confeitaria',
  marmitaria: 'restaurante', pizzaria: 'restaurante', cafeteria: 'lanchonete',
  hamburgueria: 'lanchonete', esfiharia: 'lanchonete', churrascaria: 'restaurante',
  sorveteria: 'sorvetes', acaiteria: 'sorvetes', bares: 'bebidas', bar: 'bebidas',
  alimentacao: 'restaurante', comida: 'restaurante', delivery: 'restaurante',
  variedades_utilidades: 'variedades',
};

export const BUSINESS_CATEGORIES = (Object.entries(BUSINESS_CATEGORY_LABELS) as [BusinessCategory, string][])
  .map(([value, label]) => ({ value, label }));

export const CATEGORY_LABELS: Record<string, string> = {
  ...BUSINESS_CATEGORY_LABELS,
  ...Object.fromEntries(Object.entries(legacyBusinessCategories).map(([key, value]) => [key, BUSINESS_CATEGORY_LABELS[value]])),
};

function categoryKey(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

const businessCategoryByLabel = new Map(BUSINESS_CATEGORIES.map(({ value, label }) => [categoryKey(label), value]));

export function normalizeBusinessCategory(value: string | null | undefined): BusinessCategory | null {
  const key = categoryKey(value ?? '');
  if (Object.prototype.hasOwnProperty.call(BUSINESS_CATEGORY_LABELS, key)) return key as BusinessCategory;
  return (Object.prototype.hasOwnProperty.call(legacyBusinessCategories, key) ? legacyBusinessCategories[key] : businessCategoryByLabel.get(key)) ?? null;
}

const serviceCategories = new Set<BusinessCategory>([
  'advocacia','contabilidade','consultoria','encanador','eletricista','manutencao','limpeza','profissional_liberal',
]);

export function matchesBusinessCategory(value: string | null | undefined, filter: BusinessCategory) {
  const category = normalizeBusinessCategory(value);
  return category === filter || (filter === 'servicos' && category !== null && serviceCategories.has(category));
}

export const CATEGORY_ICONS: Record<string, string> = {
  restaurante:  '🍽️',
  lanchonete:   '🍔',
  padaria:      '🥖',
  confeitaria:  '🧁',
  mercado:      '🛒',
  frios:        '🧀',
  farmacia:     '💊',
  petshop:      '🐾',
  agropecuaria: '🌾',
  eletronicos:  '📱',
  vestuario:    '👕',
  calcados:     '👟',
  brinquedos:   '🧸',
  livraria:     '📚',
  papelaria:    '📎',
  flores:       '🌸',
  presentes:    '🎁',
  beleza:       '💄',
  autopecas:    '🔧',
  autopeças:    '🔧',
  autopcas:     '🔧',
  ferragens:    '🔨',
  materiais_eletricos: '🔌',
  construcao:   '🏗️',
  esportes:     '⚽',
  moveis:       '🛋️',
  informatica:  '💻',
  optica:       '👓',
  joias:        '💍',
  conveniencia: '🏪',
  bebidas:      '🥤',
  tabacaria:    '🏪',
  variedades:   '🛍️',
  acougue:      '🥩',
  hortifruti:   '🥬',
  sorvetes:     '🍦',
  combustivel:  '⛽',
  servicos:     '🛠️',
  advocacia:    '⚖️',
  contabilidade:'🧾',
  consultoria:  '💼',
  encanador:    '🔧',
  eletricista:  '💡',
  manutencao:   '🧰',
  limpeza:      '🧹',
  profissional_liberal: '👔',
  outro:        '🏬',
  // legado
  supermercado: '🛒',
  electronics:  '📱',
  clothing:     '👕',
  flowers:      '🌸',
  gifts:        '🎁',
  pets:         '🐾',
};
