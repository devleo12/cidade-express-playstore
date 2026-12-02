import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface Driver {
  id: string;
  name: string;
  active: boolean;
}

interface DeliverySettings {
  enabled: boolean;
  drivers: Driver[];
}

export function StoreDeliverySettings({ companyId }: { companyId: string }) {
  const [settings, setSettings] = useState<DeliverySettings>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const nameId = useId();
  const enabledId = useId();

  useEffect(() => {
    let current = true;
    setSettings(undefined);
    setLoadError('');
    void (async () => {
      const { data, error } = await supabase.rpc('ce_store_drivers', { p_company: companyId });
      if (!current) return;
      if (error) setLoadError(error.message);
      else setSettings(data);
    })();
    return () => { current = false; };
  }, [companyId]);

  async function save(changes: { p_enabled?: boolean; p_driver?: string; p_name?: string; p_active?: boolean }) {
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('ce_configure_store_delivery', { p_company: companyId, ...changes });
      if (error) throw error;
      setSettings(data);
      if (changes.p_name) setName('');
    } catch (error) {
      toast.error((error as Error).message || 'Não foi possível atualizar a entrega própria.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Entrega própria</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Cadastre sua equipe e ative a opção para os próximos pedidos. A loja registra a saída e a conclusão no painel.
        </p>
        {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
        {!settings && !loadError && <p role="status" className="text-sm">Carregando entregadores…</p>}
        {settings && (
          <>
            <div className="flex items-center gap-3">
              <Switch id={enabledId} checked={settings.enabled} onCheckedChange={enabled => void save({ p_enabled: enabled })}
                disabled={busy || (!settings.enabled && !settings.drivers.some(driver => driver.active))} />
              <Label htmlFor={enabledId}>Usar entregadores da loja</Label>
            </div>
            <form className="space-y-2" onSubmit={event => {
              event.preventDefault();
              if (!busy && name.trim().length >= 2) void save({ p_name: name });
            }}>
              <Label htmlFor={nameId}>Nome do entregador</Label>
              <div className="flex flex-wrap gap-2">
                <Input id={nameId} className="min-w-32 flex-1" value={name} maxLength={100}
                  onChange={event => setName(event.target.value)} disabled={busy} />
                <Button type="submit" disabled={busy || name.trim().length < 2}>Cadastrar</Button>
              </div>
            </form>
            {settings.drivers.length > 0 && (
              <ul className="divide-y">
                {settings.drivers.map(driver => (
                  <li key={driver.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span>{driver.name}{!driver.active && ' · Inativo'}</span>
                    <Button variant="outline" size="sm" disabled={busy} aria-label={`${driver.active ? 'Desativar' : 'Reativar'} ${driver.name}`}
                      onClick={() => void save({ p_driver: driver.id, p_active: !driver.active })}>
                      {driver.active ? 'Desativar' : 'Reativar'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

type DeliveryAction = 'start' | 'confirm';

export function StoreDeliveryButton({ orderId, companyId, action, onUpdated, disabled, codeLength = 6 }: {
  orderId: string;
  companyId: string;
  action: DeliveryAction;
  onUpdated: () => void;
  disabled?: boolean;
  codeLength?: 4 | 6;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [value, setValue] = useState('');
  const fieldId = useId();
  const start = action === 'start';
  const title = start ? 'Saiu para entrega' : 'Confirmar entrega';

  useEffect(() => {
    if (!open || !start) return;
    let current = true;
    setLoading(true);
    void (async () => {
      const { data, error } = await supabase.rpc('ce_store_drivers', { p_company: companyId });
      if (!current) return;
      setLoading(false);
      if (error) {
        setError(error.message);
        return;
      }
      const active = (data as DeliverySettings).drivers.filter(driver => driver.active);
      setDrivers(active);
      if (active.length === 1) setValue(active[0].id);
      if (!active.length) setError('Cadastre ou reative um entregador nas configurações da loja.');
    })();
    return () => { current = false; };
  }, [companyId, open, start]);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (start) {
        const { error } = await supabase.rpc('ce_start_store_delivery', { p_order_id: orderId, p_driver: value });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.rpc('ce_confirm_store_delivery', { p_order_id: orderId, p_code: value });
        if (error) throw error;
        if (data !== true) {
          setError('Código incorreto. Confira o código informado pelo cliente.');
          return;
        }
      }
      setOpen(false);
      toast.success(start ? 'Pedido saiu para entrega pela equipe da loja.' : 'Entrega confirmada.');
      onUpdated();
    } catch (error) {
      setError((error as Error).message || 'Não foi possível atualizar o pedido.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div onClick={event => event.stopPropagation()} className="flex-1">
      <Button type="button" size="sm" className="w-full" disabled={disabled} onClick={() => {
        setDrivers([]);
        setValue('');
        setError('');
        setLoading(start);
        setOpen(true);
      }}>{title}</Button>
      <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {start ? 'Selecione quem está levando o pedido e confirme quando ele sair da loja.' : 'Digite o código que o cliente informou ao receber o pedido.'}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            if (!busy && !loading && (start ? Boolean(value) : value.length === codeLength)) void submit();
          }}>
            <Label htmlFor={fieldId}>{start ? 'Entregador da loja' : 'Código de entrega'}</Label>
            {start ? (
              <select id={fieldId} className="block w-full rounded-md border bg-background p-2 text-sm"
                disabled={loading || busy || !drivers.length} value={value}
                onChange={event => setValue(event.target.value)}>
                <option value="">{loading ? 'Carregando…' : 'Selecione um entregador'}</option>
                {drivers.map(driver => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
              </select>
            ) : (
              <Input id={fieldId} inputMode="numeric" maxLength={codeLength} autoComplete="off"
                value={value} onChange={event => setValue(event.target.value.replace(/\D/g, ''))} disabled={busy} />
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={busy || loading || (start ? !value : value.length !== codeLength)}>
              {busy ? 'Confirmando…' : start ? 'Registrar saída' : 'Confirmar código'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
