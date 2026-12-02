import { manageAccess } from "@/lib/workspace-api";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { AccessScope, permissionCatalog } from "@/lib/access-permissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
interface Member {
  user_id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  permissions: string[] | null;
}
interface Invite {
  id: string;
  full_name: string;
  email: string;
  permissions: string[];
  accepted_at: string | null;
  revoked_at: string | null;
  expires_at: string;
  delivery_status: string;
}
export function PermissionPicker({
  scope,
  value,
  onChange,
  disabled = false,
}: {
  scope: AccessScope;
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const catalog = permissionCatalog(scope);
  return (
    <fieldset disabled={disabled} className="space-y-2 rounded-xl border p-4">
      <legend className="px-2 font-medium">Permissões</legend>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={Object.keys(catalog).every((p) => value.includes(p))}
          onChange={(e) =>
            onChange(e.target.checked ? Object.keys(catalog) : [])
          }
        />
        Selecionar todos os acessos abaixo
      </label>
      {Object.entries(catalog).map(([key, label]) => (
        <label key={key} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.includes(key)}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? [...value, key]
                  : value.filter((p) => p !== key),
              )
            }
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
function MemberEditor({
  member,
  scope,
  busy,
  save,
}: {
  member: Member;
  scope: AccessScope;
  busy: boolean;
  save: (member: Member, permissions: string[], active: boolean) => void;
}) {
  const [permissions, setPermissions] = useState(member.permissions ?? []);
  useEffect(
    () => setPermissions(member.permissions ?? []),
    [member.permissions],
  );
  return (
    <article className="rounded-xl border p-4 space-y-3">
      <div>
        <h3 className="font-semibold">{member.full_name}</h3>
        <p className="text-sm break-all">
          {member.email} · {member.is_active ? "Ativo" : "Suspenso"}
        </p>
        {member.permissions === null && (
          <p className="text-sm text-muted-foreground">
            Acesso legado por cargo. Selecione os acessos antes de salvar.
          </p>
        )}
      </div>
      <PermissionPicker
        scope={scope}
        value={permissions}
        onChange={setPermissions}
        disabled={busy}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy}
          onClick={() => save(member, permissions, member.is_active)}
        >
          Salvar permissões
        </Button>
        <Button
          disabled={busy}
          variant="outline"
          onClick={() => save(member, permissions, !member.is_active)}
        >
          {member.is_active ? "Suspender acesso" : "Reativar acesso"}
        </Button>
      </div>
    </article>
  );
}
export default function TeamManager({
  scope,
  companyId,
}: {
  scope: AccessScope;
  companyId?: string;
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [permissions, setPermissions] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const load = useCallback(async () => {
    setError("");
    let roster = supabase
      .from(scope === "store" ? "company_team_members" : "staff_members")
      .select("user_id,full_name,email,is_active,permissions");
    let pending = supabase
      .from("access_invitations")
      .select(
        "id,full_name,email,permissions,accepted_at,revoked_at,expires_at,delivery_status",
      )
      .eq("scope", scope);
    if (scope === "store") {
      roster = roster.eq("company_id", companyId);
      pending = pending.eq("company_id", companyId);
    }
    const [m, i] = await Promise.all([
      roster
        .order("created_at", { ascending: false })
        .range(page * 50, page * 50 + 49),
      pending
        .order("created_at", { ascending: false })
        .range(page * 50, page * 50 + 49),
    ]);
    if (m.error || i.error) {
      setError(
        "Não foi possível carregar a equipe. Verifique suas permissões e a migração.",
      );
      return;
    }
    setMembers(m.data ?? []);
    setInvites(i.data ?? []);
  }, [scope, companyId, page]);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (body: Record<string, unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await manageAccess(body);
      toast.success(message);
      await load();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      await load();
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-6">
      <p className="text-muted-foreground">
        O convite é enviado por e-mail e expira em 7 dias. O acesso é liberado
        somente após a confirmação pelo destinatário. Você pode editar
        permissões ou suspender o acesso a qualquer momento.
      </p>
      {scope === "store" && (
        <p className="text-sm">
          Pagamentos permite consulta. A gestão da equipe e saques permanecem
          com o proprietário.
        </p>
      )}
      <form
        className="rounded-2xl border p-5 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await run(
              {
                action: "invite",
                scope,
                companyId,
                email,
                fullName: name,
                permissions,
              },
              "Convite enviado. Aguarde a confirmação do destinatário.",
            )
          ) {
            setEmail("");
            setName("");
            setPermissions([]);
          }
        }}
      >
        <h2 className="text-lg font-semibold">Convidar colaborador</h2>
        <label className="block">
          Nome
          <Input
            required
            minLength={2}
            maxLength={160}
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
          />
        </label>
        <label className="block">
          E-mail válido
          <Input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
          />
        </label>
        <PermissionPicker
          scope={scope}
          value={permissions}
          onChange={setPermissions}
          disabled={busy}
        />
        <Button disabled={busy || !permissions.length} type="submit">
          {busy ? "Aguarde…" : "Enviar convite por e-mail"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <h2 className="text-lg font-semibold">Colaboradores</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        {members.map((m) => (
          <MemberEditor
            key={m.user_id}
            member={m}
            scope={scope}
            busy={busy}
            save={(member, perms, active) =>
              void run(
                {
                  action: "member",
                  scope,
                  companyId,
                  userId: member.user_id,
                  permissions: perms,
                  active,
                },
                "Acesso atualizado.",
              )
            }
          />
        ))}
      </div>
      {!members.length && !error && <p>Nenhum colaborador nesta página.</p>}
      <h2 className="text-lg font-semibold">Convites</h2>
      {invites.map((i) => (
        <article key={i.id} className="rounded-xl border p-4 space-y-2">
          <p className="font-medium">
            {i.full_name} · {i.email}
          </p>
          <p className="text-sm">
            {i.accepted_at
              ? "Aceito"
              : i.revoked_at
                ? "Cancelado"
                : new Date(i.expires_at) < new Date()
                  ? "Expirado"
                  : i.delivery_status === "failed"
                    ? "Falha no envio"
                    : i.delivery_status === "sent"
                      ? "Enviado · aguardando aceite"
                      : "Aguardando envio"}{" "}
            · Validade: {new Date(i.expires_at).toLocaleDateString("pt-BR")}
          </p>
          {!i.accepted_at && !i.revoked_at && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(
                    { action: "resend", inviteId: i.id },
                    "Novo convite enviado.",
                  )
                }
              >
                Reenviar
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(
                    { action: "revoke", inviteId: i.id },
                    "Convite cancelado.",
                  )
                }
              >
                Cancelar convite
              </Button>
            </div>
          )}
        </article>
      ))}
      <div className="flex items-center gap-3">
        <Button
          variant="outline"
          disabled={page === 0 || busy}
          onClick={() => setPage((p) => p - 1)}
        >
          Anterior
        </Button>
        <span>Página {page + 1}</span>
        <Button
          variant="outline"
          disabled={busy || (members.length < 50 && invites.length < 50)}
          onClick={() => setPage((p) => p + 1)}
        >
          Próxima
        </Button>
      </div>
    </section>
  );
}
