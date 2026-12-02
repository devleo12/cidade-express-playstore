import { useAccess } from "@/lib/access-context";
import TeamManager from "@/components/TeamManager";
export default function AdminTeam() {
  const access = useAccess();
  return (
    <main className="container max-w-5xl py-8 space-y-5">
      <h1 className="text-2xl font-bold">Equipe Cidade Express</h1>
      {access.loading ? (
        <p>Consultando acesso…</p>
      ) : access.principal ? (
        <TeamManager scope="platform" />
      ) : (
        <p role="alert">
          {access.error ||
            "Somente o administrador principal pode convidar colaboradores e conceder permissões."}
        </p>
      )}
    </main>
  );
}
