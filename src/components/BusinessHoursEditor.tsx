import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BUSINESS_DAYS, validWeeklyHours, type WeeklyHours } from '@/lib/businessHours';
import { toast } from 'sonner';

export function WeeklyHoursFields({ value, onChange, disabled }: {
  value: WeeklyHours;
  onChange: (value: WeeklyHours) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="mb-2 text-sm text-muted-foreground">Horário de Brasília. Desmarque os dias em que a loja fica fechada.</legend>
      {BUSINESS_DAYS.map(({ day, label }) => {
        const hours = value[day];
        return (
          <div key={day} className="grid gap-2 rounded border p-2 sm:grid-cols-[1fr_2fr] sm:items-center">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={Boolean(hours)} onChange={event => {
                const next = { ...value };
                if (event.target.checked) next[day] = { open: '08:00', close: '17:00' };
                else delete next[day];
                onChange(next);
              }} />
              {label}
            </label>
            {hours ? (
              <div className="grid grid-cols-2 gap-2">
                <Input type="time" aria-label={`Abertura de ${label}`} value={hours.open.slice(0, 5)}
                  onChange={event => onChange({ ...value, [day]: { ...hours, open: event.target.value } })} />
                <Input type="time" aria-label={`Fechamento de ${label}`} value={hours.close.slice(0, 5)}
                  onChange={event => onChange({ ...value, [day]: { ...hours, close: event.target.value } })} />
              </div>
            ) : <span className="text-sm text-muted-foreground">Fechado</span>}
          </div>
        );
      })}
    </fieldset>
  );
}

export default function BusinessHoursEditor({ week, onSave, isLoading }: {
  week: WeeklyHours;
  onSave: (week: WeeklyHours) => Promise<void>;
  isLoading?: boolean;
}) {
  const [value, setValue] = useState(week);
  useEffect(() => setValue(week), [week]);

  async function save() {
    if (!validWeeklyHours(value)) {
      toast.error('Confira os horários de abertura e fechamento de cada dia.');
      return;
    }
    await onSave(value);
  }

  return (
    <div className="space-y-4">
      <WeeklyHoursFields value={value} onChange={setValue} disabled={isLoading} />
      <Button type="button" onClick={() => void save()} disabled={isLoading} className="w-full">
        {isLoading ? 'Salvando…' : 'Salvar horários'}
      </Button>
    </div>
  );
}
