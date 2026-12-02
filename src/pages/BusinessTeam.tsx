import { useState } from "react";
import { useAccess } from "@/lib/access-context";
import TeamManager from "@/components/TeamManager";
export default function BusinessTeam() {
  const access = useAccess();
  const stores = access.stores.filter((s) => s.owner);
  const [selected, setSelected] = useState("");
  const company = stores.find((s) => s.id === selected) ?? stores[0];
  return (
    <main className="container max-w-5xl py-8 space-y-5">
      <h1 className="text-2xl font-bold">Equipe da loja</h1>
      {access.loading ? (
        <p>Consultando acesso…</p>
      ) : company ? (
        <>
          <label className="block">
            Loja
            <select
              className="ml-3 rounded-lg border bg-background p-2"
              value={company.id}
              onChange={(e) => setSelected(e.target.value)}
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <TeamManager key={company.id} scope="store" companyId={company.id} />
        </>
      ) : (
        <p role="alert">
          {access.error ||
            "Somente o proprietário pode gerenciar a equipe desta loja."}
        </p>
      )}
    </main>
  );
}
