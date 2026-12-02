"use client";

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { MessageSquare, User, Clock, Filter, Search, ChevronRight, Code2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { supportService } from '@/services/supportService';
import type { SupportTicket } from '@/services/supportService';
import { toast } from 'sonner';

export default function AdminSupport() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [recipientFilter, setRecipientFilter] = useState('admin');
  const [search, setSearch] = useState('');

  useEffect(() => {
    loadTickets();
  }, []);

  const loadTickets = async () => {
    setIsLoading(true);
    try {
      const data = await supportService.getTickets();
      setTickets(data);
    } catch (error) {
      toast.error('Erro ao carregar tickets');
    } finally {
      setIsLoading(false);
    }
  };

  const filteredTickets = tickets.filter(t => {
    const matchesFilter = filter === 'all' || t.status === filter;
    const matchesRecipient = recipientFilter === 'all' || t.recipient_type === recipientFilter;
    const matchesSearch = t.subject.toLowerCase().includes(search.toLowerCase()) || 
                         t.id.includes(search);
    return matchesFilter && matchesRecipient && matchesSearch;
  });

  return (
    <div className="min-h-screen bg-background py-4 space-y-4">
      <div className="container">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-lg font-bold text-foreground">Gestão de Suporte</h1>
          <div className="flex items-center gap-2">
            <Link to="/support/developer" className="inline-flex h-8 items-center rounded-md border border-primary/40 px-3 text-xs font-medium text-primary hover:bg-primary/10"><Code2 className="mr-2 h-4 w-4" />Desenvolvedores</Link>
            <Badge variant="outline" className="border-border text-slate-200">{tickets.filter(t => t.status === 'open').length} pendentes</Badge>
          </div>
        </div>

        <div className="flex gap-2 mt-4">
          <select value={recipientFilter} onChange={(e) => setRecipientFilter(e.target.value)}
            aria-label="Destino do suporte"
            className="h-10 rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground">
            <option value="admin">Para a administração</option>
            <option value="company">Para as lojas</option>
            <option value="all">Todos</option>
          </select>
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Buscar por assunto ou ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-10 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="h-10 rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Todos</option>
            <option value="open">Abertos</option>
            <option value="in_progress">Em Atendimento</option>
            <option value="resolved">Resolvidos</option>
          </select>
        </div>

        <div className="space-y-2 mt-4">
          {isLoading ? (
            <div className="flex justify-center py-12">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
          ) : (
            filteredTickets.map((ticket, i) => (
              <motion.div
                key={ticket.id}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.03 }}
              >
                <Link
                  to={`/support/${ticket.id}`}
                  className="flex items-center gap-4 rounded-xl border border-border/50 bg-card shadow-lg shadow-black/20 p-4 hover:bg-secondary/50 transition-colors"
                >
                  <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                    ticket.status === 'open' ? 'bg-primary/20 text-primary animate-pulse' : 'bg-secondary text-foreground'
                  }`}>
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="text-sm font-semibold text-foreground truncate">{ticket.subject}</h3>
                      <Badge variant="outline" className="text-[9px] uppercase">{ticket.status}</Badge>
                      <Badge variant="secondary" className="text-[9px]">{ticket.recipient_type === 'company' ? 'Loja' : 'Administração'}</Badge>
                    </div>
                    <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <User className="h-3 w-3" />
                        ID: {ticket.user_id.slice(0, 8)}
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {new Date(ticket.updated_at || ticket.created_at).toLocaleString('pt-BR')}
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </Link>
              </motion.div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
