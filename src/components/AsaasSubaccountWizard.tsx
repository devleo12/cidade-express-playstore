import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

export function AsaasSubaccountWizard({ onCreated }: { onCreated: (walletId: string) => void }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', cpfCnpj: '', mobilePhone: '', phone: '', address: '', addressNumber: '', province: '', postalCode: '', companyType: '', incomeValue: '' });
  const [loadingProfile, setLoadingProfile] = useState(false);
  const set = (key: string, value: string) => setForm(prev => ({ ...prev, [key]: value }));
  async function loadProfile() {
    setLoadingProfile(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const [{ data: account }, { data: company }] = await Promise.all([
        supabase.from('users').select('name,email,phone,cpf,cep,address,address_number,address_complement,neighborhood').eq('id', user.id).maybeSingle(),
        supabase.from('companies').select('name,legal_name,email,phone,cnpj,cep,address,city,state').eq('owner_id', user.id).maybeSingle(),
      ]);
      const source: any = company || account || {};
      setForm(prev => ({ ...prev,
        name: source.legal_name || source.name || prev.name,
        email: source.email || user.email || prev.email,
        cpfCnpj: source.cnpj || prev.cpfCnpj,
        phone: company?.phone || prev.phone,
        mobilePhone: (() => {
          const candidate = String(account?.phone || '').replace(/\D/g, '');
          return candidate.length === 11 ? account?.phone || '' : prev.mobilePhone;
        })(),
        address: source.address || prev.address,
        addressNumber: source.address_number || account?.address_number || prev.addressNumber,
        province: account?.neighborhood || prev.province,
        postalCode: source.cep || prev.postalCode,
      }));
    } finally { setLoadingProfile(false); }
  }
  async function create() {
    if (!form.companyType) {
      toast.error('Selecione o tipo da empresa.');
      return;
    }
    const mobileDigits = form.mobilePhone.replace(/\D/g, '');
    if (mobileDigits.length !== 11) {
      toast.error('Informe um celular válido com DDD. O celular é obrigatório para o Asaas.');
      return;
    }
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('create-asaas-subaccount', { body: { ...form, incomeValue: Number(form.incomeValue) } });
      if (error) {
        let message = data?.error || '';
        const response = (error as any)?.context as Response | undefined;
        if (!message && response) {
          try {
            const payload = await response.clone().json();
            message = payload?.error || payload?.message || '';
          } catch {
            // Keep the SDK message as the final fallback.
          }
        }
        throw new Error(message || error.message || 'Não foi possível criar a subconta.');
      }
      if (!data?.success) throw new Error(data?.error || 'Não foi possível criar a subconta.');
      onCreated(data.walletId); setOpen(false); toast.success(`Subconta criada. Wallet ID: ${data.walletId}`);
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  if (!open) return <Button className="w-full sm:w-auto" onClick={() => { setOpen(true); return loadProfile(); }}>Criar carteira da loja agora</Button>;
  return <Card className="border-primary/30"><CardHeader><CardTitle className="text-sm">Criar subconta Asaas</CardTitle><p className="text-xs text-muted-foreground">Os dados da empresa já foram carregados do seu cadastro. Confira o endereço, informe um celular válido com DDD, selecione o tipo da empresa conforme o CNPJ e informe o faturamento mensal estimado.</p></CardHeader><CardContent className="grid gap-3 sm:grid-cols-2">
    {([['name','Nome/Razão social'],['email','E-mail'],['cpfCnpj','CNPJ'],['mobilePhone','Celular *'],['phone','Telefone fixo (opcional)'],['address','Endereço'],['addressNumber','Número'],['province','Bairro'],['postalCode','CEP']] as const).map(([key,label]) => {
      const isEditableField = ['mobilePhone', 'phone', 'address', 'addressNumber', 'province', 'postalCode'].includes(key);
      return <div key={key} className="space-y-1"><Label>{label}</Label><Input value={form[key]} onChange={isEditableField ? (e => set(key, e.target.value)) : undefined} readOnly={!isEditableField} disabled={loadingProfile} inputMode={key === 'mobilePhone' || key === 'phone' ? 'tel' : undefined} placeholder={key === 'mobilePhone' ? '(16) 99999-9999' : undefined} /></div>;
    })}
    <div className="space-y-1">
      <Label>Tipo da empresa *</Label>
      <Select value={form.companyType} onValueChange={value => set('companyType', value)} disabled={loadingProfile || busy}>
        <SelectTrigger><SelectValue placeholder="Selecione o tipo da empresa" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="MEI">MEI — Microempreendedor Individual</SelectItem>
          <SelectItem value="LIMITED">Sociedade Limitada (LTDA)</SelectItem>
          <SelectItem value="INDIVIDUAL">Empresário Individual (EI)</SelectItem>
          <SelectItem value="ASSOCIATION">Associação</SelectItem>
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">Selecione a natureza correspondente ao CNPJ. O sistema envia ao Asaas apenas os valores oficiais aceitos pela API.</p>
    </div>
    <div className="space-y-1"><Label>Faturamento mensal estimado *</Label><Input value={form.incomeValue} onChange={e => set('incomeValue', e.target.value)} inputMode="decimal" placeholder="Ex.: 5000" /></div>
    <div className="flex gap-2 sm:col-span-2"><Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={create} disabled={busy}>{busy ? 'Criando...' : 'Criar e vincular walletId'}</Button></div>
  </CardContent></Card>;
}
