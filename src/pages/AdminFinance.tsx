"use client";

import { useState, useEffect } from 'react';
import { DollarSign, Percent, TrendingUp, Wallet, CreditCard, Building, Truck,
  Clock, CheckCircle, CheckCircle2, XCircle, Loader2, RefreshCw, AlertCircle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import splitService from '@/services/splitService';
import withdrawalService, { Withdrawal, STATUS_LABELS, STATUS_COLORS } from '@/services/withdrawalService';
import { supabase } from '@/integrations/supabase/client';

interface PlatformSettings {
  platform_fee_percent: number;
  delivery_base_fee: number;
  delivery_per_km: number;
  minimum_courier_withdrawal: number;
  minimum_company_withdrawal: number;
}

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function AdminFinance() {
  const [settings, setSettings] = useState<PlatformSettings>({
    platform_fee_percent: 10,
    delivery_base_fee: 5,
    delivery_per_km: 1.5,
    minimum_courier_withdrawal: 0,
    minimum_company_withdrawal: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('withdrawals');

  // Withdrawal state
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [withdrawalFilter, setWithdrawalFilter] = useState('all');
  const [isLoadingWithdrawals, setIsLoadingWithdrawals] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [platformBalance, setPlatformBalance] = useState<number | null>(null);

  useEffect(() => {
    loadSettings();
  }, []);

  useEffect(() => {
    if (activeTab === 'withdrawals') loadWithdrawals();
  }, [activeTab, withdrawalFilter]);

  const loadWithdrawals = async () => {
    setIsLoadingWithdrawals(true);
    try {
      const [list, balance] = await Promise.all([
        withdrawalService.getAllWithdrawals(withdrawalFilter),
        withdrawalService.getPlatformAsaasBalance().catch(() => null),
      ]);
      setWithdrawals(list);
      if (balance !== null) setPlatformBalance(balance);
    } catch (err: any) {
      toast.error('Erro ao carregar saques');
    } finally {
      setIsLoadingWithdrawals(false);
    }
  };

  const handleApproveAndProcess = async (w: Withdrawal) => {
    setProcessingId(w.id);
    try {
      if (w.status === 'pending') {
        await withdrawalService.approveWithdrawal(w.id);
        toast.success('Solicitação aprovada e encaminhada para processamento Pix. Confira o status de conciliação.');
      } else {
        const result=await withdrawalService.processWithdrawal(w.id);
        if(result.success) toast.success('Operação encaminhada. Acompanhe a confirmação do provedor.');
        else toast.error(result.error || 'Operação requer conciliação');
      }
      loadWithdrawals();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao processar saque');
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (withdrawalId: string) => {
    if (!rejectReason.trim()) {
      toast.error('Informe o motivo da rejeição');
      return;
    }
    setProcessingId(withdrawalId);
    try {
      await withdrawalService.rejectWithdrawal(withdrawalId, rejectReason);
      toast.success('Saque rejeitado');
      setRejectReason('');
      loadWithdrawals();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const loadSettings = async () => {
    setIsLoading(true);
    try {
      const platformFee = await splitService.getPlatformFeePercent();
      const { data } = await supabase.from('platform_settings').select('minimum_courier_withdrawal,minimum_company_withdrawal').limit(1).maybeSingle();
      setSettings(prev => ({
        ...prev,
        platform_fee_percent: platformFee,
        minimum_courier_withdrawal: Number(data?.minimum_courier_withdrawal || 0),
        minimum_company_withdrawal: Number(data?.minimum_company_withdrawal || 0),
      }));
    } catch (error) {
      console.error('Erro ao carregar configurações:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await splitService.updatePlatformFeePercent(settings.platform_fee_percent);
      const { data: row } = await supabase.from('platform_settings').select('id').limit(1).single();
      if (!row) throw new Error('Configuração financeira não encontrada');
      const { error } = await supabase.from('platform_settings').update({ minimum_courier_withdrawal: settings.minimum_courier_withdrawal, minimum_company_withdrawal: settings.minimum_company_withdrawal }).eq('id', row.id);
      if (error) throw error;
      toast.success('Configurações salvas com sucesso!');
    } catch (error: any) {
      toast.error('Erro ao salvar configurações');
    } finally {
      setIsSaving(false);
    }
  };

  // Simulação de cálculo
  const simOrderValue = 100;
  const simDistance = 5;
  const simDeliveryFee = settings.delivery_base_fee + (simDistance * settings.delivery_per_km);
  const simPlatformFee = simOrderValue * (settings.platform_fee_percent / 100);
  const simCompanyPayout = simOrderValue - simPlatformFee;
  const simCourierPayout = simDeliveryFee;
  const simTotalClient = simOrderValue + simDeliveryFee;

  return (
    <div className="container py-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-lg font-bold text-foreground">Saques</h1>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="withdrawals">Saques</TabsTrigger>
        </TabsList>

        <TabsContent value="config" className="space-y-4 mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Configuração de Taxas */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Percent className="h-4 w-4 text-primary" />
                  Taxas da Plataforma
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>Comissão da Plataforma (%)</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      value={settings.platform_fee_percent}
                      onChange={(e) => setSettings({ ...settings, platform_fee_percent: parseFloat(e.target.value) || 0 })}
                      className="w-24"
                    />
                    <span className="text-sm text-muted-foreground">% sobre o valor dos produtos</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Taxa Base de Entrega (R$)</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      value={settings.delivery_base_fee}
                      onChange={(e) => setSettings({ ...settings, delivery_base_fee: parseFloat(e.target.value) || 0 })}
                      className="w-24"
                    />
                    <span className="text-sm text-muted-foreground">Valor fixo inicial</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Valor por KM (R$)</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      value={settings.delivery_per_km}
                      onChange={(e) => setSettings({ ...settings, delivery_per_km: parseFloat(e.target.value) || 0 })}
                      className="w-24"
                    />
                    <span className="text-sm text-muted-foreground">Adicional por distância</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2"><Label>Saque mínimo — entregador</Label><Input type="number" min="0" step="0.01" value={settings.minimum_courier_withdrawal} onChange={e=>setSettings({...settings,minimum_courier_withdrawal:Number(e.target.value)})}/></div>
                  <div className="space-y-2"><Label>Saque mínimo — empresa</Label><Input type="number" min="0" step="0.01" value={settings.minimum_company_withdrawal} onChange={e=>setSettings({...settings,minimum_company_withdrawal:Number(e.target.value)})}/></div>
                </div>
                <p className="text-xs text-muted-foreground">Use R$ 0,00 durante os testes. Em produção, o banco bloqueará pedidos abaixo destes limites.</p>

                <Button onClick={handleSave} disabled={isSaving} className="w-full">
                  {isSaving ? 'Salvando...' : 'Salvar Configurações'}
                </Button>
              </CardContent>
            </Card>

            {/* Simulação em Tempo Real */}
            <Card className="bg-muted/30">
              <CardHeader>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-success" />
                  Simulação de Pedido
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3 text-sm">
                  <div className="p-3 rounded-lg bg-card border space-y-2">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Produtos: {formatPrice(simOrderValue)}</span>
                      <span>Distância: {simDistance}km</span>
                    </div>
                    <div className="border-t pt-2 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Taxa de Entrega:</span>
                        <span className="font-medium">{formatPrice(simDeliveryFee)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Taxa Plataforma ({settings.platform_fee_percent}%):</span>
                        <span className="font-medium text-destructive">-{formatPrice(simPlatformFee)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-3 rounded-lg bg-success/10 border border-success/20">
                      <p className="text-[10px] uppercase font-bold text-success">Repasse Empresa</p>
                      <p className="text-lg font-bold text-success">{formatPrice(simCompanyPayout)}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-warning/10 border border-warning/20">
                      <p className="text-[10px] uppercase font-bold text-warning">Repasse Entregador</p>
                      <p className="text-lg font-bold text-warning">{formatPrice(simCourierPayout)}</p>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-primary/10 border border-primary/20 text-center">
                    <p className="text-[10px] uppercase font-bold text-primary">Total Pago pelo Cliente</p>
                    <p className="text-xl font-bold text-primary">{formatPrice(simTotalClient)}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="withdrawals" className="space-y-4 mt-4">
          {/* Header */}
          <div className="flex items-center justify-between">
            <div className="flex gap-2 items-center">
              <Select value={withdrawalFilter} onValueChange={setWithdrawalFilter}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="pending">Aguardando</SelectItem>
                  <SelectItem value="approved">Aprovados</SelectItem>
                  <SelectItem value="processing">Em processo</SelectItem>
                  <SelectItem value="completed">Concluídos</SelectItem>
                  <SelectItem value="rejected">Rejeitados</SelectItem>
                  <SelectItem value="failed">Falharam</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-3">
              {platformBalance !== null && (
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">Saldo histórico do provedor antigo</p>
                  <p className="text-sm font-bold text-success">{formatPrice(platformBalance)}</p>
                </div>
              )}
              <Button variant="outline" size="icon" onClick={loadWithdrawals} disabled={isLoadingWithdrawals}>
                <RefreshCw className={`h-4 w-4 ${isLoadingWithdrawals ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>

          {/* Lista */}
          {isLoadingWithdrawals ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : withdrawals.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border bg-card p-12 text-center">
              <Wallet className="mb-3 h-10 w-10 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">Nenhum saque encontrado.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {withdrawals.map(w => (
                <Card key={w.id}>
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <span className="font-mono text-xs text-muted-foreground">#{w.id.slice(0, 8)}</span>
                          <Badge className={`text-xs border ${STATUS_COLORS[w.status]}`}>
                            {STATUS_LABELS[w.status]}
                          </Badge>
                          {w.user_type && (
                            <Badge variant="outline" className="text-xs">
                              {w.user_type === 'courier' ? '🏍️ Entregador' : w.user_type === 'company' ? '🏪 Empresa' : '⚙️ Admin'}
                            </Badge>
                          )}
                        </div>
                        <p className="text-xl font-bold">{formatPrice(Number(w.amount))}</p>
                        <p className="text-sm font-medium mt-0.5">{w.user?.name}</p>
                        <p className="text-xs text-muted-foreground">
                          PIX {w.pix_key_type?.toUpperCase()}: {w.pix_key}
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          Solicitado: {w.requested_at ? new Date(w.requested_at).toLocaleString('pt-BR') : '—'}
                        </p>
                        {(w.failure_reason || w.rejection_reason) && (
                          <div className="mt-2 rounded bg-destructive/10 px-2 py-1 text-xs text-destructive flex gap-1">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            {w.failure_reason || w.rejection_reason}
                          </div>
                        )}
                      </div>

                      {/* Ações */}
                      {['pending', 'approved'].includes(w.status) && (
                        <div className="flex flex-col gap-2 shrink-0">
                          <Button
                            size="sm"
                            onClick={() => handleApproveAndProcess(w)}
                            disabled={processingId === w.id}
                            className="bg-success hover:bg-success/90 text-white"
                          >
                            {processingId === w.id
                              ? <Loader2 className="h-4 w-4 animate-spin" />
                              : <><CheckCircle2 className="mr-1 h-4 w-4" />
                                {w.status === 'pending' ? 'Aprovar e Pagar' : 'Processar Pagamento'}</>
                            }
                          </Button>

                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button size="sm" variant="outline" className="border-destructive/50 text-destructive hover:bg-destructive/10">
                                <XCircle className="mr-1 h-4 w-4" /> Rejeitar
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Rejeitar saque</AlertDialogTitle>
                                <AlertDialogDescription>
                                  Informe o motivo para rejeitar o saque de {formatPrice(Number(w.amount))} de {w.user?.name}.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <Textarea
                                placeholder="Motivo da rejeição..."
                                value={rejectReason}
                                onChange={e => setRejectReason(e.target.value)}
                                rows={3}
                              />
                              <AlertDialogFooter>
                                <AlertDialogCancel onClick={() => setRejectReason('')}>Cancelar</AlertDialogCancel>
                                <AlertDialogAction
                                  onClick={() => handleReject(w.id)}
                                  className="bg-destructive hover:bg-destructive/90"
                                  disabled={processingId === w.id}
                                >
                                  Confirmar Rejeição
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      )}

                      {w.status === 'completed' && (
                        <CheckCircle2 className="h-6 w-6 text-success shrink-0 mt-1" />
                      )}
                      {(w.status === 'failed' || w.status === 'rejected') && (
                        <XCircle className="h-6 w-6 text-destructive shrink-0 mt-1" />
                      )}
                      {w.status === 'processing' && (
                        <Loader2 className="h-6 w-6 text-primary animate-spin shrink-0 mt-1" />
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
