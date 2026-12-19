-- Custom payment links: a Razorpay link for any amount, for any client, with a
-- purpose (a workshop fee, an extra session). Not tied to a contract or a due,
-- so the contract rules (no link before acceptance, dues follow payments) are
-- unchanged. Kept in their own tables for that reason.
--
-- Rules enforced here (not only in the screens):
--   * Only the admin creates or cancels a custom link; links are never edited
--     or deleted, and a closed link stays closed.
--   * Payments come only from Razorpay (through the webhook or a check), once
--     per Razorpay payment ID, and belong to the link's client.
--   * Custom payments can only be reversed with a reason, never edited or deleted.
--   * Receipt numbers come from the same sequence as contract payments.
--   * Refunds on a custom payment are never more than that payment.

create table public.custom_payment_links (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete restrict,
  purpose text not null check (length(trim(purpose)) between 3 and 200),
  amount_paise bigint not null check (amount_paise >= 100),
  razorpay_link_id text not null unique,
  url text not null,
  status public.payment_link_status not null default 'created',
  expires_at timestamptz,
  created_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index custom_payment_links_client_idx on public.custom_payment_links (client_id, created_at desc);

create trigger custom_payment_links_updated_at before update on public.custom_payment_links
  for each row execute function public.set_updated_at();

create or replace function public.custom_payment_links_status_only()
returns trigger
language plpgsql
as $$
begin
  if (new.client_id, new.purpose, new.amount_paise, new.razorpay_link_id, new.url, new.expires_at, new.created_by, new.created_at)
     is distinct from
     (old.client_id, old.purpose, old.amount_paise, old.razorpay_link_id, old.url, old.expires_at, old.created_by, old.created_at) then
    raise exception 'A payment link cannot be edited' using errcode = 'insufficient_privilege';
  end if;
  if old.status <> 'created' and new.status <> old.status then
    raise exception 'A closed payment link cannot be reopened' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger custom_payment_links_status_only before update on public.custom_payment_links
  for each row execute function public.custom_payment_links_status_only();
create trigger custom_payment_links_no_delete before delete on public.custom_payment_links
  for each row execute function public.forbid_change();

create table public.custom_payments (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.custom_payment_links (id) on delete restrict,
  client_id uuid not null references public.clients (id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  -- Razorpay payment ID.
  reference text not null unique check (reference ~ '^pay_[A-Za-z0-9]+$'),
  receipt_number integer not null unique default nextval('public.receipt_number_seq'),
  paid_at timestamptz not null,
  reversed_at timestamptz,
  reversed_by uuid references public.users (id),
  reversal_reason text,
  created_at timestamptz not null default now(),
  check ((reversed_at is null) = (reversal_reason is null))
);

create index custom_payments_client_idx on public.custom_payments (client_id);
create index custom_payments_link_idx on public.custom_payments (link_id);

create or replace function public.custom_payments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.custom_payment_links;
begin
  select * into v_link from public.custom_payment_links where id = new.link_id for update;
  if not found then
    raise exception 'Unknown payment link' using errcode = 'check_violation';
  end if;
  if new.client_id is distinct from v_link.client_id then
    raise exception 'A payment belongs to its link''s client' using errcode = 'check_violation';
  end if;
  if new.paid_at > now() + interval '5 minutes' then
    raise exception 'The payment date cannot be in the future' using errcode = 'check_violation';
  end if;
  if new.reversed_at is not null then
    raise exception 'A new payment cannot start reversed' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger custom_payments_guard before insert on public.custom_payments
  for each row execute function public.custom_payments_guard();

-- Money has moved, so the link is paid whatever its status was.
create or replace function public.custom_payments_apply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.custom_payment_links set status = 'paid'
   where id = new.link_id and status = 'created';
  return null;
end;
$$;

create trigger custom_payments_apply after insert on public.custom_payments
  for each row execute function public.custom_payments_apply();

create or replace function public.custom_payments_reverse_only()
returns trigger
language plpgsql
as $$
begin
  if old.reversed_at is not null then
    raise exception 'A reversed payment cannot be changed' using errcode = 'insufficient_privilege';
  end if;
  if (new.link_id, new.client_id, new.amount_paise, new.reference, new.receipt_number, new.paid_at, new.created_at)
     is distinct from
     (old.link_id, old.client_id, old.amount_paise, old.reference, old.receipt_number, old.paid_at, old.created_at) then
    raise exception 'A payment can only be reversed, not edited' using errcode = 'insufficient_privilege';
  end if;
  if new.reversed_at is not null and length(trim(coalesce(new.reversal_reason, ''))) < 5 then
    raise exception 'Give a reason for the reversal' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger custom_payments_reverse_only before update on public.custom_payments
  for each row execute function public.custom_payments_reverse_only();
create trigger custom_payments_no_delete before delete on public.custom_payments
  for each row execute function public.forbid_change();

-- ---------------------------------------------------------------------------
-- Refunds: a refund is for a contract or for one custom payment.
-- ---------------------------------------------------------------------------

alter table public.refunds
  alter column contract_id drop not null,
  add column custom_payment_id uuid references public.custom_payments (id) on delete restrict,
  add constraint refunds_one_target check ((contract_id is null) <> (custom_payment_id is null));

create index refunds_custom_payment_idx on public.refunds (custom_payment_id) where custom_payment_id is not null;

create or replace function public.refunds_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paid bigint;
  v_refunded bigint;
begin
  if tg_op = 'UPDATE' then
    raise exception 'A refund cannot be edited' using errcode = 'insufficient_privilege';
  end if;
  if new.refunded_at > now() + interval '5 minutes' then
    raise exception 'The refund date cannot be in the future' using errcode = 'check_violation';
  end if;

  if new.custom_payment_id is not null then
    select case when reversed_at is null then amount_paise else 0 end into v_paid
      from public.custom_payments where id = new.custom_payment_id for update;
    select coalesce(sum(amount_paise), 0) into v_refunded
      from public.refunds where custom_payment_id = new.custom_payment_id;
    if v_refunded + new.amount_paise > coalesce(v_paid, 0) then
      raise exception 'Refunds cannot be more than this payment' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  perform 1 from public.contracts where id = new.contract_id for update;
  select coalesce(sum(p.amount_paise), 0) into v_paid
    from public.payments p join public.dues d on d.id = p.due_id
   where d.contract_id = new.contract_id and p.reversed_at is null;
  select coalesce(sum(amount_paise), 0) into v_refunded from public.refunds where contract_id = new.contract_id;
  if v_refunded + new.amount_paise > v_paid then
    raise exception 'Refunds cannot be more than the payments received on this contract'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

alter table public.custom_payment_links enable row level security;
alter table public.custom_payments enable row level security;

-- New tables get Supabase's default grants; the public key gets nothing.
revoke all on public.custom_payment_links, public.custom_payments from anon;
revoke execute on function public.custom_payments_guard() from public, anon;
revoke execute on function public.custom_payments_apply() from public, anon;

create policy staff_read on public.custom_payment_links for select to authenticated using (public.is_staff());
create policy staff_read on public.custom_payments for select to authenticated using (public.is_staff());
create policy admin_insert on public.custom_payment_links for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.custom_payment_links for update to authenticated using (public.staff_role() = 'admin');
-- Payments are inserted by the server (webhook / check) only; staff may reverse.
create policy admin_update on public.custom_payments for update to authenticated using (public.staff_role() = 'admin');
