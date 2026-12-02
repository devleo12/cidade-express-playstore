export const storePermissions = {
  "inventory.manage": "Estoque e disponibilidade",
  "orders.manage": "Receber e preparar pedidos",
  "payments.read": "Consultar pagamentos",
  "settings.manage": "Dados básicos da loja",
} as const;
export const platformPermissions = {
  "customers.read": "Consultar clientes e lojas",
  "support.manage": "Suporte a cliente, loja e entregador",
  "plans.manage": "Gerenciar planos e condições comerciais",
  "registrations.create": "Vendas e cadastro assistido de lojas",
  "registrations.review": "Analisar cadastros de lojas e entregadores",
  "operations.view": "Consultar indicadores operacionais",
  "whatsapp.manage": "WhatsApp, conversas e CRM",
} as const;
export type AccessScope = "store" | "platform";
export const permissionCatalog = (scope: AccessScope) =>
  scope === "store" ? storePermissions : platformPermissions;
export function validPermissions(
  scope: AccessScope,
  permissions: unknown,
): permissions is string[] {
  return (
    Array.isArray(permissions) &&
    permissions.every(
      (p) =>
        typeof p === "string" &&
        Object.prototype.hasOwnProperty.call(permissionCatalog(scope), p),
    )
  );
}
