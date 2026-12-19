-- Grow Spark client portal: initial schema.
--
-- Conventions (from the build spec):
--   * Money is whole paise in bigint columns ending in _paise. Never decimals.
--   * Times are timestamptz (stored UTC, shown in IST by the app).
--   * "Overdue" is calculated from dues.due_date, never stored.
--   * One owner (client) can have several businesses; one business several contracts.
--
-- Access model:
--   * Staff (rows in public.users, signed in with 2FA = aal2) read and write through RLS.
--   * Clients never touch the database directly. Client-link pages run on the server
--     with the service role, after the server has checked the link token.
--   * Storage is private; files are served through short-lived signed URLs created
--     on the server.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type public.user_role as enum ('admin', 'approver');

create type public.business_type as enum (
  'proprietorship', 'partnership', 'llp', 'private_limited', 'other'
);

create type public.document_type as enum (
  'pan',
  'gst_certificate',
  'udyam_certificate',
  'partnership_deed',
  'incorporation_certificate',
  'signed_agreement',
  'payment_screenshot',
  'other'
);

create type public.contract_status as enum (
  'draft',
  'awaiting_approval',
  'approved',
  'sent',
  'accepted',
  'active',
  'completed',
  'ended_early'
);

create type public.plan_type as enum ('full', 'instalments', 'monthly', 'custom');

create type public.approval_decision as enum ('approved', 'returned');

create type public.access_link_purpose as enum ('details', 'agreement', 'payments');

create type public.due_status as enum ('pending', 'paid', 'cancelled');

create type public.payment_link_status as enum ('created', 'paid', 'cancelled', 'expired');

create type public.payment_method as enum ('razorpay', 'upi', 'bank_transfer', 'cash', 'cheque', 'other');

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Permanent records: accepted contracts' acceptances, approvals, payments history
-- and the activity log cannot be rewritten or removed, from the screens or the API.
create or replace function public.forbid_change()
returns trigger
language plpgsql
as $$
begin
  raise exception '% rows are permanent and cannot be %', tg_table_name,
    case tg_op when 'DELETE' then 'deleted' else 'changed' end
    using errcode = 'insufficient_privilege';
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff users
-- ---------------------------------------------------------------------------

-- There is no public sign-up. A staff member is created in Supabase Auth by hand
-- and then given a row here; without a row they can see nothing.
create table public.users (
  id uuid primary key references auth.users (id) on delete restrict,
  name text not null,
  email text not null unique,
  role public.user_role not null,
  created_at timestamptz not null default now()
);

-- True when the caller is a staff member who has completed two-factor sign-in.
create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.users u where u.id = auth.uid());
$$;

create or replace function public.staff_role()
returns public.user_role
language sql
stable
security definer
set search_path = ''
as $$
  select u.role from public.users u
  where u.id = auth.uid() and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

-- ---------------------------------------------------------------------------
-- Records: clients, businesses, documents
-- ---------------------------------------------------------------------------

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) > 0),
  phone text,
  whatsapp text,
  email text,
  address text,
  -- Set when the client agrees to the data notice on the details page.
  -- Nothing is collected from the client before this.
  data_consent_at timestamptz,
  -- Set when the client submits the details page.
  details_submitted_at timestamptz,
  created_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger clients_updated_at before update on public.clients
  for each row execute function public.set_updated_at();

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete restrict,
  name text not null check (length(trim(name)) > 0),
  type public.business_type,
  type_other text,
  industry text,
  address text,
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$'),
  website text,
  -- Authority: the signer's role and their confirmation that they can sign.
  signer_role text,
  signer_authority_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index businesses_client_id_idx on public.businesses (client_id);

create trigger businesses_updated_at before update on public.businesses
  for each row execute function public.set_updated_at();

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete restrict,
  business_id uuid references public.businesses (id) on delete restrict,
  type public.document_type not null,
  file_path text not null unique,
  original_name text,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  -- Staff uploader, or null when uploaded by the client through a link.
  uploaded_by uuid references public.users (id),
  access_link_id uuid,
  verified_at timestamptz,
  verified_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  check ((verified_at is null) = (verified_by is null))
);

create index documents_client_id_idx on public.documents (client_id);

-- ---------------------------------------------------------------------------
-- Agreement templates and contracts
-- ---------------------------------------------------------------------------

