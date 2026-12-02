"use client";

import { useState, useEffect } from 'react';
import { Shield, AlertTriangle, Ban, Unlock, Clock, User, Activity, TrendingUp, RefreshCcw, Eye, X } from 'lucide-react';
import { toast } from 'sonner';
import fraudService, { FraudEvent, UserRiskStatus } from '@/services/fraudService';
import { supabase } from '@/integrations/supabase/client';

interface FraudLog {
  id: string;
  user_id: string | null;
  event: string;
  description: string | null;
  created_at: string;
}

interface UserInfo {
  id: string;
  name: string;
  email: string;
  is_blocked: boolean;
}

interface RiskyUser {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  fraud_score: number;
  risk_level: string;
  updated_at: string;
}

export default function AdminFraud() {
  const [logs, setLogs] = useState<FraudLog[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<UserInfo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedLog, setSelectedLog] = useState<FraudLog | null>(null);
  
  // Novo sistema de score
  const [scoreStats, setScoreStats] = useState<{
    totalUsers: number;
    lowRisk: number;
    mediumRisk: number;
    highRisk: number;
    criticalRisk: number;
    totalEvents: number;
  } | null>(null);
  const [riskyUsers, setRiskyUsers] = useState<RiskyUser[]>([]);
  const [fraudEvents, setFraudEvents] = useState<FraudEvent[]>([]);
  const [selectedUser, setSelectedUser] = useState<RiskyUser | null>(null);
  const [userRiskStatus, setUserRiskStatus] = useState<UserRiskStatus | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'users' | 'events'>('overview');

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [logsData, usersData, statsData, riskyData, eventsData] = await Promise.all([
        fraudService.getFraudLogs(50),
        fraudService.getBlockedUsers(),
        fraudService.getScoreStats(),
        fraudService.getAllRiskyUsers(),
        fraudService.getFraudEvents(50)
      ]);

      setLogs(logsData);
      setBlockedUsers(usersData);
      setScoreStats(statsData);
      setRiskyUsers(riskyData);
      setFraudEvents(eventsData);
    } catch (error) {
      console.error('Erro ao carregar dados:', error);
      toast.error('Erro ao carregar dados');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUnblockUser = async (userId: string) => {
    try {
      const success = await fraudService.unblockUser(userId);
      
      if (success) {
        toast.success('Usuário desbloqueado com sucesso');
        loadData();
      } else {
        toast.error('Erro ao desbloquear usuário');
      }
    } catch (error) {
      toast.error('Erro ao desbloquear usuário');
    }
  };

  const handleResetScore = async (userId: string) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        toast.error('Sessão expirada');
        return;
      }

      const result = await fraudService.resetFraudScore(userId, user.id);
      
      if (result.success) {
        toast.success('Score resetado com sucesso');
        loadData();
      } else {
        toast.error(result.error || 'Erro ao resetar score');
      }
    } catch (error) {
      toast.error('Erro ao resetar score');
    }
  };

  const handleViewUserDetails = async (user: RiskyUser) => {
    setSelectedUser(user);
    const status = await fraudService.getUserRiskStatus(user.id);
    setUserRiskStatus(status);
  };

  const getEventColor = (event: string) => {
    switch (event) {
      case 'high_value_order':
        return 'bg-warning/10 text-warning';
      case 'multiple_failed_payments':
        return 'bg-red-500/10 text-red-500';
      case 'rate_limit_exceeded':
        return 'bg-primary/10 text-primary';
      case 'suspicious_activity':
        return 'bg-red-500/10 text-red-500';
      case 'account_blocked':
      case 'user_unblocked':
        return 'bg-red-600/10 text-red-600';
      case 'order_created':
        return 'bg-success/10 text-success';
      default:
        return 'bg-gray-500/10 text-gray-500';
    }
  };

  const getEventLabel = (event: string) => {
    switch (event) {
      case 'high_value_order':
        return 'Valor Alto';
      case 'multiple_failed_payments':
        return 'Pagamento Falho';
      case 'rate_limit_exceeded':
        return 'Limite Excedido';
      case 'suspicious_activity':
        return 'Atividade Suspeita';
      case 'account_blocked':
        return 'Conta Bloqueada';
      case 'user_unblocked':
        return 'Conta Desbloqueada';
      case 'order_created':
        return 'Pedido Criado';
      default:
        return event;
    }
  };

  const getRiskLevelColor = (level: string) => {
    switch (level) {
      case 'low':
        return 'bg-success/10 text-success border-success/20';
      case 'medium':
        return 'bg-warning/10 text-warning border-yellow-500/20';
      case 'high':
        return 'bg-primary/10 text-primary border-primary/20';
      case 'critical':
        return 'bg-red-500/10 text-red-500 border-red-500/20';
      default:
        return 'bg-gray-500/10 text-gray-500 border-gray-500/20';
    }
  };

  const getEventTypeLabel = (type: string) => {
    const labels: Record<string, string> = {
      biometric_failure: 'Falha Biometria',
      device_change: 'Mudança Dispositivo',
      multiple_accounts_ip: 'Múltiplas Contas IP',
      duplicate_cpf: 'CPF Duplicado',
      duplicate_biometric: 'Biometria Duplicada',
      impossible_travel: 'Viagem Impossível',
      suspicious_behavior: 'Comportamento Suspeito',
      order_cancellation_spam: 'Cancelamento Spam',
      failed_payment: 'Pagamento Falho',
      login_anomaly: 'Anomalia Login',
      score_reset: 'Score Resetado'
    };
    return labels[type] || type;
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background py-4">
      <div className="container">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="h-6 w-6 text-primary" />
            <h1 className="font-display text-lg font-bold text-foreground">Sistema Antifraude</h1>
          </div>
          <button
            onClick={loadData}
            className="flex items-center gap-2 rounded-lg bg-primary/20 px-3 py-1.5 text-sm text-primary hover:bg-primary/30"
          >
            <RefreshCcw className="h-4 w-4" />
            Atualizar
          </button>
        </div>

        {/* Tabs */}
        <div className="mb-4 flex gap-2">
          <button
            onClick={() => setActiveTab('overview')}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'overview' 
                ? 'bg-primary text-foreground' 
                : 'bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            Visão Geral
          </button>
          <button
            onClick={() => setActiveTab('users')}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'users' 
                ? 'bg-primary text-foreground' 
                : 'bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            Usuários de Risco
          </button>
          <button
            onClick={() => setActiveTab('events')}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'events' 
                ? 'bg-primary text-foreground' 
                : 'bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            Eventos
          </button>
        </div>

        {/* Overview Tab */}
        {activeTab === 'overview' && (
          <>
            {/* Score Stats */}
            {scoreStats && (
              <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-5">
                <div className="rounded-xl border border-border/50 bg-card shadow-lg shadow-black/20 p-4">
                  <div className="flex items-center gap-2">
                    <User className="h-5 w-5 text-blue-500" />
                    <span className="text-2xl font-bold text-foreground">{scoreStats.totalUsers}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">Total Usuários</p>
                </div>
                <div className="rounded-xl border border-success/30 bg-success/10 p-4">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl font-bold text-green-400">{scoreStats.lowRisk}</span>
                  </div>
                  <p className="text-xs text-green-400">Baixo Risco</p>
                </div>
                <div className="rounded-xl border border-yellow-500/30 bg-warning/10 p-4">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl font-bold text-warning">{scoreStats.mediumRisk}</span>
                  </div>
                  <p className="text-xs text-warning">Médio Risco</p>
                </div>
                <div className="rounded-xl border border-primary/30 bg-primary/10 p-4">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl font-bold text-primary/80">{scoreStats.highRisk}</span>
                  </div>
                  <p className="text-xs text-primary/80">Alto Risco</p>
                </div>
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl font-bold text-red-400">{scoreStats.criticalRisk}</span>
                  </div>
                  <p className="text-xs text-red-400">Crítico</p>
                </div>
              </div>
            )}

            {/* Stats Legacy */}
            <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
              <div className="rounded-xl border border-border/50 bg-card shadow-lg shadow-black/20 p-4">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-warning" />
                  <span className="text-2xl font-bold text-foreground">{logs.filter(l => l.event === 'high_value_order').length}</span>
                </div>
                <p className="text-xs text-muted-foreground">Pedidos de Alto Valor</p>
              </div>
              <div className="rounded-xl border border-border/50 bg-card shadow-lg shadow-black/20 p-4">
                <div className="flex items-center gap-2">
                  <Ban className="h-5 w-5 text-red-500" />
                  <span className="text-2xl font-bold text-foreground">{logs.filter(l => l.event === 'multiple_failed_payments').length}</span>
                </div>
                <p className="text-xs text-muted-foreground">Pagamentos Falhos</p>
              </div>
              <div className="rounded-xl border border-border/50 bg-card shadow-lg shadow-black/20 p-4">
                <div className="flex items-center gap-2">
                  <Clock className="h-5 w-5 text-primary" />
                  <span className="text-2xl font-bold text-foreground">{logs.filter(l => l.event === 'rate_limit_exceeded').length}</span>
                </div>
                <p className="text-xs text-muted-foreground">Limite Excedido</p>
              </div>
              <div className="rounded-xl border border-border/50 bg-card shadow-lg shadow-black/20 p-4">
                <div className="flex items-center gap-2">
                  <User className="h-5 w-5 text-red-600" />
                  <span className="text-2xl font-bold text-foreground">{blockedUsers.length}</span>
                </div>
                <p className="text-xs text-muted-foreground">Contas Bloqueadas</p>
              </div>
            </div>

            {/* Usuários Bloqueados */}
            {blockedUsers.length > 0 && (
              <div className="mb-6">
                <h2 className="mb-3 font-display text-sm font-semibold text-foreground">Contas Bloqueadas</h2>
                <div className="space-y-2">
                  {blockedUsers.map((user) => (
                    <div key={user.id} className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-red-100 text-sm font-bold text-red-600 dark:bg-red-900">
                          {user.name?.charAt(0) || 'U'}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-foreground">{user.name}</p>
                          <p className="text-xs text-muted-foreground">{user.email}</p>
                        </div>
                      </div>
                      <button
                        onClick={() => handleUnblockUser(user.id)}
                        className="flex items-center gap-1 rounded-lg bg-success px-3 py-1.5 text-xs font-medium text-foreground hover:bg-green-600"
                      >
                        <Unlock className="h-3 w-3" />
                        Desbloquear
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* Users Tab */}
        {activeTab === 'users' && (
          <div className="space-y-4">
            <h2 className="font-display text-sm font-semibold text-foreground">
              Usuários com Risco ({riskyUsers.length})
            </h2>
            {riskyUsers.length > 0 ? (
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {riskyUsers.map((user) => (
                  <div
                    key={user.id}
                    className={`rounded-xl border bg-card p-4 ${getRiskLevelColor(user.risk_level)}`}
                  >
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-medium text-foreground">
                          {user.first_name} {user.last_name}
                        </p>
                        <p className="text-xs text-muted-foreground">{user.email}</p>
                      </div>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase ${getRiskLevelColor(user.risk_level)}`}>
                        {user.risk_level}
                      </span>
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      <div className="flex items-center gap-1">
                        <TrendingUp className="h-4 w-4 text-muted-foreground" />
                        <span className="text-lg font-bold text-foreground">{user.fraud_score}</span>
                        <span className="text-xs text-muted-foreground">pts</span>
                      </div>
                      <div className="flex gap-1">
                        <button
                          onClick={() => handleViewUserDetails(user)}
                          className="rounded-lg bg-primary/20 p-2 text-primary hover:bg-primary/30"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handleResetScore(user.id)}
                          className="rounded-lg bg-success/20 p-2 text-success hover:bg-success/30"
                        >
                          <RefreshCcw className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border bg-card p-8 text-center">
                <Shield className="mx-auto h-12 w-12 text-muted-foreground/30" />
                <p className="mt-2 text-sm text-muted-foreground">Nenhum usuário de risco encontrado</p>
              </div>
            )}
          </div>
        )}

        {/* Events Tab */}
        {activeTab === 'events' && (
          <div className="space-y-4">
            <h2 className="font-display text-sm font-semibold text-foreground">
              Eventos de Risco ({fraudEvents.length})
            </h2>
            {fraudEvents.length > 0 ? (
              <div className="space-y-2">
                {fraudEvents.map((event) => (
                  <div
                    key={event.id}
                    className="rounded-xl border border-border/50 bg-card p-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <Activity className="h-5 w-5 text-primary" />
                        <span className="rounded-full bg-primary/20 px-2 py-0.5 text-[10px] font-medium text-primary">
                          +{event.score_delta}
                        </span>
                        <span className="text-sm text-foreground">
                          {getEventTypeLabel(event.event_type)}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {formatDate(event.created_at)}
                      </span>
                    </div>
                    {event.description && (
                      <p className="mt-2 text-xs text-muted-foreground">{event.description}</p>
                    )}
                    {event.user_id && (
                      <p className="mt-1 text-xs text-muted-foreground font-mono">
                        ID: {event.user_id.slice(0, 8)}...
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border bg-card p-8 text-center">
                <Activity className="mx-auto h-12 w-12 text-muted-foreground/30" />
                <p className="mt-2 text-sm text-muted-foreground">Nenhum evento registrado</p>
              </div>
            )}
          </div>
        )}

        {/* User Details Modal */}
        {selectedUser && userRiskStatus && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-md rounded-xl border bg-card p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold">Detalhes do Risco</h3>
                <button
                  onClick={() => setSelectedUser(null)}
                  className="rounded-lg p-1 hover:bg-secondary"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Usuário</span>
                  <span className="font-medium">
                    {selectedUser.first_name} {selectedUser.last_name}
                  </span>
                </div>
                
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Score</span>
                  <span className="font-bold text-2xl">{userRiskStatus.fraud_score}</span>
                </div>
                
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Nível</span>
                  <span className={`rounded-full px-3 py-1 text-sm font-medium uppercase ${getRiskLevelColor(userRiskStatus.risk_level)}`}>
                    {userRiskStatus.risk_level}
                  </span>
                </div>

                <div className="border-t pt-4 space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Pode comprar</span>
                    <span className={userRiskStatus.can_purchase ? 'text-success' : 'text-red-500'}>
                      {userRiskStatus.can_purchase ? '✓ Sim' : '✗ Não'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Pode entregar</span>
                    <span className={userRiskStatus.can_deliver ? 'text-success' : 'text-red-500'}>
                      {userRiskStatus.can_deliver ? '✓ Sim' : '✗ Não'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Exige biometria</span>
                    <span className={userRiskStatus.requires_biometric ? 'text-warning' : 'text-muted-foreground'}>
                      {userRiskStatus.requires_biometric ? '✓ Sim' : '✗ Não'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Revalidação completa</span>
                    <span className={userRiskStatus.requires_full_validation ? 'text-red-500' : 'text-muted-foreground'}>
                      {userRiskStatus.requires_full_validation ? '✓ Sim' : '✗ Não'}
                    </span>
                  </div>
                </div>

                <div className="flex gap-2 pt-4">
                  <button
                    onClick={() => handleResetScore(selectedUser.id)}
                    className="flex-1 rounded-lg bg-success py-2 text-sm font-medium text-foreground hover:bg-green-600"
                  >
                    Resetar Score
                  </button>
                  <button
                    onClick={() => setSelectedUser(null)}
                    className="flex-1 rounded-lg bg-secondary py-2 text-sm font-medium hover:bg-secondary/80"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
