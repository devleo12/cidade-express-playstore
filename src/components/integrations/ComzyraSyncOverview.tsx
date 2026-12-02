import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, CreditCard, DollarSign, Loader2, QrCode, RefreshCw, ShoppingBag, Wallet } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { integrationHubService, type IntegrationProvider } from "@/services/integrationHubService";

type ComzyraOrder = {
  id: string;
  status?: string | null;
  forma_pagamento?: string | null;
  total?: number | string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

type Props = { compact?: boolean };

function money(value: number) {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function startOfDay() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function normalizeMethod(value?: string | null) {
  const method = String(value || "").toLowerCase();
  if (method.includes("pix")) return "pix";
  if (method.includes("cart") || method.includes("credit") || method.includes("debito") || method.includes("débito")) return "card";
  return "other";
}

function numeric(value: unknown) {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? amount : 0;
}

function isCancelled(status?: string | null) {
  return String(status || "").toLowerCase() === "cancelado";
}

function isPaid(status?: string | null) {
  return ["pago", "em_preparo", "pronto", "finalizado"].includes(String(status || "").toLowerCase());
}

function Metric({ icon: Icon, label, value, sub }: { icon: any; label: string; value: string; sub?: string }) {
  return <div className="rounded-xl border bg-background p-3"><div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10"><Icon className="h-4 w-4 text-primary" /></span>{label}</div><p className="text-lg font-semibold">{value}</p>{sub ? <p className="mt-1 text-xs text-muted-foreground">{sub}</p> : null}</div>;
}

export function ComzyraSyncOverview({ compact = false }: Props) {
  const [provider, setProvider] = useState<IntegrationProvider | null>(null);
  const [orders, setOrders] = useState<ComzyraOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>("");

  const load = async (showRefresh = false) => {
    if (showRefresh) setRefreshing(true);
    setError("");
    try {
      const status = await integrationHubService.status();
      const current = status.providers.find(item => item.id === "comzyra") || null;
      setProvider(current);
      if (!current?.connected || !current.entitled) {
        setOrders([]);
        return;
      }
      const from = new Date();
      from.setDate(from.getDate() - 30);
      const qs = new URLSearchParams({ limit: "100", updated_since: from.toISOString() });
      const response = await integrationHubService.operationsApi<{ data?: ComzyraOrder[] }>(`/orders?${qs.toString()}`);
      setOrders(Array.isArray(response?.data) ? response.data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao sincronizar os indicadores do Comzyra.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const summary = useMemo(() => {
    const today = startOfDay();
    const todayOrders = orders.filter(order => order.created_at && new Date(order.created_at) >= today);
    const validToday = todayOrders.filter(order => !isCancelled(order.status));
    const paidToday = validToday.filter(order => isPaid(order.status));
    const sum = (list: ComzyraOrder[]) => list.reduce((total, order) => total + numeric(order.total), 0);
    return {
      ordersToday: validToday.length,
      salesToday: sum(validToday),
      receivedToday: sum(paidToday),
      pixToday: sum(paidToday.filter(order => normalizeMethod(order.forma_pagamento) === "pix")),
      cardToday: sum(paidToday.filter(order => normalizeMethod(order.forma_pagamento) === "card")),
      finishedToday: paidToday.filter(order => String(order.status || "").toLowerCase() === "finalizado").length,
      totalOrdersLoaded: orders.length,
    };
  }, [orders]);

  if (loading) {
    return <Card><CardContent className="flex items-center justify-center py-8 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Sincronizando painel do Comzyra…</CardContent></Card>;
  }

  if (!provider?.connected || !provider.entitled) return null;

  return (
    <Card className="border-primary/20">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2"><ArrowLeftRight className="h-5 w-5 text-primary" />Dashboard unificado Comzyra + Cidade Express</CardTitle>
            <CardDescription>Pedidos, vendas e recebimentos do Comzyra espelhados no Cidade Express para conferência operacional.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge className="gap-1"><Wallet className="h-3.5 w-3.5" />Sincronizado</Badge>
            <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={refreshing}>
              <RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />Atualizar
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div> : null}
        <div className={`grid gap-3 ${compact ? "md:grid-cols-3" : "md:grid-cols-3 xl:grid-cols-6"}`}>
          <Metric icon={ShoppingBag} label="Pedidos do dia" value={String(summary.ordersToday)} sub={`${summary.totalOrdersLoaded} pedidos recentes carregados`} />
          <Metric icon={DollarSign} label="Vendas do dia" value={money(summary.salesToday)} sub="todos os pedidos válidos do dia" />
          <Metric icon={Wallet} label="Recebido" value={money(summary.receivedToday)} sub="somente pedidos pagos/finalizados" />
          <Metric icon={QrCode} label="PIX" value={money(summary.pixToday)} sub="recebido via Pix" />
          <Metric icon={CreditCard} label="Cartão" value={money(summary.cardToday)} sub="recebido em cartão" />
          <Metric icon={ArrowLeftRight} label="Finalizados" value={String(summary.finishedToday)} sub="pedidos concluídos hoje" />
        </div>
        <p className="text-xs text-muted-foreground">Valores do Comzyra calculados com base nas informações sincronizadas da API parceira. Pagamentos somam pedidos em status pago, em preparo, pronto e finalizado.</p>
      </CardContent>
    </Card>
  );
}

export default ComzyraSyncOverview;
