import { useState } from 'react';
import { MapPin, Pencil, Loader2, Navigation } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { CityStateSelect } from '@/components/CityStateSelect';
import { supabase } from '@/integrations/supabase/client';
import { useGeolocation } from '@/hooks/use-geolocation';
import { CityScope, cityScopeLabel } from '@/lib/geo';
import { toast } from 'sonner';

interface CitySwitcherProps {
  scope: CityScope | null;
  /** Chamado depois de salvar, para o HomePage atualizar a lista sem recarregar. */
  onChange: (scope: CityScope) => void;
  /** Variante visual: 'hero' fica sobre o fundo primário; 'inline' usa cores padrão. */
  variant?: 'hero' | 'inline';
  /** Texto do gatilho quando não há cidade definida. */
  triggerLabel?: string;
}

export function CitySwitcher({
  scope,
  onChange,
  variant = 'hero',
  triggerLabel,
}: CitySwitcherProps) {
  const [open, setOpen] = useState(false);
  const [city, setCity] = useState(scope?.city || '');
  const [state, setState] = useState(scope?.state || '');
  const [saving, setSaving] = useState(false);
  const { getLocation, loading: locating } = useGeolocation();

  // Reabre sempre sincronizado com a cidade atual.
  function handleOpenChange(next: boolean) {
    if (next) {
      setCity(scope?.city || '');
      setState(scope?.state || '');
    }
    setOpen(next);
  }

  async function persist(next: CityScope, locked: boolean, extra: Record<string, unknown> = {}) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      toast.error('Faça login para alterar a cidade');
      return false;
    }
    const { error } = await supabase
      .from('users')
      .update({ city: next.city, state: next.state, city_locked: locked, ...extra })
      .eq('id', user.id);

    if (error) {
      console.error('[CitySwitcher] erro ao salvar cidade:', error);
      toast.error('Não foi possível salvar a cidade');
      return false;
    }

    const { error: profileError } = await supabase.from('profiles').upsert({
      id: user.id,
      email: user.email,
      city: next.city,
      state: next.state,
      updated_at: new Date().toISOString(),
    });
    if (profileError) {
      console.error('[CitySwitcher] erro ao sincronizar perfil:', profileError);
      toast.error('Não foi possível sincronizar a cidade');
      return false;
    }

    const { error: authError } = await supabase.auth.updateUser({
      data: { ...user.user_metadata, city: next.city, state: next.state },
    });
    if (authError) {
      console.error('[CitySwitcher] erro ao sincronizar cadastro:', authError);
      return false;
    }
    return true;
  }

  async function handleSave() {
    if (!city || !state) {
      toast.error('Selecione estado e cidade');
      return;
    }
    setSaving(true);
    const next: CityScope = { city, state };
    const ok = await persist(next, true); // trava: geolocalização não sobrescreve mais
    setSaving(false);
    if (ok) {
      onChange(next);
      toast.success(`Mostrando lojas de ${cityScopeLabel(next)}`);
      setOpen(false);
    }
  }

  async function handleUseLocation() {
    const loc = await getLocation();
    if (!loc.city || !loc.state) {
      toast.error('Não foi possível detectar sua cidade. Selecione manualmente.');
      return;
    }
    const next: CityScope = { city: loc.city, state: loc.state };
    const ok = await persist(next, false, {
      latitude: loc.latitude,
      longitude: loc.longitude,
    });
    if (ok) {
      onChange(next);
      toast.success(`Localização detectada: ${cityScopeLabel(next)}`);
      setOpen(false);
    }
  }

  const heroTrigger = variant === 'hero';

  return (
    <>
      <button
        type="button"
        onClick={() => handleOpenChange(true)}
        className={
          heroTrigger
            ? 'mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary-foreground/15 px-3 py-1 text-xs text-primary-foreground transition-colors hover:bg-primary-foreground/25'
            : 'inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40'
        }
      >
        <MapPin className="h-3.5 w-3.5" />
        <span>
          {scope?.city
            ? `Lojas de ${cityScopeLabel(scope)}`
            : triggerLabel || 'Definir minha cidade'}
        </span>
        <Pencil className="h-3 w-3 opacity-70" />
      </button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Trocar cidade</DialogTitle>
            <DialogDescription>
              Em cidades menores a localização automática pode errar. Escolha sua cidade
              para ver as lojas certas.
            </DialogDescription>
          </DialogHeader>

          <div className="py-2">
            <CityStateSelect
              city={city}
              state={state}
              onCityChange={setCity}
              onStateChange={setState}
              required
            />
          </div>

          <button
            type="button"
            onClick={handleUseLocation}
            disabled={locating}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-60"
          >
            {locating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Navigation className="h-3.5 w-3.5" />}
            {locating ? 'Detectando...' : 'Usar minha localização atual'}
          </button>

          <DialogFooter className="mt-2 gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving || !city || !state}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Salvar cidade
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
