import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CheckCheck,
  BriefcaseBusiness,
  CircleCheckBig,
  ChevronLeft,
  Clock3,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Kanban,
  Mic,
  Paperclip,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Square,
  UserRoundCheck,
  Users,
  Download,
  Upload,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BrandLoading } from "@/components/BrandLoading";
import { useAccess } from "@/lib/access-context";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { ProspectingCallCenter } from "@/components/whatsapp/ProspectingCallCenter";
import {
  fileAsDataUrl,
  loadConversations,
  loadMessages,
  signedMediaUrl,
  WhatsAppConversation,
  WhatsAppMessage,
  WhatsAppSettings,
  WhatsAppAdminRequest,
  WhatsAppDocument,
  whatsappAction,
} from "@/services/whatsappService";

const STAGES = [
  { id: "new", label: "Novos", color: "bg-sky-500" },
  { id: "in_progress", label: "Em atendimento", color: "bg-emerald-500" },
  { id: "waiting_customer", label: "Aguardando cliente", color: "bg-amber-500" },
  { id: "follow_up", label: "Retorno agendado", color: "bg-violet-500" },
  { id: "won", label: "Concluídos", color: "bg-teal-600" },
  { id: "closed", label: "Encerrados", color: "bg-slate-500" },
] as const;

const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const NOTIFICATION_PREFERENCE_KEY = "cidade-express:whatsapp-notifications";

function initialNotificationPreference() {
  try {
    return window.localStorage.getItem(NOTIFICATION_PREFERENCE_KEY) !== "off";
  } catch {
    return true;
  }
}

// Variações contextualizadas; rascunhos somente, sem envio automático.
const SALES_SCRIPTS = [
  { category: "Primeiro contato", label: "Recepção consultiva", variants: [
    "Olá{nome}! Tudo bem? Sou da equipe Cidade Express. Queria apresentar o Cidade Express{empresa}. Posso entender como vocês trabalham hoje para te orientar melhor?",
    "Oi{nome}! Que bom falar com você. Aqui é do Cidade Express. Hoje faria sentido conhecer uma solução para organizar pedidos e entregas{nichoPergunta}?",
    "Olá{nome}! Seja bem-vindo(a). Antes de te apresentar o Cidade Express, me conta: o que você gostaria de melhorar{empresa}?",
  ] },
  { category: "Diagnóstico", label: "Descobrir a dificuldade", variants: [
    "{saudacao}Como vocês organizam os pedidos e entregas atualmente{empresa}? O que mais consome tempo da equipe?",
    "{saudacao}Pensando na sua operação{nichoContexto}, a maior dificuldade hoje é controlar pedidos, encontrar entregadores ou acompanhar as entregas?",
    "{saudacao}Para te indicar o melhor caminho, gostaria de entender o que funciona bem hoje e o que você gostaria de simplificar{empresa}.",
  ] },
  { category: "Diagnóstico", label: "Entender volume", variants: [
    "{saudacao}Em um dia comum, quantos pedidos ou entregas vocês fazem{empresa}?",
    "{saudacao}Vocês têm mais movimento em quais horários{nichoContexto}? Isso me ajuda a entender o ritmo da operação.",
    "{saudacao}Hoje as entregas são realizadas por equipe própria, parceiros ou de outra forma?",
  ] },
  { category: "Apresentação", label: "Demonstrar o valor", variants: [
    "{saudacao}O Cidade Express foi pensado para facilitar a organização de pedidos e entregas. Posso te mostrar como isso pode se encaixar no dia a dia{empresa}?",
    "{saudacao}Quero te apresentar um jeito de centralizar o acompanhamento dos pedidos e das entregas{nichoContexto}. Gostaria de ver uma demonstração?",
    "{saudacao}Pelo que conversamos, acredito que vale conhecer o fluxo do Cidade Express na prática. Posso te explicar em etapas, sem compromisso?",
  ] },
  { category: "Objeções", label: "Cliente achou caro", variants: [
    "{saudacao}Entendo a preocupação com os custos. Posso comparar com a forma como você organiza as entregas hoje para avaliarmos se faz sentido?",
    "{saudacao}Faz sentido analisar o investimento com cuidado. Qual parte do custo mais pesa na sua decisão?",
    "{saudacao}Antes de decidir, que tal avaliarmos juntos onde a rotina{empresa} poderia ganhar tempo e organização?",
  ] },
  { category: "Objeções", label: "Cliente vai pensar", variants: [
    "{saudacao}Claro, fique à vontade! Tem algum ponto que você gostaria de esclarecer antes de avaliar?",
    "{saudacao}Sem problemas. Posso te enviar um resumo do funcionamento para ajudar na sua decisão?",
    "{saudacao}Combinado. O que seria mais importante para você confirmar antes de dar o próximo passo?",
  ] },
  { category: "Fechamento", label: "Próximo passo", variants: [
    "{saudacao}Se fizer sentido para você, podemos combinar uma demonstração do Cidade Express{empresa}?",
    "{saudacao}Quer que eu te explique os próximos passos para começar a usar a plataforma?",
    "{saudacao}Podemos avançar para a próxima etapa? Me diga o melhor momento para conversarmos.",
  ] },
  { category: "Pós-atendimento", label: "Retorno sem pressão", variants: [
    "Olá{nome}! Passando para saber se ficou alguma dúvida sobre o Cidade Express. Estou por aqui quando precisar.",
    "Oi{nome}! Tudo certo? Queria saber se você conseguiu avaliar nossa conversa. Posso ajudar em algum ponto?",
    "Olá{nome}! Só retomando nosso contato: ficou algo pendente sobre o Cidade Express{empresa}?",
  ] },
] as const;

function composeSalesMessage(template: string, customer: string, establishment: string, niche: string): string {
  const name = customer.trim() && !/^\+?\d[\d\s-]+$/.test(customer.trim()) ? `, ${customer.trim().split(/\s+/)[0]}` : "";
  const business = establishment.trim();
  const sector = niche.trim();
  return template.replace(/\{(nome|empresa|nichoPergunta|nichoContexto|saudacao)\}/g, (_match, token: string) => ({
    nome: name,
    empresa: business ? ` na operação da empresa ${business}` : "",
    nichoPergunta: sector ? ` em negócios do segmento de ${sector}` : "",
    nichoContexto: sector ? ` no segmento de ${sector}` : "",
    saudacao: name ? `Olá${name}! ` : "",
  }[token] || "")).replace(/ {2,}/g, " ").trim();
}

// Contexto resumido exclusivamente das mensagens carregadas desta conversa.
// Não altera dados cadastrais, não cria fatos e não treina modelo com dados pessoais.
function conversationSalesContext(messages: WhatsAppMessage[]) {
  const recent = messages.filter((item) => item.direction === "inbound").slice(-25);
  const content = recent.map((item) => `${item.body || ""} ${item.caption || ""}`).join(" ").toLocaleLowerCase("pt-BR");
  const interests = [
    { pattern: /preço|valor|quanto custa|mensalidade|taxa|custo/, label: "custos e condições" },
    { pattern: /motoboy|entregador|entrega|frete|rota/, label: "organização de entregas" },
    { pattern: /demonstra|teste|ver funcionando|como funciona/, label: "demonstração da plataforma" },
    { pattern: /pedido|venda|cliente|atendimento/, label: "pedidos e atendimento" },
  ].filter(({ pattern }) => pattern.test(content)).map(({ label }) => label);
  const objections = /não tenho interesse|nao tenho interesse|pare de mandar|não quero/.test(content);
  return { interests, objections, recentCount: recent.length };
}

function salesSignals(messages: WhatsAppMessage[]) {
  const inbound = messages.filter((m) => m.direction === "inbound");
  const content = inbound.map((m) => `${m.body || ""} ${m.caption || ""}`).join(" ").toLocaleLowerCase("pt-BR");
  let score = Math.min(30, inbound.length * 6);
  if (/preço|valor|quanto custa|taxa|plano|mensalidade/.test(content)) score += 20;
  if (/como funciona|demonstra|quero saber|tenho interesse|cadastro/.test(content)) score += 20;
  if (/quero contratar|fechar|começar|implantar|assinar/.test(content)) score += 30;
  if (/não tenho interesse|nao tenho interesse|pare de mandar|não quero/.test(content)) score -= 35;
  score = Math.max(0, Math.min(100, score));
  return { score, label: score >= 70 ? "Quente" : score >= 35 ? "Morno" : "Frio", observation: "Estimativa por palavras e interação; confirme a intenção com o cliente." };
}

function normalizeCommandSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}

function documentCommand(document: WhatsAppDocument) {
  const source = document.trigger_keywords.find((keyword) => keyword.trim()) || document.name;
  return normalizeCommandSearch(source).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}


