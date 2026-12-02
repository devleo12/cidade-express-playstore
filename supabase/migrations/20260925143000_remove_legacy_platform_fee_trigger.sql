-- O fluxo financeiro atual registra a alocacao no pagamento e concilia o
-- netValue pelo webhook Asaas. Este trigger legado recalculava valores brutos
-- somente na entrega, ignorava delivery_payer e podia duplicar platform_fees.
-- Nenhuma policy ou permissao RLS e alterada por esta migration.
drop trigger if exists trigger_register_platform_fee on public.orders;

comment on function public.register_platform_fee() is
  'LEGACY: trigger removido. Valores financeiros sao conciliados por payment_allocations, financial_ledger e webhook Asaas.';