create table public.programs (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind text not null check (kind in ('cohort', 'consulting')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Each saved change is a new row (name, version). A contract points at the exact
-- row it was accepted on, so editing a template never changes an accepted contract.
create table public.templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  version integer not null check (version > 0),
  body text not null,
  published_at timestamptz,
  created_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  unique (name, version)
);

create or replace function public.templates_immutable_once_published()
returns trigger
language plpgsql
as $$
begin
  if old.published_at is not null then
    raise exception 'A published template version cannot be changed; save a new version'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger templates_immutable before update on public.templates
  for each row execute function public.templates_immutable_once_published();

create trigger templates_no_delete before delete on public.templates
  for each row when (old.published_at is not null) execute function public.forbid_change();

create table public.contracts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete restrict,
  business_id uuid not null references public.businesses (id) on delete restrict,
  template_id uuid references public.templates (id) on delete restrict,
  -- Set on an amendment: points at the accepted contract it changes.
  parent_contract_id uuid references public.contracts (id) on delete restrict,
  program_id uuid references public.programs (id),
  program text not null,
  start_date date,
  end_date date,
  plan_type public.plan_type not null default 'full',
  -- Null for an open-ended monthly plan, which has no total fee.
  total_fee_paise bigint check (total_fee_paise is null or total_fee_paise >= 0),
  -- Percent. Null means "Not applicable", the default in the current agreement.
  tax_rate numeric(5, 2) check (tax_rate is null or (tax_rate >= 0 and tax_rate <= 100)),
  money_back boolean not null default false,
  scope text,
  status public.contract_status not null default 'draft',
  -- Import of an existing client whose paper agreement is already signed.
  accepted_offline boolean not null default false,
  closed_on date,
  close_reason text,
  created_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date),
  check ((status in ('completed', 'ended_early')) = (closed_on is not null))
);

create index contracts_client_id_idx on public.contracts (client_id);
create index contracts_status_idx on public.contracts (status);

create trigger contracts_updated_at before update on public.contracts
  for each row execute function public.set_updated_at();

-- An accepted contract is never edited: a change is an amendment (a new contract
-- with parent_contract_id). Only the status and closing fields may move forward.
create or replace function public.contracts_lock_after_acceptance()
returns trigger
language plpgsql
as $$
begin
  if old.status in ('accepted', 'active', 'completed', 'ended_early') then
    if (new.client_id, new.business_id, new.template_id, new.parent_contract_id,
        new.program_id, new.program, new.start_date, new.end_date, new.plan_type,
        new.total_fee_paise, new.tax_rate, new.money_back, new.scope, new.accepted_offline)
       is distinct from
       (old.client_id, old.business_id, old.template_id, old.parent_contract_id,
        old.program_id, old.program, old.start_date, old.end_date, old.plan_type,
        old.total_fee_paise, old.tax_rate, old.money_back, old.scope, old.accepted_offline)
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

create trigger contracts_lock before update on public.contracts
  for each row execute function public.contracts_lock_after_acceptance();

create trigger contracts_no_delete before delete on public.contracts
  for each row when (old.status in ('accepted', 'active', 'completed', 'ended_early'))
  execute function public.forbid_change();

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts (id) on delete restrict,
  user_id uuid not null references public.users (id),
  decision public.approval_decision not null,
  comment text,
  -- Fingerprint of the terms that were approved. If the terms change, the
  -- fingerprint no longer matches and the approval no longer counts.
  terms_hash text not null,
  decided_at timestamptz not null default now(),
  check (decision = 'approved' or length(trim(coalesce(comment, ''))) > 0)
);

create index approvals_contract_id_idx on public.approvals (contract_id);

-- Only the approver can approve or return a contract. Enforced here, not only in the UI.
create or replace function public.approvals_require_approver()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.users u where u.id = new.user_id and u.role = 'approver'
  ) then
    raise exception 'Only the approver can decide on a contract'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger approvals_approver_only before insert on public.approvals
  for each row execute function public.approvals_require_approver();

create trigger approvals_no_update before update on public.approvals
  for each row execute function public.forbid_change();
create trigger approvals_no_delete before delete on public.approvals
  for each row execute function public.forbid_change();

-- ---------------------------------------------------------------------------
-- Client links and OTPs
-- ---------------------------------------------------------------------------

create table public.access_links (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete restrict,
  contract_id uuid references public.contracts (id) on delete restrict,
  purpose public.access_link_purpose not null,
  -- SHA-256 of the random token. The token itself is never stored.
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_reason text,
  last_opened_at timestamptz,
  created_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  check (purpose = 'details' or contract_id is not null)
);