const DEFAULT_SETTINGS: WhatsAppSettings = {
  show_sender_name: true,
  outside_hours_enabled: false,
  outside_hours_message: "Olá! Recebemos sua mensagem fora do nosso horário de atendimento. Retornaremos assim que a equipe estiver disponível.",
  business_timezone: "America/Sao_Paulo",
  business_hours: Object.fromEntries(Array.from({ length: 7 }, (_, day) => [String(day), {
    enabled: day > 0,
    start: "08:00",
    end: day === 6 ? "12:00" : "18:00",
    lunch_enabled: day > 0 && day < 6,
    lunch_start: "12:00",
    lunch_end: "13:00",
  }])),
  lunch_enabled: false,
  lunch_message: "Olá! Nossa equipe está em horário de almoço. Retornaremos assim que o atendimento for retomado.",
  unanswered_enabled: false,
  unanswered_minutes: 30,
  unanswered_action: "notify",
  unanswered_message: "Olá! Seu atendimento continua aberto e nossa equipe retornará em breve.",
  document_trigger_enabled: false,
  ai_enabled: false,
  ai_model: "grok-4.7",
  ai_follow_up_enabled: false,
  ai_remarketing_enabled: false,
  remarketing_after_days: 30,
  ai_scheduling_enabled: false,
  ai_system_prompt: "Responda em português do Brasil, de forma profissional, curta e honesta. Nunca invente preços, prazos ou políticas.",
};

interface Assignee {
  user_id: string;
  full_name: string;
  email: string;
}

interface ConnectionState {
  status: string;
  phone_number?: string | null;
  profile_name?: string | null;
}

function qrImage(value: unknown): string | null {
  if (typeof value === "string" && value.length > 100) {
    return value.startsWith("data:image") ? value : `data:image/png;base64,${value}`;
  }
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return qrImage(object.base64 || object.qrcode || object.qr || object.code);
  }
  return null;
}

function contactName(conversation: WhatsAppConversation) {
  const candidates = [conversation.whatsapp_contacts?.display_name, conversation.whatsapp_contacts?.push_name, conversation.display_name];
  return candidates.find((name) => name?.trim() && !/^(você|voce|you|me|eu)$/i.test(name.trim())) ||
    conversation.whatsapp_contacts?.phone_number || conversation.remote_jid.split("@")[0];
}

function messageLabel(type: WhatsAppMessage["message_type"]) {
  return ({ image: "Imagem", audio: "Áudio", video: "Vídeo", document: "Documento", sticker: "Figurinha", contact: "Contato", location: "Localização", unknown: "Mensagem" } as Record<string, string>)[type] || "Mensagem";
}

function MessageMedia({ message }: { message: WhatsAppMessage }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!message.media_path) return;
    signedMediaUrl(message.media_path).then((signed) => {
      if (alive) setUrl(signed);
    });
    return () => { alive = false; };
  }, [message.media_path]);
  if (!message.media_path) return ["text", "unknown", "contact", "location"].includes(message.message_type) ? null : (
    <p className="text-xs opacity-70">{messageLabel(message.message_type)} sem arquivo disponível no histórico. O conteúdo pode não ter sido recuperado pela integração.</p>
  );
  if (!url) return <Loader2 className="h-4 w-4 animate-spin" />;
  if (["image", "sticker"].includes(message.message_type)) {
    return <img src={url} alt={message.caption || "Imagem recebida"} className="max-h-80 max-w-full rounded-lg object-contain" />;
  }
  if (message.message_type === "audio") return <audio controls preload="metadata" src={url} className="max-w-full" />;
  if (message.message_type === "video") return <video controls preload="metadata" src={url} className="max-h-80 max-w-full rounded-lg" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 underline">
      <FileText className="h-4 w-4" /> {message.file_name || "Abrir documento"}
    </a>
  );
}

