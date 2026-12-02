import { ReactNode, useState, useEffect, useRef } from 'react';
import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { useAccess } from '@/lib/access-context';
import { useAuth } from '@/lib/auth-context';
import { useCart } from '@/lib/cart-context';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Home, Search, ShoppingCart, User, Package, Truck, Store,
  Settings, LogOut, DollarSign, ShoppingBag, Wallet, CreditCard, Menu,
  Moon, Sun, LayoutDashboard, Users, ChevronRight, MessageSquare, BookOpen, MessageCircle, BarChart3, Plug, Megaphone,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Separator } from '@/components/ui/separator';
import { NotificationBell } from '@/components/NotificationBell';
import { CourierLocationPublisher } from '@/components/CourierLocationPublisher';
import { Logo } from '@/components/Logo';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { openCookiePreferences } from '@/components/CookieConsent';

interface NavItem { label: string; href: string; icon: React.ElementType; badge?: number }

const clientNav: NavItem[]  = [
  { label: 'Início',   href: '/',        icon: Home },
  { label: 'Buscar',   href: '/search',  icon: Search },
  { label: 'Carrinho', href: '/cart',    icon: ShoppingCart },
  { label: 'Pedidos',  href: '/orders',  icon: Package },
  { label: 'Trocas e devoluções', href: '/returns', icon: Package },
  { label: 'Perfil',   href: '/profile', icon: User },
  { label: 'Mensagens', href: '/messages', icon: MessageCircle },
  { label: 'Tutoriais', href: '/tutoriais', icon: BookOpen },
  { label: 'Suporte',  href: '/support', icon: MessageSquare },
];
const companyNav: NavItem[] = [
  { label: 'Dashboard', href: '/business',           icon: LayoutDashboard },
  { label: 'Pedidos',   href: '/business/orders',    icon: ShoppingBag },
  { label: 'Envios',    href: '/business/shipping',  icon: Truck },
  { label: 'Estoque',   href: '/business/products',  icon: Package },
  { label: 'Relatórios',href: '/business/reports',   icon: BarChart3 },
  { label: 'Carteira',  href: '/wallet',             icon: Wallet },
  { label: 'Config.',   href: '/business/settings',  icon: Settings },
  { label: 'Integrações', href: '/business/integrations', icon: Plug },
  { label: 'Mensagens', href: '/messages', icon: MessageCircle },
  { label: 'Tutoriais', href: '/tutoriais', icon: BookOpen },
  { label: 'Suporte',   href: '/support', icon: MessageSquare },
];
const courierNav: NavItem[] = [
  { label: 'Painel',    href: '/driver',            icon: LayoutDashboard },
  { label: 'Entregas',  href: '/driver/deliveries', icon: Truck },
  { label: 'Ganhos',    href: '/driver/earnings',   icon: DollarSign },
  { label: 'Carteira',  href: '/wallet',            icon: Wallet },
  { label: 'Perfil',    href: '/profile',           icon: User },
  { label: 'Suporte',   href: '/support',           icon: MessageSquare },
];
const adminNav: NavItem[]   = [
  { label: 'Dashboard',    href: '/admin',                  icon: LayoutDashboard },
  { label: 'Meu perfil',   href: '/profile',                icon: User },
  { label: 'Pedidos',      href: '/admin/orders',           icon: Package },
  { label: 'Usuários',     href: '/admin/users',            icon: Users },
  { label: 'Empresas',     href: '/admin/companies',        icon: Store },
  { label: 'Trocas e devoluções', href: '/admin/returns', icon: Package },
  { label: 'Entregadores', href: '/admin/couriers',         icon: Truck },
  { label: 'Financeiro',   href: '/admin/finance',          icon: DollarSign },
  { label: 'Saques',       href: '/admin/finance/settings', icon: Wallet },
  { label: 'Gateways',     href: '/admin/finance/gateways', icon: CreditCard },
  { label: 'Campanhas',    href: '/admin/campaigns',        icon: Megaphone },
  { label: 'Config.',      href: '/admin/settings',         icon: Settings },
  { label: 'Tutoriais', href: '/tutoriais', icon: BookOpen },
  { label: 'Suporte',      href: '/admin/support',          icon: MessageSquare },
  { label: 'Equipe',       href: '/admin/team',             icon: Users },
];
const staffNav: NavItem[] = [
  { label: 'Portal da equipe', href: '/team', icon: LayoutDashboard },
  { label: 'Meu perfil', href: '/profile', icon: User },
];

