-- Cidade Express Ads: prepaid marketing funds, separate from Asaas operational finance.
create table if not exists public.ce_ads_wallets(company_id uuid primary key references public.companies(id) on delete cascade, balance_cents bigint not null default 0 check(balance_cents>=0), spent_cents bigint not null default 0 check(spent_cents>=0), updated_at timestamptz not null default now());
create table if not exists public.ce_ads_topups(id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id), amount_cents bigint not null check(amount_cents between 1000 and 500000000), status text not null default 'pending' check(status in ('pending','approved','rejected','cancelled','refunded','charged_back')), mp_preference_id text, mp_payment_id text unique, checkout_url text, payment_method text, credited_at timestamptz, created_at timestamptz not null default now());
create table if not exists public.ce_ads_campaigns(id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id), title text not null check(length(title) between 3 and 100), media_url text, destination_url text, placement text not null default 'home' check(placement in ('home','store','stories','video','product')), daily_budget_cents bigint not null check(daily_budget_cents between 100 and 10000000), total_budget_cents bigint not null check(total_budget_cents>=daily_budget_cents),spent_cents bigint not null default 0 check(spent_cents>=0),bid_cpm_cents bigint not null default 1000 check(bid_cpm_cents between 100 and 1000000),status text not null default 'draft' check(status in ('draft','review','approved','active','paused','rejected','ended')),starts_at timestamptz,ends_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(), check(ends_at is null or starts_at is null or ends_at>starts_at));
create table if not exists public.ce_ads_events(id uuid primary key default gen_random_uuid(),campaign_id uuid not null references public.ce_ads_campaigns(id),kind text not null check(kind in ('impression','click','conversion')),event_key text not null unique,created_at timestamptz not null default now());
create index if not exists ce_ads_events_reporting on public.ce_ads_events(campaign_id,kind,created_at desc);
create table if not exists public.ce_ads_ledger(id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id),amount_cents bigint not null check(amount_cents<>0),kind text not null check(kind in ('topup','spend','refund','chargeback')),source_id uuid not null, created_at timestamptz not null default now(),unique(kind,source_id));
create index if not exists ce_ads_ledger_company on public.ce_ads_ledger(company_id,created_at desc);
-- Service-only mutations: the client can see its own data but cannot grant itself a paid balance, approve ads or insert billable events.


alter table public.ce_ads_wallets enable row level security;
alter table public.ce_ads_topups enable row level security;
alter table public.ce_ads_campaigns enable row level security;
alter table public.ce_ads_events enable row level security;
alter table public.ce_ads_ledger enable row level security;
create policy ce_ads_wallet_read on public.ce_ads_wallets for select to authenticated using(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_ads_topups_read on public.ce_ads_topups for select to authenticated using(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_ads_campaign_read on public.ce_ads_campaigns for select to authenticated using(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_ads_campaign_create on public.ce_ads_campaigns for insert to authenticated with check(status='draft' and spent_cents=0 and exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_ads_events_read on public.ce_ads_events for select to authenticated using(exists(select 1 from public.ce_ads_campaigns a join public.companies c on c.id=a.company_id where a.id=campaign_id and c.owner_id=(select auth.uid())));
create policy ce_ads_ledger_read on public.ce_ads_ledger for select to authenticated using(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
grant select on public.ce_ads_wallets,public.ce_ads_topups,public.ce_ads_events,public.ce_ads_ledger to authenticated;
grant select,insert on public.ce_ads_campaigns to authenticated;
-- Idempotent credit, called ONLY by service role after verifying payment against MP API.
create or replace function public.ce_ads_credit_payment(p_topup uuid,p_mp_payment text,p_amount_cents bigint) returns boolean language plpgsql security definer set search_path=public as $$
declare v record;
begin
 if auth.role() <> 'service_role' then raise exception 'service only'; end if;
 select * into v from public.ce_ads_topups where id=p_topup for update;
 if not found or v.amount_cents<>p_amount_cents or p_mp_payment is null then return false; end if;
 if v.credited_at is not null then return v.mp_payment_id=p_mp_payment; end if;
 insert into public.ce_ads_wallets(company_id) values(v.company_id) on conflict do nothing;
 update public.ce_ads_topups set status='approved',mp_payment_id=p_mp_payment,credited_at=now() where id=p_topup;
 insert into public.ce_ads_ledger(company_id,amount_cents,kind,source_id) values(v.company_id,v.amount_cents,'topup',p_topup) on conflict do nothing;
 update public.ce_ads_wallets set balance_cents=balance_cents+v.amount_cents,updated_at=now() where company_id=v.company_id;
 return true;
end $$;
revoke all on function public.ce_ads_credit_payment(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.ce_ads_credit_payment(uuid,text,bigint) to service_role;
-- Idempotent CPM charging on each counted impression; daily budget is computed in UTC and funds are locked.
create or replace function public.ce_ads_record_impression(p_campaign uuid,p_event_key text) returns boolean language plpgsql security definer set search_path=public as $$
declare v record; v_today bigint;v_charge bigint;
begin
 if auth.role()<>'service_role' then raise exception 'service only';end if;
 if length(p_event_key)<12 or length(p_event_key)>150 then return false;end if;
 select * into v from public.ce_ads_campaigns where id=p_campaign for update;
 if not found or v.status<>'active' or (v.starts_at is not null and now()<v.starts_at) or (v.ends_at is not null and now()>v.ends_at) then return false;end if;
 select coalesce(sum(-l.amount_cents),0) into v_today from public.ce_ads_ledger l join public.ce_ads_events e on e.id=l.source_id where l.kind='spend' and e.campaign_id=p_campaign and e.created_at>=date_trunc('day',now());
 v_charge=greatest(1,ceil(v.bid_cpm_cents/1000.0)::bigint);
 if v.spent_cents+v_charge>v.total_budget_cents or v_today+v_charge>v.daily_budget_cents then return false;end if;
 insert into public.ce_ads_wallets(company_id) values(v.company_id) on conflict do nothing;
 perform 1 from public.ce_ads_wallets where company_id=v.company_id for update;
 if (select balance_cents from public.ce_ads_wallets where company_id=v.company_id)<v_charge then return false;end if;
 insert into public.ce_ads_events(campaign_id,kind,event_key) values(p_campaign,'impression',p_event_key) on conflict do nothing;
 if not found then return false;end if;
 insert into public.ce_ads_ledger(company_id,amount_cents,kind,source_id) select v.company_id,-v_charge,'spend',id from public.ce_ads_events where event_key=p_event_key;
 update public.ce_ads_wallets set balance_cents=balance_cents-v_charge,spent_cents=spent_cents+v_charge,updated_at=now() where company_id=v.company_id;
 update public.ce_ads_campaigns set spent_cents=spent_cents+v_charge,updated_at=now() where id=p_campaign;
 return true;
end $$;
revoke all on function public.ce_ads_record_impression(uuid,text) from public,anon,authenticated;
grant execute on function public.ce_ads_record_impression(uuid,text) to service_role;
