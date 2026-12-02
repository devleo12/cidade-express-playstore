"use client";

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
  Search, 
  Filter, 
  Download, 
  AlertTriangle, 
  Info, 
  AlertCircle,
  Clock,
  User,
  Package,
  Truck,
  Shield
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '@/components/ui/select';
import { toast } from 'sonner';
import fraudService from '@/services/fraudService';

interface LogEntry {
  id: string;
  event_type: string;
  event_category: string;
  description: string | null;
  user_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, any>;
  severity: string;
  created_at: string;
}

const severityConfig: Record<string, { color: string; icon: React.ReactNode }> = {
  info: { color: 'bg-info/10 text-info', icon: <Info className="h-3 w-3" /> },
  warning: { color: 'bg-warning/10 text-warning', icon: <AlertTriangle className="h-3 w-3" /> },
  error: { color: 'bg-destructive/10 text-destructive', icon: <AlertCircle className="h-3 w-3" /> },
  critical: { color: 'bg-destructive text-destructive-foreground', icon: <Shield className="h-3 w-3" /> },
};

const categoryConfig: Record<string, { icon: React.ReactNode; label: string }> = {
  auth: { icon: <User className="h-3 w-3" />, label: 'Autenticação' },
  order: { icon: <Package className="h-3 w-3" />, label: 'Pedidos' },
  delivery: { icon: <Truck className="h-3 w-3" />, label: 'Entregas' },
  payment: { icon: <Info className="h-3 w-3" />, label: 'Pagamentos' },
  system: { icon: <Shield className="h-3 w-3" />, label: 'Sistema' },
};

export default function AdminLogs() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filters, setFilters] = useState({
    severity: 'all',
    category: 'all',
    search: '',
  });
  const [stats, setStats] = useState<{
    total: number;
    bySeverity: Record<string, number>;
    byCategory: Record<string, number>;
  } | null>(null);

  useEffect(() => {
    loadLogs();
    loadStats();
  }, []);

  const loadLogs = async () => {
    setIsLoading(true);
    try {
      const data = await fraudService.getSystemLogs({ limit: 100 });
      setLogs(data);
    } catch (error: any) {
      console.error('Erro ao carregar logs:', error);
      toast.error('Erro ao carregar logs');
    } finally {
      setIsLoading(false);
    }
  };

  const loadStats = async () => {
    try {
      const data = await fraudService.getSystemStats();
      setStats(data);
    } catch (error) {
      console.error('Erro ao carregar estatísticas:', error);
    }
  };

  const filteredLogs = logs.filter(log => {
    if (filters.severity !== 'all' && log.severity !== filters.severity) return false;
    if (filters.category !== 'all' && log.event_category !== filters.category) return false;
    if (filters.search && !log.description?.toLowerCase().includes(filters.search.toLowerCase())) return false;
    return true;
  });

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="min-h-screen bg-background py-4 space-y-4">
      <div className="container">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-lg font-bold text-foreground">Logs do Sistema</h1>
          <Button variant="outline" size="sm" className="border-border text-slate-200 hover:bg-secondary hover:text-foreground">
            <Download className="mr-2 h-4 w-4" />
            Exportar
          </Button>
        </div>

        {/* Estatísticas */}
        {stats && (
          <div className="grid grid-cols-4 gap-3">
            <Card className="bg-card border-border/50">
              <CardContent className="pt-4">
                <p className="text-2xl font-bold text-foreground">{stats.total}</p>
                <p className="text-xs text-muted-foreground">Total de logs</p>
              </CardContent>
            </Card>
            <Card className="bg-card border-border/50">
              <CardContent className="pt-4">
                <p className="text-2xl font-bold text-info">{stats.bySeverity.info || 0}</p>
                <p className="text-xs text-muted-foreground">Info</p>
              </CardContent>
            </Card>
            <Card className="bg-card border-border/50">
              <CardContent className="pt-4">
                <p className="text-2xl font-bold text-warning">{stats.bySeverity.warning || 0}</p>
                <p className="text-xs text-muted-foreground">Avisos</p>
              </CardContent>
            </Card>
            <Card className="bg-card border-border/50">
              <CardContent className="pt-4">
                <p className="text-2xl font-bold text-destructive">{stats.bySeverity.error || 0}</p>
                <p className="text-xs text-muted-foreground">Erros</p>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Filtros */}
        <div className="flex gap-2">
          <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Buscar nos logs..."
            value={filters.search}
            onChange={(e) => setFilters(f => ({ ...f, search: e.target.value }))}
            className="pl-10"
          />
        </div>
        <Select
          value={filters.severity}
          onValueChange={(v) => setFilters(f => ({ ...f, severity: v }))}
        >
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Severidade" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas</SelectItem>
            <SelectItem value="info">Info</SelectItem>
            <SelectItem value="warning">Aviso</SelectItem>
            <SelectItem value="error">Erro</SelectItem>
            <SelectItem value="critical">Crítico</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={filters.category}
          onValueChange={(v) => setFilters(f => ({ ...f, category: v }))}
        >
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Categoria" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas</SelectItem>
            <SelectItem value="auth">Autenticação</SelectItem>
            <SelectItem value="order">Pedidos</SelectItem>
            <SelectItem value="delivery">Entregas</SelectItem>
            <SelectItem value="payment">Pagamentos</SelectItem>
            <SelectItem value="system">Sistema</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Lista de Logs */}
      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : (
        <div className="space-y-2">
          {filteredLogs.map((log, index) => (
            <motion.div
              key={log.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.03 }}
              className="rounded-xl border bg-card p-3"
            >
              <div className="flex items-start gap-3">
                <div className={`flex h-8 w-8 items-center justify-center rounded-full ${severityConfig[log.severity]?.color || 'bg-muted'}`}>
                  {severityConfig[log.severity]?.icon || <Info className="h-4 w-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <Badge variant="outline" className="text-[10px]">
                      {categoryConfig[log.event_category]?.icon}
                      <span className="ml-1">{categoryConfig[log.event_category]?.label || log.event_category}</span>
                    </Badge>
                    <span className="text-xs text-muted-foreground font-mono">{log.event_type}</span>
                  </div>
                  <p className="text-sm text-foreground">{log.description || 'Sem descrição'}</p>
                  <div className="mt-2 flex items-center gap-4 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatDate(log.created_at)}
                    </span>
                    {log.user_id && (
                      <span className="flex items-center gap-1">
                        <User className="h-3 w-3" />
                        {log.user_id.slice(0, 8)}...
                      </span>
                    )}
                    {log.entity_id && (
                      <span className="flex items-center gap-1">
                        <Package className="h-3 w-3" />
                        {log.entity_type}: {log.entity_id.slice(0, 8)}...
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          ))}
          {filteredLogs.length === 0 && (
            <div className="text-center py-12 text-muted-foreground">
              <Filter className="mx-auto h-8 w-8 mb-2 opacity-50" />
              <p>Nenhum log encontrado</p>
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
