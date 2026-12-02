import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, Copy, Download, Trash2, FileSpreadsheet, Loader2, MessageCircle, RotateCcw, Save, Search, Upload, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { whatsappAction } from "@/services/whatsappService";

interface Assignee { user_id: string; full_name: string; email: string }
interface ProspectList { id: string; name: string; source_file_name: string | null; status: "active" | "archived"; row_count: number; created_at: string }
interface Prospect {
  id: number;
  source_row: number;
  name: string;
  establishment: string;
  phone_number: string | null;
  city: string;
  segment: string;
  details: Record<string, string>;
  contact_status: ProspectStatus;
  whatsapp_status: "unknown" | "valid" | "invalid" | "no_number";
  assigned_to: string | null;
  notes: string;
  follow_up_at: string | null;
  last_contacted_at: string | null;
}

type ProspectStatus = "pending" | "contacted" | "no_whatsapp" | "no_number" | "no_answer" | "responded" | "interested" | "not_interested" | "follow_up" | "converted";

const STATUS_OPTIONS: Array<{ value: ProspectStatus; label: string }> = [
  { value: "pending", label: "Pendente" },
  { value: "contacted", label: "Contato feito" },
  { value: "no_whatsapp", label: "Sem WhatsApp" },
  { value: "no_number", label: "Sem número" },
  { value: "no_answer", label: "Não respondeu" },
  { value: "responded", label: "Respondeu" },
  { value: "interested", label: "Interessado" },
  { value: "not_interested", label: "Sem interesse" },
  { value: "follow_up", label: "Retornar depois" },
  { value: "converted", label: "Convertido" },
];

const HEADER_ALIASES = {
  name: ["nome", "contato", "responsavel", "responsável"],
  establishment: ["estabelecimento", "empresa", "loja", "comercio", "comércio", "razao social", "razão social", "nome fantasia"],
  phone: ["telefone", "celular", "whatsapp", "numero", "número", "fone"],
  city: ["cidade", "municipio", "município"],
  segment: ["segmento", "nicho", "categoria", "ramo"],
} as const;

