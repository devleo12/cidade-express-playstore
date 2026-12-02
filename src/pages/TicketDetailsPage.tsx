"use client";

import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Send, Package, Paperclip, X, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supportService } from '@/services/supportService';
import type { SupportTicket } from '@/services/supportService';
import { useAuth } from '@/lib/auth-context';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { toast } from 'sonner';
import { ConversationAttachment } from '@/components/ConversationAttachment';
import { CONVERSATION_ATTACHMENT_ACCEPT, removeConversationAttachment, uploadConversationAttachment } from '@/services/conversationAttachmentService';

export default function TicketDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, role } = useAuth();
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [newMessage, setNewMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [loadError, setLoadError] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (id) loadTicket();
  }, [id]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [ticket?.messages]);

  const loadTicket = async () => {
    // Validar ID antes de fazer a requisição
    if (!id || id === ':id' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      console.error('ID inválido:', id);
      return;
    }

    try {
      const data = await supportService.getTicketById(id);
      if (data) setTicket(data);
      else setLoadError('Chamado não encontrado ou sem acesso.');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Não foi possível carregar o chamado.');
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!newMessage.trim() && !file) || !id) return;

    setIsSending(true);
    let uploadedPath = '';
    try {
      const attachment = file ? await uploadConversationAttachment(file) : undefined;
      uploadedPath = attachment?.attachment_path || '';
      await supportService.reply(id, newMessage, attachment);
      setNewMessage('');
      setFile(null);
      await loadTicket();
    } catch (error: any) {
      if (uploadedPath) await removeConversationAttachment(uploadedPath);
      toast.error(error.message);
    } finally {
      setIsSending(false);
    }
  };

  const handleStatusChange = async (newStatus: SupportTicket['status']) => {
    try {
      await supportService.updateStatus(id!, newStatus);
      toast.success('Status atualizado');
      loadTicket();
    } catch (error: any) {
      toast.error(error.message);
    }
  };

  if (!ticket) return <div className="container py-8 text-sm">{loadError || 'Carregando chamado...'}</div>;

  return (
    <div className="flex flex-col h-[calc(100vh-120px)] md:h-[calc(100vh-80px)]">
      {/* Header */}
      <div className="border-b bg-card p-4">
        <div className="flex items-center gap-3 mb-2">
          <button onClick={() => navigate(role === 'admin' ? '/admin/support' : '/support')} className="flex h-8 w-8 items-center justify-center rounded-full border">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-sm font-bold truncate">{ticket.subject}</h1>
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Ticket #{ticket.id.slice(0, 8)}</p>
          </div>
          <Badge variant="secondary" className="text-[10px] uppercase">
            {ticket.status} · {ticket.recipient_type === 'company' ? 'Loja' : 'Cidade Express'}
          </Badge>
        </div>

        {ticket.order_id && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground bg-secondary/30 p-2 rounded-lg">
            <Package className="h-3 w-3" />
            <span>Pedido #{ticket.order_id.slice(0, 8)}</span>
          </div>
        )}

        {role === 'admin' && (
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="outline" className="text-[10px] h-7" onClick={() => handleStatusChange('in_progress')}>Atender</Button>
                    <Button size="sm" variant="outline" className="text-[10px] h-7 text-success" onClick={() => handleStatusChange('resolved')}>Resolver</Button>
                    <Button size="sm" variant="outline" className="text-[10px] h-7 text-destructive" onClick={() => handleStatusChange('closed')}>Fechar</Button>
                  </div>
                )}
      </div>

      {/* Chat Area */}
      <ScrollArea className="flex-1 p-4">
        <div className="space-y-4">
          <div className="rounded-xl border bg-secondary/30 p-3 text-sm whitespace-pre-wrap">{ticket.message}</div>
          {ticket.messages?.map((msg) => {
            const isMe = msg.sender_id === user?.id;
            return (
              <div key={msg.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-2xl p-3 ${
                  isMe ? 'bg-primary text-primary-foreground rounded-tr-none' : 'bg-secondary text-foreground rounded-tl-none'
                }`}>
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="text-[10px] font-bold opacity-70">{msg.sender_name}</span>
                  </div>
                  <p className="text-sm whitespace-pre-wrap">{msg.text}</p>
                  <ConversationAttachment path={msg.attachment_path} name={msg.attachment_name} type={msg.attachment_type} size={msg.attachment_size} />
                  <p className="text-[9px] mt-1 opacity-50 text-right">
                    {new Date(msg.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              </div>
            );
          })}
          <div ref={scrollRef} />
        </div>
      </ScrollArea>

      {/* Input Area */}
      {ticket.status !== 'closed' && ticket.status !== 'resolved' ? (
        <div className="p-4 border-t bg-card">
          <form onSubmit={handleSend} className="space-y-2">
            {file && <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs"><Paperclip className="h-4 w-4" /><span className="min-w-0 flex-1 truncate">{file.name}</span><button type="button" aria-label="Remover anexo" onClick={() => setFile(null)}><X className="h-4 w-4" /></button></div>}
            <div className="flex gap-2">
              <label className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border hover:bg-muted" title="Anexar arquivo">
                <Paperclip className="h-4 w-4" />
                <input type="file" className="sr-only" accept={CONVERSATION_ATTACHMENT_ACCEPT} disabled={isSending} onChange={(e) => { setFile(e.target.files?.[0] || null); e.currentTarget.value = ''; }} />
              </label>
              <Input placeholder={file ? 'Legenda opcional' : 'Digite sua mensagem...'} value={newMessage} onChange={(e) => setNewMessage(e.target.value)} className="flex-1" />
              <Button type="submit" size="icon" disabled={isSending || (!newMessage.trim() && !file)}>
                {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <div className="p-4 border-t bg-muted/30 text-center text-xs text-muted-foreground">
          Este ticket está finalizado e não aceita novas mensagens.
        </div>
      )}
    </div>
  );
}
