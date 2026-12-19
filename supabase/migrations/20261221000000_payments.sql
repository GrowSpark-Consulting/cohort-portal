-- Step 3: payments.
--
-- Rules enforced here (not only in the screens):
--   * No payment link before the contract is accepted, and only for a due that
--     still has something left to pay.
--   * A manual payment is refused while a Razorpay link is open for that due,
--     so the server must cancel the link (at Razorpay too) first.
--   * A manual payment cannot be more than what is left on the due.
--   * A due's status follows its payments: Paid when unreversed payments cover
--     it, back to Pending when a payment is reversed.
--   * The first payment moves an accepted contract to Active.
--   * Receipt numbers come from a sequence and never repeat.
--   * Open-ended monthly contracts can get their next month's due after
--     acceptance, at the agreed monthly fee, one month after the last due.

-- ---------------------------------------------------------------------------
-- Receipt numbers
-- ---------------------------------------------------------------------------

alter table public.payments
  alter column receipt_number set default nextval('public.receipt_number_seq');
alter sequence public.receipt_number_seq owned by public.payments.receipt_number;

-- Razorpay payments carry the link they came through.
alter table public.payments
  add column payment_link_id uuid references public.payment_links (id);

-- The reverse-only rule also freezes the new column.
create or replace function public.payments_reverse_only()
returns trigger
language plpgsql
as $$
begin
  if old.reversed_at is not null then
    raise exception 'A reversed payment cannot be changed'
      using errcode = 'insufficient_privilege';
  end if;
  if (new.due_id, new.amount_paise, new.method, new.reference, new.screenshot_document_id,
      new.receipt_number, new.paid_at, new.recorded_by, new.created_at, new.payment_link_id)
     is distinct from
     (old.due_id, old.amount_paise, old.method, old.reference, old.screenshot_document_id,
      old.receipt_number, old.paid_at, old.recorded_by, old.created_at, old.payment_link_id)
  then
    raise exception 'A payment can only be reversed, not edited'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

