import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TurnstileChallenge } from "@/components/security/TurnstileChallenge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const CONFIRMATION = "EXCLUIR MINHA CONTA";

export function AccountDeletionDialog({
  triggerClassName,
}: {
  triggerClassName?: string;
}) {
  const { user, role, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetSignal, setCaptchaResetSignal] = useState(0);

  useEffect(() => {
    if (!proof) return;
    const timer = window.setTimeout(() => {
      setProof(null);
      setCaptchaToken(null);
      setCaptchaResetSignal((v) => v + 1);
    }, 120000);
    return () => window.clearTimeout(timer);
  }, [proof]);

  const handleDelete = async () => {
    if (
      !user?.email ||
      confirmation !== CONFIRMATION ||
      (!proof && !password) ||
      !captchaToken
    )
      return;
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke(
        "delete-account",
        {
          body: {
            action: proof ? "delete" : "verify",
            confirmation: CONFIRMATION,
            ...(proof ? { proof } : { password }),
            captchaToken,
          },
        },
      );
      if (error) throw error;
      if (!data?.ok)
        throw new Error(data?.error || "Não foi possível excluir a conta.");

      if (!proof) {
        setProof(data.proof);
        setPassword("");
        toast.success(
          "Senha validada. Confirme a nova verificação de segurança para excluir.",
        );
        return;
      }
      await logout();
      localStorage.removeItem("cidade-express-auth");
      toast.success("Conta excluída e dados pessoais removidos.");
      navigate("/", { replace: true });
    } catch (error) {
      setProof(null);
      toast.error(
        "Não foi possível concluir. Valide sua senha e o CAPTCHA novamente; se o problema continuar, contate o suporte.",
      );
    } finally {
      setPassword("");
      setCaptchaToken(null);
      setCaptchaResetSignal((value) => value + 1);
      setBusy(false);
    }
  };

  const protectedRole = role === "admin" || role === "staff";

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setOpen(value);
          if (!value) {
            setPassword("");
            setProof(null);
            setConfirmation("");
            setCaptchaToken(null);
            setCaptchaResetSignal((signal) => signal + 1);
          }
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="destructive" className={triggerClassName}>
          <Trash2 className="mr-2 h-4 w-4" />
          Excluir minha conta
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader>
          <span className="mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-destructive/10 text-destructive">
            <AlertTriangle className="h-6 w-6" />
          </span>
          <DialogTitle>Excluir permanentemente?</DialogTitle>
          <DialogDescription>
            Esta ação encerra seu acesso e anonimiza os dados pessoais que não
            precisam ser mantidos por obrigação legal, financeira ou prevenção a
            fraudes. Ela não pode ser desfeita.
          </DialogDescription>
        </DialogHeader>

        {protectedRole ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
            Contas administrativas e da equipe devem ser desativadas pelo
            administrador principal para preservar a continuidade e os registros
            de auditoria.
          </div>
        ) : (
          <div className="space-y-4">
            {proof && (
              <p role="status" className="text-sm">
                Senha validada por até 2 minutos. Conclua a nova verificação de
                segurança e confirme a exclusão.
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor="delete-password">Confirme sua senha</Label>
              <Input
                disabled={busy || !!proof}
                id="delete-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="delete-confirmation">
                Digite <strong>{CONFIRMATION}</strong>
              </Label>
              <Input
                id="delete-confirmation"
                value={confirmation}
                onChange={(event) =>
                  setConfirmation(event.target.value.toUpperCase())
                }
                autoComplete="off"
              />
            </div>
            <TurnstileChallenge
              action="reauth"
              onToken={setCaptchaToken}
              resetSignal={captchaResetSignal}
            />
          </div>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setOpen(false)}
            disabled={busy}
          >
            Cancelar
          </Button>
          {!protectedRole && (
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={
                busy ||
                (!proof && !password) ||
                confirmation !== CONFIRMATION ||
                !captchaToken
              }
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {proof ? "Confirmar exclusão" : "Validar senha e continuar"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