function normalizeHeader(value: string) {
  return value.trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function parseDelimited(text: string) {
  const source = text.replace(/^\uFEFF/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] || "";
  const delimiter = (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') { cell += '"'; index += 1; }
      else quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      row.push(cell.trim()); cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell.trim()); cell = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += character;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function columnIndex(headers: string[], aliases: readonly string[]) {
  const normalizedAliases = aliases.map(normalizeHeader);
  return headers.findIndex((header) => normalizedAliases.includes(normalizeHeader(header)));
}

function canUseWhatsApp(prospect: Prospect): boolean {
  return Boolean(prospect.phone_number && prospect.phone_number.replace(/\D/g, "").length >= 10)
    && prospect.whatsapp_status !== "no_number"
    && prospect.contact_status !== "no_number";
}

function statusLabel(value: ProspectStatus) {
  return STATUS_OPTIONS.find((status) => status.value === value)?.label || value;
}

export function ProspectingCallCenter({ assignees, onOpenConversation }: {
  assignees: Assignee[];
  onOpenConversation: (conversationId: string) => Promise<void>;
}) {
  const [lists, setLists] = useState<ProspectList[]>([]);
  const [instanceId, setInstanceId] = useState("");
  const [selectedListId, setSelectedListId] = useState("");
  const [prospects, setProspects] = useState<Prospect[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [assignee, setAssignee] = useState("all");
  const [importAssignee, setImportAssignee] = useState("");
  const [listName, setListName] = useState("");
  const [selectedProspect, setSelectedProspect] = useState<Prospect | null>(null);
  const [busy, setBusy] = useState(false);
  const [cityFilter, setCityFilter] = useState("all");
  const [currentUserId, setCurrentUserId] = useState("");
  const [isPrincipal, setIsPrincipal] = useState(false);
  const [deleteRequests, setDeleteRequests] = useState<Array<{id:string; list_id:string; requester_id:string; reason:string; status:string; whatsapp_prospect_lists:{name:string}|null}>>([]);
  useEffect(() => { void supabase.auth.getUser().then(({ data }) => setCurrentUserId(data.user?.id || "")); }, []);

  useEffect(() => { void supabase.rpc("is_principal_admin").then(({data}) => setIsPrincipal(data === true)); }, []);

  const loadDeleteRequests = useCallback(async () => {
    const { data } = await supabase.from("whatsapp_prospect_delete_requests").select("id,list_id,requester_id,reason,status,whatsapp_prospect_lists(name)").eq("status", "pending").order("created_at",{ascending:false}).limit(100);
    setDeleteRequests((data || []) as unknown as typeof deleteRequests);
  }, []);
  useEffect(() => { void loadDeleteRequests(); }, [loadDeleteRequests]);

  const loadLists = useCallback(async () => {
    const { data: instance, error: instanceError } = await supabase.from("whatsapp_instances").select("id").limit(1).maybeSingle();
    if (instanceError || !instance) throw new Error("A instância do WhatsApp ainda não foi preparada.");
    setInstanceId(instance.id);
    const { data, error } = await supabase.from("whatsapp_prospect_lists")
      .select("id,name,source_file_name,status,row_count,created_at")
      .eq("instance_id", instance.id).order("created_at", { ascending: false }).limit(100);
    if (error) throw new Error("Não foi possível carregar as listas de prospecção.");
    const loaded = (data || []) as ProspectList[];
    setLists(loaded);
    setSelectedListId((current) => current && loaded.some((list) => list.id === current)
      ? current : loaded.find((list) => list.status === "active")?.id || loaded[0]?.id || "");
  }, []);

  const loadProspects = useCallback(async () => {
    if (!selectedListId) { setProspects([]); setTotal(0); return; }
    let query = supabase.from("whatsapp_prospects")
      .select("id,source_row,name,establishment,phone_number,city,segment,details,contact_status,whatsapp_status,assigned_to,notes,follow_up_at,last_contacted_at", { count: "exact" })
      .eq("list_id", selectedListId).order("id").limit(500);
    if (status !== "all") query = query.eq("contact_status", status);
    if (cityFilter !== "all") query = query.eq("city", cityFilter);
    if (assignee === "unassigned") query = query.is("assigned_to", null);
    else if (assignee !== "all") query = query.eq("assigned_to", assignee);
    const safeSearch = search.trim().slice(0, 80).replace(/[,%.()]/g, "");
    if (safeSearch) query = query.or(`name.ilike.%${safeSearch}%,establishment.ilike.%${safeSearch}%,phone_number.ilike.%${safeSearch}%,city.ilike.%${safeSearch}%`);
    const { data, count, error } = await query;
    if (error) throw new Error("Não foi possível carregar os estabelecimentos.");
    const loaded = (data || []) as unknown as Prospect[];
    setProspects(loaded);
    setTotal(count || 0);
    setSelectedProspect((current) => current ? loaded.find((item) => item.id === current.id) || null : null);
  }, [assignee, cityFilter, search, selectedListId, status]);

  useEffect(() => { void loadLists().catch((error) => toast.error((error as Error).message)); }, [loadLists]);
  useEffect(() => {
    const timer = window.setTimeout(() => void loadProspects().catch((error) => toast.error((error as Error).message)), 300);
    return () => window.clearTimeout(timer);
  }, [loadProspects]);

  const counts = useMemo(() => Object.fromEntries(STATUS_OPTIONS.map(({ value }) => [value, prospects.filter((item) => item.contact_status === value).length])), [prospects]);
  const selectedList = lists.find((list) => list.id === selectedListId);
  const cities = useMemo(() => [...new Set(prospects.map((item) => item.city).filter(Boolean))].sort(), [prospects]);

  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await operation(); } catch (error) { toast.error((error as Error).message); } finally { setBusy(false); }
  };

  const downloadTemplate = () => {
    const csv = "nome;estabelecimento;telefone;cidade;segmento\r\nMaria;Pizzaria Exemplo;5511999999999;São Paulo;Pizzaria\r\n;Loja sem telefone;;Campinas;Varejo\r\n";
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "modelo-prospeccao-cidade-express.csv"; anchor.click();
    URL.revokeObjectURL(url);
  };

  const importSpreadsheet = (file: File | undefined) => run(async () => {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) throw new Error("A planilha deve ter no máximo 6 MB.");
    const rows = parseDelimited(await file.text());
    if (rows.length < 2) throw new Error("A planilha está vazia.");
    const headers = rows[0];
    const indexes = {
      name: columnIndex(headers, HEADER_ALIASES.name),
      establishment: columnIndex(headers, HEADER_ALIASES.establishment),
      phone: columnIndex(headers, HEADER_ALIASES.phone),
      city: columnIndex(headers, HEADER_ALIASES.city),
      segment: columnIndex(headers, HEADER_ALIASES.segment),
    };
    if (indexes.name < 0 && indexes.establishment < 0) throw new Error("Inclua uma coluna Nome, Empresa, Loja ou Estabelecimento.");
    const sourceRows = rows.slice(1, 10001);
    const seen = new Set<string>();
    const mapped = sourceRows.map((row, index) => {
      const rawPhone = indexes.phone >= 0 ? (row[indexes.phone] || "").replace(/\D/g, "") : "";
      const digits = rawPhone.startsWith("55") && rawPhone.length === 12 ? rawPhone.slice(2) : rawPhone;
      const phone = digits.length === 10 && /^[1-9][0-9][789]/.test(digits) ? `${digits.slice(0,2)}9${digits.slice(2)}` : digits;
      const name = indexes.name >= 0 ? row[indexes.name] || "" : "";
      const establishment = indexes.establishment >= 0 ? row[indexes.establishment] || "" : "";
      const cnpjIndex = columnIndex(headers, ["CNPJ"]);
      const cnpj = cnpjIndex >= 0 ? (row[cnpjIndex] || "").replace(/\D/g, "") : "";
      const fingerprint = cnpj || `${normalizeHeader(establishment || name)}|${phone}`;
      if (seen.has(fingerprint)) return null;
      seen.add(fingerprint);
      const known = new Set(Object.values(indexes).filter((value) => value >= 0));
      const details = Object.fromEntries(headers.map((header, headerIndex) => [header, row[headerIndex] || ""])
        .filter(([, value], headerIndex) => !known.has(headerIndex) && value).slice(0, 20));
      return {
        sourceRow: index + 2, name: name || establishment || `Registro ${index + 2}`, establishment, phone,
        city: indexes.city >= 0 ? row[indexes.city] || "" : "",
        segment: indexes.segment >= 0 ? row[indexes.segment] || "" : "",
        assignedTo: importAssignee || null, details,
      };
    }).filter(Boolean);
    if (!mapped.length) throw new Error("Nenhum registro válido foi encontrado.");
    if (!instanceId) throw new Error("Aguarde o carregamento da instância do WhatsApp.");
    const { data: created, error: createError } = await supabase.from("whatsapp_prospect_lists").insert({
      instance_id: instanceId, name: listName.trim() || file.name.replace(/\.[^.]+$/, ""), source_file_name: file.name,
    }).select("id,name,source_file_name,status,row_count,created_at").single();
    if (createError || !created) throw new Error("Não foi possível criar a lista.");
    for (let offset = 0; offset < mapped.length; offset += 100) {
      const records = mapped.slice(offset, offset + 100).map((row) => ({
        list_id: created.id,
        instance_id: instanceId,
        source_row: row!.sourceRow,
        name: row!.name.slice(0, 160),
        establishment: row!.establishment.slice(0, 200),
        phone_number: row!.phone.length >= 8 && row!.phone.length <= 20 ? row!.phone : null,
        city: row!.city.slice(0, 120),
        segment: row!.segment.slice(0, 120),
        details: row!.details,
        contact_status: row!.phone.length >= 8 ? "pending" : "no_number",
        whatsapp_status: row!.phone.length >= 8 ? "unknown" : "no_number",
        assigned_to: row!.assignedTo,
        business_key: (row!.details["CNPJ"] || "").replace(/\D/g, "") || normalizeHeader(row!.establishment || row!.name),
      }));
      const { error } = await supabase.from("whatsapp_prospects").insert(records);
      if (error) throw new Error(`A importação parou após ${offset} registros. Revise linhas duplicadas e tente uma nova lista.`);
      await supabase.from("whatsapp_prospect_lists").update({ row_count: offset + records.length }).eq("id", created.id);
    }
    setListName("");
    await loadLists();
    setSelectedListId(created.id);
    toast.success(`${mapped.length} estabelecimentos importados em lotes seguros de 100.`);
  });

  const claimNext = () => run(async () => {
    if (!selectedListId) return;
    const { data, error } = await supabase.rpc("ce_claim_next_prospect", { p_list_id: selectedListId });
    if (error) throw new Error(error.message);
    if (!data?.length) { toast.info("Nenhum contato livre nesta lista."); return; }
    await loadProspects();
    setSelectedProspect(data[0] as Prospect);
    toast.success("Estabelecimento reservado exclusivamente para você.");
  });

  const saveProspect = () => run(async () => {
    if (!selectedProspect) return;
    if (selectedProspect.assigned_to !== currentUserId) throw new Error("Somente o responsável pode atualizar este contato.");
    const { error } = await supabase.from("whatsapp_prospects").update({
      contact_status: selectedProspect.contact_status,
      whatsapp_status: selectedProspect.contact_status === "no_whatsapp" ? "invalid"
        : selectedProspect.contact_status === "no_number" ? "no_number"
        : selectedProspect.whatsapp_status === "invalid" || selectedProspect.whatsapp_status === "no_number"
          ? "unknown" : selectedProspect.whatsapp_status,
      notes: selectedProspect.notes.slice(0, 5000),
      assigned_to: selectedProspect.assigned_to,
      follow_up_at: selectedProspect.contact_status === "follow_up" ? selectedProspect.follow_up_at : null,
      last_contacted_at: ["contacted","no_answer","responded","interested","not_interested","follow_up","converted"].includes(selectedProspect.contact_status)
        ? new Date().toISOString() : selectedProspect.last_contacted_at,
    }).eq("id", selectedProspect.id);
    if (error) throw new Error("Não foi possível atualizar o estabelecimento.");
    await loadProspects();
    toast.success("Registro de prospecção atualizado.");
  });

  // Salva separadamente do atendimento, sem abrir a conversa na interface.
  // A API valida o número pela Evolution; se não houver WhatsApp, o prospect
  // permanece na lista e a ação de WhatsApp é bloqueada.
  const saveContact = (prospect: Prospect) => run(async () => {
    if (!currentUserId || prospect.assigned_to !== currentUserId) throw new Error("Assuma este contato antes de salvá-lo.");
    if (!canUseWhatsApp(prospect)) throw new Error("Contato sem WhatsApp: mantenha o cadastro na lista e registre o resultado da ligação externa.");
    {
      const result = await whatsappAction<{ conversation: { id: string }; contact: { id: string } }>({
        action: "add-contact", name: prospect.establishment || prospect.name, phone: prospect.phone_number,
      });
      const { error } = await supabase.from("whatsapp_prospects").update({
        whatsapp_status: "valid", whatsapp_contact_id: result.contact.id,
        conversation_id: result.conversation.id,
      }).eq("id", prospect.id).eq("assigned_to", currentUserId);
      if (error) throw new Error("Contato validado, mas não foi possível vincular à prospecção.");
      await loadProspects();
      toast.success("Contato salvo no CRM. Nenhuma mensagem foi enviada.");
    }
  });

  const copyForExternalCall = async (prospect: Prospect) => {
    const phone = (prospect.phone_number || "").replace(/\D/g, "");
    if (!phone) { toast.error("Este estabelecimento não possui número cadastrado."); return; }
    try {
      await navigator.clipboard.writeText(`+${phone}`);
      toast.success("Número copiado para ligar pelo celular. Registre o resultado após a ligação.");
    } catch { toast.error("Não foi possível copiar. Utilize o número exibido na ficha."); }
  };

  const openExternalWhatsApp = (prospect: Prospect) => {
    const digits = String(prospect.phone_number || "").replace(/\D/g, "");
    if (digits.length < 10) { toast.error("Telefone ausente ou incompleto."); return; }
    const phone = digits.startsWith("55") ? digits : `55${digits}`;
    window.open(`https://wa.me/${phone}`, "_blank", "noopener,noreferrer");
  };

  const openWhatsApp = (prospect: Prospect) => run(async () => {
    if (!currentUserId || prospect.assigned_to !== currentUserId) throw new Error("Assuma este contato antes de chamar no WhatsApp.");
    if (!canUseWhatsApp(prospect)) throw new Error("WhatsApp indisponível: número ausente ou marcado como sem WhatsApp.");
    try {
      const result = await whatsappAction<{ conversation: { id: string }; contact: { id: string } }>({
        action: "add-contact", name: prospect.establishment || prospect.name, phone: prospect.phone_number,
      });
      await supabase.from("whatsapp_prospects").update({
        contact_status: "contacted", whatsapp_status: "valid", whatsapp_contact_id: result.contact.id,
        conversation_id: result.conversation.id, last_contacted_at: new Date().toISOString(),
      }).eq("id", prospect.id);
      await onOpenConversation(result.conversation.id);
      toast.success("Atendimento aberto com o histórico existente.");
    } catch (error) {
      const message = (error as Error).message || "";
      if (message.includes("inconclusiva") || message.includes("não possui WhatsApp")) {
        const digits = (prospect.phone_number || "").replace(/\D/g, "");
        const international = digits.startsWith("55") ? digits : `55${digits}`;
        window.open(`https://wa.me/${international}`, "_blank", "noopener,noreferrer");
        toast.info("Verificação da API inconclusiva. Abrimos o WhatsApp externo sem marcar o número como inválido.");
        return;
      }
      throw error;
    } finally {
      await loadProspects();
    }
  });

  const toggleArchive = () => run(async () => {
    if (!selectedList) return;
    const { error } = await supabase.from("whatsapp_prospect_lists")
      .update({ status: selectedList.status === "active" ? "archived" : "active" }).eq("id", selectedList.id);
    if (error) throw new Error("Não foi possível atualizar a lista.");
    await loadLists();
    toast.success(selectedList.status === "active" ? "Lista arquivada." : "Lista reativada.");
  });

  const requestDelete = () => run(async () => {
    if (!selectedList) return;
    const reason = window.prompt(`Por que deseja excluir a lista "${selectedList.name}"?`);
    if (!reason?.trim()) return;
    const { error } = await supabase.from("whatsapp_prospect_delete_requests").insert({list_id:selectedList.id,reason:reason.trim().slice(0,500)});
    if (error) throw new Error(error.message);
    await loadDeleteRequests();
    toast.success("Solicitação enviada ao administrador principal.");
  });

  const decideDelete = (requestId:string, approve:boolean) => run(async () => {
    if (!isPrincipal) throw new Error("Somente o administrador principal pode aprovar exclusões.");
    if (approve && !window.confirm("ATENÇÃO: excluir esta lista e seus registros permanentemente? Contatos e conversas já salvos no CRM não serão apagados.")) return;
    const { error } = await supabase.rpc("ce_decide_prospect_delete_request", {p_request_id:requestId,p_approve:approve});
    if (error) throw new Error(error.message);
    await Promise.all([loadLists(),loadDeleteRequests()]);
    toast.success(approve ? "Lista excluída com autorização registrada." : "Solicitação rejeitada.");
  });

  const deleteDirectly = () => run(async () => {
    if (!isPrincipal || !selectedList) return;
    if (!window.confirm(`Excluir DEFINITIVAMENTE a lista "${selectedList.name}" e ${selectedList.row_count} registros? Esta ação não tem desfazer.`)) return;
    const { error } = await supabase.rpc("ce_delete_prospect_list", {p_list_id:selectedList.id});
    if (error) throw new Error(error.message);
    setSelectedListId(""); setSelectedProspect(null);
    await Promise.all([loadLists(),loadDeleteRequests()]);
    toast.success("Lista excluída com segurança.");
  });

  return (
    <section className="space-y-4 rounded-2xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="flex items-center gap-2 text-lg font-semibold"><FileSpreadsheet className="h-5 w-5 text-emerald-600" /> Central de prospecção</h2><p className="text-sm text-muted-foreground">Suba uma lista uma vez e distribua o trabalho pelo CRM, sem planilhas impressas.</p></div>
        <Button variant="outline" onClick={downloadTemplate}><Download className="mr-2 h-4 w-4" /> Baixar modelo CSV</Button>
      </div>

      <div className="grid gap-3 rounded-xl border bg-muted/20 p-3 lg:grid-cols-[1fr_1fr_auto]">
        <Input value={listName} onChange={(event) => setListName(event.target.value)} placeholder="Nome da nova lista (ex.: Pizzarias Centro)" maxLength={160} />
        <select className="rounded-md border bg-background px-3 py-2 text-sm" value={importAssignee} onChange={(event) => setImportAssignee(event.target.value)}><option value="">Importar sem responsável</option>{assignees.map((person) => <option key={person.user_id} value={person.user_id}>{person.full_name}</option>)}</select>
        <label className={`inline-flex cursor-pointer items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground ${busy ? "pointer-events-none opacity-50" : ""}`}><Upload className="mr-2 h-4 w-4" /> Importar planilha CSV<input type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => { void importSpreadsheet(event.target.files?.[0]); event.target.value = ""; }} /></label>
        <p className="text-xs text-muted-foreground lg:col-span-3">Aceita CSV exportado pelo Excel ou Google Planilhas, com vírgula ou ponto e vírgula. Até 10.000 linhas e 6 MB por arquivo; a gravação ocorre em lotes de 100 para não sobrecarregar o Supabase.</p>
      </div>

      <div className="grid gap-2 lg:grid-cols-[minmax(220px,1fr)_minmax(220px,1fr)_minmax(170px,.7fr)_minmax(170px,.7fr)_auto]">
        <select className="rounded-md border bg-background px-3 py-2 text-sm" value={selectedListId} onChange={(event) => { setSelectedListId(event.target.value); setSelectedProspect(null); }}><option value="">Selecione uma lista</option>{lists.map((list) => <option key={list.id} value={list.id}>{list.status === "archived" ? "[Arquivada] " : ""}{list.name} ({list.row_count})</option>)}</select>
        <div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nome, loja, cidade ou telefone" /></div>
        <select className="rounded-md border bg-background px-3 py-2 text-sm" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">Todos os status</option>{STATUS_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
        <select className="rounded-md border bg-background px-3 py-2 text-sm" value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="all">Toda a equipe</option><option value="unassigned">Sem responsável</option>{assignees.map((person) => <option key={person.user_id} value={person.user_id}>{person.full_name}</option>)}</select>
        <Button variant="outline" disabled={!selectedList || busy} onClick={toggleArchive}>{selectedList?.status === "archived" ? <RotateCcw className="mr-2 h-4 w-4" /> : <Archive className="mr-2 h-4 w-4" />}{selectedList?.status === "archived" ? "Reativar" : "Arquivar"}</Button>
        <Button variant="destructive" disabled={!selectedList || busy} onClick={isPrincipal ? deleteDirectly : requestDelete}><Trash2 className="mr-2 h-4 w-4" />{isPrincipal ? "Excluir lista" : "Solicitar exclusão"}</Button>
      </div>

      {isPrincipal && deleteRequests.length > 0 && <div className="rounded-xl border p-3 space-y-2"><strong>Solicitações de exclusão pendentes</strong>{deleteRequests.map(r=><div key={r.id} className="flex flex-wrap items-center gap-2 text-sm"><span className="flex-1">{r.whatsapp_prospect_lists?.name || r.list_id} — {r.reason}</span><Button size="sm" variant="destructive" disabled={busy} onClick={()=>decideDelete(r.id,true)}>Aprovar e excluir</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>decideDelete(r.id,false)}>Rejeitar</Button></div>)}</div>}

      {selectedListId && <div className="flex flex-wrap gap-2"><Button onClick={claimNext} disabled={busy || !selectedList || selectedList.status !== "active"}>Assumir próximo contato livre</Button><select aria-label="Filtrar cidade" className="rounded-md border bg-background px-3 py-2 text-sm" value={cityFilter} onChange={(event) => setCityFilter(event.target.value)}><option value="all">Todas as cidades</option>{cities.map((city) => <option key={city} value={city}>{city}</option>)}</select></div>}
      {selectedListId && <div className="flex flex-wrap gap-2 text-xs"><span className="rounded-full bg-primary/10 px-3 py-1 font-medium">{total} encontrados</span>{STATUS_OPTIONS.map((item) => counts[item.value] ? <span key={item.value} className="rounded-full bg-muted px-3 py-1">{item.label}: {counts[item.value]}</span> : null)}</div>}

      <div className="grid min-h-[480px] gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="overflow-auto rounded-xl border">
          <table className="w-full min-w-[820px] text-left text-sm"><thead className="sticky top-0 bg-muted"><tr><th className="p-3">Estabelecimento</th><th className="p-3">Telefone</th><th className="p-3">Cidade / segmento</th><th className="p-3">Status</th><th className="p-3">Responsável</th><th className="p-3">Ações</th></tr></thead><tbody>
            {prospects.map((prospect) => <tr key={prospect.id} className={`border-t ${selectedProspect?.id === prospect.id ? "bg-primary/5" : ""}`}>
              <td className="p-3"><strong>{prospect.establishment || prospect.name}</strong>{prospect.establishment && prospect.name !== prospect.establishment && <small className="block text-muted-foreground">{prospect.name}</small>}</td>
              <td className="p-3">{prospect.phone_number ? `+${prospect.phone_number}` : "Sem número"}</td>
              <td className="p-3">{[prospect.city, prospect.segment].filter(Boolean).join(" · ") || "—"}</td>
              <td className="p-3"><span className="rounded-full bg-muted px-2 py-1 text-xs">{statusLabel(prospect.contact_status)}</span></td>
              <td className="p-3">{assignees.find((person) => person.user_id === prospect.assigned_to)?.full_name || "Sem responsável"}</td>
              <td className="p-3"><div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy || !canUseWhatsApp(prospect) || prospect.assigned_to !== currentUserId} onClick={() => saveContact(prospect)}><UserPlus className="mr-1 h-4 w-4" /> Salvar contato</Button>
                <Button size="sm" disabled={busy || !canUseWhatsApp(prospect) || prospect.assigned_to !== currentUserId} onClick={() => openWhatsApp(prospect)}><MessageCircle className="mr-1 h-4 w-4" /> WhatsApp</Button><Button size="sm" variant="outline" disabled={busy || !prospect.phone_number || prospect.assigned_to !== currentUserId} onClick={() => openExternalWhatsApp(prospect)}>WhatsApp externo</Button>
                <Button size="sm" variant="outline" disabled={busy || prospect.assigned_to !== currentUserId || !prospect.phone_number} onClick={() => void copyForExternalCall(prospect)}><Copy className="mr-1 h-4 w-4" /> Copiar número</Button>
                <Button size="sm" variant="outline" disabled={busy || prospect.assigned_to !== currentUserId} onClick={() => setSelectedProspect({ ...prospect })}>Registrar resultado</Button>
              </div></td>
            </tr>)}
            {!prospects.length && <tr><td colSpan={6} className="p-10 text-center text-muted-foreground">{selectedListId ? "Nenhum estabelecimento encontrado com estes filtros." : "Importe ou selecione uma lista para começar."}</td></tr>}
          </tbody></table>
        </div>

        <aside className="rounded-xl border p-4">
          {selectedProspect ? <div className="space-y-3"><div><strong>{selectedProspect.establishment || selectedProspect.name}</strong><p className="text-xs text-muted-foreground">Linha {selectedProspect.source_row} da planilha · {selectedProspect.phone_number ? `+${selectedProspect.phone_number}` : "sem telefone"}</p></div><label className="block text-sm">Resultado<select className="mt-1 w-full rounded-md border bg-background px-3 py-2" value={selectedProspect.contact_status} onChange={(event) => setSelectedProspect((current) => current ? { ...current, contact_status: event.target.value as ProspectStatus } : current)}>{STATUS_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><label className="block text-sm">Responsável<select className="mt-1 w-full rounded-md border bg-background px-3 py-2" value={selectedProspect.assigned_to || ""} onChange={(event) => setSelectedProspect((current) => current ? { ...current, assigned_to: event.target.value || null } : current)}><option value="">Sem responsável</option>{assignees.map((person) => <option key={person.user_id} value={person.user_id}>{person.full_name}</option>)}</select></label>{selectedProspect.contact_status === "follow_up" && <label className="block text-sm">Retornar em<Input className="mt-1" type="datetime-local" value={selectedProspect.follow_up_at ? new Date(selectedProspect.follow_up_at).toISOString().slice(0, 16) : ""} onChange={(event) => setSelectedProspect((current) => current ? { ...current, follow_up_at: event.target.value || null } : current)} /></label>}<label className="block text-sm">Observações<Textarea className="mt-1 min-h-32" maxLength={5000} value={selectedProspect.notes} onChange={(event) => setSelectedProspect((current) => current ? { ...current, notes: event.target.value } : current)} placeholder="Resumo da abordagem, objeções e próximo passo" /></label>{Object.keys(selectedProspect.details || {}).length > 0 && <details className="rounded-lg bg-muted/50 p-3 text-xs"><summary className="cursor-pointer font-medium">Outras colunas importadas</summary><div className="mt-2 space-y-1">{Object.entries(selectedProspect.details).map(([key, value]) => <p key={key}><strong>{key}:</strong> {value}</p>)}</div></details>}<div className="grid gap-2"><Button disabled={busy} onClick={saveProspect}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Registrar resultado</Button><Button variant="outline" disabled={busy || !canUseWhatsApp(selectedProspect) || selectedProspect.assigned_to !== currentUserId} onClick={() => openWhatsApp(selectedProspect)}><MessageCircle className="mr-2 h-4 w-4" /> Abrir no WhatsApp</Button><Button variant="outline" disabled={busy || !selectedProspect.phone_number || selectedProspect.assigned_to !== currentUserId} onClick={() => openExternalWhatsApp(selectedProspect)}>WhatsApp externo</Button><Button variant="outline" disabled={busy || !canUseWhatsApp(selectedProspect) || selectedProspect.assigned_to !== currentUserId} onClick={() => saveContact(selectedProspect)}><UserPlus className="mr-2 h-4 w-4" /> Salvar contato no CRM</Button><Button variant="outline" disabled={!selectedProspect.phone_number || busy} onClick={() => void copyForExternalCall(selectedProspect)}><Copy className="mr-2 h-4 w-4" /> Copiar para ligação externa</Button><p className="text-xs text-muted-foreground">Ligações realizadas fora do sistema, pelo celular. Depois da ligação, selecione o resultado e registre as observações. Número sem WhatsApp mantém a ficha na prospecção, mas não pode abrir conversa.</p></div></div> : <div className="grid h-full min-h-48 place-items-center text-center text-sm text-muted-foreground">Selecione “Registrar resultado” em um estabelecimento para anotar o resultado e o próximo passo.</div>}
        </aside>
      </div>
      {busy && <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Processando em lotes para proteger o banco…</p>}
    </section>
  );
}
