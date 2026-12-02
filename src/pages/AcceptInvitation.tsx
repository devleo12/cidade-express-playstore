import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useAccess } from "@/lib/access-context";
import { isStrongPassword, passwordPolicyMessage } from "@/lib/password-policy";
import { permissionCatalog, AccessScope } from "@/lib/access-permissions";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { money } from "@/lib/workspace-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
interface Invitation {
  id: string;
  scope: "store" | "platform" | "merchant";
  full_name: string;
  email: string;
  permissions: string[];
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  needs_password: boolean;
  terms?: {
    business_name: string;
    plan_name: string | null;
    negotiated_price: number | null;
    promotion_price: number | null;
    promotion_until: string | null;
  };
}
export default function AcceptInvitation() {
  const [params] = useSearchParams();
  const id = params.get("convite");
  const { user } = useAuth();
  const access = useAccess();
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!user || !id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    supabase
      .rpc("ce_invitation_details", { p_invite: id })
      .then(({ data, error }) => {
        if (alive) {
          setInvite(data);
          setError(
            error
              ? "Convite indisponível. Use o e-mail destinatário e solicite novo envio se necessário."
              : "",
          );
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [id, user?.id]);
  const accept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !id) return;
    setBusy(true);
    setError("");
    try {
      if (invite?.needs_password) {
        if (!isStrongPassword(password) || password !== confirm)
          throw new Error("Confira a confirmação. " + passwordPolicyMessage);
      }
      const result = await supabase.functions.invoke("manage-access", {
        body: {
          action: "accept",
          inviteId: id,
          password: invite?.needs_password ? password : undefined,
        },
      });
      if (result.error) {
        let message = "Não foi possível aceitar o convite.";
        try {
          const detail = await (result.error.context as Response).json();
          if (detail.error) message = detail.error;
        } catch {
          /* A resposta não continha JSON. */
        }
        throw new Error(message);
      }
      if (result.data?.error) throw new Error(result.data.error);
      await access.refresh();
      setDone(true);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Não foi possível aceitar o convite.",
      );
    } finally {
      setPassword("");
      setConfirm("");
      setBusy(false);
    }
  };
  const unavailable =
    invite && (invite.revoked_at || new Date(invite.expires_at) <= new Date());
  return (
    <main className="container max-w-xl py-12 space-y-5">
      <h1 className="text-2xl font-bold">Seu convite Cidade Express</h1>
      {!id ? (
        <p>Abra o link recebido por e-mail.</p>
      ) : !user ? (
        <>
          <p>
            Abra o link de autenticação enviado ao seu e-mail. Se já tem uma
            conta, entre com o mesmo e-mail e volte a este endereço.
          </p>
          <Link to="/login">
            <Button>Entrar na minha conta</Button>
          </Link>
        </>
      ) : loading ? (
        <p>Verificando convite…</p>
      ) : done ? (
        <>
          <p role="status">Convite aceito. Seus acessos foram liberados.</p>
          <Button onClick={() => window.location.assign("/")}>
            Ir para minha área
          </Button>
        </>
      ) : invite ? (
        <>
          <p>
            Olá, {invite.full_name}. Este convite é para{" "}
            {invite.scope === "store"
              ? "a equipe de uma loja"
              : invite.scope === "platform"
                ? "a equipe Cidade Express"
                : "assumir o cadastro da sua loja"}
            .
          </p>
          <p className="text-sm">Conta destinatária: {invite.email}</p>
          {invite.scope !== "merchant" && (
            <ul className="list-disc pl-5">
              {invite.permissions.map((p) => (
                <li key={p}>
                  {permissionCatalog(invite.scope as AccessScope)[
                    p as keyof ReturnType<typeof permissionCatalog>
                  ] || p}
                </li>
              ))}
            </ul>
          )}
          {invite.terms && (
            <div className="rounded-xl border p-4 space-y-2">
              <h2 className="font-semibold">{invite.terms.business_name}</h2>
              {invite.terms.plan_name && (
                <>
                  <p>
                    Plano: {invite.terms.plan_name} ·{" "}
                    {money(invite.terms.negotiated_price)}/mês
                  </p>
                  {invite.terms.promotion_price != null && (
                    <p>
                      Promoção: {money(invite.terms.promotion_price)}/mês até{" "}
                      {invite.terms.promotion_until}
                    </p>
                  )}
                  <p className="text-sm">
                    Aceitar confirma o cadastro e as condições comerciais
                    informadas. Esta etapa não realiza cobrança.
                  </p>
                </>
              )}
            </div>
          )}
          {unavailable ? (
            <p role="alert">
              Este convite foi cancelado ou expirou. Solicite um novo convite.
            </p>
          ) : (
            <form onSubmit={accept} className="space-y-4 rounded-xl border p-5">
              <p>
                {invite.needs_password
                  ? "Defina sua senha para concluir seu primeiro acesso."
                  : "Sua conta já possui senha. Confirme para liberar os acessos deste convite."}
              </p>
              {invite.needs_password && (
                <>
                  <label className="block">
                    Nova senha
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <p className="text-sm text-muted-foreground">
                    {passwordPolicyMessage}
                  </p>
                  <label className="block">
                    Confirme a nova senha
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <PasswordStrength password={password} />
                </>
              )}
              <Button
                type="submit"
                disabled={
                  busy ||
                  (invite.needs_password &&
                    (!isStrongPassword(password) || password !== confirm))
                }
              >
                {busy ? "Confirmando…" : "Aceitar convite e liberar acesso"}
              </Button>
            </form>
          )}
        </>
      ) : null}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </main>
  );
}
