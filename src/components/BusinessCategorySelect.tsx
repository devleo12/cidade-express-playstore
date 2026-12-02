import { BUSINESS_CATEGORIES, type BusinessCategory } from '@/lib/types';
import { cn } from '@/lib/utils';

const options = [...BUSINESS_CATEGORIES].sort((a, b) => {
  if (a.value === 'outro') return 1;
  if (b.value === 'outro') return -1;
  return a.label.localeCompare(b.label, 'pt-BR');
});

export function BusinessCategorySelect({ id, value, onChange, className }: {
  id: string;
  value: string;
  onChange: (value: BusinessCategory | '') => void;
  className?: string;
}) {
  return <select id={id} value={value} required onChange={event => onChange(event.target.value as BusinessCategory | '')}
    className={cn('h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
    <option value="">Selecione uma categoria</option>
    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
}
