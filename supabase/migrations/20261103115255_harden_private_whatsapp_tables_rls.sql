-- Defense in depth for private operational tables. Access already occurs only
-- through owner-executed SECURITY DEFINER functions and direct grants to
-- public/anon/authenticated were revoked in the creating migrations.
alter table private.whatsapp_send_slots enable row level security;
alter table private.whatsapp_automation_secret enable row level security;
alter table private.whatsapp_prospect_delete_audit enable row level security;

revoke all on private.whatsapp_send_slots from public, anon, authenticated;
revoke all on private.whatsapp_automation_secret from public, anon, authenticated;
revoke all on private.whatsapp_prospect_delete_audit from public, anon, authenticated;
