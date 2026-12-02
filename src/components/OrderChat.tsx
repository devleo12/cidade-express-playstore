import { useState, useRef, useEffect } from 'react';
import { Send, Loader2, MessageCircle, X, Paperclip } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { Link } from 'react-router-dom';
import { useChat } from '@/hooks/use-chat';
import { ChatMessage } from '@/services/chatService';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { ConversationAttachment } from '@/components/ConversationAttachment';
import { CONVERSATION_ATTACHMENT_ACCEPT, removeConversationAttachment, uploadConversationAttachment } from '@/services/conversationAttachmentService';

interface OrderChatProps {
  orderId: string;
  // Quem pode participar (undefined = todos)
  participants?: Array<'client' | 'company' | 'courier'>;
  // Modo compacto: botão flutuante que abre/fecha
  compact?: boolean;
  className?: string;
}

function formatTime(d: string) {
  return new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function MessageBubble({ msg, isOwn }: { msg: ChatMessage; isOwn: boolean }) {
  if (msg.message_type === 'system') {
    return (
      <div className="flex justify-center my-2">
        <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
          {msg.message}
        </span>
      </div>
    );
  }

  const roleLabel =
    msg.sender_role === 'company'  ? 'Loja'        :
    msg.sender_role === 'courier'  ? 'Entregador'  :
    msg.sender_role === 'client'   ? 'Cliente'     :
    msg.sender_role === 'admin'    ? 'Suporte'     : '';

  return (
    <div className={cn('flex flex-col mb-3', isOwn ? 'items-end' : 'items-start')}>
      {!isOwn && (
        <span className="mb-0.5 text-[10px] font-medium text-muted-foreground px-1">
          {msg.sender?.name || roleLabel}
        </span>
      )}
      <div className={cn(
        'max-w-[80%] rounded-2xl px-3.5 py-2 text-sm leading-snug',
        isOwn
          ? 'rounded-tr-sm bg-primary text-primary-foreground'
          : 'rounded-tl-sm bg-secondary text-foreground'
      )}>
        <p className="whitespace-pre-wrap">{msg.message}</p>
        <ConversationAttachment path={msg.attachment_path} name={msg.attachment_name} type={msg.attachment_type} size={msg.attachment_size} />
      </div>
      <span className="mt-0.5 text-[10px] text-muted-foreground px-1">
        {formatTime(msg.created_at)}
      </span>
    </div>
  );
}

export function OrderChat({ orderId, compact = false, className }: OrderChatProps) {
  const { user, role } = useAuth();
  const { messages, isLoading, isSending, unread, sendMessage } = useChat(orderId);
  const [sharedCompany, setSharedCompany] = useState<string | null>(null);
  useEffect(() => {
    import('@/integrations/supabase/client').then(({supabase})=>supabase.from('orders').select('company_id').eq('id',orderId).maybeSingle()).then(({data})=>setSharedCompany(data?.company_id||null)).catch(()=>setSharedCompany(null));
  }, [orderId]);
  const [text, setText] = useState('');
  const hasSubstitutionProposal = messages.some(msg => msg.sender_role === 'company' && msg.message.startsWith('Proposta de substituição:'));

  const [file, setFile] = useState<File | null>(null);
  const [open, setOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef  = useRef<HTMLInputElement>(null);

  // Scroll para o fim quando chega nova mensagem
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Focar no input ao abrir
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 100);
  }, [open]);

  async function handleSend() {
    const trimmed = text.trim();
    if (!trimmed && !file) return;
    let uploadedPath = '';
    try {
      const attachment = file ? await uploadConversationAttachment(file) : undefined;
      uploadedPath = attachment?.attachment_path || '';
      await sendMessage(trimmed, attachment);
      setText('');
      setFile(null);
    } catch (error) {
      if (uploadedPath) await removeConversationAttachment(uploadedPath);
      toast.error(error instanceof Error ? error.message : 'Erro ao enviar mensagem');
    }
  }

  function handleKey(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  }

  const chatBody = (
    <div className={cn('flex flex-col', compact ? 'h-[420px]' : 'h-full', className)}>
      {/* Header (só no modo inline) */}
      {!compact && (
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <MessageCircle className="h-4 w-4 text-primary" />
          <p className="text-sm font-semibold">Chat do pedido</p>
          <span className="text-xs text-muted-foreground ml-1">
            {messages.length} {messages.length === 1 ? 'mensagem' : 'mensagens'}
          </span>
        </div>
      )}

      {/* Messages */}
      <ScrollArea className="flex-1 px-3 py-2">
        {isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <MessageCircle className="mb-2 h-8 w-8 text-muted-foreground/30" />
            <p className="text-xs text-muted-foreground">Sem mensagens ainda.</p>
            <p className="text-xs text-muted-foreground">Envie uma mensagem para o {' '}
              {user ? 'grupo do pedido' : 'suporte'}.
            </p>
          </div>
        ) : (
          <>
            {messages.map(msg => (
              <MessageBubble
                key={msg.id}
                msg={msg}
                isOwn={msg.sender_id === user?.id}
              />
            ))}
            <div ref={bottomRef} />
          </>
        )}
      </ScrollArea>

      {/* Substituições por falta de complemento ou bebida: proposta e aceite ficam documentados no chat. */}
      {role === 'company' && (
        <div className="border-t px-3 py-2">
          <Button type="button" variant="outline" size="sm" disabled={isSending}
            onClick={() => { setText('Proposta de substituição: o item [ITEM EM FALTA] não está disponível. Podemos substituir por [ITEM ALTERNATIVO], sem custo adicional? Por favor, confirme no chat antes do preparo.'); inputRef.current?.focus(); }}>
            Propor substituição
          </Button>
        </div>
      )}
      {role === 'client' && hasSubstitutionProposal && (
        <div className="flex flex-wrap gap-2 border-t px-3 py-2">
          <Button type="button" variant="outline" size="sm" disabled={isSending}
            onClick={() => setText('Aceito a substituição proposta pela loja acima, sem alteração do valor do pedido.')}>Aceitar proposta</Button>
          <Button type="button" variant="outline" size="sm" disabled={isSending}
            onClick={() => setText('Não aceito a substituição proposta. Gostaria de outra opção ou solução.')}>Recusar proposta</Button>
        </div>
      )}
      {/* Input */}
      <div className="border-t bg-background px-3 py-2.5">
        {file && <div className="mb-2 flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs"><Paperclip className="h-4 w-4" /><span className="min-w-0 flex-1 truncate">{file.name}</span><button aria-label="Remover anexo" onClick={() => setFile(null)}><X className="h-4 w-4" /></button></div>}
        <div className="flex items-center gap-2">
          <label className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border hover:bg-muted" title="Anexar arquivo"><Paperclip className="h-4 w-4" /><input type="file" className="sr-only" accept={CONVERSATION_ATTACHMENT_ACCEPT} disabled={isSending} onChange={(event) => { setFile(event.target.files?.[0] || null); event.currentTarget.value = ''; }} /></label>
          <Input
            ref={inputRef}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={handleKey}
            placeholder={file ? 'Legenda opcional' : 'Escreva uma mensagem...'}
            className="flex-1 h-9 text-sm rounded-full bg-secondary border-0 focus-visible:ring-1"
            disabled={isSending}
            maxLength={500}
          />
          <Button
            size="icon"
            className="h-9 w-9 rounded-full shrink-0"
            onClick={handleSend}
            disabled={isSending || (!text.trim() && !file)}
          >
            {isSending
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <Send className="h-4 w-4" />
            }
          </Button>
        </div>
      </div>
    </div>
  );

  // ── Modo compacto: botão flutuante ────────────────────────────────────────

  if (compact) {
    return (
      <div className="relative">
        {/* Botão flutuante */}
        <Button
          size="icon"
          variant="outline"
          className="relative h-10 w-10 rounded-full shadow-md"
          onClick={() => setOpen(o => !o)}
        >
          <MessageCircle className="h-5 w-5" />
          {unread > 0 && !open && (
            <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Button>

        {/* Popover do chat */}
        {open && (
          <div className="absolute bottom-12 right-0 z-50 w-80 rounded-2xl border bg-background shadow-xl overflow-hidden">
            {/* Header do popover */}
            <div className="flex items-center justify-between border-b px-4 py-2.5 bg-primary/5">
              <div className="flex items-center gap-2">
                <MessageCircle className="h-4 w-4 text-primary" />
                <p className="text-sm font-semibold">Chat do pedido</p>
              </div>
              <button
                onClick={() => setOpen(false)}
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {chatBody}
          </div>
        )}
      </div>
    );
  }

  // ── Modo inline ───────────────────────────────────────────────────────────

  return (
    <div className={cn('rounded-xl border bg-background overflow-hidden', className)}>
      {chatBody}
    </div>
  );
}
