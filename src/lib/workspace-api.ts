import { supabase } from "@/integrations/supabase/client";
export type WorkspaceRow = Record<string, unknown> & { id?: string };
export async function workspaceData(
  scope: string,
  section: string,
  company?: string,
  offset = 0,
) {
  const { data, error } = await supabase.rpc("ce_workspace_data", {
    p_scope: scope,
    p_section: section,
    p_company: company || null,
    p_offset: offset,
  });
  if (error)
    throw new Error(
      "Não foi possível consultar esta área. Confira sua permissão e conexão.",
    );
  return data as WorkspaceRow[] | WorkspaceRow;
}
export async function workspaceAction(
  scope: string,
  action: string,
  company: string | undefined,
  target: string | undefined,
  data: Record<string, unknown>,
) {
  const result = await supabase.rpc("ce_workspace_action", {
    p_scope: scope,
    p_action: action,
    p_company: company || null,
    p_target: target || null,
    p_data: data,
  });
  if (result.error)
    throw new Error(
      "Alteração não concluída. Confira os dados, a situação atual e suas permissões.",
    );
}
export const money = (value: unknown) =>
  Number(value || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });

export async function manageAccess(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("manage-access", {
    body,
  });
  if (error) {
    let message =
      "Não foi possível concluir a solicitação. Confira sua conexão e seu acesso.";
    try {
      const detail = await (error.context as Response).json();
      if (detail.error) message = detail.error;
    } catch {
      /* Use generic error when response has no JSON. */
    }
    throw new Error(message);
  }
  if (!data?.ok) throw new Error(data?.error || "Solicitação não concluída.");
  return data;
}

export async function dispatchOrder(orderId: string) {
  const { data, error } = await supabase.functions.invoke(
    "distribute-delivery",
    { body: { orderId } },
  );
  if (error || data?.error)
    throw new Error("Não foi possível distribuir a entrega.");
}