create index access_links_client_id_idx on public.access_links (client_id);

alter table public.documents
  add constraint documents_access_link_id_fkey
  foreign key (access_link_id) references public.access_links (id) on delete restrict;

create table public.otp_codes (
  id uuid primary key default gen_random_uuid(),
  access_link_id uuid not null references public.access_links (id) on delete restrict,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts >= 0 and attempts <= 5),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create index otp_codes_access_link_id_idx on public.otp_codes (access_link_id);

create table public.acceptances (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null unique references public.contracts (id) on delete restrict,
  template_id uuid references public.templates (id),
  typed_name text not null,
  signer_role text,
  -- The statements the client ticked, exactly as shown.
  statements jsonb not null default '[]'::jsonb,
  pdf_path text not null,
  pdf_sha256 text not null check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  otp_verified_at timestamptz,
  ip inet,
  user_agent text,
  accepted_at timestamptz not null default now()
);

create trigger acceptances_no_update before update on public.acceptances
  for each row execute function public.forbid_change();
create trigger acceptances_no_delete before delete on public.acceptances
  for each row execute function public.forbid_change();

-- ---------------------------------------------------------------------------
-- Dues and payments
-- ---------------------------------------------------------------------------

create table public.dues (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts (id) on delete restrict,
  number integer not null check (number > 0),
  amount_paise bigint not null check (amount_paise > 0),
  due_date date not null,
  status public.due_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (contract_id, number)
);

create trigger dues_updated_at before update on public.dues
  for each row execute function public.set_updated_at();

create table public.payment_links (
  id uuid primary key default gen_random_uuid(),
  due_id uuid not null references public.dues (id) on delete restrict,
  razorpay_link_id text not null unique,
  url text not null,
  status public.payment_link_status not null default 'created',
  created_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- At most one open link per due, so one link settles one due.
create unique index payment_links_one_open_per_due
  on public.payment_links (due_id) where status = 'created';

create trigger payment_links_updated_at before update on public.payment_links
  for each row execute function public.set_updated_at();

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  due_id uuid not null references public.dues (id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  method public.payment_method not null,
  -- Razorpay payment ID, or UTR / reference number for a manual payment.
  reference text,
  screenshot_document_id uuid references public.documents (id),
  receipt_number integer unique,
  paid_at timestamptz not null,
  recorded_by uuid references public.users (id),
  reversed_at timestamptz,
  reversed_by uuid references public.users (id),
  reversal_reason text,
  created_at timestamptz not null default now(),
  check ((reversed_at is null) = (reversal_reason is null))
);

create index payments_due_id_idx on public.payments (due_id);
create unique index payments_razorpay_reference_unique
  on public.payments (reference) where method = 'razorpay';

-- A wrong entry is reversed with a reason and never deleted or rewritten.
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
      new.receipt_number, new.paid_at, new.recorded_by, new.created_at)
     is distinct from
     (old.due_id, old.amount_paise, old.method, old.reference, old.screenshot_document_id,
      old.receipt_number, old.paid_at, old.recorded_by, old.created_at)
  then
    raise exception 'A payment can only be reversed, not edited'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger payments_reverse_only before update on public.payments
  for each row execute function public.payments_reverse_only();
create trigger payments_no_delete before delete on public.payments
  for each row execute function public.forbid_change();

create sequence public.receipt_number_seq start 1;

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts (id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  reason text not null,
  reference text,
  refunded_at timestamptz not null,
  recorded_by uuid references public.users (id),
  created_at timestamptz not null default now()
);

create trigger refunds_no_delete before delete on public.refunds
  for each row execute function public.forbid_change();

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  razorpay_event_id text not null unique,
  type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create trigger webhook_events_no_delete before delete on public.webhook_events
  for each row execute function public.forbid_change();

-- ---------------------------------------------------------------------------
-- Activity log and business settings
-- ---------------------------------------------------------------------------

