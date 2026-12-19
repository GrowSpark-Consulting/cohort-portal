-- Step 4: launch.
--
-- Importing clients who already signed on paper ("Accepted offline", spec:
-- "Existing clients"). The terms go through Pragadheesh's approval like any
-- contract, so he confirms they match the paper agreement. Raja then records
-- the acceptance against the uploaded signed PDF instead of sending a link.
-- Only this function can do that; the status rules still forbid setting
-- Accepted directly.

create or replace function public.record_offline_acceptance(
  p_contract_id uuid,
  p_document_id uuid,
  p_signer_name text,
  p_pdf_sha256 text,
  p_terms_hash text,
  p_accepted_on date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.contracts;
  v_approval public.approvals;
  v_doc public.documents;
  v_business public.businesses;
  v_id uuid;
begin
  if public.staff_role() is distinct from 'admin' then
    raise exception 'Only the admin can record an offline acceptance' using errcode = 'insufficient_privilege';
  end if;

  select * into v_contract from public.contracts where id = p_contract_id for update;
  if not found or not v_contract.accepted_offline then
    raise exception 'This contract is not marked as signed on paper' using errcode = 'check_violation';
  end if;
  -- Approved means the terms have not changed since approval (any change
  -- returns the contract to Draft).
  if v_contract.status <> 'approved' then
    raise exception 'Pragadheesh must approve the terms before the offline acceptance is recorded'
      using errcode = 'check_violation';
  end if;

  select * into v_approval from public.approvals
   where contract_id = p_contract_id order by decided_at desc, id desc limit 1;
  if not found or v_approval.decision <> 'approved' or v_approval.terms_hash <> p_terms_hash then
    raise exception 'The terms no longer match the approved terms' using errcode = 'check_violation';
  end if;

  select * into v_doc from public.documents where id = p_document_id;
  if not found or v_doc.client_id <> v_contract.client_id or v_doc.type <> 'signed_agreement'
     or v_doc.mime_type <> 'application/pdf' then
    raise exception 'Choose this client''s signed agreement, uploaded as a PDF' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.acceptances where pdf_path = v_doc.file_path) then
    raise exception 'That signed agreement is already used by another contract' using errcode = 'check_violation';
  end if;

  if length(trim(coalesce(p_signer_name, ''))) < 3 then
    raise exception 'Enter the name of the person who signed' using errcode = 'check_violation';
  end if;
  if p_accepted_on is null or p_accepted_on > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'The signing date cannot be in the future' using errcode = 'check_violation';
  end if;

  select * into v_business from public.businesses where id = v_contract.business_id;

  insert into public.acceptances (
    contract_id, template_id, typed_name, signer_role, statements, pdf_path, pdf_sha256,
    otp_verified_at, ip, user_agent, accepted_at, approval_id, terms_hash
  ) values (
    p_contract_id, v_contract.template_id, trim(p_signer_name), v_business.signer_role,
    jsonb_build_array(jsonb_build_object('key', 'offline', 'text',
      'Signed on paper. Scanned copy uploaded and recorded by Grow Spark staff.')),
    v_doc.file_path, p_pdf_sha256, null, null, null,
    (p_accepted_on::timestamp + time '12:00') at time zone 'Asia/Kolkata',
    v_approval.id, p_terms_hash
  ) returning id into v_id;

  update public.contracts set status = 'accepted' where id = p_contract_id;
  -- The paper agreement is now the record; mark the scan verified.
  update public.documents set verified_at = now(), verified_by = auth.uid()
   where id = p_document_id and verified_at is null;
  return v_id;
end;
$$;

revoke execute on function public.record_offline_acceptance(uuid, uuid, text, text, text, date) from public, anon;
grant execute on function public.record_offline_acceptance(uuid, uuid, text, text, text, date) to authenticated;

-- Switching a contract between "signed on paper" and "accept through the
-- portal" after approval needs a fresh approval, like any change to terms.
create or replace function public.contracts_offline_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.accepted_offline is distinct from old.accepted_offline and old.status in ('approved', 'sent') then
    new.status := 'draft';
    perform public.revoke_agreement_links(new.id, 'Signing method changed after approval');
  end if;
  return new;
end;
$$;

create trigger contracts_a_offline_change before update of accepted_offline on public.contracts
  for each row execute function public.contracts_offline_change();
