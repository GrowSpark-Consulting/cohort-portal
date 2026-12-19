-- Step 2: contracts, approval and acceptance rules.
--
-- Rules from the build spec enforced here, so they hold whatever the screens do:
--   * Any change to terms after approval cancels that approval and any open
--     agreement link (the contract goes back to Draft).
--   * Dues of an accepted contract cannot be changed (an amendment is needed);
--     only their status may move (paid / cancelled, in step 3).
--   * The approver's decision moves the contract on; nobody else can.
--   * Acceptance is recorded in one transaction, only while the contract is Sent
--     and only if the terms still match the approved fingerprint.

-- ---------------------------------------------------------------------------
-- Extra columns
-- ---------------------------------------------------------------------------

alter table public.acceptances
  add column approval_id uuid references public.approvals (id),
  add column terms_hash text,
  add column access_link_id uuid references public.access_links (id);

-- Monthly fee for monthly plans (the total fee is null when open-ended).
alter table public.contracts
  add column monthly_fee_paise bigint check (monthly_fee_paise is null or monthly_fee_paise > 0),
  add column submitted_at timestamptz;

-- ---------------------------------------------------------------------------
-- Terms changes after approval
-- ---------------------------------------------------------------------------

create or replace function public.revoke_agreement_links(p_contract_id uuid, p_reason text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.access_links
     set revoked_at = now(), revoked_reason = p_reason
   where contract_id = p_contract_id
     and purpose = 'agreement'
     and revoked_at is null;
$$;

create or replace function public.contracts_terms_change_resets_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status in ('approved', 'sent')
     and new.status = old.status
     and (new.business_id, new.template_id, new.program_id, new.program, new.start_date,
          new.end_date, new.plan_type, new.total_fee_paise, new.monthly_fee_paise,
          new.tax_rate, new.money_back, new.scope)
         is distinct from
         (old.business_id, old.template_id, old.program_id, old.program, old.start_date,
          old.end_date, old.plan_type, old.total_fee_paise, old.monthly_fee_paise,
          old.tax_rate, old.money_back, old.scope)
  then
    new.status := 'draft';
    perform public.revoke_agreement_links(new.id, 'Terms changed after approval');
  end if;
  return new;
end;
$$;

-- Runs before contracts_lock (alphabetical order: "contracts_a..." < "contracts_lock").
create trigger contracts_a_terms_change before update on public.contracts
  for each row execute function public.contracts_terms_change_resets_approval();

-- Monthly fee is a term too: include it in the post-acceptance lock.
create or replace function public.contracts_lock_after_acceptance()
returns trigger
language plpgsql
as $$
begin
  if old.status in ('accepted', 'active', 'completed', 'ended_early') then
    if (new.client_id, new.business_id, new.template_id, new.parent_contract_id,
        new.program_id, new.program, new.start_date, new.end_date, new.plan_type,
        new.total_fee_paise, new.monthly_fee_paise, new.tax_rate, new.money_back,
        new.scope, new.accepted_offline)
       is distinct from
       (old.client_id, old.business_id, old.template_id, old.parent_contract_id,
        old.program_id, old.program, old.start_date, old.end_date, old.plan_type,
        old.total_fee_paise, old.monthly_fee_paise, old.tax_rate, old.money_back,
        old.scope, old.accepted_offline)
    then
      raise exception 'An accepted contract cannot be edited; create an amendment'
        using errcode = 'insufficient_privilege';
    end if;
    if new.status not in ('accepted', 'active', 'completed', 'ended_early') then
      raise exception 'An accepted contract cannot go back to %', new.status
        using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.dues_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract_id uuid := coalesce(new.contract_id, old.contract_id);
  v_status public.contract_status;
  v_terms_changed boolean;
begin
  select status into v_status from public.contracts where id = v_contract_id for update;

  v_terms_changed := tg_op <> 'UPDATE'
    or (new.contract_id, new.number, new.amount_paise, new.due_date)
       is distinct from (old.contract_id, old.number, old.amount_paise, old.due_date);

  if v_terms_changed and v_status in ('accepted', 'active', 'completed', 'ended_early') then
    raise exception 'Dues of an accepted contract cannot be changed; create an amendment'
      using errcode = 'insufficient_privilege';
  end if;

  if v_terms_changed and v_status in ('approved', 'sent') then
    update public.contracts set status = 'draft' where id = v_contract_id;
    perform public.revoke_agreement_links(v_contract_id, 'Dues changed after approval');
  end if;

  return coalesce(new, old);
end;
$$;

create trigger dues_guard before insert or update or delete on public.dues
  for each row execute function public.dues_guard();

-- ---------------------------------------------------------------------------
-- Approval decisions move the contract
-- ---------------------------------------------------------------------------

create or replace function public.approvals_apply_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.contract_status;
begin
  select status into v_status from public.contracts where id = new.contract_id for update;
  if v_status is distinct from 'awaiting_approval' then
    raise exception 'This contract is not waiting for approval (it is %)', v_status
      using errcode = 'check_violation';
  end if;
  update public.contracts
     set status = case when new.decision = 'approved' then 'approved' else 'draft' end::public.contract_status
   where id = new.contract_id;
  return new;
end;
$$;

create trigger approvals_apply_decision after insert on public.approvals
  for each row execute function public.approvals_apply_decision();

-- Status moves the admin may make directly. Approval and acceptance happen only
-- through the approvals table and record_acceptance().
create or replace function public.contracts_status_moves()
returns trigger
language plpgsql
as $$
begin
  if new.status = old.status or current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if (old.status, new.status) in (
       ('draft', 'awaiting_approval'),
       ('awaiting_approval', 'draft'),
       ('approved', 'sent'),
       ('approved', 'draft'),
       ('sent', 'draft'),
       ('accepted', 'completed'), ('accepted', 'ended_early'),
       ('active', 'completed'), ('active', 'ended_early'))
  then
    return new;
  end if;
  raise exception 'A contract cannot move from % to % here', old.status, new.status
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger contracts_b_status_moves before update on public.contracts
  for each row execute function public.contracts_status_moves();

-- ---------------------------------------------------------------------------
-- Acceptance, in one transaction
-- ---------------------------------------------------------------------------

create or replace function public.record_acceptance(
  p_contract_id uuid,
  p_access_link_id uuid,
  p_terms_hash text,
  p_typed_name text,
  p_signer_role text,
  p_statements jsonb,
  p_pdf_path text,
  p_pdf_sha256 text,
  p_otp_verified_at timestamptz,
  p_ip inet,
  p_user_agent text,
  p_accepted_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.contracts;
  v_approval public.approvals;
  v_id uuid;
begin
  select * into v_contract from public.contracts where id = p_contract_id for update;
  if not found or v_contract.status <> 'sent' then
    raise exception 'This agreement is not open for acceptance' using errcode = 'check_violation';
  end if;

  select * into v_approval from public.approvals
   where contract_id = p_contract_id
   order by decided_at desc, id desc
   limit 1;
  if not found or v_approval.decision <> 'approved' or v_approval.terms_hash <> p_terms_hash then
    raise exception 'The terms no longer match the approved terms' using errcode = 'check_violation';
  end if;

  if not exists (
    select 1 from public.access_links
     where id = p_access_link_id and contract_id = p_contract_id and purpose = 'agreement'
       and revoked_at is null and expires_at > now()
  ) then
    raise exception 'This agreement link is no longer active' using errcode = 'check_violation';
  end if;

  insert into public.acceptances (
    contract_id, template_id, typed_name, signer_role, statements, pdf_path, pdf_sha256,
    otp_verified_at, ip, user_agent, accepted_at, approval_id, terms_hash, access_link_id
  ) values (
    p_contract_id, v_contract.template_id, p_typed_name, p_signer_role, p_statements, p_pdf_path,
    p_pdf_sha256, p_otp_verified_at, p_ip, p_user_agent, p_accepted_at, v_approval.id, p_terms_hash,
    p_access_link_id
  ) returning id into v_id;

  update public.contracts set status = 'accepted' where id = p_contract_id;
  return v_id;
end;
$$;

revoke execute on function public.record_acceptance(uuid, uuid, text, text, text, jsonb, text, text, timestamptz, inet, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.revoke_agreement_links(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Starting programs and template drafts
-- ---------------------------------------------------------------------------

insert into public.programs (name, kind) values
  ('12-month cohort', 'cohort'),
  ('Personalised consulting', 'consulting'),
  ('Monthly consulting', 'consulting')
on conflict (name) do nothing;

-- Unpublished skeletons. They show where each placeholder and money-back block
-- goes; the real clauses must be pasted in from the current agreement and
-- reviewed by the lawyer before a version is published.
insert into public.templates (name, version, body) values
('cohort', 1, $tpl$# Business Growth Program Agreement

This agreement is made on {{agreement_date}} between {{company_name}}, {{company_address}} ("Grow Spark") and {{client_name}}, signing for {{business_name}}, {{business_address}} (the "Client").

## 1. Program

Program: **{{program_name}}**. Duration: {{duration}}, from {{start_date}} to {{end_date}}.

[Paste Section 1 to 4 from the current agreement.]

## 5. Fees and payment

Total fee: {{total_fee}}. Tax: {{tax}}. Final amount: {{final_amount}}.

{{dues_table}}

### 5.4 Late payment

[Paste Section 5.4, first paragraph.]

[[if money_back]][Paste Section 5.4, second paragraph (the money-back eligibility effect of late instalments).][[/if]]

## 6.[[if money_back]] Money-back commitment[[/if]]

[[if money_back]][Paste all of Section 6 from the current agreement.][[/if]][[if not money_back]]No money-back commitment applies to this agreement.[[/if]]

## 7. Client responsibilities

### 7.1

[Paste Section 7.1 bullets, except the last one.]
[[if money_back]]
- [Paste the last bullet of Section 7.1.]
[[/if]]

## 8. Scope of services

{{scope}}

[Paste Sections 9 and 10.]

## 11. Early exit

[Paste Section 11, including the 15% exit fee.]

[[if money_back]][Paste the paragraph of Section 11 that refers to Section 6.][[/if]]

### 11.1

[Paste points 1 and 2 of Section 11.1.]
[[if money_back]]
- [Paste point 3 of Section 11.1.]
[[/if]]

[Paste the remaining sections.]

## Annexure A: Client details

Name: {{client_name}}. Business: {{business_name}} ({{business_type}}). GSTIN: {{business_gstin}}. Address: {{client_address}}. Email: {{client_email}}. Phone: {{client_phone}}. Signer's role: {{signer_role}}.

[Paste the Annexure A closing paragraph.][[if money_back]] [Paste the money-back words of that paragraph.][[/if]]

## Acceptance

By accepting, the Client confirms they have read and agree to this agreement, the payment schedule and the early exit terms[[if money_back]], and the money-back conditions[[/if]].
$tpl$),
('consulting', 1, $tpl$# Consulting Agreement

This agreement is made on {{agreement_date}} between {{company_name}}, {{company_address}} ("Grow Spark") and {{client_name}}, signing for {{business_name}}, {{business_address}} (the "Client").

## 1. Engagement

Program: **{{program_name}}**. Duration: {{duration}}, starting {{start_date}}.

[Paste the engagement terms for personalised or monthly consulting.]

## 5. Fees and payment

[[if fixed_fee]]Total fee: {{total_fee}}. Tax: {{tax}}. Final amount: {{final_amount}}.[[/if]][[if open_ended]]Monthly fee: {{monthly_fee}}, payable in advance each month. Tax: {{tax}}.[[/if]]

{{dues_table}}

## 8. Scope of services

{{scope}}

## 11. Exit and notice

[Exit and notice terms for monthly and personalised clients: still to be decided (open item in the build spec).]

## Annexure A: Client details

Name: {{client_name}}. Business: {{business_name}} ({{business_type}}). GSTIN: {{business_gstin}}. Address: {{client_address}}. Email: {{client_email}}. Phone: {{client_phone}}. Signer's role: {{signer_role}}.

## Acceptance

By accepting, the Client confirms they have read and agree to this agreement, the payment schedule and the exit terms.
$tpl$)
on conflict (name, version) do nothing;