create table public.activity_log (
  id bigint generated always as identity primary key,
  -- Null when the action was taken by a client through a link.
  user_id uuid references public.users (id),
  client_id uuid references public.clients (id),
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index activity_log_client_id_idx on public.activity_log (client_id, created_at desc);

create trigger activity_log_no_update before update on public.activity_log
  for each row execute function public.forbid_change();
create trigger activity_log_no_delete before delete on public.activity_log
  for each row execute function public.forbid_change();

-- Single row of business details used in agreements and receipts.
create table public.business_settings (
  id boolean primary key default true check (id),
  legal_name text not null default 'Grow Spark Consulting',
  address text,
  email text,
  phone text,
  gstin text,
  updated_at timestamptz not null default now()
);

insert into public.business_settings (id) values (true);

create trigger business_settings_updated_at before update on public.business_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row level security: closed by default
-- ---------------------------------------------------------------------------

alter table public.users enable row level security;
alter table public.clients enable row level security;
alter table public.businesses enable row level security;
alter table public.documents enable row level security;
alter table public.programs enable row level security;
alter table public.templates enable row level security;
alter table public.contracts enable row level security;
alter table public.approvals enable row level security;
alter table public.access_links enable row level security;
alter table public.otp_codes enable row level security;
alter table public.acceptances enable row level security;
alter table public.dues enable row level security;
alter table public.payment_links enable row level security;
alter table public.payments enable row level security;
alter table public.refunds enable row level security;
alter table public.webhook_events enable row level security;
alter table public.activity_log enable row level security;
alter table public.business_settings enable row level security;

-- The anon role (anyone with the public key) gets nothing at all.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.staff_role() to authenticated;

-- Staff: read everything.
create policy staff_read on public.users for select to authenticated using (public.is_staff());
create policy staff_read on public.clients for select to authenticated using (public.is_staff());
create policy staff_read on public.businesses for select to authenticated using (public.is_staff());
create policy staff_read on public.documents for select to authenticated using (public.is_staff());
create policy staff_read on public.programs for select to authenticated using (public.is_staff());
create policy staff_read on public.templates for select to authenticated using (public.is_staff());
create policy staff_read on public.contracts for select to authenticated using (public.is_staff());
create policy staff_read on public.approvals for select to authenticated using (public.is_staff());
create policy staff_read on public.access_links for select to authenticated using (public.is_staff());
create policy staff_read on public.acceptances for select to authenticated using (public.is_staff());
create policy staff_read on public.dues for select to authenticated using (public.is_staff());
create policy staff_read on public.payment_links for select to authenticated using (public.is_staff());
create policy staff_read on public.payments for select to authenticated using (public.is_staff());
create policy staff_read on public.refunds for select to authenticated using (public.is_staff());
create policy staff_read on public.activity_log for select to authenticated using (public.is_staff());
create policy staff_read on public.business_settings for select to authenticated using (public.is_staff());
-- otp_codes and webhook_events are server-only: no staff policy at all.

-- Admin (Raja): maintains records, contracts, dues and payments.
create policy admin_insert on public.clients for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.clients for update to authenticated using (public.staff_role() = 'admin');
create policy admin_insert on public.businesses for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.businesses for update to authenticated using (public.staff_role() = 'admin');
create policy admin_insert on public.documents for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.documents for update to authenticated using (public.staff_role() = 'admin');
create policy admin_all on public.programs for all to authenticated using (public.staff_role() = 'admin') with check (public.staff_role() = 'admin');
create policy admin_insert on public.templates for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.templates for update to authenticated using (public.staff_role() = 'admin');
create policy admin_insert on public.contracts for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.contracts for update to authenticated using (public.staff_role() = 'admin');
create policy admin_delete on public.contracts for delete to authenticated using (public.staff_role() = 'admin' and status = 'draft');
create policy admin_insert on public.access_links for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.access_links for update to authenticated using (public.staff_role() = 'admin');
create policy admin_insert on public.dues for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.dues for update to authenticated using (public.staff_role() = 'admin');
create policy admin_delete on public.dues for delete to authenticated using (public.staff_role() = 'admin' and status = 'pending');
create policy admin_insert on public.payments for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.payments for update to authenticated using (public.staff_role() = 'admin');
create policy admin_insert on public.refunds for insert to authenticated with check (public.staff_role() = 'admin');
create policy admin_update on public.business_settings for update to authenticated using (public.staff_role() = 'admin');

-- Approver (Pragadheesh): records decisions in their own name only.
create policy approver_insert on public.approvals for insert to authenticated
  with check (public.staff_role() = 'approver' and user_id = auth.uid());

-- Either staff member writes activity entries in their own name.
create policy staff_insert on public.activity_log for insert to authenticated
  with check (public.is_staff() and user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Private file storage
-- ---------------------------------------------------------------------------

-- PDF, JPG and PNG only, up to 10 MB. No storage policies are created, so only
-- the server (service role) can read or write; staff and clients get signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'client-files',
  'client-files',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