function getNav(role: string | null) {
  if (role === 'company') return companyNav;
  if (role === 'courier') return courierNav;
  if (role === 'admin')   return adminNav;
  if (role === 'staff')   return staffNav;
  return clientNav;
}

function useDarkMode() {
  const [dark, setDark] = useState(() =>
    typeof window !== 'undefined' && (
      localStorage.getItem('theme') === 'dark' ||
      (!localStorage.getItem('theme') && window.matchMedia('(prefers-color-scheme: dark)').matches)
    )
  );
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('theme', dark ? 'dark' : 'light');
  }, [dark]);
  return [dark, () => setDark(d => !d)] as const;
}

function NavLink({ item, active, onClick }: { item: NavItem; active: boolean; onClick?: () => void }) {
  return (
    <Link
      to={item.href}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={cn(
        'flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-all',
        active
          ? 'bg-primary text-primary-foreground shadow-sm'
          : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
      )}
    >
      <item.icon className="shrink-0" style={{ width: 16, height: 16 }} />
      <span>{item.label}</span>
      {active && <ChevronRight className="ml-auto h-3.5 w-3.5 opacity-60" />}
    </Link>
  );
}

function fmt(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function AppLayout({ children }: { children?: ReactNode }) {
  const location  = useLocation();
  const navigate  = useNavigate();
  const { role, user, logout } = useAuth();
  const { itemCount, subtotal } = useCart();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [location.pathname]);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const [dark, toggleDark] = useDarkMode();
  const [accountProfile, setAccountProfile] = useState<{ name: string | null; avatar_url: string | null } | null>(null);

  useEffect(() => {
    if (!user) { setAccountProfile(null); return; }
    let active = true;
    const refresh = async () => {
      const { data } = await supabase.from('users').select('name, avatar_url').eq('id', user.id).maybeSingle();
      if (active) setAccountProfile(data);
    };
    void refresh();
    window.addEventListener('cidade-express:profile-updated', refresh);
    return () => { active = false; window.removeEventListener('cidade-express:profile-updated', refresh); };
  }, [user?.id]);

  const access = useAccess();
  const nav = [...getNav(role)];
  if (role==='admin' && user?.email?.toLowerCase()==='contato@idenweb.com.br') nav.push({label:'Suporte às lojas',href:'/admin/store-support',icon:Store});
  if(access.principal || access.platformPermissions.includes('whatsapp.manage')) nav.push({label:'WhatsApp CRM',href:'/team/whatsapp',icon:MessageCircle});
  if(access.stores.some(s=>s.owner)) nav.push({label:'Equipe da loja',href:'/business/team',icon:Users});
  if(access.stores.some(s=>!s.owner)) nav.push({label:'Área da loja',href:'/store-team',icon:Store});
  if(access.platformPermissions.length && role!=='staff') nav.push({label:'Vendas e equipe',href:'/team',icon:LayoutDashboard});
  const name = accountProfile?.name || user?.user_metadata?.name || user?.email?.split('@')[0] || 'Usuário';
  const avatarUrl = accountProfile?.avatar_url || user?.user_metadata?.avatar_url;
  const init = name[0]?.toUpperCase() ?? 'U';

  const activeHref = nav
    .filter(item => item.href === location.pathname || (item.href !== '/' && location.pathname.startsWith(item.href + '/')))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const isActive = (href: string) => href === activeHref;

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  useEffect(() => {
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (touch) swipeStart.current = { x: touch.clientX, y: touch.clientY };
    };
    const onEnd = (event: TouchEvent) => {
      const start = swipeStart.current;
      const touch = event.changedTouches[0];
      swipeStart.current = null;
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.25) return;
      if (!open && start.x >= window.innerWidth - 32 && dx < 0) setOpen(true);
      if (open && dx > 0) setOpen(false);
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchend', onEnd);
    };
  }, [open]);

  const noLayout = ['/login', '/register', '/forgot-password', '/reset-password', '/driver/register'].some(p => location.pathname.startsWith(p));
  if (noLayout) return <>{children || <Outlet />}</>;

  return (
    <div className="ce-app-shell min-h-screen min-w-0 w-full max-w-full bg-background">
      <a href="#ce-main-content" className="ce-skip-link">Pular para o conteúdo principal</a>

      {/* ── Desktop sidebar ── */}
      <aside className="hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:w-64 border-r bg-card z-30" aria-label="Navegação principal">

        {/* Logo */}
        <div className="flex h-16 items-center px-5 border-b">
          <Logo />
        </div>

        {/* Role badge */}
        <div className="px-4 pt-4 pb-1">
          <span className="badge-brand capitalize">
            {role === 'admin' ? 'Administrador principal' : role === 'staff' ? 'Equipe Cidade Express' : role === 'company' ? 'Empresa' : role === 'courier' ? 'Entregador' : 'Cliente'}
          </span>
        </div>

        {/* Nav */}
        <nav aria-label="Menu principal" className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          {nav.map(item => (
            <NavLink key={item.href} item={item} active={isActive(item.href)} />
          ))}
        </nav>

        {/* Footer */}
        <div className="border-t p-3 space-y-1">
          <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 pb-1 text-[10px] text-muted-foreground">
            <Link className="hover:underline" to="/privacidade">Privacidade</Link>
            <Link className="hover:underline" to="/lgpd">LGPD</Link>
            <Link className="hover:underline" to="/termos">Termos</Link>
            {role === 'company' && <Link className="hover:underline" to="/termos-lojista">Adesão do lojista</Link>}
            <Link className="hover:underline" to="/excluir-conta">Excluir conta</Link>
            <button className="hover:underline" onClick={openCookiePreferences}>Cookies</button>
          </div>
          <button
            onClick={toggleDark}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          >
            {dark
              ? <Sun style={{ width: 16, height: 16 }} className="shrink-0" />
              : <Moon style={{ width: 16, height: 16 }} className="shrink-0" />}
            {dark ? 'Modo claro' : 'Modo escuro'}
          </button>
          <Separator className="my-1 opacity-50" />
          <div className="flex items-center gap-3 px-3 py-2">
            <Avatar className="h-8 w-8 shrink-0">
              <AvatarImage src={avatarUrl} />
              <AvatarFallback className="bg-primary/10 text-primary text-xs font-bold">{init}</AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold truncate text-foreground">{name}</p>
              <p className="text-[10px] text-muted-foreground truncate">{user?.email}</p>
            </div>
            <button
              onClick={handleLogout}
              className="shrink-0 text-muted-foreground hover:text-destructive transition-colors p-1 rounded-lg hover:bg-destructive/10"
              title="Sair"
            >
              <LogOut style={{ width: 14, height: 14 }} />
            </button>
          </div>
        </div>
      </aside>

      {/* Uma única central de notificações mantém o Realtime e os sons ativos
          em desktop e celular, sem criar assinaturas duplicadas. */}
      <div className="fixed right-14 top-[calc(env(safe-area-inset-top,0px)+0.625rem)] z-50 lg:right-5 lg:top-4">
        <NotificationBell />
      </div>

      {/* ── Main area ── */}
      <div className="ce-app-content min-w-0 w-full max-w-full lg:pl-64">

        {/* Mobile top bar */}
        <header data-app-header className="sticky top-0 z-40 flex min-h-14 items-center justify-between border-b bg-background/95 backdrop-blur-sm px-4 pt-[env(safe-area-inset-top,0px)] lg:hidden">
          <Link to={
            role === 'admin' ? '/admin' :
            role === 'staff' ? '/team' :
            role === 'company' ? '/business' :
            role === 'courier' ? '/driver' : '/'
          }>
            <Logo size="sm" />
          </Link>

          <div className="flex items-center gap-0.5">
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="h-11 w-11" aria-label="Abrir menu de navegação">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="flex h-[100dvh] w-[min(88vw,20rem)] flex-col overflow-hidden p-0 pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] bg-card">
                <SheetHeader className="shrink-0 px-5 pt-5 pb-4 border-b">
                  <SheetTitle>
                    <div className="flex items-center gap-3">
                      <Avatar className="h-10 w-10">
                        <AvatarImage src={avatarUrl} />
                        <AvatarFallback className="bg-primary/10 text-primary font-bold">{init}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 text-left">
                        <p className="text-sm font-semibold truncate">{name}</p>
                        <span className="badge-brand capitalize text-[10px]">
                          {role === 'admin' ? 'Administrador principal' : role === 'staff' ? 'Equipe Cidade Express' : role === 'company' ? 'Empresa' : role === 'courier' ? 'Entregador' : 'Cliente'}
                        </span>
                      </div>
                    </div>
                  </SheetTitle>
                </SheetHeader>

                <nav aria-label="Menu móvel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 pb-5 space-y-0.5 [scrollbar-gutter:stable]">
                  {nav.map(item => (
                    <NavLink key={item.href} item={item} active={isActive(item.href)} onClick={() => setOpen(false)} />
                  ))}
                </nav>

                <div className="shrink-0 border-t p-3 space-y-1 bg-card shadow-[0_-8px_24px_hsl(var(--background)/0.75)]">
                  <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 pb-1 text-xs text-muted-foreground">
                    <Link onClick={() => setOpen(false)} to="/privacidade">Privacidade</Link>
                    <Link onClick={() => setOpen(false)} to="/lgpd">LGPD</Link>
                    <Link onClick={() => setOpen(false)} to="/termos">Termos</Link>
                    {role === 'company' && <Link onClick={() => setOpen(false)} to="/termos-lojista">Adesão</Link>}
                    <Link onClick={() => setOpen(false)} to="/excluir-conta">Excluir conta</Link>
                    <button onClick={() => { setOpen(false); openCookiePreferences(); }}>Cookies</button>
                  </div>
                  <button
                    onClick={toggleDark}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted-foreground hover:bg-secondary transition-colors"
                  >
                    {dark ? <Sun style={{ width: 16, height: 16 }} /> : <Moon style={{ width: 16, height: 16 }} />}
                    {dark ? 'Modo claro' : 'Modo escuro'}
                  </button>
                  <button
                    onClick={handleLogout}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted-foreground hover:text-destructive hover:bg-destructive/5 transition-colors"
                  >
                    <LogOut style={{ width: 16, height: 16 }} /> Sair
                  </button>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </header>

        {/* Bottom nav — mobile */}
        <nav aria-label="Navegação rápida" className="fixed bottom-0 left-0 right-0 z-50 flex border-t bg-background/95 backdrop-blur-sm lg:hidden safe-bottom">
          {nav.slice(0, 5).map(item => {
            const active = isActive(item.href);
            return (
              <Link key={item.href} to={item.href} aria-current={active ? "page" : undefined} className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 min-h-[58px] rounded-t-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                <div className="relative">
                  <item.icon
                    style={{ width: 22, height: 22 }}
                    className={cn('transition-colors', active ? 'text-primary' : 'text-muted-foreground')}
                  />
                  {item.href === '/cart' && itemCount > 0 && (
                    <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground">
                      {itemCount > 9 ? '9+' : itemCount}
                    </span>
                  )}
                </div>
                <span className={cn('max-w-full truncate text-[10px] font-medium transition-colors', active ? 'text-primary' : 'text-muted-foreground')}>
                  {item.label}
                </span>
                {active && (
                  <span className="absolute top-0 h-0.5 w-8 rounded-full bg-primary" />
                )}
              </Link>
            );
          })}
        </nav>

        {/* Cart FAB */}
        {role === 'client' && itemCount > 0 && (
          <Link to="/cart">
            <motion.div
              initial={{ y: 100, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              className="fixed bottom-20 right-4 z-40 lg:hidden"
            >
              <div className="flex items-center gap-2.5 rounded-full gradient-brand px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-primary/30">
                <ShoppingCart className="h-4 w-4" />
                <span>{itemCount} {itemCount === 1 ? 'item' : 'itens'}</span>
                <span className="opacity-60">·</span>
                <span>{fmt(subtotal)}</span>
              </div>
            </motion.div>
          </Link>
        )}

        {/* Page content */}
        <main id="ce-main-content" tabIndex={-1} className="min-h-[calc(100vh-3.5rem)] min-w-0 w-full max-w-full pb-24 lg:pb-0">
          {role === 'courier' && <CourierLocationPublisher />}
          {children || <Outlet />}
        </main>
      </div>
    </div>
  );
}
