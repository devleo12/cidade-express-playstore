drop policy if exists notif_insert_admin on public.notifications;
create policy notif_insert_admin on public.notifications for insert to authenticated
with check (exists (select 1 from public.users u where u.id = auth.uid() and u.user_type in ('admin','staff')));

