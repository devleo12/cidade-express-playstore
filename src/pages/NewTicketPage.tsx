"use client";

import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Send, Package } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { supportService } from '@/services/supportService';
import { orderService } from '@/services';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/integrations/supabase/client';

export default function NewTicketPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const orderIdParam = searchParams.get('orderId');
  const { role, user } = useAuth();

  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [orderId, setOrderId] = useState(orderIdParam || '');
  const [recipientType, setRecipientType] = useState<'admin' | 'company'>(role === 'company' ? 'admin' : orderIdParam ? 'company' : 'admin');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orders, setOrders] = useState<any[]>([]);

  useEffect(() => {
    void loadOrders();
  }, [role, user?.id]);

  const loadOrders = async () => {
    try {
      let companyId: string | undefined;
      if (role === 'company' && user) {
        const { data: company, error } = await supabase.from('companies')
          .select('id').eq('owner_id', user.id).maybeSingle();
        if (error) throw error;
        companyId = company?.id;
        if (!companyId) { setOrders([]); return; }
      }
      const data = await orderService.getAll(companyId ? { companyId } : undefined);
      setOrders(data);
    } catch {
      toast.error('Não foi possível carregar os pedidos para vincular ao chamado.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;
    if (recipientType === 'company' && !orderId) {
      toast.error('Selecione o pedido para que o chamado chegue à loja correta.');
      return;
    }

    setIsSubmitting(true);
    try {
      await supportService.createTicket({
        subject,
        message,
        recipientType: role === 'company' ? 'admin' : recipientType,
        orderId: orderId || undefined
      });
      toast.success('Ticket aberto com sucesso!');
      navigate('/support');
    } catch (error: any) {
      toast.error(error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="container py-4 max-w-lg">
      <div className="mb-6 flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="flex h-8 w-8 items-center justify-center rounded-full border">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <h1 className="font-display text-lg font-bold text-foreground">Novo Ticket</h1>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="recipient">Quem deve atender?</Label>
          {role === 'company' ? (
            <p className="rounded-md border bg-secondary/30 p-3 text-sm">Administração do Cidade Express — suporte para sua loja.</p>
          ) : (
            <select id="recipient" value={recipientType}
              onChange={(e) => { setRecipientType(e.target.value as 'admin' | 'company'); if (e.target.value === 'admin') setOrderId(''); }}
              className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm">
              <option value="admin">Cidade Express — pagamento, plataforma ou devolução</option>
              <option value="company">Loja — produto, pedido ou atendimento</option>
            </select>
          )}
          {recipientType === 'company' && role !== 'company' && (
            <p className="text-xs text-muted-foreground">O chamado será enviado somente à loja do pedido selecionado.</p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="order">Pedido {recipientType === 'company' && role !== 'company' ? '(obrigatório)' : '(opcional)'}</Label>
          <select
            id="order"
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            required={recipientType === 'company' && role !== 'company'}
            className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">{recipientType === 'company' && role !== 'company' ? 'Selecione um pedido' : 'Nenhum pedido específico'}</option>
            {orders.map(o => (
              <option key={o.id} value={o.id}>
                Pedido #{o.id.slice(0, 8)} - {o.company?.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="subject">Assunto</Label>
          <Input
            id="subject"
            placeholder="Ex: Problema com a entrega, Item faltando..."
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            required
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="message">Descrição do Problema</Label>
          <Textarea
            id="message"
            placeholder="Descreva detalhadamente o que aconteceu..."
            className="min-h-[150px]"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            required
          />
        </div>

        <Button type="submit" className="w-full gap-2" disabled={isSubmitting}>
          {isSubmitting ? 'Enviando...' : (
            <>
              <Send className="h-4 w-4" /> Abrir Ticket
            </>
          )}
        </Button>
      </form>
    </div>
  );
}
