import { Check, X } from 'lucide-react';
import { passwordRules } from '@/lib/password-policy';

export function PasswordStrength({ password }: { password: string }) {
  const passed = passwordRules.filter(rule => rule.test(password)).length;
  const color = passed <= 2 ? 'bg-red-500' : passed < passwordRules.length ? 'bg-amber-500' : 'bg-emerald-500';
  const label = passed <= 2 ? 'Fraca' : passed < passwordRules.length ? 'Média' : 'Forte';

  return <div className="space-y-2" aria-live="polite">
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={`h-full transition-all ${color}`} style={{ width: `${(passed / passwordRules.length) * 100}%` }} />
      </div>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
    </div>
    <div className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
      {passwordRules.map(rule => {
        const valid = rule.test(password);
        return <span key={rule.key} className={`flex items-center gap-1 ${valid ? 'text-emerald-600' : 'text-muted-foreground'}`}>
          {valid ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}{rule.label}
        </span>;
      })}
    </div>
  </div>;
}
