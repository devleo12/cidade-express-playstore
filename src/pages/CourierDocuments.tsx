import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Clock3, FileUp, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';

type DocType = 'cnh' | 'crlv' | 'face';
const items: Array<{ type: DocType; label: string; accept: string; help: string }> = [
  { type: 'cnh', label: 'CNH', accept: 'image/jpeg,image/png,image/webp,application/pdf', help: 'Foto legível da CNH física ou o PDF da CNH digital.' },
  { type: 'crlv', label: 'CRLV do veículo', accept: 'image/jpeg,image/png,image/webp,application/pdf', help: 'Foto legível ou PDF do documento digital do veículo.' },
  { type: 'face', label: 'Foto do rosto', accept: 'image/jpeg,image/png,image/webp', help: 'Tire uma foto atual, de frente, sem óculos escuros ou acessórios.' },
];

export default function CourierDocuments() {
  const [files, setFiles] = useState<Partial<Record<DocType, File>>>({});
  const [courier, setCourier] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  const load = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data, error } = await supabase.from('couriers')
      .select('id,approval_status,documents_submitted_at,review_due_at,rejection_reason,blocked_reason')
      .eq('user_id', user.id).single();
    if (error) toast.error('Não foi possível consultar sua análise.');
    setCourier(data); setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const submit = async () => {
    if (!items.every(({ type }) => files[type])) return toast.error('Anexe os três documentos obrigatórios.');
    setSending(true);
    const uploaded: Array<{ document_type: DocType; storage_path: string; mime_type: string; file_name: string }> = [];
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Sessão expirada. Entre novamente.');
      const batch = crypto.randomUUID();
      for (const { type } of items) {
        const file = files[type]!;
        if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name}: tamanho máximo de 10 MB.`);
        const ext = file.name.split('.').pop()?.toLowerCase() || (type === 'face' ? 'jpg' : 'bin');
        const path = `${user.id}/${batch}/${type}.${ext}`;
        const { error } = await supabase.storage.from('courier-documents').upload(path, file, { upsert: false, contentType: file.type });
        if (error) throw error;
        uploaded.push({ document_type: type, storage_path: path, mime_type: file.type, file_name: file.name });
      }
      const { error } = await supabase.rpc('submit_courier_documents', { p_documents: uploaded });
      if (error) throw error;
      toast.success('Documentos enviados. A análise leva até 3 dias úteis.');
      setFiles({}); await load();
    } catch (error: any) { toast.error(error.message || 'Não foi possível enviar os documentos.'); }
    finally { setSending(false); }
  };

  if (loading) return <div className="container py-16 flex justify-center"><Loader2 className="animate-spin" /></div>;
  const rejected = courier?.approval_status === 'bloqueado';
  const approved = courier?.approval_status === 'aprovado';
  const submitted = !!courier?.documents_submitted_at && !rejected;

  return <div className="container max-w-2xl py-8 space-y-6">
    <div><h1 className="text-2xl font-bold">Validação do entregador</h1><p className="text-muted-foreground mt-1">Seus arquivos ficam privados e são vistos apenas pela equipe de validação.</p></div>
    {approved && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5 flex gap-3"><CheckCircle2 className="text-emerald-500"/><div><b>Cadastro aprovado</b><p className="text-sm text-muted-foreground">Seu acesso às entregas está liberado.</p><Button asChild className="mt-3"><Link to="/driver">Ir para entregas</Link></Button></div></div>}
    {submitted && !approved && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 flex gap-3"><Clock3 className="text-amber-500"/><div><b>Análise em andamento</b><p className="text-sm text-muted-foreground">Prazo estimado: até 3 dias úteis. Você será avisado após a decisão.</p></div></div>}
    {rejected && <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-5 flex gap-3"><AlertCircle className="text-destructive"/><div><b>Correção necessária</b><p className="text-sm mt-1">{courier.rejection_reason || courier.blocked_reason || 'Revise os documentos e envie novamente.'}</p></div></div>}
    {!approved && (!submitted || rejected) && <div className="rounded-xl border bg-card p-5 space-y-5">
      {items.map(item => <div key={item.type} className="space-y-2"><Label htmlFor={item.type}>{item.label} *</Label><p className="text-xs text-muted-foreground">{item.help}</p><input id={item.type} type="file" accept={item.accept} capture={item.type === 'face' ? 'user' : undefined} onChange={e => setFiles(v => ({...v,[item.type]:e.target.files?.[0]}))} className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-primary-foreground"/></div>)}
      <Button onClick={submit} disabled={sending} className="w-full">{sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <FileUp className="mr-2 h-4 w-4"/>}{rejected ? 'Reenviar para análise' : 'Enviar para análise'}</Button>
    </div>}
  </div>;
}
