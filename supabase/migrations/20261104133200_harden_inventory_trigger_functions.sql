-- Mantém a execução pelos triggers, mas remove exposição como RPC.
revoke all on function public.decrement_product_stock() from public, anon, authenticated;
revoke all on function public.restore_stock_on_cancel() from public, anon, authenticated;
