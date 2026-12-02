import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
  Search, Check, X, Eye, Truck, Star, Phone, Mail, 
  FileText, Calendar, Clock, Filter, RefreshCw, ChevronDown, ChevronUp, Trash2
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { COURIER_APPROVAL_LABELS, COURIER_APPROVAL_COLORS } from '@/lib/courier-status';

interface Courier {
  id: string;
  user_id: string;
  nome?: string;
  telefone?: string;
  cpf?: string;
  vehicle_type: string;
  approval_status: 'pendente' | 'aprovado' | 'bloqueado';
  availability_status: 'offline' | 'online' | 'busy';
  /** @deprecated Espelha availability_status. */
  status?: string;
  is_online: boolean;
  rating: number;
  total_deliveries: number;
  cnh_number?: string;
  cnh_category?: string;
  cnh_expiry?: string;
  foto_cnh?: string;
  selfie?: string;
  placa?: string;
  vehicle_model?: string;
  vehicle_year?: number;
  vehicle_color?: string;
  bank_name?: string;
  created_at: string;
  user?: {
    name: string;
    email: string;
    phone?: string;
  };
}

export default function AdminCouriers() {
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedCourier, setSelectedCourier] = useState<Courier | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());
  const [documents, setDocuments] = useState<Record<string, any[]>>({});

  useEffect(() => {
    loadCouriers();
  }, [statusFilter]);

  const loadCouriers = async () => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase.rpc('admin_list_couriers');
      if (error) throw error;
      const rows = Array.isArray(data) ? data : [];
      setCouriers(statusFilter === 'all' ? rows : rows.filter(row => row.approval_status === statusFilter));
      const { data: docs } = await supabase.from('courier_documents').select('id,courier_id,document_type,storage_path,file_name,version,status,created_at').order('version',{ascending:false});
      setDocuments((docs || []).reduce((acc: Record<string,any[]>, doc: any) => { (acc[doc.courier_id] ||= []).push(doc); return acc; }, {}));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Falha de autorização ao consultar entregadores';
      console.error('Erro ao carregar entregadores:', message);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredCouriers = couriers.filter(courier => {
    const searchLower = searchQuery.toLowerCase();
    return (
      courier.nome?.toLowerCase().includes(searchLower) ||
      courier.user?.name?.toLowerCase().includes(searchLower) ||
      courier.user?.email?.toLowerCase().includes(searchLower) ||
      courier.cpf?.includes(searchQuery) ||
      courier.placa?.toLowerCase().includes(searchLower)
    );
  });

  const handleApprove = async (courier: Courier) => {
    setIsProcessing(true);
    try {
      const { error } = await supabase.rpc('review_courier_registration', { p_courier_id: courier.id, p_decision: 'approved', p_reason: null });

      if (error) throw error;

      toast.success('Entregador aprovado com sucesso!');
      loadCouriers();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao aprovar entregador');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!selectedCourier || !rejectReason.trim()) {
      toast.error('Informe o motivo da rejeição');
      return;
    }

    setIsProcessing(true);
    try {
      const { error } = await supabase.rpc('review_courier_registration', { p_courier_id: selectedCourier.id, p_decision: 'rejected', p_reason: rejectReason.trim() });

      if (error) throw error;

      toast.success('Entregador reprovado');
      setRejectDialogOpen(false);
      setRejectReason('');
      setSelectedCourier(null);
      loadCouriers();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao reprovar entregador');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleBlock = async (courier: Courier) => {
    setIsProcessing(true);
    try {
      const { error } = await supabase
        .from('couriers')
        .update({
          approval_status: 'bloqueado',
          availability_status: 'offline',
          is_online: false,
        })
        .eq('id', courier.id);

      if (error) throw error;

      toast.success('Entregador bloqueado');
      loadCouriers();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao bloquear entregador');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDelete = async (courier: Courier) => {
    if (!confirm(`Remover definitivamente o cadastro do entregador "${courier.nome || courier.user?.name || courier.id}"? A conta de login permanecerá.`)) return;
    setIsProcessing(true);
    try {
      const [{ count: ordersCount, error: ordersError }, { count: deliveriesCount, error: deliveriesError }] = await Promise.all([
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('courier_id', courier.id),
        supabase.from('deliveries').select('id', { count: 'exact', head: true }).eq('courier_id', courier.id),
      ]);
      if (ordersError || deliveriesError) throw ordersError || deliveriesError;
      if ((ordersCount || 0) + (deliveriesCount || 0) > 0) {
        throw new Error('Este entregador possui histórico. Bloqueie-o para preservar pedidos, entregas e pagamentos.');
      }
      const { data, error } = await supabase.from('couriers').delete()
        .eq('id', courier.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('O entregador não foi removido. Verifique as permissões.');
      toast.success('Cadastro do entregador removido.');
      loadCouriers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao remover entregador');
    } finally { setIsProcessing(false); }
  };

  // Cor da ANALISE CADASTRAL. A disponibilidade (online/offline/busy) tem
  // paleta propria em COURIER_AVAILABILITY_COLORS — antes as duas dimensoes
  // dividiam o mesmo switch porque dividiam a mesma coluna no banco.
  const getStatusColor = (status: string) =>
    COURIER_APPROVAL_COLORS[status as keyof typeof COURIER_APPROVAL_COLORS]
      ?? 'bg-muted text-muted-foreground';

  const getVehicleLabel = (type: string) => {
    switch (type) {
      case 'bike': return '🚲 Bicicleta';
      case 'motorcycle': return '🏍️ Motocicleta';
      case 'car': return '🚗 Carro';
      default: return type;
    }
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

  const openDocument = async (path: string) => {
    const { data, error } = await supabase.storage.from('courier-documents').createSignedUrl(path, 300);
    if (error || !data?.signedUrl) return toast.error('Não foi possível abrir o documento privado.');
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  };

  const pendingCount = couriers.filter(c => c.approval_status === 'pendente').length;

  return (
    <div className="min-h-screen bg-background py-4">
      <div className="container">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h1 className="font-display text-lg font-bold text-foreground">Entregadores</h1>
            <p className="text-sm text-foreground">
              {pendingCount > 0 && (
                <span className="text-warning font-medium">{pendingCount} aguardando aprovação</span>
              )}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={loadCouriers} className="border-border text-slate-200 hover:bg-secondary hover:text-foreground">
            <RefreshCw className="h-3.5 w-3.5 mr-1" />
            Atualizar
          </Button>
        </div>

        {/* Filtros */}
        <div className="mb-4 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Buscar por nome, email, CPF..."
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
        ) : filteredCouriers.length === 0 ? (
          <div className="text-center py-8">
            <Truck className="h-12 w-12 mx-auto text-muted-foreground/30 mb-3" />
            <p className="text-muted-foreground">Nenhum entregador encontrado</p>
          </div>
        ) : (
        <div className="space-y-3">
          {filteredCouriers.map((courier) => (
            <motion.div
              key={courier.id}
              layout
              className="rounded-xl border bg-card overflow-hidden"
            >
              {/* Header */}
              <div 
                className="flex items-center gap-3 p-4 cursor-pointer"
                onClick={() => toggleCard(courier.id)}
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
                  <Truck className="h-5 w-5 text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">
                    {courier.nome || courier.user?.name || 'Sem nome'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {getVehicleLabel(courier.vehicle_type)}
                    {courier.placa && ` • ${courier.placa}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge className={getStatusColor(courier.approval_status)}>
                    {COURIER_APPROVAL_LABELS[courier.approval_status] ?? courier.approval_status}
                  </Badge>
                  {expandedCards.has(courier.id) ? (
                    <ChevronUp className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
              </div>

              {/* Expanded Content */}
              {expandedCards.has(courier.id) && (
                <div className="border-t px-4 py-3 space-y-3">
                  {/* Info Grid */}
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <span className="text-muted-foreground text-xs">Email</span>
                      <p className="font-medium">{courier.user?.email || '-'}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Telefone</span>
                      <p className="font-medium">{courier.telefone || courier.user?.phone || '-'}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">CPF</span>
                      <p className="font-medium">{courier.cpf || '-'}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">CNH</span>
                      <p className="font-medium">
                        {courier.cnh_number || '-'}
                        {courier.cnh_category && ` (${courier.cnh_category})`}
                      </p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Entregas</span>
                      <p className="font-medium">{courier.total_deliveries || 0}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Avaliação</span>
                      <p className="font-medium flex items-center gap-1">
                        <Star className="h-3 w-3 text-warning fill-warning" />
                        {courier.rating?.toFixed(1) || '0.0'}
                      </p>
                    </div>
                  </div>

                  {/* Veículo */}
                  {(courier.vehicle_model || courier.vehicle_color) && (
                    <div className="rounded-lg bg-muted p-2 text-sm">
                      <p className="font-medium mb-1">Veículo</p>
                      <p className="text-muted-foreground">
                        {[courier.vehicle_model, courier.vehicle_year, courier.vehicle_color, courier.placa]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                    </div>
                  )}

                  {/* Documentos */}
                  {(documents[courier.id]?.length || courier.foto_cnh || courier.selfie) && (
                    <div>
                      <p className="text-xs font-medium text-muted-foreground mb-2">Documentos</p>
                      <div className="flex gap-2">
                        {documents[courier.id]?.filter((d,i,a)=>a.findIndex(x=>x.document_type===d.document_type)===i).map(doc => (
                          <Button key={doc.id} type="button" size="sm" variant="outline" onClick={() => openDocument(doc.storage_path)}>
                            Ver {doc.document_type === 'face' ? 'rosto' : doc.document_type.toUpperCase()}
                          </Button>
                        ))}
                        {courier.foto_cnh && (
                          <a 
                            href={courier.foto_cnh} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="text-xs text-primary hover:underline"
                          >
                            Ver CNH
                          </a>
                        )}
                        {courier.selfie && (
                          <a 
                            href={courier.selfie} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="text-xs text-primary hover:underline"
                          >
                            Ver Selfie
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Ações */}
                  <div className="flex gap-2 pt-2">
                    {courier.approval_status === 'pendente' && (
                      <>
                        <Button
                          size="sm"
                          className="flex-1 bg-success hover:bg-success/90"
                          onClick={() => handleApprove(courier)}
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
                            setSelectedCourier(courier);
                            setRejectDialogOpen(true);
                          }}
                          disabled={isProcessing}
                        >
                          <X className="h-4 w-4 mr-1" />
                          Reprovar
                        </Button>
                      </>
                    )}
                    {courier.approval_status === 'aprovado' && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="w-full"
                        onClick={() => handleBlock(courier)}
                        disabled={isProcessing}
                      >
                        Bloquear
                      </Button>
                    )}
                    {courier.approval_status === 'bloqueado' && (
                      <Button
                        size="sm"
                        className="w-full"
                        onClick={() => handleApprove(courier)}
                        disabled={isProcessing}
                      >
                        Desbloquear
                      </Button>
                    )}
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => handleDelete(courier)} disabled={isProcessing} title="Remover cadastro sem histórico">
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
              Informe o motivo da reprovação. O entregador receberá esta informação.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Label>Motivo *</Label>
            <Textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Ex: Documento ilegível, CNH vencida..."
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