function MessageBubble({ message }: { message: WhatsAppMessage }) {
  const outbound = message.direction === "outbound";
  return (
    <article className={`flex ${outbound ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] space-y-1 rounded-2xl px-3 py-2 shadow-sm ${outbound ? "bg-primary text-primary-foreground" : "border bg-card"}`}>
        {outbound && (
          <p className="text-[11px] font-semibold opacity-80">
            {message.sent_by_name || "Equipe Cidade Express"}
          </p>
        )}
        <MessageMedia message={message} />
        {message.body && <p className="whitespace-pre-wrap break-words text-sm">{message.body}</p>}
        {message.caption && <p className="whitespace-pre-wrap break-words text-sm">{message.caption}</p>}
        <div className="flex items-center justify-end gap-1 text-[10px] opacity-70">
          {new Date(message.message_timestamp).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
          {outbound && <CheckCheck className={`h-3 w-3 ${message.delivery_status === "read" ? "text-sky-300" : ""}`} />}
          {message.delivery_status === "failed" && <span>Falhou</span>}
        </div>
      </div>
    </article>
  );
}

export default function WhatsAppCRM() {
  const access = useAccess();
  const [searchParams] = useSearchParams();
  const [connection, setConnection] = useState<ConnectionState>({ status: "unknown" });
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [conversations, setConversations] = useState<WhatsAppConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const [scriptCategory, setScriptCategory] = useState("Todos");
  const [salesContext, setSalesContext] = useState({ customer: "", establishment: "", niche: "" });
  const [scriptVariations, setScriptVariations] = useState<Record<string, number>>({});
  const [salesPanel, setSalesPanel] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(initialNotificationPreference);
  const notificationAudio = useRef<AudioContext | null>(null);
  const notificationSeen = useRef(new Map<string, string>());
  const notificationsReady = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showConversationContact, setShowConversationContact] = useState(false);
  const [conversationContactName, setConversationContactName] = useState("");
  const [newContact, setNewContact] = useState({ name: "", phone: "" });
  const [notes, setNotes] = useState("");
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [tags, setTags] = useState("");
  const [crmStage, setCrmStage] = useState("new");
  const [priority, setPriority] = useState(0);
  const [followUpAt, setFollowUpAt] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [settings, setSettings] = useState<WhatsAppSettings>(DEFAULT_SETTINGS);
  const [requests, setRequests] = useState<WhatsAppAdminRequest[]>([]);
  const [documents, setDocuments] = useState<WhatsAppDocument[]>([]);
  const [documentDraft, setDocumentDraft] = useState({ name: "", keywords: "" });
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [slashSelection, setSlashSelection] = useState(0);
  const [activeView, setActiveView] = useState<"inbox" | "kanban" | "settings" | "requests" | "contacts" | "prospecting">("inbox");
  const [contactRows, setContactRows] = useState<Array<{ id: string; phone_number: string; display_name: string | null; push_name: string | null; notes: string | null; tags: string[] }>>([]);
  const [contactSearch, setContactSearch] = useState("");
  const [editingContact, setEditingContact] = useState<{ id: string; name: string; phone: string } | null>(null);
  const [newNote, setNewNote] = useState("");
  const [mobilePane, setMobilePane] = useState<"list" | "chat" | "details">("list");
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const recorderStream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const bottom = useRef<HTMLDivElement | null>(null);

  const lead = useMemo(() => salesSignals(messages), [messages]);
  const learnedContext = useMemo(() => conversationSalesContext(messages), [messages]);

  const selected = useMemo(
    () => conversations.find((conversation) => conversation.id === selectedId) || null,
    [conversations, selectedId],
  );
  useEffect(() => {
    const requested = searchParams.get("conversation");
    if (requested && /^[0-9a-f-]{36}$/i.test(requested) && conversations.some((item) => item.id === requested)) {
      setSelectedId(requested);
      setActiveView("inbox");
      setMobilePane("chat");
    }
  }, [conversations, searchParams]);

  const slashQuery = useMemo(() => {
    const match = text.match(/^\s*\/(.*)$/s);
    return match ? normalizeCommandSearch(match[1]) : null;
  }, [text]);

  const slashDocuments = useMemo(() => {
    if (slashQuery === null) return [];
    return documents.filter((document) => {
      if (!document.active) return false;
      if (!slashQuery) return true;
      const searchable = normalizeCommandSearch([
        document.name,
        document.description || "",
        documentCommand(document),
        ...document.trigger_keywords,
      ].join(" "));
      return searchable.includes(slashQuery);
    });
  }, [documents, slashQuery]);

  useEffect(() => {
    setSlashSelection(0);
  }, [slashQuery]);

  const prepareNotificationAudio = useCallback(async (force = false) => {
    if (!soundEnabled && !force) return;
    const AudioContextClass = window.AudioContext;
    if (!AudioContextClass) return;
    if (!notificationAudio.current || notificationAudio.current.state === "closed") {
      notificationAudio.current = new AudioContextClass();
    }
    if (notificationAudio.current.state === "suspended") {
      await notificationAudio.current.resume();
    }
  }, [soundEnabled]);

  useEffect(() => {
    try {
      window.localStorage.setItem(NOTIFICATION_PREFERENCE_KEY, soundEnabled ? "on" : "off");
    } catch {
      /* The browser can deny local storage in private/restricted contexts. */
    }
    if (!soundEnabled) return;
    const activate = () => {
      void prepareNotificationAudio().catch(() => undefined);
      if ("Notification" in window && Notification.permission === "default") {
        void Notification.requestPermission();
      }
      window.removeEventListener("pointerdown", activate);
      window.removeEventListener("keydown", activate);
    };
    window.addEventListener("pointerdown", activate, { once: true });
    window.addEventListener("keydown", activate, { once: true });
    return () => {
      window.removeEventListener("pointerdown", activate);
      window.removeEventListener("keydown", activate);
    };
  }, [prepareNotificationAudio, soundEnabled]);

  useEffect(() => () => {
    if (notificationAudio.current && notificationAudio.current.state !== "closed") {
      void notificationAudio.current.close();
    }
  }, []);

  useEffect(() => {
    if (!selected) return;
    const name = contactName(selected);
    setSalesContext({ customer: /^\+?\d[\d\s-]+$/.test(name) ? "" : name, establishment: "", niche: "" });
    setScriptVariations({});
  }, [selected?.id]);

  const chooseSalesScript = (script: (typeof SALES_SCRIPTS)[number]) => {
    const index = scriptVariations[script.label] || 0;
    const template = script.variants[index % script.variants.length];
    const draft = composeSalesMessage(template, salesContext.customer, salesContext.establishment, salesContext.niche);
    // Oferece foco na dúvida do cliente somente como sugestão — nunca acrescenta preços ou promessas.
    const focus = learnedContext.interests[0];
    const contextual = focus && script.category !== "Pós-atendimento" && !draft.toLocaleLowerCase("pt-BR").includes(focus)
      ? `${draft} Se preferir, podemos começar falando sobre ${focus}.` : draft;
    setText(contextual);
    setScriptVariations((previous) => ({ ...previous, [script.label]: index + 1 }));
  };

  const notifyIncoming = useCallback((next: WhatsAppConversation[]) => {
    const seen = notificationSeen.current;
    for (const c of next) {
      const key = c.last_message_at || "";
      if (!key) continue;
      const previous = seen.get(c.id);
      seen.set(c.id, key);
      if (!notificationsReady.current || !previous || previous === key || !c.unread_count) continue;
      const label = contactName(c);
      toast.info(`Nova mensagem de ${label}`);
      if (soundEnabled) {
        try {
          const ctx = notificationAudio.current;
          if (ctx?.state === "running") {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.frequency.value = 740;
            gain.gain.value = 0.035;
            osc.connect(gain); gain.connect(ctx.destination);
            osc.start(); osc.stop(ctx.currentTime + 0.13);
          }
        } catch { /* browsers can prevent audio without a prior click */ }
      }
      if (document.visibilityState === "hidden" && "Notification" in window && Notification.permission === "granted") {
        new Notification("Cidade Express • WhatsApp", { body: `Nova mensagem de ${label}`, tag: `ce-wa-${c.id}` });
      }
    }
    notificationsReady.current = true;
  }, [soundEnabled]);

  const enableNotifications = async () => {
    setSoundEnabled(true);
    await prepareNotificationAudio(true).catch(() => undefined);
    if ("Notification" in window && Notification.permission === "default") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") toast.info("Notificações visuais externas dependem da permissão do navegador.");
    }
    toast.success("Alertas habilitados permanentemente neste navegador.");
  };

  const disableNotifications = () => {
    setSoundEnabled(false);
    try { window.localStorage.setItem(NOTIFICATION_PREFERENCE_KEY, "off"); } catch { /* ignored */ }
    toast.info("Alertas sonoros desativados neste navegador.");
  };

  const refreshConversations = useCallback(async () => {
    const data = await loadConversations(search);
    setConversations(data);
    // A verificação do alerta ocorre separadamente do carregamento inicial.
    notifyIncoming(data);
    setSelectedId((current) => current && data.some((item) => item.id === current) ? current : data[0]?.id || null);
  }, [search, notifyIncoming]);

  const refreshContacts = useCallback(async () => {
    const result = await whatsappAction<{ contacts: typeof contactRows }>({ action: "list-contacts", search: contactSearch });
    setContactRows(result.contacts);
  }, [contactSearch]);

  useEffect(() => {
    if (activeView !== "contacts") return;
    const timer = window.setTimeout(() => void refreshContacts().catch((error) => toast.error((error as Error).message)), 250);
    return () => window.clearTimeout(timer);
  }, [activeView, refreshContacts]);

  const saveEditedContact = () => run(async () => {
    if (!editingContact) return;
    await whatsappAction({ action: "edit-contact", contactId: editingContact.id, name: editingContact.name, phone: editingContact.phone });
    setEditingContact(null);
    await Promise.all([refreshContacts(), refreshConversations()]);
    toast.success("Contato atualizado.");
  });

  const exportContacts = () => {
    const quote = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = ["nome,telefone,etiquetas,anotacoes", ...contactRows.map((contact) =>
      [contact.display_name || contact.push_name, contact.phone_number, (contact.tags || []).join(";"), contact.notes].map(quote).join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "cidade-express-contatos.csv"; anchor.click();
    URL.revokeObjectURL(url);
  };

  const importContacts = async (uploaded: File | undefined) => {
    if (!uploaded) return;
    // Importação conservadora: uma linha por contato, validando o WhatsApp e impedindo duplicação via upsert.
    const csv = await uploaded.text();
    const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).slice(1, 201);
    let saved = 0; let rejected = 0;
    for (const line of lines) {
      const fields = line.match(/(?:"(?:[^"]|"")*"|[^,]*)(?:,|$)/g)?.map((part) => part.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"')) || [];
      const phone = (fields[1] || "").replace(/\D/g, "");
      if (!phone) { rejected++; continue; }
      try { await whatsappAction({ action: "add-contact", name: fields[0] || phone, phone }); saved++; }
      catch { rejected++; }
    }
    await refreshContacts(); await refreshConversations();
    toast.info(`${saved} contatos importados; ${rejected} não importados. Máximo de 200 por arquivo.`);
  };

  const refreshMessages = useCallback(async () => {
    if (!selectedId) { setMessages([]); return; }
    setMessages(await loadMessages(selectedId));
  }, [selectedId]);

  const refreshStatus = useCallback(async () => {
    const result = await whatsappAction<{ instance: ConnectionState }>({ action: "status" });
    setConnection(result.instance);
  }, []);

  // A caixa de entrada não deve aguardar funções administrativas/IA para renderizar.
  useEffect(() => {
    let alive = true;
    void refreshConversations()
      .catch((error) => toast.error((error as Error).message))
      .finally(() => { if (alive) setLoading(false); });
    const background = <T,>(task: Promise<T>, apply: (value: T) => void) => {
      void task.then((value) => { if (alive) apply(value); })
        .catch((error) => console.warn("WhatsApp: consulta complementar indisponível", error));
    };
    background(whatsappAction<{ instance: ConnectionState }>({ action: "status" }), (value) => setConnection(value.instance));
    background(whatsappAction<{ assignees: Assignee[] }>({ action: "assignees" }), (value) => setAssignees(value.assignees));
    background(whatsappAction<{ settings: WhatsAppSettings }>({ action: "settings" }), (value) => setSettings(value.settings));
    background(whatsappAction<{ requests: WhatsAppAdminRequest[] }>({ action: "admin-requests" }), (value) => setRequests(value.requests));
    background(whatsappAction<{ documents: WhatsAppDocument[] }>({ action: "documents" }), (value) => setDocuments(value.documents));
    return () => { alive = false; };
  // Carregar a lista ao montar; buscas posteriores usam o efeito com debounce.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    refreshMessages().catch((error) => toast.error((error as Error).message));
    if (selectedId) void whatsappAction({ action: "mark-read", conversationId: selectedId });
  }, [refreshMessages, selectedId]);

  useEffect(() => {
    if (!selected) return;
    setNotes(selected.whatsapp_contacts?.notes || "");
    setMarketingOptIn(selected.whatsapp_contacts?.marketing_opt_in === true);
    setTags((selected.whatsapp_contacts?.tags || []).join(", "));
    setCrmStage(selected.crm_stage || "new");
    setPriority(selected.priority || 0);
    setFollowUpAt(selected.follow_up_at ? new Date(selected.follow_up_at).toISOString().slice(0, 16) : "");
    setAssignedTo(selected.assigned_to || "");
  }, [selected]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!search.trim()) return;
    const timer = window.setTimeout(() => void refreshConversations().catch(() => undefined), 350);
    return () => window.clearTimeout(timer);
  }, [search, refreshConversations]);

  useEffect(() => {
    // Agrupa eventos em rajadas: mensagens e alterações de conversa costumam chegar juntas.
    let listTimer: number | undefined;
    let messageTimer: number | undefined;
    const scheduleList = () => {
      if (listTimer !== undefined) window.clearTimeout(listTimer);
      listTimer = window.setTimeout(() => { void refreshConversations().catch(() => undefined); }, 450);
    };
    const scheduleMessages = () => {
      if (messageTimer !== undefined) window.clearTimeout(messageTimer);
      messageTimer = window.setTimeout(() => { void refreshMessages().catch(() => undefined); }, 250);
    };
    const channel = supabase.channel("internal-whatsapp-crm")
      .on("postgres_changes", { event: "*", schema: "public", table: "whatsapp_conversations" }, scheduleList)
      .on("postgres_changes", { event: "*", schema: "public", table: "whatsapp_messages" }, (change) => {
        const record = (change.new || change.old) as { conversation_id?: string };
        if (record.conversation_id === selectedId) scheduleMessages();
        scheduleList();
      }).subscribe();
    return () => {
      if (listTimer !== undefined) window.clearTimeout(listTimer);
      if (messageTimer !== undefined) window.clearTimeout(messageTimer);
      void supabase.removeChannel(channel);
    };
  }, [refreshConversations, refreshMessages, selectedId]);

  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await operation(); } catch (error) { toast.error((error as Error).message); } finally { setBusy(false); }
  };

  const initialize = () => run(async () => {
    const result = await whatsappAction<{ qrCode: unknown }>({ action: "initialize" });
    setQrCode(qrImage(result.qrCode));
    await refreshStatus();
    toast.success("Instância e webhook preparados.");
  });

  const connect = () => run(async () => {
    const result = await whatsappAction<{ qrCode: unknown }>({ action: "connect" });
    setQrCode(qrImage(result.qrCode));
    toast.success("Leia o QR Code no WhatsApp.");
  });

  const addContact = () => run(async () => {
    const result = await whatsappAction<{ conversation: WhatsAppConversation }>({
      action: "add-contact", phone: newContact.phone, name: newContact.name,
    });
    setShowAdd(false);
    setNewContact({ name: "", phone: "" });
    await refreshConversations();
    setSelectedId(result.conversation.id);
    setMobilePane("chat");
    toast.success("Contato salvo. O telefone foi validado no WhatsApp e duplicatas foram evitadas.");
  });

  const openContactChat = (contact: typeof contactRows[number]) => run(async () => {
    const result = await whatsappAction<{ conversation: { id: string } }>({
      action: "add-contact",
      name: contact.display_name || contact.push_name || contact.phone_number,
      phone: contact.phone_number,
    });
    await refreshConversations();
    setSelectedId(result.conversation.id);
    setActiveView("inbox");
    setMobilePane("chat");
    toast.success("Atendimento aberto com todo o histórico deste contato.");
  });

  useEffect(() => {
    if (!selected) { setShowConversationContact(false); return; }
    const name = selected.whatsapp_contacts?.display_name || selected.whatsapp_contacts?.push_name || selected.display_name || "";
    setConversationContactName(["você", "voce", "you", "me"].includes(name.trim().toLowerCase()) ? "" : name);
    setShowConversationContact(false);
  }, [selected?.id]);

  const saveConversationContact = () => run(async () => {
    if (!selected) return;
    const phone = selected.whatsapp_contacts?.phone_number || selected.remote_jid.split("@")[0];
    const name = conversationContactName.trim();
    if (!name) { toast.error("Informe o nome do contato."); return; }
    const action = selected.contact_id ? "edit-contact" : "add-contact";
    await whatsappAction({ action, contactId: selected.contact_id || undefined, phone, name });
    await refreshConversations();
    setShowConversationContact(false);
    toast.success("Contato salvo pelo número do WhatsApp, sem duplicar o cadastro.");
  });

  const sendMessage = () => run(async () => {
    if (!selected) return;
    let media: string | undefined;
    let messageType = "text";
    if (file) {
      if (file.size > 15 * 1024 * 1024) throw new Error("O anexo deve ter no máximo 15 MB.");
      media = await fileAsDataUrl(file);
      messageType = file.type.startsWith("image/") ? "image" : file.type.startsWith("audio/") ? "audio" : file.type.startsWith("video/") ? "video" : "document";
    }
    await whatsappAction({
      action: "send",
      requestId: crypto.randomUUID(),
      conversationId: selected.id,
      messageType,
      text,
      media,
      mimeType: file?.type,
      fileName: file?.name,
    });
    setText("");
    setFile(null);
    await Promise.all([refreshMessages(), refreshConversations()]);
  });

  const appendNote = () => run(async () => {
    if (!selected || !newNote.trim()) return;
    const result = await whatsappAction<{ notes: string }>({ action: "append-note", contactId: selected.contact_id, note: newNote });
    setNotes(result.notes);
    setNewNote("");
    await refreshConversations();
    toast.success("Anotação adicionada ao histórico do contato.");
  });

  const saveCrm = () => run(async () => {
    if (!selected) return;
    await whatsappAction({
      action: "update-crm",
      conversationId: selected.id,
      contactId: selected.contact_id,
      stage: crmStage,
      priority,
      followUpAt: followUpAt ? new Date(followUpAt).toISOString() : null,
      assignedTo: assignedTo || null,
      tags: tags.split(","),
      marketingOptIn,
    });
    await refreshConversations();
    toast.success("CRM atualizado.");
  });

  const setKanbanVisibility = (visible: boolean) => run(async () => {
    if (!selected) return;
    await whatsappAction({
      action: "set-kanban-visibility",
      conversationId: selected.id,
      visible,
    });
    setConversations((current) => current.map((item) => item.id === selected.id
      ? { ...item, kanban_visible: visible }
      : item));
    toast.success(visible ? "Atendimento adicionado ao Kanban." : "Atendimento removido do Kanban.");
  });

  const finishConversation = () => {
    if (!selected || !window.confirm("Finalizar este atendimento? Ele sairá do painel, mas todo o histórico será preservado.")) return;
    run(async () => {
      const finishedId = selected.id;
      await whatsappAction({ action: "finish-conversation", conversationId: finishedId });
      setMessages([]);
      setMobilePane("list");
      await refreshConversations();
      toast.success("Atendimento finalizado. Uma nova mensagem reabrirá a conversa com todo o histórico.");
    });
  };

  const moveConversation = (conversation: WhatsAppConversation, stage: string) => run(async () => {
    await whatsappAction({
      action: "update-crm",
      conversationId: conversation.id,
      contactId: conversation.contact_id,
      stage,
      priority: conversation.priority || 0,
      followUpAt: conversation.follow_up_at,
      assignedTo: conversation.assigned_to,
      notes: conversation.whatsapp_contacts?.notes || "",
      tags: conversation.whatsapp_contacts?.tags || [],
      marketingOptIn: conversation.whatsapp_contacts?.marketing_opt_in === true,
    });
    setConversations((current) => current.map((item) => item.id === conversation.id ? { ...item, crm_stage: stage as WhatsAppConversation["crm_stage"] } : item));
  });

  const saveSettings = () => run(async () => {
    await whatsappAction({
      action: "update-settings",
      showSenderName: settings.show_sender_name,
      outsideHoursEnabled: settings.outside_hours_enabled,
      outsideHoursMessage: settings.outside_hours_message,
      businessTimezone: settings.business_timezone,
      businessHours: settings.business_hours,
      lunchEnabled: settings.lunch_enabled,
      lunchMessage: settings.lunch_message,
      unansweredEnabled: settings.unanswered_enabled,
      unansweredMinutes: settings.unanswered_minutes,
      unansweredAction: settings.unanswered_action,
      unansweredMessage: settings.unanswered_message,
      documentTriggerEnabled: settings.document_trigger_enabled,
      aiEnabled: settings.ai_enabled,
      aiModel: settings.ai_model,
      aiFollowUpEnabled: settings.ai_follow_up_enabled,
      aiRemarketingEnabled: settings.ai_remarketing_enabled,
      remarketingAfterDays: settings.remarketing_after_days,
      aiSchedulingEnabled: settings.ai_scheduling_enabled,
      aiSystemPrompt: settings.ai_system_prompt,
    });
    toast.success("Automações salvas.");
  });

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorderStream.current = stream;
      const preferred = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm"]
        .find((type) => MediaRecorder.isTypeSupported(type));
      const mediaRecorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      chunks.current = [];
      mediaRecorder.ondataavailable = (event) => { if (event.data.size) chunks.current.push(event.data); };
      mediaRecorder.onstop = () => {
        const mime = mediaRecorder.mimeType.split(";")[0] || "audio/webm";
        const extension = mime.includes("ogg") ? "ogg" : "webm";
        setFile(new File(chunks.current, `audio-${Date.now()}.${extension}`, { type: mime }));
        recorderStream.current?.getTracks().forEach((track) => track.stop());
        recorderStream.current = null;
        setRecording(false);
      };
      recorder.current = mediaRecorder;
      mediaRecorder.start();
      setRecording(true);
    } catch {
      toast.error("Permita o uso do microfone para gravar áudio.");
    }
  };

  const requestAdminAction = (requestType: WhatsAppAdminRequest["request_type"]) => run(async () => {
    if (!selected) return;
    const reason = window.prompt("Descreva o motivo para análise do Administrador Principal:")?.trim();
    if (!reason) return;
    await whatsappAction({ action: "request-admin-action", requestType, reason, conversationId: selected.id, contactId: selected.contact_id });
    const result = await whatsappAction<{ requests: WhatsAppAdminRequest[] }>({ action: "admin-requests" });
    setRequests(result.requests);
    toast.success("Solicitação enviada ao Administrador Principal.");
  });

  const reviewRequest = (requestId: string, decision: "approved" | "rejected") => run(async () => {
    const note = window.prompt(decision === "approved" ? "Observação da aprovação (opcional):" : "Informe o motivo da rejeição:") || "";
    await whatsappAction({ action: "review-admin-request", requestId, decision, note });
    const result = await whatsappAction<{ requests: WhatsAppAdminRequest[] }>({ action: "admin-requests" });
    setRequests(result.requests);
    await refreshConversations();
  });

  const saveDocument = () => run(async () => {
    if (!documentFile) throw new Error("Selecione um PDF.");
    await whatsappAction({ action: "save-document", name: documentDraft.name || documentFile.name, triggerKeywords: documentDraft.keywords.split(","), fileName: documentFile.name, mimeType: documentFile.type, media: await fileAsDataUrl(documentFile) });
    const result = await whatsappAction<{ documents: WhatsAppDocument[] }>({ action: "documents" });
    setDocuments(result.documents); setDocumentFile(null); setDocumentDraft({ name: "", keywords: "" });
    toast.success("Documento disponível para a equipe e gatilhos.");
  });

  const sendStoredDocument = (documentId: string, fromSlashCommand = false) => run(async () => {
    if (!selected || !documentId) return;
    await whatsappAction({ action: "send-document", conversationId: selected.id, documentId });
    if (fromSlashCommand) setText("");
    await refreshMessages();
    const sentDocument = documents.find((document) => document.id === documentId);
    toast.success(sentDocument ? `${sentDocument.name} enviado com sucesso.` : "PDF enviado com sucesso.");
  });

  const openConversation = (id: string) => {
    setSelectedId(id);
    setActiveView("inbox");
    setMobilePane("chat");
  };

  const updateBusinessDay = (day: number, patch: Partial<WhatsAppSettings["business_hours"][string]>) => {
    setSettings((current) => ({
      ...current,
      business_hours: {
        ...current.business_hours,
        [String(day)]: { ...current.business_hours[String(day)], ...patch },
      },
    }));
  };

  if (loading) return <BrandLoading label="Preparando seus atendimentos" />;

  return (
    <main className="mx-auto w-full max-w-[1700px] space-y-4 px-3 py-3 sm:px-5 sm:py-5">
      <header className="rounded-2xl border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold sm:text-2xl"><MessageCircle className="text-emerald-500" /> WhatsApp e CRM</h1>
            <p className="text-xs text-muted-foreground sm:text-sm">Atendimento interno, funil comercial e trabalho em campo</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`flex items-center gap-2 rounded-full px-3 py-1 text-xs sm:text-sm ${connection.status === "open" ? "bg-emerald-100 text-emerald-800" : "bg-muted"}`}>
              {connection.status === "open" ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
              {connection.status === "open" ? `Conectado${connection.phone_number ? ` · +${connection.phone_number}` : ""}` : "Desconectado"}
            </span>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void refreshStatus()}><RefreshCw className="h-4 w-4 sm:mr-2" /><span className="hidden sm:inline">Atualizar</span></Button>
            {access.principal && <Button variant="outline" size="sm" disabled={busy} onClick={initialize}>Preparar</Button>}
            {access.principal && <Button size="sm" disabled={busy} onClick={connect}>Conectar</Button>}
          </div>
        </div>
        <nav className="mt-4 flex max-w-full gap-1 overflow-x-auto rounded-xl bg-muted p-1 [scrollbar-width:thin]" aria-label="Áreas do CRM">
          {([
            ["inbox", "Conversas", MessageCircle],
            ["kanban", "Kanban", Kanban],
            ["contacts", "Contatos", Users],
            ["prospecting", "Prospecção", BriefcaseBusiness],
            ...(access.principal ? [["settings", "Automações", Settings2] as const] : []),
            ["requests", "Solicitações", ShieldCheck],
          ] as const).map(([id, label, Icon]) => (
            <button key={id} onClick={() => setActiveView(id)} className={`flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-3 text-xs font-medium transition sm:text-sm ${activeView === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}>
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </nav>
      </header>

      {qrCode && connection.status !== "open" && (
        <section className="flex flex-col items-center gap-4 rounded-2xl border bg-card p-4 sm:flex-row sm:items-start">
          <img src={qrCode} alt="QR Code para conectar o WhatsApp" className="h-52 w-52 rounded-xl border bg-white p-2 sm:h-56 sm:w-56" />
          <div className="max-w-md space-y-2"><h2 className="font-semibold">Conecte o aparelho</h2><p className="text-sm text-muted-foreground">No WhatsApp, abra Aparelhos conectados, escolha Conectar um aparelho e leia este QR Code.</p></div>
        </section>
      )}

      {activeView === "contacts" && (
        <section className="space-y-4 rounded-2xl border bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input className="max-w-sm" value={contactSearch} onChange={(event) => setContactSearch(event.target.value)} placeholder="Pesquisar nome ou telefone" />
            <Button variant="outline" onClick={exportContacts}><Download className="mr-2 h-4 w-4" /> Exportar CSV</Button>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm"><Upload className="h-4 w-4" /> Importar CSV<input type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => { void importContacts(event.target.files?.[0]); event.target.value = ""; }} /></label>
          </div>
          {editingContact && <form className="space-y-2 rounded-lg border p-3" onSubmit={(event) => { event.preventDefault(); saveEditedContact(); }}><strong>Editar contato</strong><Input required aria-label="Nome do contato" placeholder="Nome do contato" value={editingContact.name} onChange={(event) => setEditingContact((old) => old ? { ...old, name: event.target.value } : old)} /><Input aria-label="Telefone validado" value={editingContact.phone} readOnly title="Para outro telefone, cadastre um novo contato" /><p className="text-xs text-muted-foreground">O número é a identidade do contato e será verificado no WhatsApp. Para alterá-lo, cadastre um novo número.</p><div className="flex gap-2"><Button type="submit" disabled={busy}>Salvar alterações</Button><Button type="button" variant="outline" onClick={() => setEditingContact(null)}>Cancelar</Button></div></form>}
          <p className="text-xs text-muted-foreground">Exibindo até 500 contatos por consulta. Importação limitada a 200 registros por arquivo, com validação de cada número no WhatsApp.</p>
          <div className="max-h-[65vh] overflow-auto rounded-lg border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-muted"><tr><th className="p-3">Nome</th><th className="p-3">Telefone</th><th className="p-3">Anotações</th><th className="p-3">Ações</th></tr></thead><tbody>{contactRows.map((contact) => <tr key={contact.id} className="border-t"><td className="p-3">{contact.display_name || contact.push_name || "Sem nome"}</td><td className="p-3">{contact.phone_number}</td><td className="max-w-sm whitespace-pre-wrap p-3 text-xs">{contact.notes || "—"}</td><td className="p-3"><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => openContactChat(contact)}><MessageCircle className="mr-1 h-4 w-4" /> WhatsApp</Button><Button size="sm" variant="outline" onClick={() => setEditingContact({ id: contact.id, name: contact.display_name || contact.push_name || "", phone: contact.phone_number })}>Editar</Button></div></td></tr>)}</tbody></table></div>
        </section>
      )}

      {activeView === "prospecting" && (
        <ProspectingCallCenter
          assignees={assignees}
          onOpenConversation={async (conversationId) => {
            await refreshConversations();
            setSelectedId(conversationId);
            setActiveView("inbox");
            setMobilePane("chat");
          }}
        />
      )}

      {activeView === "kanban" && (
        <section className="overflow-x-auto rounded-2xl border bg-muted/30 p-3">
          <div className="flex min-h-[65vh] min-w-max gap-3">
            {STAGES.map((stage) => {
              const cards = conversations.filter((conversation) => conversation.kanban_visible && (conversation.crm_stage || "new") === stage.id);
              return (
                <div key={stage.id} className="w-[280px] rounded-xl border bg-card p-2 sm:w-[300px]" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                  const conversation = conversations.find((item) => item.id === event.dataTransfer.getData("text/plain"));
                  if (conversation && conversation.crm_stage !== stage.id) moveConversation(conversation, stage.id);
                }}>
                  <header className="flex items-center justify-between px-2 py-2"><span className="flex items-center gap-2 text-sm font-semibold"><span className={`h-2.5 w-2.5 rounded-full ${stage.color}`} />{stage.label}</span><span className="rounded-full bg-muted px-2 py-0.5 text-xs">{cards.length}</span></header>
                  <div className="space-y-2">
                    {cards.map((conversation) => (
                      <article key={conversation.id} draggable onDragStart={(event) => event.dataTransfer.setData("text/plain", conversation.id)} className="cursor-grab space-y-2 rounded-xl border bg-background p-3 shadow-sm active:cursor-grabbing">
                        <button className="w-full text-left" onClick={() => openConversation(conversation.id)}><strong className="block truncate text-sm">{contactName(conversation)}</strong><p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{conversation.last_message_preview || "Nova conversa"}</p></button>
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground"><span>{conversation.priority ? `${"!".repeat(conversation.priority)} Prioridade` : "Normal"}</span>{conversation.unread_count > 0 && <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-white">{conversation.unread_count}</span>}</div>
                        <select aria-label="Mover etapa" className="w-full rounded-md border bg-background px-2 py-1 text-xs" value={conversation.crm_stage || "new"} onChange={(event) => moveConversation(conversation, event.target.value)}>{STAGES.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
                      </article>
                    ))}
                    {!cards.length && <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">Arraste um atendimento para cá</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {activeView === "settings" && (
        <section className="mx-auto max-w-4xl space-y-5 rounded-2xl border bg-card p-4 sm:p-6">
          <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Settings2 className="h-5 w-5" /> Automações do atendimento</h2><p className="text-sm text-muted-foreground">As regras funcionam no servidor, mesmo com todos os celulares e computadores fechados.</p></div>
          <div className="flex items-start justify-between gap-4 rounded-xl border p-4"><div><h3 className="font-medium">Exibir nome do funcionário</h3><p className="text-xs text-muted-foreground">Acrescenta o nome do atendente antes das mensagens enviadas ao cliente.</p></div><Switch checked={settings.show_sender_name} disabled={!access.principal} onCheckedChange={(checked) => setSettings((current) => ({ ...current, show_sender_name: checked }))} /></div>
          <div className="space-y-4 rounded-xl border p-4">
            <div className="flex items-start justify-between gap-4"><div><h3 className="font-medium">Resposta fora do horário</h3><p className="text-xs text-muted-foreground">Envia no máximo uma resposta automática por conversa a cada oito horas.</p></div><Switch checked={settings.outside_hours_enabled} disabled={!access.principal} onCheckedChange={(checked) => setSettings((current) => ({ ...current, outside_hours_enabled: checked }))} /></div>
            <label className="block text-sm">Mensagem automática<Textarea className="mt-1 min-h-24" disabled={!access.principal} maxLength={2000} value={settings.outside_hours_message} onChange={(event) => setSettings((current) => ({ ...current, outside_hours_message: event.target.value }))} /></label>
            <label className="block text-sm">Fuso horário<Input className="mt-1" disabled={!access.principal} value={settings.business_timezone} onChange={(event) => setSettings((current) => ({ ...current, business_timezone: event.target.value }))} /></label>
            <div className="flex items-start justify-between gap-4 rounded-lg bg-muted/50 p-3"><div><h4 className="text-sm font-medium">Mensagem no horário de almoço</h4><p className="text-xs text-muted-foreground">Usa a pausa configurada em cada dia.</p></div><Switch checked={settings.lunch_enabled} disabled={!access.principal} onCheckedChange={(checked) => setSettings((current) => ({ ...current, lunch_enabled: checked }))} /></div>
            <label className="block text-sm">Mensagem de almoço<Textarea className="mt-1" disabled={!access.principal} maxLength={2000} value={settings.lunch_message} onChange={(event) => setSettings((current) => ({ ...current, lunch_message: event.target.value }))} /></label>
            <div className="space-y-2"><h4 className="flex items-center gap-2 text-sm font-medium"><Clock3 className="h-4 w-4" /> Horário de atendimento</h4>{DAYS.map((label, day) => {
              const schedule = settings.business_hours[String(day)] || { enabled: false, start: "08:00", end: "18:00" };
              return <div key={label} className="grid grid-cols-2 items-center gap-2 rounded-lg bg-muted/50 p-2 sm:grid-cols-[50px_50px_repeat(4,1fr)]"><span className="text-sm font-medium">{label}</span><Switch checked={schedule.enabled} disabled={!access.principal} onCheckedChange={(enabled) => updateBusinessDay(day, { enabled })} /><Input aria-label={`Início ${label}`} type="time" disabled={!schedule.enabled} value={schedule.start} onChange={(event) => updateBusinessDay(day, { start: event.target.value })} /><Input aria-label={`Fim ${label}`} type="time" disabled={!schedule.enabled} value={schedule.end} onChange={(event) => updateBusinessDay(day, { end: event.target.value })} /><Input aria-label={`Início almoço ${label}`} type="time" disabled={!schedule.enabled || !settings.lunch_enabled} value={schedule.lunch_start || "12:00"} onChange={(event) => updateBusinessDay(day, { lunch_start: event.target.value })} /><Input aria-label={`Fim almoço ${label}`} type="time" disabled={!schedule.enabled || !settings.lunch_enabled} value={schedule.lunch_end || "13:00"} onChange={(event) => updateBusinessDay(day, { lunch_end: event.target.value })} /></div>;
            })}</div>
          </div>
          <div className="space-y-4 rounded-xl border p-4"><div className="flex items-start justify-between gap-4"><div><h3 className="font-medium">Cliente sem resposta do funcionário</h3><p className="text-xs text-muted-foreground">Notifica, finaliza ou aciona follow-up por IA após o tempo definido.</p></div><Switch checked={settings.unanswered_enabled} onCheckedChange={(checked) => setSettings((current) => ({ ...current, unanswered_enabled: checked }))} /></div><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Minutos<Input type="number" min={5} max={1440} value={settings.unanswered_minutes} onChange={(event) => setSettings((current) => ({ ...current, unanswered_minutes: Number(event.target.value) }))} /></label><label className="text-sm">Ação<select className="mt-1 w-full rounded-md border bg-background px-3 py-2" value={settings.unanswered_action} onChange={(event) => setSettings((current) => ({ ...current, unanswered_action: event.target.value as WhatsAppSettings["unanswered_action"] }))}><option value="notify">Notificar responsável e administrador</option><option value="close">Finalizar conversa</option><option value="ai_follow_up">Follow-up com IA</option></select></label></div><label className="block text-sm">Mensagem ao finalizar<Textarea value={settings.unanswered_message} onChange={(event) => setSettings((current) => ({ ...current, unanswered_message: event.target.value }))} /></label></div>
          <div className="space-y-4 rounded-xl border p-4"><div className="flex items-start justify-between gap-4"><div><h3 className="font-medium">Grok para automações</h3><p className="text-xs text-muted-foreground">Requer a secret XAI_API_KEY. A API da xAI é cobrada por tokens; o Playground gratuito não fornece uso gratuito para automações.</p></div><Switch checked={settings.ai_enabled} onCheckedChange={(checked) => setSettings((current) => ({ ...current, ai_enabled: checked }))} /></div><div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Modelo<Input value={settings.ai_model} onChange={(event) => setSettings((current) => ({ ...current, ai_model: event.target.value }))} /></label><label className="block text-sm">Remarketing após dias<Input type="number" min={1} max={365} value={settings.remarketing_after_days} onChange={(event) => setSettings((current) => ({ ...current, remarketing_after_days: Number(event.target.value) }))} /></label></div><div className="grid gap-2 sm:grid-cols-3"><label className="flex items-center justify-between rounded-lg bg-muted/50 p-3 text-sm">Follow-up <Switch checked={settings.ai_follow_up_enabled} onCheckedChange={(checked) => setSettings((current) => ({ ...current, ai_follow_up_enabled: checked }))} /></label><label className="flex items-center justify-between rounded-lg bg-muted/50 p-3 text-sm">Remarketing <Switch checked={settings.ai_remarketing_enabled} onCheckedChange={(checked) => setSettings((current) => ({ ...current, ai_remarketing_enabled: checked }))} /></label><label className="flex items-center justify-between rounded-lg bg-muted/50 p-3 text-sm">Agendamentos <Switch checked={settings.ai_scheduling_enabled} onCheckedChange={(checked) => setSettings((current) => ({ ...current, ai_scheduling_enabled: checked }))} /></label></div><p className="text-xs text-muted-foreground">Remarketing só é enviado a contatos com consentimento registrado, sem bloqueio ou opt-out.</p><label className="block text-sm">Instruções da IA<Textarea className="mt-1 min-h-28" maxLength={5000} value={settings.ai_system_prompt} onChange={(event) => setSettings((current) => ({ ...current, ai_system_prompt: event.target.value }))} /></label></div>
          <div className="space-y-4 rounded-xl border p-4"><div className="flex flex-wrap items-start justify-between gap-4"><div><h3 className="font-medium">Documentos PDF e comandos rápidos</h3><p className="text-xs text-muted-foreground">No campo da conversa, digite / para ver todos os PDFs. Continue digitando para filtrar e pressione Enter para enviar.</p></div><label className="flex items-center gap-2 text-xs text-muted-foreground">Disparo automático por mensagem<Switch checked={settings.document_trigger_enabled} onCheckedChange={(checked) => setSettings((current) => ({ ...current, document_trigger_enabled: checked }))} /></label></div><div className="grid gap-2 sm:grid-cols-2"><Input placeholder="Nome do documento" value={documentDraft.name} onChange={(event) => setDocumentDraft((current) => ({ ...current, name: event.target.value }))} /><Input placeholder="Palavras para busca: contrato, termos" value={documentDraft.keywords} onChange={(event) => setDocumentDraft((current) => ({ ...current, keywords: event.target.value }))} /><Input className="sm:col-span-2" type="file" accept="application/pdf,.pdf" onChange={(event) => setDocumentFile(event.target.files?.[0] || null)} /></div><Button type="button" variant="outline" disabled={!documentFile || busy} onClick={saveDocument}>{busy ? "Enviando PDF…" : "Cadastrar PDF"}</Button><div className="space-y-1">{documents.map((document) => <p key={document.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm">{document.name} <span className="text-xs text-muted-foreground">· /{documentCommand(document)} · {document.trigger_keywords.join(", ") || "busca pelo nome"}</span></p>)}</div></div>
          {access.principal ? <Button disabled={busy} onClick={saveSettings}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar automações</Button> : <p className="text-xs text-muted-foreground">Somente o administrador principal altera estas regras.</p>}
        </section>
      )}

      {activeView === "requests" && (
        <section className="mx-auto max-w-5xl space-y-4 rounded-2xl border bg-card p-4 sm:p-6">
          <div><h2 className="flex items-center gap-2 text-lg font-semibold"><ShieldCheck className="h-5 w-5" /> Solicitações protegidas</h2><p className="text-sm text-muted-foreground">Bloqueios e exclusões só são executados após decisão do Administrador Principal. Conversas excluídas ficam preservadas para auditoria jurídica.</p></div>
          <div className="space-y-3">{requests.map((item) => <article key={item.id} className="rounded-xl border p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><strong className="text-sm">{item.request_type === "delete_conversation" ? "Excluir conversa" : item.request_type === "block_contact" ? "Bloquear contato" : "Desbloquear contato"}</strong><p className="mt-1 text-sm text-muted-foreground">{item.reason}</p><p className="mt-2 text-xs text-muted-foreground">{new Date(item.created_at).toLocaleString("pt-BR")} · {item.status === "pending" ? "Pendente" : item.status === "approved" ? "Aprovada" : "Rejeitada"}</p></div>{access.principal && item.status === "pending" && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => reviewRequest(item.id, "rejected")}>Rejeitar</Button><Button size="sm" onClick={() => reviewRequest(item.id, "approved")}>Aprovar</Button></div>}</div></article>)}{!requests.length && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Nenhuma solicitação registrada.</p>}</div>
        </section>
      )}

      {activeView === "inbox" && (
        <section className="relative grid h-[calc(100dvh-11rem)] min-h-[420px] overflow-hidden rounded-2xl border bg-card md:h-[min(790px,calc(100dvh-11rem))] md:grid-cols-[minmax(235px,31%)_minmax(0,1fr)] 2xl:grid-cols-[minmax(260px,300px)_minmax(0,1fr)_minmax(280px,310px)]">
          <aside className={`${mobilePane === "list" ? "flex" : "hidden"} min-h-0 flex-col border-b md:flex md:border-b-0 md:border-r`}>
            <div className="space-y-3 border-b p-3">
              <div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label="Buscar conversa" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" placeholder="Buscar contato" /></div>
              <Button className="w-full" size="sm" variant="secondary" onClick={soundEnabled ? disableNotifications : () => void enableNotifications()}>{soundEnabled ? "🔔 Alertas sempre ativos neste navegador" : "🔕 Ativar alertas neste navegador"}</Button>
              <Button className="w-full" variant="outline" onClick={() => setShowAdd((value) => !value)}><Plus className="mr-2 h-4 w-4" /> Adicionar número</Button>
              {showAdd && <form className="space-y-2 rounded-xl border p-3" onSubmit={(event) => { event.preventDefault(); addContact(); }}><Input required placeholder="Nome" value={newContact.name} onChange={(event) => setNewContact((current) => ({ ...current, name: event.target.value }))} /><Input required inputMode="tel" placeholder="5511999999999" value={newContact.phone} onChange={(event) => setNewContact((current) => ({ ...current, phone: event.target.value }))} /><Button disabled={busy} size="sm" className="w-full">Validar e adicionar</Button></form>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {conversations.map((conversation) => <button key={conversation.id} onClick={() => openConversation(conversation.id)} className={`w-full border-b p-3 text-left hover:bg-muted/60 ${selectedId === conversation.id ? "bg-primary/10" : ""}`}><div className="flex items-center justify-between gap-2"><strong className="truncate text-sm">{contactName(conversation)}</strong>{conversation.unread_count > 0 && <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-xs text-white">{conversation.unread_count}</span>}</div><p className="mt-1 truncate text-xs text-muted-foreground">{conversation.last_message_preview || "Nova conversa"}</p><p className="mt-1 text-[10px] uppercase text-muted-foreground">{STAGES.find((stage) => stage.id === (conversation.crm_stage || "new"))?.label}</p></button>)}
              {!conversations.length && <p className="p-5 text-center text-sm text-muted-foreground">Nenhuma conversa encontrada.</p>}
            </div>
          </aside>

          <section className={`${mobilePane === "chat" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col bg-muted/20 md:flex`}>
            {selected ? <><header className="flex flex-wrap items-center justify-between gap-2 border-b bg-card p-2 sm:p-3"><div className="flex min-w-0 items-center gap-2"><Button className="md:hidden" size="icon" variant="ghost" onClick={() => setMobilePane("list")}><ChevronLeft className="h-5 w-5" /></Button><div className="min-w-0"><h2 className="truncate font-semibold">{contactName(selected)}</h2><p className="truncate text-xs text-muted-foreground"><Phone className="mr-1 inline h-3 w-3" />+{selected.whatsapp_contacts?.phone_number || selected.remote_jid.split("@")[0]}</p></div></div><Button size="sm" variant="outline" onClick={() => setShowConversationContact((value) => !value)}><UserRoundCheck className="mr-1 h-4 w-4" /> {selected.whatsapp_contacts?.display_name ? "Editar contato" : "Salvar contato"}</Button><Button className="2xl:hidden" size="sm" variant="outline" onClick={() => setMobilePane("details")}><UserRoundCheck className="mr-2 h-4 w-4" /> CRM</Button></header>
              {showConversationContact && <form className="space-y-2 border-b bg-muted/30 p-3" onSubmit={(event) => { event.preventDefault(); saveConversationContact(); }}>
                <strong className="text-sm">{selected.contact_id ? "Editar contato deste atendimento" : "Salvar contato deste atendimento"}</strong>
                <p className="text-xs text-muted-foreground">Telefone identificado automaticamente: +{selected.whatsapp_contacts?.phone_number || selected.remote_jid.split("@")[0]}. O sistema verifica o número no WhatsApp e reutiliza o cadastro existente.</p>
                <Input required maxLength={160} autoComplete="name" aria-label="Nome para salvar contato" placeholder="Nome do cliente ou estabelecimento" value={conversationContactName} onChange={(event) => setConversationContactName(event.target.value)} />
                <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy}>Salvar contato</Button><Button type="button" size="sm" variant="outline" onClick={() => setShowConversationContact(false)}>Cancelar</Button></div>
              </form>}
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 sm:p-4">{messages.map((message) => <MessageBubble key={message.id} message={message} />)}{!messages.length && <p className="py-10 text-center text-sm text-muted-foreground">Envie a primeira mensagem deste atendimento.</p>}<div ref={bottom} /></div>
              <div className="max-h-[45%] overflow-y-auto border-t bg-card px-3 py-2 text-xs">
                <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setSalesPanel((value) => !value)}>Apoio ao vendedor {salesPanel ? "▴" : "▾"}</button>
                {salesPanel && <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap items-center gap-2"><strong>Termômetro: {lead.label} ({lead.score}/100)</strong><span className="text-muted-foreground">{lead.observation}</span></div>
                  <div className="h-2 rounded bg-muted"><div className="h-2 rounded bg-emerald-500" style={{ width: `${lead.score}%` }} /></div>
                  <div className="flex gap-2"><select className="min-w-0 flex-1 rounded border bg-background p-2" value={scriptCategory} onChange={(event) => setScriptCategory(event.target.value)}><option>Todos</option>{[...new Set(SALES_SCRIPTS.map((item) => item.category))].map((category) => <option key={category}>{category}</option>)}</select></div>
                  <div className="grid gap-2 sm:grid-cols-3"><Input aria-label="Nome do cliente" placeholder="Nome do cliente" value={salesContext.customer} onChange={(event) => setSalesContext((previous) => ({ ...previous, customer: event.target.value }))} /><Input aria-label="Nome do estabelecimento" placeholder="Estabelecimento" value={salesContext.establishment} onChange={(event) => setSalesContext((previous) => ({ ...previous, establishment: event.target.value }))} /><Input aria-label="Nicho do cliente" placeholder="Nicho (ex.: pizzaria)" value={salesContext.niche} onChange={(event) => setSalesContext((previous) => ({ ...previous, niche: event.target.value }))} /></div>
                  <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">{SALES_SCRIPTS.filter((item) => scriptCategory === "Todos" || item.category === scriptCategory).map((script) => <Button key={script.label} type="button" size="sm" variant="outline" onClick={() => chooseSalesScript(script)} title="Clique novamente para obter outra variação">{script.label} ↻</Button>)}</div>
                  {learnedContext.recentCount > 0 && <p className="text-muted-foreground">Contexto identificado nas últimas {learnedContext.recentCount} mensagens do cliente: {learnedContext.interests.length ? learnedContext.interests.join(", ") : "ainda sem interesse específico identificado"}. {learnedContext.objections ? "O cliente indicou desinteresse: respeite a preferência e evite insistir." : "Use essas pistas para adaptar a abordagem."}</p>}
                  <p className="text-muted-foreground">Clique outra vez no mesmo roteiro para criar uma mensagem diferente. Confira os dados e revise o rascunho antes de enviar. O histórico desta conversa contextualiza os rascunhos automaticamente; não há treinamento de modelo nem IA generativa nesta versão.</p>
                </div>}
              </div>
              <footer className="relative space-y-2 border-t bg-card p-2 sm:p-3">{slashQuery !== null && <div className="absolute bottom-full left-2 right-2 z-30 mb-1 max-h-64 overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-xl sm:left-3 sm:right-3" role="listbox" aria-label="Comandos rápidos de documentos">{slashDocuments.length > 0 ? <>{!slashQuery && <p className="px-3 py-2 text-xs font-medium text-muted-foreground">Selecione um PDF ou continue digitando para filtrar</p>}{slashDocuments.map((document, index) => <button key={document.id} type="button" role="option" aria-selected={index === slashSelection} className={`flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors ${index === slashSelection ? "bg-accent text-accent-foreground" : "hover:bg-accent/60"}`} onMouseEnter={() => setSlashSelection(index)} onClick={() => sendStoredDocument(document.id, true)}><FileText className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span className="min-w-0 flex-1"><strong className="block truncate text-sm">/{documentCommand(document)} <span className="font-normal text-muted-foreground">· {document.name}</span></strong><span className="block truncate text-xs text-muted-foreground">{document.description || document.trigger_keywords.join(", ") || "Documento PDF cadastrado"}</span></span><span className="hidden rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground sm:inline">Enter</span></button>)}</> : <p className="px-3 py-4 text-center text-sm text-muted-foreground">Nenhum PDF encontrado para “{slashQuery}”.</p>}</div>}{file && <div className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-sm"><span className="flex min-w-0 items-center gap-2 truncate">{file.type.startsWith("image/") ? <ImageIcon className="h-4 w-4" /> : file.type.startsWith("audio/") ? <Mic className="h-4 w-4" /> : <FileText className="h-4 w-4" />}{file.name}</span><button aria-label="Remover anexo" onClick={() => setFile(null)}><X className="h-4 w-4" /></button></div>}<div className="flex items-end gap-1.5"><label className="cursor-pointer rounded-md border p-2.5 hover:bg-muted" title="Anexar arquivo"><Paperclip className="h-5 w-5" /><input type="file" className="sr-only" accept="image/*,audio/*,video/mp4,.pdf,.doc,.docx,.xls,.xlsx,.txt" onChange={(event) => setFile(event.target.files?.[0] || null)} /></label><Button type="button" size="icon" variant={recording ? "destructive" : "outline"} onClick={() => recording ? recorder.current?.stop() : void startRecording()}>{recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}</Button><Textarea value={text} onChange={(event) => setText(event.target.value)} placeholder={file ? "Legenda opcional" : "Digite uma mensagem ou / para enviar um PDF"} className="min-h-10 resize-none" maxLength={10000} onKeyDown={(event) => { if (slashQuery !== null) { if (event.key === "ArrowDown") { event.preventDefault(); setSlashSelection((current) => slashDocuments.length ? (current + 1) % slashDocuments.length : 0); return; } if (event.key === "ArrowUp") { event.preventDefault(); setSlashSelection((current) => slashDocuments.length ? (current - 1 + slashDocuments.length) % slashDocuments.length : 0); return; } if (event.key === "Escape") { event.preventDefault(); setText(""); return; } if ((event.key === "Enter" || event.key === "Tab") && slashDocuments.length) { event.preventDefault(); sendStoredDocument(slashDocuments[Math.min(slashSelection, slashDocuments.length - 1)].id, true); return; } } if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (text.trim() || file) sendMessage(); } }} /><Button size="icon" disabled={busy || connection.status !== "open" || (!text.trim() && !file) || slashQuery !== null} onClick={sendMessage}><Send className="h-4 w-4" /></Button></div>{busy && <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Processando solicitação ou envio de anexo…</div>}{connection.status !== "open" && <p className="text-xs text-destructive">Conecte o número antes de enviar mensagens.</p>}</footer>
            </> : <div className="flex flex-1 items-center justify-center text-muted-foreground"><MessageCircle className="mr-2 h-5 w-5" /> Selecione uma conversa</div>}
          </section>

          <aside className={`${mobilePane === "details" ? "block" : "hidden"} absolute inset-0 z-20 min-h-0 overflow-y-auto bg-card p-4 shadow-xl 2xl:static 2xl:block 2xl:border-l 2xl:shadow-none`}>
            <Button className="mb-3 2xl:hidden" variant="ghost" onClick={() => setMobilePane("chat") }><ChevronLeft className="mr-2 h-4 w-4" />Voltar à conversa</Button>
            {selected && <div className="mb-4 grid gap-2 rounded-xl border bg-muted/30 p-3">
              <Button type="button" variant="outline" disabled={busy} onClick={() => setKanbanVisibility(!selected.kanban_visible)}>
                <Kanban className="mr-2 h-4 w-4" />
                {selected.kanban_visible ? "Remover do Kanban" : "Adicionar ao Kanban"}
              </Button>
              <Button type="button" variant="destructive" disabled={busy} onClick={finishConversation}>
                <CircleCheckBig className="mr-2 h-4 w-4" /> Finalizar atendimento
              </Button>
              <p className="text-xs text-muted-foreground">Ao finalizar, o atendimento sai do painel. Se houver novo contato, esta mesma conversa volta com todo o histórico e sem criar card automaticamente.</p>
            </div>}
            {selected ? <div className="space-y-4"><div><h2 className="flex items-center gap-2 font-semibold"><UserRoundCheck className="h-4 w-4" /> Dados do atendimento</h2><p className="text-xs text-muted-foreground">Informações compartilhadas com a equipe autorizada.</p></div><label className="block text-sm">Etapa<select className="mt-1 w-full rounded-md border bg-background px-3 py-2" value={crmStage} onChange={(event) => setCrmStage(event.target.value)}>{STAGES.map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}</select></label><label className="block text-sm">Prioridade<select className="mt-1 w-full rounded-md border bg-background px-3 py-2" value={priority} onChange={(event) => setPriority(Number(event.target.value))}><option value={0}>Normal</option><option value={1}>Baixa</option><option value={2}>Alta</option><option value={3}>Urgente</option></select></label><label className="block text-sm">Retorno agendado<Input className="mt-1" type="datetime-local" value={followUpAt} onChange={(event) => setFollowUpAt(event.target.value)} /></label><p className="text-xs text-muted-foreground">O responsável e o Administrador Principal recebem notificação quando o horário chegar.</p><label className="block text-sm">Responsável<select className="mt-1 w-full rounded-md border bg-background px-3 py-2" value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)}><option value="">Sem responsável</option>{assignees.map((person) => <option key={person.user_id} value={person.user_id}>{person.full_name}</option>)}</select></label><label className="block text-sm">Etiquetas<Input className="mt-1" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="lead, suporte, prioridade" /></label><label className="flex items-center justify-between rounded-lg border p-3 text-sm"><span><strong>Consentimento de marketing</strong><small className="block text-muted-foreground">Marque somente após autorização do contato.</small></span><Switch checked={marketingOptIn} onCheckedChange={setMarketingOptIn} /></label><label className="block text-sm">Histórico de anotações internas<Textarea className="mt-1 min-h-32" readOnly value={notes} /><Textarea className="mt-2" maxLength={2000} value={newNote} onChange={(event) => setNewNote(event.target.value)} placeholder="Escreva uma nova anotação sem apagar as anteriores" /><Button type="button" variant="outline" disabled={busy || !newNote.trim()} className="mt-2 w-full" onClick={appendNote}>Salvar nova anotação</Button></label><Button className="w-full" disabled={busy} onClick={saveCrm}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar atendimento</Button><div className="grid gap-2 border-t pt-4"><Button variant="outline" onClick={() => requestAdminAction("block_contact")}>Solicitar bloqueio do contato</Button><Button variant="outline" className="text-destructive" onClick={() => requestAdminAction("delete_conversation")}>Solicitar exclusão da conversa</Button></div></div> : <p className="text-sm text-muted-foreground">Selecione uma conversa para abrir o CRM.</p>}
          </aside>
        </section>
      )}
    </main>
  );
}
