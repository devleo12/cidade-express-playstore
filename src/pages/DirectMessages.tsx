import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Paperclip, Send, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConversationAttachment } from '@/components/ConversationAttachment';
import { CONVERSATION_ATTACHMENT_ACCEPT, removeConversationAttachment, uploadConversationAttachment } from '@/services/conversationAttachmentService';
import { toast } from 'sonner';

type Thread = { id: string; company_id: string; client_id: string; companies?: { name: string } | null };
type Message = { id: string; thread_id: string; sender_id: string; body: string; created_at: string; order_id?: string | null; attachment_path?: string | null; attachment_name?: string | null; attachment_type?: string | null; attachment_size?: number | null };

export default function DirectMessages() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [thread, setThread] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const loadThreads = async () => {
    const { data, error } = await supabase.from('ce_direct_threads').select('id,company_id,client_id,companies:public_companies(name)').order('updated_at', { ascending: false }).limit(80);
    if (error) { toast.error('Não foi possível consultar conversas'); return; }
    setThreads((data || []) as unknown as Thread[]);
  };
  const loadMessages = async (id: string) => {
    const { data, error } = await supabase.from('ce_direct_messages').select('id,thread_id,sender_id,body,created_at,order_id,attachment_path,attachment_name,attachment_type,attachment_size').eq('thread_id', id).order('created_at', { ascending: true }).limit(200);
    if (!error) setMessages((data || []) as Message[]);
  };

  useEffect(() => { if (user?.id) void loadThreads(); }, [user?.id]);
  useEffect(() => { const selected = params.get('thread'); if (selected && /^[0-9a-f-]{36}$/i.test(selected)) setThread(selected); }, [params]);
  useEffect(() => {
    const companyId = params.get('company');
    if (!companyId || !user?.id) return;
    let active = true;
    void (async () => {
      const { data, error } = await supabase.rpc('ce_get_or_create_direct_thread', { p_company_id: companyId });
      if (error) { toast.error('Não foi possível iniciar conversa com esta loja'); return; }
      if (active) { setThread(String(data)); void loadThreads(); }
    })();
    return () => { active = false; };
  }, [params, user?.id]);
  useEffect(() => {
    if (!thread) return;
    void loadMessages(thread);
    const channel = supabase.channel(`ce-direct-${thread}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ce_direct_messages', filter: `thread_id=eq.${thread}` }, () => void loadMessages(thread)).subscribe();
    const poll = window.setInterval(() => void loadMessages(thread), 30000);
    return () => { window.clearInterval(poll); void supabase.removeChannel(channel); };
  }, [thread]);

  const send = async () => {
    const body = text.trim();
    if ((!body && !file) || !thread || !user || busy) return;
    setBusy(true);
    let uploadedPath = '';
    try {
      const attachment = file ? await uploadConversationAttachment(file) : undefined;
      uploadedPath = attachment?.attachment_path || '';
      const { error } = await supabase.from('ce_direct_messages').insert({ thread_id: thread, sender_id: user.id, body: body || `Anexo: ${attachment?.attachment_name}`, ...(attachment || {}) });
      if (error) throw error;
      setText(''); setFile(null); await loadMessages(thread);
    } catch (error) {
      if (uploadedPath) await removeConversationAttachment(uploadedPath);
      toast.error(error instanceof Error ? error.message : 'Mensagem não enviada');
    } finally { setBusy(false); }
  };

  return <div className="container mx-auto max-w-4xl p-4 pb-28">
    <h1 className="mb-4 text-2xl font-semibold">Conversas com lojas</h1>
    <p className="mb-4 text-sm text-muted-foreground">Tire dúvidas e envie imagens ou documentos. As mensagens ficam disponíveis no site e no aplicativo.</p>
    <div className="grid gap-4 md:grid-cols-[240px_1fr]">
      <aside className="space-y-2">{threads.map((item) => <button key={item.id} onClick={() => setThread(item.id)} className={`block w-full rounded-lg border p-3 text-left ${thread === item.id ? 'border-primary' : ''}`}>{item.companies?.name || 'Conversa com loja'}</button>)}{!threads.length && <p className="text-sm text-muted-foreground">Abra uma loja e toque em Conversar.</p>}</aside>
      <section className="rounded-xl border p-3">
        <div className="h-[45vh] space-y-3 overflow-y-auto" aria-live="polite">{messages.map((message) => <div key={message.id} className={`max-w-[90%] rounded-lg p-2 text-sm ${message.sender_id === user?.id ? 'ml-auto bg-primary/10' : 'bg-muted'}`}>{message.order_id && <div className="mb-1 text-[10px] opacity-70">Mensagem vinculada ao pedido #{message.order_id.slice(0, 8)}</div>}<p className="whitespace-pre-wrap">{message.body}</p><ConversationAttachment path={message.attachment_path} name={message.attachment_name} type={message.attachment_type} size={message.attachment_size} /><div className="mt-1 text-xs opacity-60">{new Date(message.created_at).toLocaleString('pt-BR')}</div></div>)}</div>
        {file && <div className="mt-3 flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs"><Paperclip className="h-4 w-4" /><span className="min-w-0 flex-1 truncate">{file.name}</span><button aria-label="Remover anexo" onClick={() => setFile(null)}><X className="h-4 w-4" /></button></div>}
        <div className="mt-3 flex gap-2"><label className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md border ${thread ? 'cursor-pointer hover:bg-muted' : 'opacity-50'}`} title="Anexar arquivo"><Paperclip className="h-4 w-4" /><input type="file" className="sr-only" accept={CONVERSATION_ATTACHMENT_ACCEPT} disabled={!thread || busy} onChange={(event) => { setFile(event.target.files?.[0] || null); event.currentTarget.value = ''; }} /></label><Input aria-label="Sua mensagem" value={text} maxLength={2000} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void send(); }} placeholder={file ? 'Legenda opcional' : 'Escreva sua dúvida...'} disabled={!thread || busy} /><Button size="icon" disabled={!thread || (!text.trim() && !file) || busy} onClick={() => void send()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}</Button></div>
      </section>
    </div>
  </div>;
}
