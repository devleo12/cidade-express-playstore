import { useState, useEffect } from 'react';
import { Percent, Loader2, Save, Zap } from 'lucide-react';
import platformService from '@/services/platformService';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

export default function AdminSettings() {
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const [platformFee, setPlatformFee] = useState('10');
  const [baseFee, setBaseFee] = useState('5');
  const [extraKmFee, setExtraKmFee] = useState('0.5');
  const [includedKm, setIncludedKm] = useState('3');

  useEffect(() => { load(); }, []);

  async function load() {
    setIsLoading(true);
    try {
      const settings = await platformService.getSettings();
      if (settings) {
        setPlatformFee(String(settings.platform_fee_percent ?? 10));
        setBaseFee(String(settings.base_delivery_fee ?? 5));
        setExtraKmFee(String(settings.extra_km_fee ?? 0.5));
        setIncludedKm(String(settings.included_delivery_km ?? 3));
      }
    } catch (e) { console.error(e); }
    finally { setIsLoading(false); }
  }

  async function save() {
    setIsSaving(true);
    try {
      const newFee = parseFloat(baseFee);
      const newCommission = parseFloat(platformFee);
      const newExtraKmFee = parseFloat(extraKmFee);
      const newIncludedKm = parseFloat(includedKm);
      if (!Number.isFinite(newFee) || newFee < 0 || !Number.isFinite(newExtraKmFee) || newExtraKmFee < 0
        || !Number.isFinite(newIncludedKm) || newIncludedKm < 0
        || !Number.isFinite(newCommission) || newCommission < 0 || newCommission > 50) {
        throw new Error('Informe taxas válidas antes de salvar.');
      }
      await platformService.updateSettings({
        base_delivery_fee: newFee,
        extra_km_fee: newExtraKmFee,
        included_delivery_km: newIncludedKm,
        platform_fee_percent: newCommission,
      });
      toast.success('Taxas da plataforma salvas. A nova taxa valerá para novos pedidos.');
    } catch (e: any) { toast.error(e.message); }
    finally { setIsSaving(false); }
  }

  if (isLoading) {
    return (
      <div className="container py-8 flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="container py-4 pb-24 lg:pb-6 max-w-2xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Configurações</h1>
        <p className="text-sm text-muted-foreground">Configurações globais da plataforma.</p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Percent className="h-4 w-4 text-primary" /> Taxas e comissões
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Comissão da plataforma (%)</Label>
              <div className="relative">
                <Input
                  type="number" min={0} max={50} step={0.5}
                  value={platformFee}
                  onChange={e => setPlatformFee(e.target.value)}
                  className="pr-7"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
              </div>
              <p className="text-xs text-muted-foreground">Descontada do valor dos produtos.</p>
            </div>
            <div className="space-y-1.5">
              <Label>Taxa base de entrega (R$)</Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">R$</span>
                <Input
                  type="number" min={0} step={0.50}
                  value={baseFee}
                  onChange={e => setBaseFee(e.target.value)}
                  className="pl-9"
                />
              </div>
              <p className="text-xs text-muted-foreground">Valor global para novos pedidos; não depende da taxa antiga cadastrada na loja.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Adicional por km excedente (R$)</Label>
              <Input type="number" min={0} step={0.1} value={extraKmFee} onChange={e => setExtraKmFee(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Km incluídos na taxa base</Label>
              <Input type="number" min={0} step={0.1} value={includedKm} onChange={e => setIncludedKm(e.target.value)} />
            </div>
          </div>
            <p className="text-xs text-muted-foreground">A taxa usa a distância da rota viária real. Quilômetros acima da franquia são cobrados proporcionalmente; configure o adicional como zero para cobrar somente a taxa base.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Zap className="h-4 w-4 text-primary" /> Notificações internas
          </CardTitle>
          <CardDescription>
            Todas as notificações são entregues diretamente no app via sino (🔔) em tempo real.
            Nenhuma configuração adicional é necessária.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-0 text-xs text-muted-foreground">
            {[
              ['Cliente',    'Pagamento confirmado · pedido aceito · entregador a caminho · entregue · cancelado'],
              ['Empresa',    'Novo pedido recebido · pagamento confirmado'],
              ['Entregador', 'Nova entrega disponível · entrega aceita'],
              ['Admin',      'Novo saque solicitado'],
            ].map(([role, events]) => (
              <div key={role} className="flex gap-3 py-2.5 border-b last:border-0">
                <span className="font-medium text-foreground w-24 shrink-0">{role}</span>
                <span>{events}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Button onClick={save} disabled={isSaving} className="w-full">
        {isSaving
          ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          : <Save className="mr-2 h-4 w-4" />}
        Salvar configurações
      </Button>
    </div>
  );
}
