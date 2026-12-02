import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface IbgeState {
  id: number;
  sigla: string;
  nome: string;
}

interface IbgeCity {
  id: number;
  nome: string;
}

interface CityStateSelectProps {
  city: string;
  state: string;
  onCityChange: (city: string) => void;
  onStateChange: (state: string) => void;
  required?: boolean;
  accentClass?: string;
}

export function CityStateSelect({
  city,
  state,
  onCityChange,
  onStateChange,
  required,
  accentClass = 'focus:border-orange-500 focus:ring-orange-500/20',
}: CityStateSelectProps) {
  const [states, setStates] = useState<IbgeState[]>([]);
  const [cities, setCities] = useState<IbgeCity[]>([]);
  const [loadingStates, setLoadingStates] = useState(false);
  const [loadingCities, setLoadingCities] = useState(false);
  const [citySearch, setCitySearch] = useState('');
  const [cityListOpen, setCityListOpen] = useState(false);

  useEffect(() => {
    setLoadingStates(true);
    fetch('https://servicodados.ibge.gov.br/api/v1/localidades/estados?orderBy=nome')
      .then((res) => res.json())
      .then((data) => setStates(Array.isArray(data) ? data : []))
      .catch(() => setStates([]))
      .finally(() => setLoadingStates(false));
  }, []);

  useEffect(() => {
    if (!state) {
      setCities([]);
      return;
    }

    setLoadingCities(true);
    fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${state}/municipios?orderBy=nome`)
      .then((res) => res.json())
      .then((data) => setCities(Array.isArray(data) ? data : []))
      .catch(() => setCities([]))
      .finally(() => setLoadingCities(false));
  }, [state]);

  const stateOptions = useMemo(() => states.map((item) => ({
    value: item.sigla,
    label: `${item.sigla} - ${item.nome}`,
  })), [states]);

  const filteredCities = useMemo(() => {
    const normalizedSearch = citySearch
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('pt-BR')
      .trim();

    if (!normalizedSearch) return cities;

    return cities.filter((item) => item.nome
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('pt-BR')
      .includes(normalizedSearch));
  }, [cities, citySearch]);

  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-2">
        <Label className="text-foreground">Estado {required ? '*' : ''}</Label>
        <Select
          value={state}
          onValueChange={(value) => {
            onStateChange(value);
            onCityChange('');
            setCitySearch('');
            setCityListOpen(false);
          }}
          disabled={loadingStates}
        >
          <SelectTrigger className={accentClass}>
            <SelectValue placeholder={loadingStates ? 'Carregando...' : 'Estado'} />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {stateOptions.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label className="text-foreground">Cidade {required ? '*' : ''}</Label>
        <Popover
          open={cityListOpen}
          onOpenChange={(open) => {
            setCityListOpen(open);
            if (!open) setCitySearch('');
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              role="combobox"
              aria-expanded={cityListOpen}
              aria-label="Selecionar cidade"
              disabled={!state || loadingCities}
              className={cn(
                'flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
                accentClass,
              )}
            >
              <span className={cn('truncate', !city && 'text-muted-foreground')}>
                {city || (!state ? 'Selecione UF' : loadingCities ? 'Carregando...' : 'Cidade')}
              </span>
              <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-[var(--radix-popover-trigger-width)] p-0"
          >
            <div className="flex items-center border-b px-3">
              <Search className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Input
                autoFocus
                value={citySearch}
                onChange={(event) => setCitySearch(event.target.value)}
                placeholder="Buscar cidade..."
                aria-label="Buscar cidade"
                className="h-11 border-0 px-0 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
              />
            </div>
            <div className="max-h-64 overflow-y-auto p-1" role="listbox" aria-label="Cidades">
              {filteredCities.length > 0 ? filteredCities.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={city === item.nome}
                  onClick={() => {
                    onCityChange(item.nome);
                    setCityListOpen(false);
                    setCitySearch('');
                  }}
                  className="relative flex w-full cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground"
                >
                  <Check
                    className={cn(
                      'absolute left-2 h-4 w-4',
                      city === item.nome ? 'opacity-100' : 'opacity-0',
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.nome}</span>
                </button>
              )) : (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  Nenhuma cidade encontrada.
                </p>
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
