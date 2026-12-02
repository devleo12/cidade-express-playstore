import { StoreDeliveryButton, StoreDeliverySettings } from "@/components/StoreDelivery";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAccess } from "@/lib/access-context";
import {
  workspaceAction,
  workspaceData,
  WorkspaceRow,
  money,
  dispatchOrder,
} from "@/lib/workspace-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
const sections = [
  ["products", "Estoque", "inventory.manage"],
  ["orders", "Pedidos", "orders.manage"],
  ["payments", "Pagamentos", "payments.read"],
  ["settings", "Dados da loja", "settings.manage"],
];
function StockRow({
  row,
  busy,
  save,
}: {
  row: WorkspaceRow;
  busy: boolean;
  save: (r: WorkspaceRow, data: Record<string, unknown>) => void;
}) {
  const [stock, setStock] = useState(String(row.stock ?? 0));
  const [available, setAvailable] = useState(row.is_available === true);
  return (
    <article className="rounded-xl border p-4 space-y-3">
      <h3 className="font-semibold">
        {String(row.name)} · {money(row.price)}
      </h3>
      <label className="block">
        Quantidade em estoque
        <Input
          type="number"
          min={0}
          max={10000000}
          step={1}
          value={stock}
          onChange={(e) => setStock(e.target.value)}
          disabled={busy}
        />
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={available}
          onChange={(e) => setAvailable(e.target.checked)}
          disabled={busy}
        />
        Disponível para compra
      </label>
      <Button
        disabled={
          busy ||
          stock === "" ||
          !Number.isInteger(Number(stock)) ||
          Number(stock) < 0 ||
          Number(stock) > 10000000
        }
        onClick={() =>
          save(row, { stock: Number(stock), is_available: available })
        }
      >
        Salvar estoque
      </Button>
    </article>
  );
}
export default function StoreStaffWorkspace() {
  const access = useAccess();
  const [selected, setSelected] = useState("");
  const company =
    access.stores.find((s) => s.id === selected) ?? access.stores[0];
  const tabs = sections.filter((s) => company?.permissions.includes(s[2]));
  const [section, setSection] = useState("");
  const active = tabs.some((s) => s[0] === section) ? section : tabs[0]?.[0];
  const [rows, setRows] = useState<WorkspaceRow[]>([]);
  const [settings, setSettings] = useState({
    name: "",
    description: "",
    phone: "",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const lastVisiblePage = useRef(page);
  useEffect(() => {
    if (loading || lastVisiblePage.current === page) return;
    lastVisiblePage.current = page;
    document.getElementById('ce-store-workspace')?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [page, loading]);


  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    setRows([]);
    if (!company || !active) return;
    setLoading(true);
    setError("");
    workspaceData("store", active, company.id, page * 50)
      .then((data) => {
        if (!alive) return;
        if (active === "settings") {
          const r = data as WorkspaceRow;
          setSettings({
            name: String(r?.name ?? ""),
            description: String(r?.description ?? ""),
            phone: String(r?.phone ?? ""),
          });
        } else setRows(data as WorkspaceRow[]);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [company?.id, active, page, revision]);
  const save = async (
    action: string,
    target: string | undefined,
    data: Record<string, unknown>,
  ) => {
    if (busy || !company) return;
    setBusy(true);
    try {
      await workspaceAction("store", action, company.id, target, data);
      if (action === "order" && data.status === "waiting_courier" && target) {
        try {
          await dispatchOrder(target);
        } catch {
          toast.error(
            "Pedido pronto, mas a notificação de entregadores falhou. Use “Notificar entregadores” para tentar novamente.",
          );
        }
      }
      toast.success("Atualizado.");
      setRevision((r) => r + 1);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const next: Record<string, string> = {
    paid: "accepted_by_store",
    accepted_by_store: "preparing",
    preparing: "ready",
    ready: "waiting_courier",
  };
  const labels: Record<string, string> = {
    paid: "Pago",
    accepted_by_store: "Aceito",
    preparing: "Em preparo",
    ready: "Pronto",
    waiting_courier: "Aguardando entregador",
    pending_payment: "Aguardando pagamento",
    picked_up: "Saiu para entrega",
    delivered: "Entregue",
    cancelled: "Cancelado",
  };
  return (
    <main id="ce-store-workspace" className="scroll-mt-20 container max-w-5xl py-8 space-y-5">
      <h1 className="text-2xl font-bold">Área da equipe da loja</h1>
      {access.loading ? (
        <p>Consultando acesso…</p>
      ) : !company ? (
        <p role="alert">
          {access.error ||
            "Seu acesso está suspenso ou nenhuma loja foi vinculada à sua conta."}
        </p>
      ) : (
        <>
          <label className="block">
            Loja
            <select
              className="ml-3 rounded-lg border bg-background p-2"
              value={company.id}
              onChange={(e) => {
                setSelected(e.target.value);
                setPage(0);
              }}
            >
              {access.stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <nav
            className="flex flex-wrap gap-2"
            aria-label="Funções autorizadas"
          >
            {tabs.map((t) => (
              <Button
                key={t[0]}
                variant={active === t[0] ? "default" : "outline"}
                onClick={() => {
                  setSection(t[0]);
                  setPage(0);
                }}
              >
                {t[1]}
              </Button>
            ))}
          </nav>
          {!tabs.length && (
            <p>Nenhuma função liberada. Solicite acesso ao proprietário.</p>
          )}
          {loading ? (
            <p role="status">Carregando…</p>
          ) : error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                {rows.map((row) =>
                  active === "products" ? (
                    <StockRow
                      key={row.id + ":" + revision}
                      row={row}
                      busy={busy}
                      save={(r, data) => void save("stock", r.id, data)}
                    />
                  ) : (
                    <article
                      className="rounded-xl border p-4 space-y-2"
                      key={row.id}
                    >
                      <h2 className="font-semibold">
                        Pedido #{row.id?.slice(0, 8)}
                      </h2>
                      <p>
                        {labels[String(row.status)] || String(row.status)} ·{" "}
                        {money(row.total_price)}
                      </p>
                      {active === "payments" ? (
                        <p>
                          Situação do pagamento:{" "}
                          {String(row.payment_status ?? "Não informado")}
                        </p>
                      ) : (
                        <>
                          <p className="text-sm">
                            {String(row.delivery_address ?? "")}
                          </p>
                          {row.fulfillment_type === "service" &&
                            row.status === "preparing" && (
                              <p className="text-sm">
                                A conclusão do serviço é realizada pelo
                                proprietário.
                              </p>
                            )}
                          {row.status === "waiting_courier" && (
                            <Button
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                setBusy(true);
                                void dispatchOrder(row.id!)
                                  .then(() =>
                                    toast.success(
                                      "Solicitação enviada aos entregadores.",
                                    ),
                                  )
                                  .catch(() =>
                                    toast.error(
                                      "Não foi possível notificar. Tente novamente.",
                                    ),
                                  )
                                  .finally(() => setBusy(false));
                              }}
                            >
                              Notificar entregadores
                            </Button>
                          )}
                          {row.store_delivery === true && row.id &&
                            ["preparing", "ready", "picked_up"].includes(String(row.status)) && (
                              <StoreDeliveryButton orderId={row.id} companyId={company.id}
                                action={row.status === "picked_up" ? "confirm" : "start"}
                                codeLength={row.customer_code_is_birth_date === true ? 4 : 6}
                                disabled={busy} onUpdated={() => setRevision(r => r + 1)} />
                            )}
                          {next[String(row.status)] &&
                            !(row.store_delivery === true && ["preparing", "ready"].includes(String(row.status))) &&
                            !(
                              row.fulfillment_type === "service" &&
                              row.status === "preparing"
                            ) && (
                              <Button
                                disabled={busy}
                                onClick={() =>
                                  void save("order", row.id, {
                                    expected_status: row.status,
                                    status: next[String(row.status)],
                                  })
                                }
                              >
                                Marcar como {labels[next[String(row.status)]]}
                              </Button>
                            )}
                        </>
                      )}
                    </article>
                  ),
                )}
              </div>
              {active === "settings" && <StoreDeliverySettings key={company.id} companyId={company.id} />}
              {active === "settings" && (
                <form
                  className="space-y-4 rounded-xl border p-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save("settings", undefined, settings);
                  }}
                >
                  {Object.entries({
                    name: "Nome da loja",
                    description: "Descrição",
                    phone: "Telefone",
                  }).map(([key, label]) => (
                    <label key={key} className="block">
                      {label}
                      <Input
                        value={settings[key as keyof typeof settings]}
                        required={key === "name"}
                        minLength={key === "name" ? 2 : undefined}
                        maxLength={
                          key === "description"
                            ? 2000
                            : key === "name"
                              ? 160
                              : 30
                        }
                        onChange={(e) =>
                          setSettings((s) => ({ ...s, [key]: e.target.value }))
                        }
                      />
                    </label>
                  ))}
                  <Button disabled={busy}>Salvar dados básicos</Button>
                </form>
              )}
              {active === "payments" && (
                <p className="text-sm text-muted-foreground">
                  Consulta de pagamentos. Saques e transferências são
                  gerenciados pelo proprietário.
                </p>
              )}
              {active && active !== "settings" && (
                <div className="flex gap-3 items-center">
                  <Button
                    variant="outline"
                    disabled={!page || loading}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Anterior
                  </Button>
                  <span role="status" aria-live="polite">Página {page + 1}</span>
                  <Button
                    variant="outline"
                    disabled={rows.length < 50 || loading}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Próxima
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}
