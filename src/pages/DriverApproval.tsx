"use client";

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
  Check, X, Eye, Search, 
  Truck, User, FileText, Phone,
  CheckCircle, XCircle, Clock
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog';
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '@/components/ui/table';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

interface Driver {
  id: string;
  user_id: string;
  nome: string;
  telefone: string;
  cpf: string;
  cnh: string;
  foto_cnh: string;
  selfie: string;
  veiculo_tipo: string;
  placa: string;
  status: string;
  created_at: string;
}

const STATUS_COLORS: Record<string, string> = {
  pendente: 'bg-warning text-warning-foreground',
  aprovado: 'bg-success text-success-foreground',
  bloqueado: 'bg-destructive text-destructive-foreground',
};

const STATUS_LABELS: Record<string, string> = {
  pendente: 'Pendente',
  aprovado: 'Aprovado',
  bloqueado: 'Bloqueado',
};

export default function DriverApproval() {
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pendente' | 'approved' | 'bloqueado'>('all');
  const [selectedDriver, setSelectedDriver] = useState<Driver | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  useEffect(() => {
    loadDrivers();
  }, []);

  const loadDrivers = async () => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase.rpc('admin_list_couriers');

      if (error) throw error;
      setDrivers(Array.isArray(data) ? data : []);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Falha de autorização ao consultar entregadores';
      console.error('Erro ao carregar entregadores:', message);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredDrivers = drivers.filter((driver) => {
    const matchesSearch = !searchTerm || 
      driver.nome?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      driver.cpf?.includes(searchTerm) ||
      driver.telefone?.includes(searchTerm);
    
    const matchesStatus = statusFilter === 'all' || driver.status === statusFilter;
    
    return matchesSearch && matchesStatus;
  });

  const handleApprove = async (driverId: string) => {
    try {
      const { error } = await supabase
        .from('couriers')
        .update({
          approval_status: 'aprovado',
          approved_at: new Date().toISOString(),
        })
        .eq('id', driverId);

      if (error) throw error;
      
      toast.success('Entregador aprovado com sucesso!');
      loadDrivers();
    } catch (error: any) {
      console.error('Erro ao aprovar:', error);
      toast.error('Erro ao aprovar entregador');
    }
  };

  const handleReject = async (driverId: string) => {
    try {
      const { error } = await supabase
        .from('couriers')
        .update({
          approval_status: 'bloqueado',
          availability_status: 'offline',
          is_online: false,
        })
        .eq('id', driverId);

      if (error) throw error;
      
      toast.success('Entregador bloqueado!');
      loadDrivers();
    } catch (error: any) {
      console.error('Erro ao bloquear:', error);
      toast.error('Erro ao bloquear entregador');
    }
  };

  const handleReactive = async (driverId: string) => {
    try {
      const { error } = await supabase
        .from('couriers')
        .update({ approval_status: 'pendente' })
        .eq('id', driverId);

      if (error) throw error;
      
      toast.success('Entregador reativado!');
      loadDrivers();
    } catch (error: any) {
      console.error('Erro ao reativar:', error);
      toast.error('Erro ao reativar entregador');
    }
  };

  const getVehicleIcon = (type: string) => {
    switch (type) {
      case 'moto': return '🏍️';
      case 'carro': return '🚗';
      case 'bicicleta': return '🚴';
      default: return '🚚';
    }
  };

  const pendingCount = drivers.filter(d => d.status === 'pendente').length;

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="container py-6">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Aprovação de Entregadores</h1>
          <p className="text-muted-foreground">
            Gerencie cadastros de novos entregadores
          </p>
        </div>
        {pendingCount > 0 && (
          <Badge variant="default" className="bg-warning text-warning-foreground">
            <Clock className="mr-1 h-3 w-3" />
            {pendingCount} aguardando aprovação
          </Badge>
        )}
      </div>

      {/* Filtros */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Buscar por nome, CPF ou telefone..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9"
          />
        </div>
        <div className="flex gap-2">
          {(['all', 'pendente', 'approved', 'bloqueado'] as const).map((status) => (
            <Button
              key={status}
              variant={statusFilter === status ? 'default' : 'outline'}
              size="sm"
              onClick={() => setStatusFilter(status)}
            >
              {status === 'all' ? 'Todos' : STATUS_LABELS[status]}
            </Button>
          ))}
        </div>
      </div>

      {/* Lista de Entregadores */}
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Entregador</TableHead>
              <TableHead>Veículo</TableHead>
              <TableHead>Documentos</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Data</TableHead>
              <TableHead className="text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredDrivers.map((driver, index) => (
              <motion.tr
                key={driver.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: index * 0.03 }}
              >
                <TableCell>
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
                      <User className="h-5 w-5 text-primary" />
                    </div>
                    <div>
                      <p className="font-medium">{driver.nome || 'Não informado'}</p>
                      <p className="text-xs text-muted-foreground">
                        {driver.cpf ? driver.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/g, '$1.$2.$3-$4') : 'CPF não informado'}
                      </p>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="text-lg">{getVehicleIcon(driver.veiculo_tipo)}</span>
                    <div>
                      <p className="text-sm capitalize">{driver.veiculo_tipo || '-'}</p>
                      <p className="text-xs text-muted-foreground">{driver.placa || '-'}</p>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    {driver.foto_cnh && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setSelectedDriver(driver);
                          setIsDialogOpen(true);
                        }}
                      >
                        <FileText className="h-4 w-4" />
                      </Button>
                    )}
                    {driver.telefone && (
                      <Button variant="ghost" size="icon">
                        <Phone className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge className={STATUS_COLORS[driver.status] || 'bg-muted'}>
                    {STATUS_LABELS[driver.status] || driver.status}
                  </Badge>
                </TableCell>
                <TableCell>
                  <span className="text-sm text-muted-foreground">
                    {driver.created_at ? new Date(driver.created_at).toLocaleDateString('pt-BR') : '-'}
                  </span>
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    {driver.status === 'pendente' && (
                      <>
                        <Button
                          variant="outline"
                          size="icon"
                          className="border-success/50 text-success hover:bg-success/10"
                          onClick={() => handleApprove(driver.id)}
                        >
                          <CheckCircle className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="icon"
                          className="border-destructive/50 text-destructive hover:bg-destructive/10"
                          onClick={() => handleReject(driver.id)}
                        >
                          <XCircle className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                    {driver.status === 'bloqueado' && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleReactive(driver.id)}
                      >
                        Reativar
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setSelectedDriver(driver);
                        setIsDialogOpen(true);
                      }}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                  </div>
                </TableCell>
              </motion.tr>
            ))}
            {filteredDrivers.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  Nenhum entregador encontrado
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>

      {/* Dialog de Detalhes */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Detalhes do Entregador</DialogTitle>
            <DialogDescription>
              Informações completas do cadastro
            </DialogDescription>
          </DialogHeader>
          
          {selectedDriver && (
            <div className="space-y-6">
              {/* Status */}
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Status</span>
                <Badge className={STATUS_COLORS[selectedDriver.status]}>
                  {STATUS_LABELS[selectedDriver.status]}
                </Badge>
              </div>

              {/* Dados Pessoais */}
              <div className="space-y-3">
                <h3 className="font-semibold">Dados Pessoais</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Nome</p>
                    <p className="font-medium">{selectedDriver.nome || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Telefone</p>
                    <p className="font-medium">{selectedDriver.telefone || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">CPF</p>
                    <p className="font-medium">
                      {selectedDriver.cpf 
                        ? selectedDriver.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/g, '$1.$2.$3-$4')
                        : '-'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">CNH</p>
                    <p className="font-medium">{selectedDriver.cnh || '-'}</p>
                  </div>
                </div>
              </div>

              {/* Veículo */}
              <div className="space-y-3">
                <h3 className="font-semibold">Veículo</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Tipo</p>
                    <p className="font-medium capitalize">{selectedDriver.veiculo_tipo || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Placa</p>
                    <p className="font-medium">{selectedDriver.placa || '-'}</p>
                  </div>
                </div>
              </div>

              {/* Fotos */}
              <div className="space-y-3">
                <h3 className="font-semibold">Fotos</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className="mb-2 text-xs text-muted-foreground">Foto CNH</p>
                    {selectedDriver.foto_cnh ? (
                      <img
                        src={selectedDriver.foto_cnh}
                        alt="CNH"
                        className="rounded-lg object-cover"
                      />
                    ) : (
                      <p className="text-sm text-muted-foreground">Não informada</p>
                    )}
                  </div>
                  <div>
                    <p className="mb-2 text-xs text-muted-foreground">Selfie com CNH</p>
                    {selectedDriver.selfie ? (
                      <img
                        src={selectedDriver.selfie}
                        alt="Selfie"
                        className="rounded-lg object-cover"
                      />
                    ) : (
                      <p className="text-sm text-muted-foreground">Não informada</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            {selectedDriver?.status === 'pendente' && (
              <div className="flex w-full gap-2 sm:w-auto">
                <Button
                  variant="destructive"
                  className="flex-1 sm:flex-initial"
                  onClick={() => {
                    handleReject(selectedDriver.id);
                    setIsDialogOpen(false);
                  }}
                >
                  <X className="mr-2 h-4 w-4" />
                  Reprovar
                </Button>
                <Button
                  className="flex-1 sm:flex-initial"
                  onClick={() => {
                    handleApprove(selectedDriver.id);
                    setIsDialogOpen(false);
                  }}
                >
                  <Check className="mr-2 h-4 w-4" />
                  Aprovar
                </Button>
              </div>
            )}
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
