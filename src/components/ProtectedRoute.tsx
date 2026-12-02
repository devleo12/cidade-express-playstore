import { useAccess } from '@/lib/access-context';
import { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/auth-context';
import { motion } from 'framer-motion';
import { Shield, Lock, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link } from 'react-router-dom';

type AllowedRole = 'client' | 'company' | 'courier' | 'admin' | 'staff';

interface ProtectedRouteProps {
  children: ReactNode;
  allowedRoles?: AllowedRole[];
  fallbackPath?: string;
}

export function ProtectedRoute({
  children,
  allowedRoles,
  fallbackPath = '/'
}: ProtectedRouteProps) {
  const { user, isLoading, isAuthenticated, role } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(role as AllowedRole)) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          className="flex h-20 w-20 items-center justify-center rounded-full bg-destructive/10 mb-6"
        >
          <Shield className="h-10 w-10 text-destructive" />
        </motion.div>
        <h2 className="text-xl font-bold text-foreground mb-2">Acesso Restrito</h2>
        <p className="text-muted-foreground text-sm mb-6 max-w-md">
          Você não tem permissão para acessar esta página. Esta área é exclusiva para{' '}
          {allowedRoles.map(r => {
            switch(r) {
              case 'admin': return 'administradores';
              case 'staff': return 'equipe Cidade Express';
              case 'company': return 'empresas';
              case 'courier': return 'entregadores';
              default: return 'clientes';
            }
          }).join(', ')}.
        </p>
        <div className="flex gap-3">
          <Link to={fallbackPath}>
            <Button variant="outline">
              Voltar ao início
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

// Specific route guards
export function AdminRoute({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['admin']} fallbackPath="/">
      {children}
    </ProtectedRoute>
  );
}

export function StaffRoute({ children, permission }: { children: ReactNode; permission?: string }) {
  const access=useAccess();
  return <ProtectedRoute>{access.loading?<p className="container py-8">Consultando permissões…</p>:(permission?access.platformPermissions.includes(permission):access.platformPermissions.length>0)?children:<p role="alert" className="container py-8">{access.error||'Esta área não está liberada para sua conta.'}</p>}</ProtectedRoute>;
}

export function CompanyRoute({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['company', 'admin']} fallbackPath="/">
      {children}
    </ProtectedRoute>
  );
}

export function CourierRoute({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['courier', 'admin']} fallbackPath="/">
      {children}
    </ProtectedRoute>
  );
}

export function ClientRoute({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['client', 'admin']} fallbackPath="/">
      {children}
    </ProtectedRoute>
  );
}
