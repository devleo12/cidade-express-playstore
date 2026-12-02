import { NavigationScroll } from './components/NavigationScroll';
import BusinessAds from './pages/BusinessAds';
import BrandIntro from './components/market/BrandIntro';
import BusinessMediaStudio from './pages/BusinessMediaStudio';
import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CartProvider } from "@/lib/cart-context";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { AppLayout } from "@/components/AppLayout";
import { AdminRoute, CompanyRoute, CourierRoute, ClientRoute, ProtectedRoute, StaffRoute } from "@/components/ProtectedRoute";
import { isSupabaseConfigured } from "@/integrations/supabase/client";
import { AccessProvider, useAccess } from '@/lib/access-context';
import { CookieConsent } from "@/components/CookieConsent";

const BusinessTeam = lazy(() => import('./pages/BusinessTeam'));
const StoreStaffWorkspace = lazy(() => import('./pages/StoreStaffWorkspace'));
const AcceptInvitation = lazy(() => import('./pages/AcceptInvitation'));
const HomePage = lazy(() => import("./pages/HomePage"));
const DirectMessages = lazy(() => import('./pages/DirectMessages'));
const StorePage = lazy(() => import("./pages/StorePage"));
const CartPage = lazy(() => import("./pages/CartPage"));
const OrdersPage = lazy(() => import("./pages/OrdersPage"));
const OrderTracking = lazy(() => import("./pages/OrderTracking"));
const SearchPage = lazy(() => import("./pages/SearchPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const BusinessDashboard = lazy(() => import("./pages/BusinessDashboard"));
const BusinessProducts = lazy(() => import("./pages/BusinessProducts"));
const BusinessOrders = lazy(() => import("./pages/BusinessOrders"));
const BusinessReports = lazy(() => import("./pages/BusinessReports"));
const BusinessSettings = lazy(() => import("./pages/BusinessSettings"));
const BusinessHours = lazy(() => import("./pages/BusinessHours"));
const BusinessShipping = lazy(() => import("./pages/BusinessShipping"));
const OperationalPanel = lazy(() => import("./pages/OperationalPanel"));
const DriverDashboard = lazy(() => import("./pages/DriverDashboard"));
const DriverDeliveries = lazy(() => import("./pages/DriverDeliveries"));
const DriverEarnings = lazy(() => import("./pages/DriverEarnings"));
const DriverRegister = lazy(() => import("./pages/DriverRegister"));
const DriverApproval = lazy(() => import("./pages/DriverApproval"));
const CourierDocuments = lazy(() => import("./pages/CourierDocuments"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AdminUsers = lazy(() => import("./pages/AdminUsers"));
const AdminOrders = lazy(() => import("./pages/AdminOrders"));
const AdminCampaigns = lazy(() => import("./pages/AdminCampaigns"));
const AdminSettings = lazy(() => import("./pages/AdminSettings"));
const AdminCompanies = lazy(() => import("./pages/AdminCompanies"));
const AdminCouriers = lazy(() => import("./pages/AdminCouriers"));
const AdminLogs = lazy(() => import("./pages/AdminLogs"));
const AdminFraud = lazy(() => import("./pages/AdminFraud"));
const AdminFinance = lazy(() => import("./pages/AdminFinance"));
const AdminPayments = lazy(() => import("./pages/AdminPayments"));
const AdminFinanceDashboard = lazy(() => import("./pages/AdminFinanceDashboard"));
const AdminPaymentIntelligence = lazy(() => import("./pages/AdminPaymentIntelligence"));
const AdminOperationalDashboard = lazy(() => import("./pages/AdminOperationalDashboard"));
const AdminSupport = lazy(() => import("./pages/AdminSupport"));
const AdminStoreSupport = lazy(() => import("./pages/AdminStoreSupport"));
const ReturnsCenter = lazy(() => import("./pages/ReturnsCenter"));
const TutorialsPage = lazy(() => import("./pages/TutorialsPage"));
const SupportPage = lazy(() => import("./pages/SupportPage"));
const NewTicketPage = lazy(() => import("./pages/NewTicketPage"));
const TicketDetailsPage = lazy(() => import("./pages/TicketDetailsPage"));
const DeveloperPortal = lazy(() => import("./pages/DeveloperPortal"));
const IntegrationsPage = lazy(() => import("./pages/IntegrationsPage"));
const AuthorizeComzyraPanel = lazy(() => import("./pages/AuthorizeComzyraPanel"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Login = lazy(() => import("./pages/Login"));
const PaymentPage = lazy(() => import("./pages/PaymentPage"));
const Register = lazy(() => import("./pages/Register"));
const ReviewPage = lazy(() => import("./pages/ReviewPage"));
const WithdrawalPage = lazy(() => import("./pages/WithdrawalPage"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const AdminTeam = lazy(() => import("./pages/AdminTeam"));
const StaffDashboard = lazy(() => import("./pages/StaffDashboard"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const AccountDeletion = lazy(() => import("./pages/AccountDeletion"));
const TermsOfUse = lazy(() => import("./pages/TermsOfUse"));
const MerchantTerms = lazy(() => import("./pages/MerchantTerms"));
const LGPD = lazy(() => import("./pages/LGPD"));
const WhatsAppCRM = lazy(() => import("./pages/WhatsAppCRM"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Sem estes defaults, cada foco de janela refazia toda a arvore de
      // queries — em telas de pedido isso significava dezenas de round-trips.
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error: unknown) => {
        // Nao insistir em erro de permissao/autenticacao.
        const status = (error as { status?: number })?.status;
        if (status === 401 || status === 403) return false;
        return failureCount < 2;
      },
    },
  },
});

function PageFallback() {
  return (
    <BrandIntro />
  );
}

function AppRoutes() {
  const { role, isAuthenticated, isLoading } = useAuth();
  const access = useAccess();

  if (isLoading) {
    return (
      <BrandIntro />
    );
  }

  if (!isAuthenticated) {
    return (
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<Login />} />
          <Route path="/authorize-comzyra" element={<Navigate to="/login?return=%2Fauthorize-comzyra" replace />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/convites" element={<AcceptInvitation />} />
          <Route path="/privacidade" element={<PrivacyPolicy />} />
          <Route path="/excluir-conta" element={<AccountDeletion />} />
          <Route path="/termos" element={<TermsOfUse />} />
          <Route path="/termos-lojista" element={<MerchantTerms />} />
          <Route path="/lgpd" element={<LGPD />} />
          <Route path="/tutoriais" element={<TutorialsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    );
  }

  const getHomePage = () => {
    if (role !== 'admin' && access.platformPermissions.length) return <StaffDashboard />;
    if (role === 'client' && access.stores.some(s => !s.owner)) return <StoreStaffWorkspace />;
    switch (role) {
      case 'company': return <BusinessDashboard />;
      case 'courier': return <DriverDashboard />;
      case 'admin': return <AdminDashboard />;
      case 'staff': return <StaffDashboard />;
      default: return <HomePage />;
    }
  };

  return (
    <AppLayout>
      <Suspense fallback={<PageFallback />}>
        <Routes>
        {/* Redirect login/register to home for authenticated users */}
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="/register" element={<Navigate to="/" replace />} />
        <Route path="/authorize-comzyra" element={<CompanyRoute><AuthorizeComzyraPanel /></CompanyRoute>} />
        <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/convites" element={<AcceptInvitation />} />
        <Route path="/privacidade" element={<PrivacyPolicy />} />
        <Route path="/excluir-conta" element={<AccountDeletion />} />
        <Route path="/termos" element={<TermsOfUse />} />
        <Route path="/termos-lojista" element={<MerchantTerms />} />
        <Route path="/lgpd" element={<LGPD />} />
        
        {/* Rota raiz - redireciona baseado no role */}
        <Route path="/" element={getHomePage()} />
        
        {/* Rotas do Cliente */}
        <Route path="/search" element={<ClientRoute><SearchPage /></ClientRoute>} />
        <Route path="/store/:id" element={<ClientRoute><StorePage /></ClientRoute>} />
        <Route path="/cart" element={<ClientRoute><CartPage /></ClientRoute>} />
        <Route path="/orders" element={<ClientRoute><OrdersPage /></ClientRoute>} />
        <Route path="/returns" element={<ClientRoute><ReturnsCenter /></ClientRoute>} />
        <Route path="/payment/:orderId" element={<ClientRoute><PaymentPage /></ClientRoute>} />
        <Route path="/orders/:id" element={<ClientRoute><OrderTracking /></ClientRoute>} />
        <Route path="/review/:id" element={<ClientRoute><ReviewPage /></ClientRoute>} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/messages" element={<ProtectedRoute><DirectMessages /></ProtectedRoute>} />
        <Route path="/wallet" element={<ProtectedRoute allowedRoles={['company', 'courier', 'admin']}><WithdrawalPage /></ProtectedRoute>} />
        <Route path="/driver/documents" element={<ProtectedRoute><CourierDocuments /></ProtectedRoute>} />
        
        <Route path="/tutoriais" element={<TutorialsPage />} />

        {/* Suporte - todos podem acessar */}
        <Route path="/support" element={<SupportPage />} />
        <Route path="/support/new" element={<NewTicketPage />} />
        <Route path="/support/:id" element={<TicketDetailsPage />} />
        <Route path="/support/developer" element={<ProtectedRoute><DeveloperPortal /></ProtectedRoute>} />

        {/* Rotas da Empresa */}
        <Route path="/business/team" element={<ProtectedRoute><BusinessTeam /></ProtectedRoute>} />
        <Route path="/store-team" element={<ProtectedRoute><StoreStaffWorkspace /></ProtectedRoute>} />
        <Route path="/business" element={<CompanyRoute><BusinessDashboard /></CompanyRoute>} />
        <Route path="/business/orders" element={<CompanyRoute><BusinessOrders /></CompanyRoute>} />
        <Route path="/business/returns" element={<CompanyRoute><ReturnsCenter /></CompanyRoute>} />
        <Route path="/business/reports" element={<CompanyRoute><BusinessReports /></CompanyRoute>} />
        <Route path="/business/orders/:id" element={<CompanyRoute><OrderTracking /></CompanyRoute>} />
        <Route path="/business/operational" element={<CompanyRoute><OperationalPanel /></CompanyRoute>} />
        <Route path="/business/products" element={<CompanyRoute><BusinessProducts /></CompanyRoute>} />
        <Route path="/business/ads" element={<CompanyRoute><BusinessAds /></CompanyRoute>} />
        <Route path="/business/studio" element={<CompanyRoute><BusinessMediaStudio /></CompanyRoute>} />
        <Route path="/business/settings" element={<CompanyRoute><BusinessSettings /></CompanyRoute>} />
        <Route path="/business/integrations" element={<CompanyRoute><IntegrationsPage /></CompanyRoute>} />
        <Route path="/business/hours" element={<CompanyRoute><BusinessHours /></CompanyRoute>} />
        <Route path="/business/shipping" element={<CompanyRoute><BusinessShipping /></CompanyRoute>} />

        {/* Rotas do Entregador */}
        <Route path="/driver" element={<CourierRoute><DriverDashboard /></CourierRoute>} />
        <Route path="/driver/deliveries" element={<CourierRoute><DriverDeliveries /></CourierRoute>} />
        <Route path="/driver/earnings" element={<CourierRoute><DriverEarnings /></CourierRoute>} />
        <Route path="/driver/register" element={<CourierRoute><DriverRegister /></CourierRoute>} />

        {/* Rotas do Admin */}
        <Route path="/admin" element={<AdminRoute><AdminDashboard /></AdminRoute>} />
        <Route path="/admin/operational" element={<AdminRoute><AdminOperationalDashboard /></AdminRoute>} />
        <Route path="/admin/users" element={<AdminRoute><AdminUsers /></AdminRoute>} />
        <Route path="/admin/orders" element={<AdminRoute><AdminOrders /></AdminRoute>} />
        <Route path="/admin/orders/:id" element={<AdminRoute><OrderTracking /></AdminRoute>} />
        <Route path="/admin/companies" element={<AdminRoute><AdminCompanies /></AdminRoute>} />
        <Route path="/admin/couriers" element={<AdminRoute><AdminCouriers /></AdminRoute>} />
        <Route path="/admin/drivers" element={<AdminRoute><DriverApproval /></AdminRoute>} />
        <Route path="/admin/campaigns" element={<AdminRoute><AdminCampaigns /></AdminRoute>} />
        <Route path="/admin/settings" element={<AdminRoute><AdminSettings /></AdminRoute>} />
                <Route path="/admin/payments" element={<AdminRoute><AdminPayments /></AdminRoute>} />
        <Route path="/admin/logs" element={<AdminRoute><AdminLogs /></AdminRoute>} />
        <Route path="/admin/fraud" element={<AdminRoute><AdminFraud /></AdminRoute>} />
        <Route path="/admin/finance" element={<AdminRoute><AdminFinanceDashboard /></AdminRoute>} />
        <Route path="/admin/finance/settings" element={<AdminRoute><AdminFinance /></AdminRoute>} />
        <Route path="/admin/finance/gateways" element={<AdminRoute><AdminPaymentIntelligence /></AdminRoute>} />
        <Route path="/admin/support" element={<AdminRoute><AdminSupport /></AdminRoute>} />
        <Route path="/admin/store-support" element={<AdminRoute><AdminStoreSupport /></AdminRoute>} />
        <Route path="/admin/returns" element={<AdminRoute><ReturnsCenter /></AdminRoute>} />
        <Route path="/admin/team" element={<AdminRoute><AdminTeam /></AdminRoute>} />

        {/* Portal operacional: sem acesso às rotas financeiras e configurações do administrador principal. */}
        <Route path="/team" element={<StaffRoute><StaffDashboard /></StaffRoute>} />
        <Route path="/team/companies" element={<StaffRoute permission="registrations.review"><AdminCompanies /></StaffRoute>} />
        <Route path="/team/couriers" element={<StaffRoute permission="registrations.review"><AdminCouriers /></StaffRoute>} />
        <Route path="/team/support" element={<StaffRoute permission="support.manage"><AdminSupport /></StaffRoute>} />
        <Route path="/team/whatsapp" element={<StaffRoute permission="whatsapp.manage"><WhatsAppCRM /></StaffRoute>} />

          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </AppLayout>
  );
}


const App = () => {
  if (!isSupabaseConfigured) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-950 p-6 text-white">
        <div className="max-w-xl rounded-3xl border border-amber-500/30 bg-slate-900 p-8 shadow-2xl">
          <p className="text-sm font-semibold uppercase tracking-widest text-amber-400">Configuração necessária</p>
          <h1 className="mt-3 text-3xl font-bold">Conecte o Cidade Express ao Supabase</h1>
          <p className="mt-4 leading-relaxed text-slate-300">Edite o arquivo <code className="rounded bg-slate-800 px-2 py-1">config.js</code> no <code className="rounded bg-slate-800 px-2 py-1">public_html</code> e informe a URL do projeto e a chave publicável. Essas informações são públicas por definição; mantenha as chaves secretas apenas no Supabase.</p>
          <pre className="mt-5 overflow-auto rounded-2xl bg-slate-950 p-4 text-sm text-emerald-300">{`window.__CIDADE_EXPRESS_CONFIG__ = {\n  SUPABASE_URL: 'https://SEU-PROJETO.supabase.co',\n  SUPABASE_PUBLISHABLE_KEY: 'SUA-CHAVE-PUBLICAVEL'\n};`}</pre>
          <p className="mt-4 text-sm text-slate-400">Depois de salvar, atualize esta página. Não é necessário recompilar o sistema.</p>
        </div>
      </main>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AccessProvider>
        <CartProvider>
            <TooltipProvider>
              <Toaster />
              <Sonner />
              <BrowserRouter>
                <NavigationScroll />
                <AppRoutes />
                <CookieConsent />
              </BrowserRouter>
            </TooltipProvider>
        </CartProvider>
        </AccessProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
};

export default App;