-- What is still owed on a due: its amount less unreversed payments (never below zero).
create or replace function public.due_outstanding(p_due_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(
    d.amount_paise - coalesce((
      select sum(p.amount_paise) from public.payments p
       where p.due_id = d.id and p.reversed_at is null
    ), 0),
    0)
  from public.dues d where d.id = p_due_id;
$$;

grant execute on function public.due_outstanding(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Payment links
-- ---------------------------------------------------------------------------

create or replace function public.payment_links_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.contract_status;
  v_due public.dues;
begin
  select * into v_due from public.dues where id = new.due_id;
  select status into v_status from public.contracts where id = v_due.contract_id;
  if v_status is null or v_status not in ('accepted', 'active') then
    raise exception 'A payment link can only be created after the client has accepted the agreement'
      using errcode = 'check_violation';
  end if;
  if v_due.status <> 'pending' or public.due_outstanding(v_due.id) = 0 then
    raise exception 'This due has nothing left to pay'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger payment_links_guard before insert on public.payment_links
  for each row execute function public.payment_links_guard();

-- A link's due and Razorpay ID never change; only its status moves, and a
-- closed link stays closed.
create or replace function public.payment_links_status_only()
returns trigger
language plpgsql
as $$
begin
  if (new.due_id, new.razorpay_link_id, new.url, new.created_by, new.created_at)
     is distinct from (old.due_id, old.razorpay_link_id, old.url, old.created_by, old.created_at) then
    raise exception 'A payment link cannot be edited' using errcode = 'insufficient_privilege';
  end if;
  if old.status <> 'created' and new.status <> old.status then
    raise exception 'A closed payment link cannot be reopened' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger payment_links_status_only before update on public.payment_links
  for each row execute function public.payment_links_status_only();
create trigger payment_links_no_delete before delete on public.payment_links
  for each row execute function public.forbid_change();

create policy admin_insert on public.payment_links for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.payment_links for update to authenticated using (public.staff_role() = 'admin');

-- ---------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------

create or replace function public.payments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due public.dues;
  v_status public.contract_status;
begin
  select * into v_due from public.dues where id = new.due_id for update;
  select status into v_status from public.contracts where id = v_due.contract_id;

  if v_status is null or v_status not in ('accepted', 'active', 'completed', 'ended_early') then
    raise exception 'Payments can only be recorded on an accepted contract'
      using errcode = 'check_violation';
  end if;
  if new.paid_at > now() + interval '5 minutes' then
    raise exception 'The payment date cannot be in the future' using errcode = 'check_violation';
  end if;
  if new.reversed_at is not null then
    raise exception 'A new payment cannot start reversed' using errcode = 'check_violation';
  end if;

  if new.method <> 'razorpay' then
    if v_due.status = 'cancelled' then
      raise exception 'This due is cancelled' using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.payment_links where due_id = new.due_id and status = 'created') then
      raise exception 'Cancel the open Razorpay link for this due before recording a manual payment'
        using errcode = 'check_violation';
    end if;
    if new.amount_paise > public.due_outstanding(new.due_id) then
      raise exception 'The amount is more than what is left on this due'
        using errcode = 'check_violation';
    end if;
    if new.payment_link_id is not null then
      raise exception 'Only Razorpay payments come through a payment link' using errcode = 'check_violation';
    end if;
  else
    -- Razorpay money has already moved, so it is always recorded, even if it
    -- overpays the due; staff then refund the difference.
    if new.reference is null or new.reference !~ '^pay_[A-Za-z0-9]+$' then
      raise exception 'A Razorpay payment needs its payment ID' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

create trigger payments_guard before insert on public.payments
  for each row execute function public.payments_guard();

-- Keeps the due's status and the contract's status in step with payments.
create or replace function public.payments_apply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due public.dues;
  v_left bigint;
begin
  select * into v_due from public.dues where id = new.due_id for update;
  v_left := public.due_outstanding(new.due_id);

  if v_due.status <> 'cancelled' then
    update public.dues
       set status = case when v_left = 0 then 'paid'::public.due_status else 'pending'::public.due_status end
     where id = v_due.id
       and status is distinct from case when v_left = 0 then 'paid'::public.due_status else 'pending'::public.due_status end;
  end if;

  if tg_op = 'INSERT' then
    update public.contracts set status = 'active'
     where id = v_due.contract_id and status = 'accepted';
    if new.payment_link_id is not null then
      update public.payment_links set status = 'paid'
       where id = new.payment_link_id and status = 'created';
    end if;
  end if;
  return null;
end;
$$;

create trigger payments_apply after insert or update on public.payments
  for each row execute function public.payments_apply();

-- Reversal needs a reason and is recorded by a staff member.
create or replace function public.payments_reversal_rules()
returns trigger
language plpgsql
as $$
begin
  if new.reversed_at is not null and old.reversed_at is null then
    if length(trim(coalesce(new.reversal_reason, ''))) < 5 then
      raise exception 'Give a reason for the reversal' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

create trigger payments_reversal_rules before update on public.payments
  for each row execute function public.payments_reversal_rules();

-- ---------------------------------------------------------------------------
-- Refunds: recorded after the money has gone back, never more than was paid.
-- ---------------------------------------------------------------------------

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
  perform 1 from public.contracts where id = new.contract_id for update;
  select coalesce(sum(p.amount_paise), 0) into v_paid
    from public.payments p join public.dues d on d.id = p.due_id
   where d.contract_id = new.contract_id and p.reversed_at is null;
  select coalesce(sum(amount_paise), 0) into v_refunded from public.refunds where contract_id = new.contract_id;
  if v_refunded + new.amount_paise > v_paid then
    raise exception 'Refunds cannot be more than the payments received on this contract'
      using errcode = 'check_violation';
  end if;
  if new.refunded_at > now() + interval '5 minutes' then
    raise exception 'The refund date cannot be in the future' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger refunds_guard before insert or update on public.refunds
  for each row execute function public.refunds_guard();

-- ---------------------------------------------------------------------------
-- Dues after acceptance
-- ---------------------------------------------------------------------------

create or replace function public.dues_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract_id uuid := coalesce(new.contract_id, old.contract_id);
  v_contract public.contracts;
  v_last public.dues;
  v_terms_changed boolean;
begin
  select * into v_contract from public.contracts where id = v_contract_id for update;

  v_terms_changed := tg_op <> 'UPDATE'
    or (new.contract_id, new.number, new.amount_paise, new.due_date)
       is distinct from (old.contract_id, old.number, old.amount_paise, old.due_date);

  if v_terms_changed and v_contract.status in ('accepted', 'active', 'completed', 'ended_early') then
    -- The one change the agreement already allows: the next month of an
    -- open-ended monthly plan, at the agreed fee.
    if tg_op = 'INSERT' and v_contract.status in ('accepted', 'active')
       and v_contract.plan_type = 'monthly' and v_contract.end_date is null
       and new.amount_paise = v_contract.monthly_fee_paise then
      select * into v_last from public.dues where contract_id = v_contract_id order by number desc limit 1;
      if found and new.number = v_last.number + 1
         and new.due_date = (v_last.due_date + interval '1 month')::date
         and new.status = 'pending' then
        return new;
      end if;
    end if;
    raise exception 'Dues of an accepted contract cannot be changed; create an amendment'
      using errcode = 'insufficient_privilege';
  end if;

  if v_terms_changed and v_contract.status in ('approved', 'sent') then
    update public.contracts set status = 'draft' where id = v_contract_id;
    perform public.revoke_agreement_links(v_contract_id, 'Dues changed after approval');
  end if;

  return coalesce(new, old);
end;
$$;

-- Due status moves only through payments (paid/pending) or a staff cancellation
-- of a pending due on a closed contract.
create or replace function public.dues_status_moves()
returns trigger
language plpgsql
as $$
declare
  v_status public.contract_status;
begin
  if new.status = old.status or current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  select status into v_status from public.contracts where id = new.contract_id;
  if old.status = 'pending' and new.status = 'cancelled' and v_status in ('completed', 'ended_early') then
    return new;
  end if;
  raise exception 'A due''s status follows its payments' using errcode = 'insufficient_privilege';
end;
$$;

create trigger dues_status_moves before update on public.dues
  for each row execute function public.dues_status_moves();

-- Adds the next month's due to an open-ended monthly contract (Raja only).
create or replace function public.add_next_monthly_due(p_contract_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.contracts;
  v_last public.dues;
  v_id uuid;
begin
  if public.staff_role() is distinct from 'admin' then
    raise exception 'Only the admin can add dues' using errcode = 'insufficient_privilege';
  end if;
  select * into v_contract from public.contracts where id = p_contract_id;
  if not found or v_contract.plan_type <> 'monthly' or v_contract.end_date is not null
     or v_contract.status not in ('accepted', 'active') then
    raise exception 'Only an accepted open-ended monthly contract gets new monthly dues'
      using errcode = 'check_violation';
  end if;
  select * into v_last from public.dues where contract_id = p_contract_id order by number desc limit 1;
  if not found then
    raise exception 'This contract has no dues to follow on from' using errcode = 'check_violation';
  end if;
  insert into public.dues (contract_id, number, amount_paise, due_date)
  values (p_contract_id, v_last.number + 1, v_contract.monthly_fee_paise, (v_last.due_date + interval '1 month')::date)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.add_next_monthly_due(uuid) from public, anon;
grant execute on function public.add_next_monthly_due(uuid) to authenticated;
