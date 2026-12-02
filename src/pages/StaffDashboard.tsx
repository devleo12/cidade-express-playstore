import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useAccess } from "@/lib/access-context";
import { supabase } from "@/integrations/supabase/client";
import {
  workspaceAction,
  workspaceData,
  WorkspaceRow,
  money,
} from "@/lib/workspace-api";
import { manageAccess } from "@/lib/workspace-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Paperclip, X } from "lucide-react";
import { ConversationAttachment } from "@/components/ConversationAttachment";
import { supportService } from "@/services/supportService";
import { CONVERSATION_ATTACHMENT_ACCEPT, removeConversationAttachment, uploadConversationAttachment } from "@/services/conversationAttachmentService";
const definitions = [
  ["customers", "Clientes e lojas", "customers.read"],
  ["support", "Suporte", "support.manage"],
  ["plans", "Planos", "plans.manage"],
  ["contracts", "Condições comerciais", "plans.manage"],
  ["prospects", "Venda externa", "registrations.create"],
  ["review", "Análise de cadastros", "registrations.review"],
  ["operations", "Operações", "operations.view"],
  ["whatsapp", "WhatsApp e CRM", "whatsapp.manage"],
];
const initialRegistration = {
  business_name: "",
  owner_name: "",
  email: "",
  cnpj: "",
  phone: "",
  address: "",
  city: "",
  state: "",
  category: "",
  plan_id: "",
  negotiated_price: "",
  promotion_price: "",
  promotion_until: "",
};
const fieldClass = "w-full rounded-md border bg-background px-3 py-2";
function SupportTicket({
  row,
  busy,
  save,
}: {
  row: WorkspaceRow;
  busy: boolean;
  save: (id: string, data: Record<string, unknown>) => Promise<boolean>;
}) {
  const [status, setStatus] = useState(String(row.status));
  const [reply, setReply] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [messages, setMessages] = useState<WorkspaceRow[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const history = async () => {
    setExpanded(true);
    const r = await supabase
      .from("support_ticket_messages")
      .select("id,sender_name,text,created_at,attachment_path,attachment_name,attachment_type,attachment_size")
      .eq("ticket_id", row.id)
      .order("created_at", { ascending: false })
      .limit(100);
    if (r.error) setError("Não foi possível carregar a conversa.");
    else setMessages(r.data ?? []);
  };
  return (
    <article className="space-y-3 rounded-xl border p-4">
      <h2 className="font-semibold">{String(row.subject)}</h2>
      <p className="text-sm">
        Origem:{" "}
        {{ client: "Cliente", company: "Loja", courier: "Entregador" }[
          String(row.origin)
        ] || String(row.origin ?? "Usuário")}{" "}
        · #{row.id?.slice(0, 8)}
      </p>
      <p className="whitespace-pre-wrap">{String(row.message)}</p>
      <Button variant="outline" onClick={() => void history()}>
        Ver conversa
      </Button>
      {expanded && (
        <div className="max-h-64 overflow-auto space-y-2">
          {messages.map((m) => (
            <div key={m.id} className="border-l-2 pl-3 text-sm">
              <p><b>{String(m.sender_name)}:</b> {String(m.text)}</p>
              <ConversationAttachment path={m.attachment_path as string | null} name={m.attachment_name as string | null} type={m.attachment_type as string | null} size={m.attachment_size as number | null} />
            </div>
          ))}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
      <label className="block">
        Situação
        <select
          className={fieldClass}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          {Object.entries({
            open: "Aberto",
            in_progress: "Em atendimento",
            resolved: "Resolvido",
            closed: "Encerrado",
          }).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        Resposta
        <textarea
          className={fieldClass}
          maxLength={5000}
          value={reply}
          onChange={(e) => setReply(e.target.value)}
        />
      </label>
      {file && <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs"><Paperclip className="h-4 w-4" /><span className="min-w-0 flex-1 truncate">{file.name}</span><button aria-label="Remover anexo" onClick={() => setFile(null)}><X className="h-4 w-4" /></button></div>}
      <label className="flex w-fit cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted"><Paperclip className="h-4 w-4" /> Anexar arquivo<input type="file" className="sr-only" accept={CONVERSATION_ATTACHMENT_ACCEPT} disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] || null); event.currentTarget.value = ''; }} /></label>
      <Button
        disabled={busy || (!reply.trim() && !file && status === String(row.status))}
        onClick={async () => {
          let uploadedPath = "";
          try {
            if (reply.trim() || file) {
              const attachment = file ? await uploadConversationAttachment(file) : undefined;
              uploadedPath = attachment?.attachment_path || "";
              await supportService.reply(row.id!, reply, attachment);
            }
            if (await save(row.id!, { status, reply: "" })) {
              setReply(""); setFile(null);
              if (expanded) void history();
            }
          } catch (e) {
            if (uploadedPath) await removeConversationAttachment(uploadedPath);
            toast.error(e instanceof Error ? e.message : "Não foi possível enviar a resposta.");
          }
        }}
      >
        Salvar atendimento
      </Button>
    </article>
  );
}
export default function StaffDashboard() {
  const access = useAccess();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabs = definitions.filter((d) =>
    access.platformPermissions.includes(d[2]),
  );
  const chosen = searchParams.get("area");
  const section = tabs.some((t) => t[0] === chosen) ? chosen! : tabs[0]?.[0];
  const [page, setPage] = useState(0);


  const [rows, setRows] = useState<WorkspaceRow[]>([]);
  const [plans, setPlans] = useState<WorkspaceRow[]>([]);
  const [companies, setCompanies] = useState<WorkspaceRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const lastVisiblePage = useRef(page);
  useEffect(() => {
    if (loading || lastVisiblePage.current === page) return;
    lastVisiblePage.current = page;
    document.getElementById('ce-staff-workspace')?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [page, loading]);

  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [plan, setPlan] = useState({
    id: "",
    name: "",
    monthly_price: "",
    is_active: true,
  });
  const [contract, setContract] = useState({
    company_id: "",
    plan_id: "",
    negotiated_price: "",
    promotion_price: "",
    promotion_until: "",
    status: "draft",
  });
  const [registration, setRegistration] = useState(initialRegistration);
  useEffect(() => {
    let alive = true;
    setRows([]);
    setError("");
    if (!section || section === "review" || section === "whatsapp") {
      setLoading(false);
      return;
    }
    setLoading(true);
    workspaceData("platform", section, undefined, page * 50)
      .then((data) => {
        if (alive) setRows(Array.isArray(data) ? data : [data]);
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
  }, [section, page, revision]);
  useEffect(() => {
    let alive = true;
    if (!["contracts", "prospects"].includes(section)) return;
    supabase
      .from("merchant_plans")
      .select("id,name,monthly_price,is_active")
      .eq("is_active", true)
      .order("name")
      .limit(200)
      .then((r) => {
        if (alive) {
          if (r.error) setError("Não foi possível carregar os planos.");
          else setPlans(r.data ?? []);
        }
      });
    if (section === "contracts")
      workspaceData("platform", "finance-customers", undefined, page * 50)
        .then((data) => {
          if (alive) setCompanies(data as WorkspaceRow[]);
        })
        .catch((e) => {
          if (alive) setError(e.message);
        });
    return () => {
      alive = false;
    };
  }, [section, page, revision]);
  const perform = async (
    work: () => Promise<unknown>,
    message = "Atualizado.",
  ) => {
    if (busy) return false;
    setBusy(true);
    try {
      await work();
      toast.success(message);
      setRevision((r) => r + 1);
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      setRevision((r) => r + 1);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const action = (
    name: string,
    id: string | undefined,
    data: Record<string, unknown>,
    company?: string,
  ) => perform(() => workspaceAction("platform", name, company, id, data));
  const selectPlan = (
    <>
      {plans.map((p) => (
        <option key={p.id} value={p.id}>
          {String(p.name)} · {money(p.monthly_price)}/mês
        </option>
      ))}
    </>
  );
  return (
    <main id="ce-staff-workspace" className="scroll-mt-20 container max-w-6xl py-8 space-y-5">
      <header>
        <h1 className="text-2xl font-bold">Painel de vendas e atendimento</h1>
        <p className="text-muted-foreground">
          Cidade Express · Acessos concedidos pelo administrador principal
        </p>
      </header>
      {access.loading ? (
        <p>Consultando acesso…</p>
      ) : !tabs.length ? (
        <p role="alert">
          {access.error ||
            "Nenhuma área liberada. Solicite permissão ao administrador principal."}
        </p>
      ) : (
        <>
          <nav aria-label="Áreas autorizadas" className="flex flex-wrap gap-2">
            {tabs.map((t) => (
              <Button
                key={t[0]}
                variant={section === t[0] ? "default" : "outline"}
                onClick={() => {
                  setSearchParams({ area: t[0] });
                  setPage(0);
                  setQuery("");
                }}
              >
                {t[1]}
              </Button>
            ))}
          </nav>
          {section === "review" && (
            <div className="flex flex-wrap gap-3">
              <Link to="/team/companies">
                <Button>Analisar lojas</Button>
              </Link>
              <Link to="/team/couriers">
                <Button>Analisar entregadores</Button>
              </Link>
            </div>
          )}
          {section === "whatsapp" && (
            <div className="rounded-xl border p-5">
              <h2 className="font-semibold">Central de WhatsApp</h2>
              <p className="mb-3 text-sm text-muted-foreground">
                Atenda conversas, envie arquivos e atualize o CRM compartilhado.
              </p>
              <Link to="/team/whatsapp"><Button>Abrir WhatsApp e CRM</Button></Link>
            </div>
          )}
          {section === "plans" && (
            <form
              className="space-y-3 rounded-xl border p-5"
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  await action("plan", plan.id || undefined, {
                    ...plan,
                    monthly_price: Number(plan.monthly_price),
                  })
                )
                  setPlan({
                    id: "",
                    name: "",
                    monthly_price: "",
                    is_active: true,
                  });
              }}
            >
              <h2 className="font-semibold">
                {plan.id ? "Editar plano" : "Novo plano"}
              </h2>
              <label className="block">
                Nome
                <Input
                  required
                  minLength={2}
                  maxLength={120}
                  value={plan.name}
                  onChange={(e) =>
                    setPlan((p) => ({ ...p, name: e.target.value }))
                  }
                />
              </label>
              <label className="block">
                Mensalidade (R$)
                <Input
                  required
                  type="number"
                  min={0}
                  max={999999}
                  step="0.01"
                  value={plan.monthly_price}
                  onChange={(e) =>
                    setPlan((p) => ({ ...p, monthly_price: e.target.value }))
                  }
                />
              </label>
              <label className="flex gap-2 items-center">
                <input
                  type="checkbox"
                  checked={plan.is_active}
                  onChange={(e) =>
                    setPlan((p) => ({ ...p, is_active: e.target.checked }))
                  }
                />
                Plano disponível
              </label>
              <Button disabled={busy}>Salvar plano</Button>
              {plan.id && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setPlan({
                      id: "",
                      name: "",
                      monthly_price: "",
                      is_active: true,
                    })
                  }
                >
                  Cancelar edição
                </Button>
              )}
            </form>
          )}
          {section === "contracts" && (
            <form
              className="rounded-xl border p-5 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void action(
                  "contract",
                  undefined,
                  contract,
                  contract.company_id,
                );
              }}
            >
              <h2 className="font-semibold">Condições comerciais por loja</h2>
              <label className="block">
                Loja
                <select
                  className={fieldClass}
                  required
                  value={contract.company_id}
                  onChange={(e) =>
                    setContract((c) => ({ ...c, company_id: e.target.value }))
                  }
                >
                  <option value="">Selecione nesta página de clientes</option>
                  {companies.map((c) => (
                    <option value={c.id} key={c.id}>
                      {String(c.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                Plano
                <select
                  className={fieldClass}
                  required
                  value={contract.plan_id}
                  onChange={(e) =>
                    setContract((c) => ({ ...c, plan_id: e.target.value }))
                  }
                >
                  <option value="">Selecione</option>
                  {selectPlan}
                </select>
              </label>
              {Object.entries({
                negotiated_price: "Mensalidade negociada (R$)",
                promotion_price: "Mensalidade promocional (opcional)",
                promotion_until: "Promoção até",
              }).map(([key, label]) => (
                <label className="block" key={key}>
                  {label}
                  <Input
                    type={key === "promotion_until" ? "date" : "number"}
                    min={0}
                    max={key === "promotion_until" ? undefined : 999999}
                    step={key === "promotion_until" ? undefined : "0.01"}
                    required={
                      key === "negotiated_price" ||
                      (key === "promotion_until" && !!contract.promotion_price)
                    }
                    value={contract[key as keyof typeof contract]}
                    onChange={(e) =>
                      setContract((c) => ({ ...c, [key]: e.target.value }))
                    }
                  />
                </label>
              ))}
              <label className="block">
                Situação
                <select
                  className={fieldClass}
                  value={contract.status}
                  onChange={(e) =>
                    setContract((c) => ({ ...c, status: e.target.value }))
                  }
                >
                  {Object.entries({
                    draft: "Rascunho",
                    active: "Ativo",
                    suspended: "Suspenso",
                    cancelled: "Cancelado",
                  }).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <Button disabled={busy}>Salvar condições</Button>
            </form>
          )}
          {["plans", "contracts", "prospects"].includes(section) && (
            <p className="text-sm rounded-lg bg-muted p-3">
              Os planos e promoções registram condições comerciais. Salvar não
              gera cobrança nem movimentação financeira no ASAAS.
            </p>
          )}
          {section === "prospects" && (
            <form
              className="space-y-3 rounded-xl border p-5"
              onSubmit={async (e) => {
                e.preventDefault();
                const data = {
                  ...registration,
                  cnpj: registration.cnpj.replace(/\D/g, ""),
                  state: registration.state.toUpperCase(),
                  plan_id: registration.plan_id || null,
                  negotiated_price: registration.negotiated_price || null,
                  promotion_price: registration.promotion_price || null,
                  promotion_until: registration.promotion_until || null,
                };
                if (
                  await perform(
                    () =>
                      manageAccess({
                        action: "enroll-store",
                        registration: data,
                      }),
                    "Cadastro preparado e convite enviado ao proprietário.",
                  )
                )
                  setRegistration(initialRegistration);
              }}
            >
              <h2 className="font-semibold">
                Cadastrar loja para um novo cliente
              </h2>
              <p className="text-sm">
                Preencha os dados e envie ao proprietário. Ele confirma o
                e-mail, define sua senha e assume o cadastro. A loja seguirá
                para análise cadastral.
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                {Object.entries({
                  business_name: "Nome da loja",
                  owner_name: "Nome do proprietário",
                  email: "E-mail do proprietário",
                  cnpj: "CNPJ (14 dígitos)",
                  phone: "Telefone",
                  address: "Endereço",
                  city: "Cidade",
                  state: "UF",
                  category: "Categoria",
                }).map(([key, label]) => (
                  <label className="block" key={key}>
                    {label}
                    <Input
                      required={[
                        "business_name",
                        "owner_name",
                        "email",
                        "cnpj",
                        "city",
                        "state",
                        "address",
                      ].includes(key)}
                      type={key === "email" ? "email" : "text"}
                      maxLength={
                        key === "state" ? 2 : key === "cnpj" ? 18 : 160
                      }
                      value={registration[key as keyof typeof registration]}
                      onChange={(e) =>
                        setRegistration((r) => ({
                          ...r,
                          [key]: e.target.value,
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
              <label className="block">
                Plano
                <select
                  className={fieldClass}
                  value={registration.plan_id}
                  onChange={(e) =>
                    setRegistration((r) => ({ ...r, plan_id: e.target.value }))
                  }
                >
                  <option value="">Sem plano comercial definido</option>
                  {selectPlan}
                </select>
              </label>
              {Object.entries({
                negotiated_price: "Mensalidade negociada (R$)",
                promotion_price: "Mensalidade promocional (R$, opcional)",
                promotion_until: "Promoção até",
              }).map(([key, label]) => (
                <label className="block" key={key}>
                  {label}
                  <Input
                    type={key === "promotion_until" ? "date" : "number"}
                    min={0}
                    step={key === "promotion_until" ? undefined : "0.01"}
                    required={
                      (key === "negotiated_price" && !!registration.plan_id) ||
                      (key === "promotion_until" &&
                        !!registration.promotion_price)
                    }
                    value={registration[key as keyof typeof registration]}
                    onChange={(e) =>
                      setRegistration((r) => ({ ...r, [key]: e.target.value }))
                    }
                  />
                </label>
              ))}
              <Button disabled={busy}>
                Enviar cadastro para o proprietário
              </Button>
            </form>
          )}
          {section === "customers" && (
            <label className="block">
              Pesquisar nesta página
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Loja, cidade, e-mail…"
              />
            </label>
          )}
          {loading ? (
            <p role="status">Carregando…</p>
          ) : error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {rows
                .filter(
                  (r) =>
                    !query ||
                    Object.values(r)
                      .join(" ")
                      .toLocaleLowerCase("pt-BR")
                      .includes(query.toLocaleLowerCase("pt-BR")),
                )
                .map((row) =>
                  section === "support" ? (
                    <SupportTicket
                      key={row.id}
                      row={row}
                      busy={busy}
                      save={(id, data) => action("support", id, data)}
                    />
                  ) : (
                    <article
                      className="space-y-2 rounded-xl border p-4"
                      key={String(row.id ?? row.company_id)}
                    >
                      <h2 className="font-semibold">
                        {String(
                          row.name ??
                            row.company_name ??
                            row.business_name ??
                            "Indicadores operacionais",
                        )}
                      </h2>
                      {section === "operations" && (
                        <>
                          <p>Lojas cadastradas: {String(row.stores)}</p>
                          <p>Pedidos: {String(row.orders)}</p>
                          <p>
                            Em preparo: {String(row.preparing)} · Prontos:{" "}
                            {String(row.ready)}
                          </p>
                        </>
                      )}
                      {section === "customers" && (
                        <>
                          <p>
                            {String(row.city ?? "")} / {String(row.state ?? "")}{" "}
                            · {String(row.status ?? "")}
                          </p>
                          <p className="break-all">
                            {String(row.email ?? "")} ·{" "}
                            {String(row.phone ?? "")}
                          </p>
                        </>
                      )}
                      {section === "plans" && (
                        <>
                          <p>
                            {money(row.monthly_price)}/mês ·{" "}
                            {row.is_active ? "Disponível" : "Inativo"}
                          </p>
                          <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => {
                              setPlan({
                                id: row.id!,
                                name: String(row.name),
                                monthly_price: String(row.monthly_price),
                                is_active: row.is_active === true,
                              });
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                          >
                            Editar plano
                          </Button>
                        </>
                      )}
                      {section === "contracts" && (
                        <>
                          <p>
                            {money(row.negotiated_price)}/mês ·{" "}
                            {String(row.status)}
                          </p>
                          {row.promotion_price != null && (
                            <p>
                              Promoção: {money(row.promotion_price)} até{" "}
                              {String(row.promotion_until)}
                            </p>
                          )}
                          <Button
                            variant="outline"
                            onClick={() =>
                              setContract({
                                company_id: String(row.company_id),
                                plan_id: String(row.plan_id),
                                negotiated_price: String(row.negotiated_price),
                                promotion_price:
                                  row.promotion_price == null
                                    ? ""
                                    : String(row.promotion_price),
                                promotion_until: String(
                                  row.promotion_until ?? "",
                                ),
                                status: String(row.status),
                              })
                            }
                          >
                            Editar condições
                          </Button>
                        </>
                      )}
                      {section === "prospects" && (
                        <>
                          <p>
                            {String(row.owner_email)} · {String(row.city)}
                          </p>
                          <p>
                            {row.company_id
                              ? "Proprietário confirmou; cadastro vinculado"
                              : row.revoked_at
                                ? "Convite cancelado"
                                : row.delivery_status === "failed"
                                  ? "Falha no envio do e-mail"
                                  : "Aguardando confirmação do proprietário"}
                          </p>
                          {!!row.invite_id &&
                            !row.accepted_at &&
                            !row.revoked_at && (
                              <div className="flex gap-2">
                                <Button
                                  variant="outline"
                                  disabled={busy}
                                  onClick={() =>
                                    void perform(
                                      () =>
                                        manageAccess({
                                          action: "resend",
                                          inviteId: row.invite_id,
                                        }),
                                      "Novo convite enviado.",
                                    )
                                  }
                                >
                                  Reenviar convite
                                </Button>
                                <Button
                                  variant="outline"
                                  disabled={busy}
                                  onClick={() =>
                                    void perform(
                                      () =>
                                        manageAccess({
                                          action: "revoke",
                                          inviteId: row.invite_id,
                                        }),
                                      "Convite cancelado.",
                                    )
                                  }
                                >
                                  Cancelar convite
                                </Button>
                              </div>
                            )}
                        </>
                      )}
                    </article>
                  ),
                )}
            </div>
          )}
          {!["review", "operations"].includes(section) && (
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
                disabled={
                  (rows.length < 50 && companies.length < 50) || loading
                }
                onClick={() => setPage((p) => p + 1)}
              >
                Próxima
              </Button>
            </div>
          )}
        </>
      )}
    </main>
  );
}
