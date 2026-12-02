revoke all on public.financial_accounts, public.provider_customers,
  public.payment_splits, public.courier_assignment_history, public.courier_payouts,
  public.payment_refunds, public.payment_escrows, public.financial_ledger,
  public.provider_webhook_events, public.financial_outbox from anon;

revoke all on public.financial_accounts, public.provider_customers,
  public.payment_splits, public.courier_assignment_history, public.courier_payouts,
  public.payment_refunds, public.payment_escrows, public.financial_ledger,
  public.provider_webhook_events, public.financial_outbox from authenticated;

grant select on public.financial_accounts, public.courier_payouts, public.financial_ledger
  to authenticated;

