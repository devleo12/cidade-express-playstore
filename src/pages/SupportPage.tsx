"use client";

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Link, useNavigate } from 'react-router-dom';
import { MessageSquare, Plus, ChevronRight, Clock, AlertCircle, Package, Code2, Plug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supportService } from '@/services/supportService';
import type { SupportTicket } from '@/services/supportService';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth-context';

const statusLabels = {
  open: 'Aberto',
  in_progress: 'Em Atendimento',
  resolved: 'Resolvido',
  closed: 'Fechado'
};

const statusColors = {
  open: 'bg-primary/10 text-primary',
  in_progress: 'bg-warning/10 text-warning',
  resolved: 'bg-success/10 text-success',
  closed: 'bg-muted text-muted-foreground'
};

export default function SupportPage() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const { role } = useAuth();

  useEffect(() => {
    loadTickets();
  }, []);

  const loadTickets = async () => {
    setIsLoading(true);
    try {
      const data = role === 'company' ? await supportService.getTickets() : await supportService.getMyTickets();
      setTickets(data);
    } catch (error) {
      toast.error('Erro ao carregar tickets');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="container py-4 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-lg font-bold text-foreground">{role === 'company' ? 'Suporte da loja' : 'Suporte'}</h1>
          <p className="text-xs text-muted-foreground">Como podemos ajudar você hoje?</p>
        </div>
        <Button size="sm" onClick={() => navigate('/support/new')} className="gap-2">
          <Plus className="h-4 w-4" /> Novo Ticket
        </Button>
      </div>

      {role === 'company' && (
        <div className="grid gap-3 md:grid-cols-2"><Link to="/support/developer" className="flex items-center gap-4 rounded-xl border-2 border-primary/30 bg-primary/5 p-4 transition-colors hover:bg-primary/10">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary"><Code2 className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1"><h2 className="font-semibold">Área do Desenvolvedor</h2><p className="text-xs text-muted-foreground">Solicite acesso, gerencie chaves API, webhooks e consulte a documentação.</p></div>
          <ChevronRight className="h-5 w-5 text-muted-foreground" />
        </Link><Link to="/business/integrations" className="flex items-center gap-4 rounded-xl border-2 border-emerald-500/30 bg-emerald-500/5 p-4 transition-colors hover:bg-emerald-500/10"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700"><Plug className="h-5 w-5" /></div><div className="min-w-0 flex-1"><h2 className="font-semibold">Integrações</h2><p className="text-xs text-muted-foreground">Conecte Comzyra e outros aplicativos ao Cidade Express.</p></div><ChevronRight className="h-5 w-5 text-muted-foreground" /></Link></div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : (
        <div className="space-y-3">
          {tickets.length > 0 ? (
            tickets.map((ticket, i) => (
              <motion.div
                key={ticket.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
              >
                <Link
                  to={`/support/${ticket.id}`}
                  className="flex items-center gap-4 rounded-xl border bg-card p-4 hover:bg-secondary/50 transition-colors"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="text-sm font-semibold text-foreground truncate">{ticket.subject}</h3>
                      <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${statusColors[ticket.status]}`}>
                        {statusLabels[ticket.status]}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {ticket.recipient_type === 'company' ? 'Loja' : 'Cidade Express'}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {new Date(ticket.created_at).toLocaleDateString('pt-BR')}
                      </span>
                      {ticket.order_id && (
                        <span className="flex items-center gap-1">
                          <Package className="h-3 w-3" />
                          Pedido #{ticket.order_id.slice(0, 8)}
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </Link>
              </motion.div>
            ))
          ) : (
            <div className="text-center py-12 rounded-xl border border-dashed">
              <AlertCircle className="h-10 w-10 mx-auto mb-3 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">Você não tem tickets abertos</p>
              <Button variant="link" onClick={() => navigate('/support/new')}>Abrir meu primeiro ticket</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
