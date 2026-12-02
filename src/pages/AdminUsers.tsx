import React, { useState, useEffect, Fragment } from 'react';
import { motion } from 'framer-motion';
import { 
  Users, Search, Filter, MoreVertical, Shield, ShieldAlert,
  UserCog, Mail, Phone, Calendar, RefreshCw, ChevronRight,
  CheckCircle, XCircle, AlertCircle, Trash2
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { 
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, 
  DropdownMenuTrigger 
} from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';

function formatDate(dateString: string) {
  const date = new Date(dateString);
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

interface UserData {
  id: string;
  email: string;
  name?: string;
  phone?: string;
  cpf?: string;
  user_type: string;
  created_at: string;
  is_blocked?: boolean;
}

export default function AdminUsers() {
  const {user:viewer}=useAuth();
  const isSuperAdmin=viewer?.id==='dbb81176-8213-4353-a98b-d02689ab54a8'&&viewer?.email?.toLowerCase()==='contato@idenweb.com.br';
  const [deletionTarget,setDeletionTarget]=useState<UserData|null>(null);
  const [deletionReason,setDeletionReason]=useState('');
  const [deletionConfirmation,setDeletionConfirmation]=useState('');
  const [deletionPassword,setDeletionPassword]=useState('');
  const [deletionBlocked,setDeletionBlocked]=useState<string[]>([]);
  const [deletionPreflight,setDeletionPreflight]=useState(false);
  const [deletionBusy,setDeletionBusy]=useState(false);
  const beginDeletion=async(target:UserData)=>{
    setDeletionTarget(target);setDeletionReason('');setDeletionConfirmation('');setDeletionPassword('');setDeletionBlocked([]);setDeletionPreflight(false);setDeletionBusy(true);
    try{const {data,error}=await supabase.functions.invoke('ce-superadmin-delete-user',{body:{action:'preflight',userId:target.id}});if(error||!data)throw Error(data?.error||error?.message||'Não foi possível avaliar a conta');setDeletionBlocked(data.blockers||[]);setDeletionPreflight(true);}
    catch(e){toast.error(e instanceof Error?e.message:'Falha na verificação');}finally{setDeletionBusy(false);}
  };
  const deleteAccount=async()=>{if(!deletionTarget||!isSuperAdmin)return;setDeletionBusy(true);try{
    const {data,error}=await supabase.functions.invoke('ce-superadmin-delete-user',{body:{action:'delete',userId:deletionTarget.id,reason:deletionReason,confirmation:deletionConfirmation,password:deletionPassword}});
    if(error||!data?.success)throw Error(data?.error||error?.message||'Exclusão não concluída');
    toast.success('Conta excluída logicamente e acesso revogado. Auditoria preservada.');setDeletionTarget(null);setDeletionPassword('');await loadUsers(true);
  }catch(e){toast.error(e instanceof Error?e.message:'Não foi possível excluir');}finally{setDeletionBusy(false);}};

  const [users, setUsers] = useState<UserData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [userTypeFilter, setUserTypeFilter] = useState<string>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadUsers = async (showRefresh = false) => {
    if (showRefresh) setIsRefreshing(true);
    setIsLoading(true);
    
    try {
      let query = supabase
        .from('users')
        .select('*')
        .order('created_at', { ascending: false });

      if (userTypeFilter !== 'all') {
        query = query.eq('user_type', userTypeFilter);
      }

      const { data, error } = await query.limit(100);

      if (error) throw error;
      setUsers(data || []);
    } catch (error) {
      console.error('Erro ao carregar usuários:', error);
      toast.error('Erro ao carregar usuários');
    } finally {
      setIsLoading(false);
      if (showRefresh) setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, [userTypeFilter]);

  const filteredUsers = users.filter(user => {
    if (!searchQuery) return true;
    const query = searchQuery.toLowerCase();
    return (
      user.email?.toLowerCase().includes(query) ||
      user.name?.toLowerCase().includes(query) ||
      user.phone?.includes(query)
    );
  });

  const getUserTypeBadge = (type: string) => {
    const config: Record<string, { label: string; className: string }> = {
      admin: { label: 'Admin', className: 'bg-purple-500/20 text-purple-500' },
      company: { label: 'Empresa', className: 'bg-blue-500/20 text-blue-500' },
      courier: { label: 'Entregador', className: 'bg-amber-500/20 text-amber-500' },
      client: { label: 'Cliente', className: 'bg-success/20 text-success' },
    };
    const c = config[type] || { label: type, className: 'bg-muted text-muted-foreground' };
    return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.className}`}>{c.label}</span>;
  };

  const handleBlockUser = async (userId: string, block: boolean) => {
    try {
      const { error } = await supabase
        .from('users')
        .update({ is_blocked: block })
        .eq('id', userId);

      if (error) throw error;
      
      toast.success(block ? 'Usuário bloqueado' : 'Usuário desbloqueado');
      loadUsers();
    } catch (error) {
      console.error('Erro ao atualizar usuário:', error);
      toast.error('Erro ao atualizar usuário');
    }
  };

  const handleChangeUserType = async (userId: string, newType: string) => {
    try {
      const { error } = await supabase
        .from('users')
        .update({ user_type: newType })
        .eq('id', userId);

      if (error) throw error;
      
      toast.success('Tipo de usuário atualizado');
      loadUsers();
    } catch (error) {
      console.error('Erro ao atualizar usuário:', error);
      toast.error('Erro ao atualizar usuário');
    }
  };

  if (isLoading && users.length === 0) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background py-4 pb-24 lg:pb-4 space-y-4">
      {isSuperAdmin&&<Dialog open={!!deletionTarget} onOpenChange={open=>{if(!open&&!deletionBusy){setDeletionTarget(null);setDeletionPassword('');}}}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Exclusão de conta — somente super admin</DialogTitle></DialogHeader>
          {deletionTarget&&<div className="space-y-4 text-sm">
            <p><strong>Conta:</strong> {deletionTarget.email} ({deletionTarget.user_type})</p>
            <p className="text-muted-foreground">Essa ação encerra a identidade de acesso. Contas com histórico financeiro, pedidos, saldo, loja ou entregas são bloqueadas para preservar a contabilidade. Funcionários não têm permissão.</p>
            {deletionBusy&&!deletionPreflight?<p>Verificando vínculos da conta...</p>:deletionBlocked.length>0?<div className="rounded-lg border border-amber-500 p-3"><strong>Exclusão indisponível:</strong><ul className="list-disc pl-5">{deletionBlocked.map(x=><li key={x}>{x}</li>)}</ul><p>Para esses casos, utilize o bloqueio de acesso e a análise financeira.</p></div>:deletionPreflight?<>
              <div><Label>Motivo administrativo obrigatório</Label><Textarea value={deletionReason} onChange={e=>setDeletionReason(e.target.value)} placeholder="Descreva a razão documentada para exclusão"/></div>
              <div><Label>Confirmação exata</Label><p className="mb-2 text-xs text-muted-foreground">Digite: <strong>EXCLUIR {deletionTarget.email}</strong></p><Input autoComplete="off" value={deletionConfirmation} onChange={e=>setDeletionConfirmation(e.target.value)}/></div>
              <div><Label>Sua senha de super admin</Label><Input type="password" autoComplete="current-password" value={deletionPassword} onChange={e=>setDeletionPassword(e.target.value)} placeholder="Confirme sua identidade"/></div>
              <Button variant="destructive" className="w-full" disabled={deletionBusy||deletionReason.trim().length<15||deletionConfirmation!=='EXCLUIR '+deletionTarget.email||!deletionPassword} onClick={()=>void deleteAccount()}>{deletionBusy?'Processando...':'Confirmar exclusão restrita'}</Button>
            </>:<p className="text-destructive">Não foi possível verificar os vínculos. A exclusão permanece desabilitada.</p>}
            <Button variant="outline" className="w-full" disabled={deletionBusy} onClick={()=>{setDeletionTarget(null);setDeletionPassword('');}}>Cancelar</Button>
          </div>}
        </DialogContent>
      </Dialog>}
      {/* Header */}
      <div className="container">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Usuários</h1>
            <p className="text-sm text-foreground">Gerencie os usuários da plataforma</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadUsers(true)}
            disabled={isRefreshing}
            className="border-border text-slate-200 hover:bg-secondary hover:text-foreground"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          </Button>
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row gap-3 mt-4">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Buscar por email, nome ou telefone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <div className="flex gap-2">
            {['all', 'client', 'company', 'courier', 'admin'].map((type) => (
              <Button
                key={type}
                variant={userTypeFilter === type ? 'default' : 'outline'}
                size="sm"
                onClick={() => setUserTypeFilter(type)}
                className={userTypeFilter === type ? 'bg-primary hover:bg-primary/90' : 'border-border text-slate-200 hover:bg-secondary'}
              >
                {type === 'all' ? 'Todos' : type.charAt(0).toUpperCase() + type.slice(1)}
              </Button>
            ))}
          </div>
        </div>
  
        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card className="bg-card border-border/50">
            <CardContent className="p-4">
              <p className="text-sm text-foreground">Total</p>
              <p className="text-2xl font-bold text-foreground">{users.length}</p>
            </CardContent>
          </Card>
          <Card className="bg-card border-border/50">
            <CardContent className="p-4">
              <p className="text-sm text-foreground">Clientes</p>
              <p className="text-2xl font-bold text-green-400">{users.filter(u => u.user_type === 'client').length}</p>
            </CardContent>
          </Card>
          <Card className="bg-card border-border/50">
            <CardContent className="p-4">
              <p className="text-sm text-foreground">Empresas</p>
              <p className="text-2xl font-bold text-blue-400">{users.filter(u => u.user_type === 'company').length}</p>
            </CardContent>
          </Card>
          <Card className="bg-card border-border/50">
            <CardContent className="p-4">
              <p className="text-sm text-foreground">Entregadores</p>
              <p className="text-2xl font-bold text-amber-400">{users.filter(u => u.user_type === 'courier').length}</p>
            </CardContent>
          </Card>
        </div>
  
        {/* Users List */}
        <div className="container">
          {filteredUsers.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-card mb-4">
                <Users className="h-10 w-10 text-muted-foreground" />
              </div>
              <h3 className="text-lg font-semibold text-foreground">Nenhum usuário encontrado</h3>
              <p className="text-sm text-muted-foreground mt-1">Tente ajustar os filtros de busca</p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredUsers.map((user, index) => (
                <motion.div
                  key={user.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.02 }}
                >
                  <Card className="overflow-hidden bg-card border-border/50 shadow-lg shadow-black/20">
                    <CardContent className="p-4">
                      <div className="flex items-center gap-4">
                        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary">
                          <Users className="h-6 w-6 text-foreground" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-semibold text-foreground truncate">{user.name || 'Sem nome'}</p>
                            {user.is_blocked && (
                              <XCircle className="h-4 w-4 text-red-500" />
                            )}
                          </div>
                          <p className="text-sm text-foreground truncate">{user.email}</p>
                          <div className="flex items-center gap-3 mt-1">
                            {getUserTypeBadge(user.user_type)}
                            <span className="text-xs text-muted-foreground">
                              Cadastrado em {formatDate(user.created_at)}
                            </span>
                          </div>
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="text-foreground hover:text-foreground hover:bg-secondary">
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-card border-border">
                            {isSuperAdmin && <DropdownMenuItem onClick={() => handleChangeUserType(user.id, 'admin')} className="text-slate-200 focus:bg-secondary focus:text-foreground">
                              <Shield className="mr-2 h-4 w-4" />
                              Tornar Admin
                            </DropdownMenuItem>}
                            {isSuperAdmin && <DropdownMenuItem onClick={() => handleChangeUserType(user.id, 'company')} className="text-slate-200 focus:bg-secondary focus:text-foreground">
                              <UserCog className="mr-2 h-4 w-4" />
                              Tornar Empresa
                            </DropdownMenuItem>}
                            {isSuperAdmin && <DropdownMenuItem onClick={() => handleChangeUserType(user.id, 'courier')} className="text-slate-200 focus:bg-secondary focus:text-foreground">
                              <UserCog className="mr-2 h-4 w-4" />
                              Tornar Entregador
                            </DropdownMenuItem>}
                            {isSuperAdmin && <DropdownMenuItem onClick={() => handleChangeUserType(user.id, 'client')} className="text-slate-200 focus:bg-secondary focus:text-foreground">
                              <UserCog className="mr-2 h-4 w-4" />
                              Tornar Cliente
                            </DropdownMenuItem>}
                            <DropdownMenuItem
                              onClick={() => handleBlockUser(user.id, !user.is_blocked)}
                              className={user.is_blocked ? 'text-green-400 focus:bg-secondary' : 'text-red-400 focus:bg-secondary'}
                            >
                              {user.is_blocked ? (
                                <Fragment>
                                  <CheckCircle className="mr-2 h-4 w-4" />
                                  Desbloquear
                                </Fragment>
                              ) : (
                                <Fragment>
                                  <XCircle className="mr-2 h-4 w-4" />
                                  Bloquear
                                </Fragment>
                              )}
                            </DropdownMenuItem>
                            {isSuperAdmin&&user.id!==viewer?.id&&user.user_type!=='admin'&&user.user_type!=='staff'&&<DropdownMenuItem className="text-red-500 focus:text-red-500" onClick={()=>void beginDeletion(user)}><Trash2 className="mr-2 h-4 w-4"/>Excluir conta (super admin)</DropdownMenuItem>}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </CardContent>
                  </Card>
                </motion.div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }
