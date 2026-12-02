import { BUSINESS_DAYS, type WeeklyHours } from '@/lib/businessHours';
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/lib/auth-context';
import { motion } from 'framer-motion';
import { 
  Search, Check, X, Store, Star, Phone, Mail, 
  MapPin, FileText, RefreshCw, ChevronDown, ChevronUp, Trash2
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle,
  DialogDescription,
  DialogFooter 
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { COMPANY_STATUS_LABELS, CATEGORY_ICONS, CATEGORY_LABELS } from '@/lib/types';
import { SafeImage } from '@/components/SafeImage';

interface Company {
  id: string;
  owner_id: string;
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
  registration_document_type?: 'cpf' | 'cnpj';
  logo_url?: string;
  banner_url?: string;
  rating: number;
  review_count: number;
  is_open: boolean;
  delivery_fee: number;
  min_order?: number;
  status: string;
  opening_time?: string;
  closing_time?: string;
  weekly_hours?: WeeklyHours | null;
  created_at: string;
  owner?: {
    name: string;
    email: string;
    phone?: string;
  };
}

export default function AdminCompanies() {
  const {user}=useAuth();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedCompany, setSelectedCompany] = useState<Company | null>(null);
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());

  useEffect(() => {
    loadCompanies();
  }, [statusFilter]);

  const loadCompanies = async () => {
    setIsLoading(true);
    try {
      let query = supabase
        .from('companies')
        .select(`
          *,
          owner:users!companies_owner_id_fkey(name, email, phone)
        `)
        .order('created_at', { ascending: false });

      if (statusFilter !== 'all') {
        query = query.eq('status', statusFilter);
      }

      const { data, error } = await query;
      if (error) throw error;
      setCompanies(data || []);
    } catch (error: any) {
      console.error('Erro ao carregar empresas:', error);
      const message = error?.message || error?.error?.message || JSON.stringify(error) || 'Erro ao carregar empresas';
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredCompanies = companies.filter(company => {
    const searchLower = searchQuery.toLowerCase();
    return (
      company.name.toLowerCase().includes(searchLower) ||
      company.owner?.name?.toLowerCase().includes(searchLower) ||
      company.owner?.email?.toLowerCase().includes(searchLower) ||
      company.cnpj?.includes(searchQuery) ||
      company.city?.toLowerCase().includes(searchLower)
    );
  });

  const handleApprove = async (company: Company) => {
    setIsProcessing(true);
    try {
      const { error } = await supabase.rpc('review_company_registration', { p_company_id: company.id, p_decision: 'approved', p_reason: null });

      if (error) throw error;

      toast.success('Empresa aprovada com sucesso!');
      loadCompanies();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao aprovar empresa');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!selectedCompany || !rejectReason.trim()) {
      toast.error('Informe o motivo da rejeição');
      return;
    }

    setIsProcessing(true);
    try {
      const { error } = await supabase.rpc('review_company_registration', { p_company_id: selectedCompany.id, p_decision: 'rejected', p_reason: rejectReason.trim() });

      if (error) throw error;

      toast.success('Empresa reprovada');
      setRejectDialogOpen(false);
      setRejectReason('');
      setSelectedCompany(null);
      loadCompanies();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao reprovar empresa');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleBlock = async (company: Company) => {
    setIsProcessing(true);
    try {
      const { error } = await supabase
        .from('companies')
        .update({ status: 'bloqueado', is_open: false })
        .eq('id', company.id);

      if (error) throw error;

      toast.success('Empresa bloqueada');
      loadCompanies();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao bloquear empresa');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDelete = async (company: Company) => {
    if (!confirm(`Remover definitivamente o cadastro da empresa "${company.name}"? A conta do proprietário não será excluída.`)) return;
    setIsProcessing(true);
    try {
      const { count, error: orderError } = await supabase.from('orders')
        .select('id', { count: 'exact', head: true }).eq('company_id', company.id);
      if (orderError) throw orderError;
      if (count && count > 0) throw new Error('Esta empresa possui pedidos. Bloqueie-a para preservar o histórico financeiro e de entregas.');
      const { data, error } = await supabase.from('companies').delete()
        .eq('id', company.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('A empresa não foi removida. Verifique as permissões.');
      toast.success('Cadastro da empresa removido.');
      loadCompanies();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao remover empresa');
    } finally { setIsProcessing(false); }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'aprovado':
        return 'bg-success text-success-foreground';
      case 'pendente':
        return 'bg-warning text-warning-foreground';
      case 'bloqueado':
        return 'bg-destructive text-destructive-foreground';
      default:
        return 'bg-muted text-muted-foreground';
    }
  };

  const getCategoryLabel = (category: string) => {
    const icon  = CATEGORY_ICONS[category]  || '🏬';
    const label = CATEGORY_LABELS[category] || category;
    return `${icon} ${label}`;
  };

  const toggleCard = (id: string) => {
    setExpandedCards(prev => {
      const newSet = new Set(prev);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  };

  const pendingCount = companies.filter(c => c.status === 'pendente').length;

  return (
    <div className="min-h-screen bg-background py-4">
      <div className="container">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h1 className="font-display text-lg font-bold text-foreground">Empresas</h1>
            <p className="text-sm text-foreground">
              {pendingCount > 0 && (
                <span className="text-warning font-medium">{pendingCount} aguardando aprovação</span>
              )}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={loadCompanies} className="border-border text-slate-200 hover:bg-secondary hover:text-foreground">
            <RefreshCw className="h-3.5 w-3.5 mr-1" />
            Atualizar
          </Button>
        </div>

        {/* Filtros */}
        <div className="mb-4 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Buscar por nome, dono, CNPJ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <Tabs value={statusFilter} onValueChange={setStatusFilter}>
            <TabsList className="grid grid-cols-4 h-9 bg-card">
              <TabsTrigger value="all" className="text-xs text-foreground data-[state=active]:bg-primary data-[state=active]:text-foreground">Todos</TabsTrigger>
              <TabsTrigger value="pendente" className="text-xs text-foreground data-[state=active]:bg-primary data-[state=active]:text-foreground">Pendentes</TabsTrigger>
              <TabsTrigger value="aprovado" className="text-xs text-foreground data-[state=active]:bg-primary data-[state=active]:text-foreground">Aprovados</TabsTrigger>
              <TabsTrigger value="bloqueado" className="text-xs text-foreground data-[state=active]:bg-primary data-[state=active]:text-foreground">Bloqueados</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {/* Lista */}
        {isLoading ? (
          <div className="flex justify-center py-8">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        ) : filteredCompanies.length === 0 ? (
          <div className="text-center py-8">
          <Store className="h-12 w-12 mx-auto text-muted-foreground/30 mb-3" />
          <p className="text-muted-foreground">Nenhuma empresa encontrada</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredCompanies.map((company) => (
            <motion.div
              key={company.id}
              layout
              className="rounded-xl border bg-card overflow-hidden"
            >
              {/* Header */}
              <div 
                className="flex items-center gap-3 p-4 cursor-pointer"
                onClick={() => toggleCard(company.id)}
              >
                <SafeImage src={company.logo_url} alt={company.name} className="h-10 w-10 rounded-lg bg-muted object-contain p-0.5"
                  fallback={<div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10"><Store className="h-5 w-5 text-primary" /></div>} />
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{company.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {getCategoryLabel(company.category)}
                    {company.city && ` • ${company.city}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge className={getStatusColor(company.status)}>
                    {COMPANY_STATUS_LABELS[company.status] || company.status}
                  </Badge>
                  {expandedCards.has(company.id) ? (
                    <ChevronUp className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
              </div>

              {/* Expanded Content */}
              {expandedCards.has(company.id) && (
                <div className="border-t px-4 py-3 space-y-3">
                  {/* Info Grid */}
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <span className="text-muted-foreground text-xs">Dono</span>
                      {user?.email?.toLowerCase()==='contato@idenweb.com.br' && <Link className="inline-block rounded border border-primary px-3 py-2 text-xs text-primary hover:bg-primary/10" to={'/admin/store-support?companyId='+encodeURIComponent(company.id)}>Atender loja sem senha</Link>}
                  <p className="font-medium">{company.owner?.name || '-'}</p>
                      <p className="text-xs text-muted-foreground">{company.owner?.email}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Contato</span>
                      <p className="font-medium">{company.phone || company.owner?.phone || '-'}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Documento do estabelecimento</span>
                      <p className="font-medium">{company.registration_document_type === 'cpf' ? 'Pessoa física (CPF do titular protegido)' : (company.cnpj || 'CNPJ não informado')}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Taxa de Entrega</span>
                      <p className="font-medium">
                        R$ {Number(company.delivery_fee || 0).toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Avaliação</span>
                      <p className="font-medium flex items-center gap-1">
                        <Star className="h-3 w-3 text-warning fill-warning" />
                        {company.rating?.toFixed(1) || '0.0'}
                        <span className="text-xs text-muted-foreground">
                          ({company.review_count || 0})
                        </span>
                      </p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Horário</span>
                      {company.weekly_hours ? (
                        <ul className="text-xs">
                          {BUSINESS_DAYS.map(({ day, label }) => {
                            const hours = company.weekly_hours?.[day];
                            return <li key={day}>{label} · {hours ? `${hours.open.slice(0, 5)}–${hours.close.slice(0, 5)}` : 'Fechado'}</li>;
                          })}
                        </ul>
                      ) : (
                        <p className="font-medium">{company.opening_time && company.closing_time
                          ? `${company.opening_time} - ${company.closing_time}` : '–'}</p>
                      )}
                    </div>
                  </div>

                  {/* Endereço */}
                  {company.address && (
                    <div className="rounded-lg bg-muted p-2 text-sm">
                      <p className="font-medium mb-1">Endereço</p>
                      <p className="text-muted-foreground flex items-start gap-1">
                        <MapPin className="h-3 w-3 mt-0.5" />
                        {company.address}
                        {company.city && `, ${company.city}`}
                        {company.state && ` - ${company.state}`}
                      </p>
                    </div>
                  )}

                  {/* Ações */}
                  <div className="flex gap-2 pt-2">
                    {company.status === 'pendente' && (
                      <>
                        <Button
                          size="sm"
                          className="flex-1 bg-success hover:bg-success/90"
                          onClick={() => handleApprove(company)}
                          disabled={isProcessing}
                        >
                          <Check className="h-4 w-4 mr-1" />
                          Aprovar
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="flex-1"
                          onClick={() => {
                            setSelectedCompany(company);
                            setRejectDialogOpen(true);
                          }}
                          disabled={isProcessing}
                        >
                          <X className="h-4 w-4 mr-1" />
                          Reprovar
                        </Button>
                      </>
                    )}
                    {company.status === 'aprovado' && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="w-full"
                        onClick={() => handleBlock(company)}
                        disabled={isProcessing}
                      >
                        Bloquear
                      </Button>
                    )}
                    {company.status === 'bloqueado' && (
                      <Button
                        size="sm"
                        className="w-full"
                        onClick={() => handleApprove(company)}
                        disabled={isProcessing}
                      >
                        Desbloquear
                      </Button>
                    )}
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => handleDelete(company)} disabled={isProcessing} title="Remover cadastro sem pedidos">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </motion.div>
          ))}
        </div>
      )}

      {/* Dialog de Rejeição */}
      <Dialog open={rejectDialogOpen} onOpenChange={setRejectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reprovar Cadastro</DialogTitle>
            <DialogDescription>
              Informe o motivo da reprovação. O dono da empresa receberá esta informação.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Label>Motivo *</Label>
            <Textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Ex: Documentos incompletos, CNPJ inválido..."
              className="mt-2"
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectDialogOpen(false)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleReject} disabled={isProcessing}>
              Reprovar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}
