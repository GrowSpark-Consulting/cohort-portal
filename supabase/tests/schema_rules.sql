-- Checks the database-level rules from the build spec against plain Postgres.
-- Run with scripts/test-db.sh. Stops at the first failure.
\set ON_ERROR_STOP on
\set QUIET on

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'approver@example.test'),
  ('00000000-0000-0000-0000-00000000000c', 'stranger@example.test');
insert into public.users (id, name, email, role) values
  ('00000000-0000-0000-0000-00000000000a', 'Admin', 'admin@example.test', 'admin'),
  ('00000000-0000-0000-0000-00000000000b', 'Approver', 'approver@example.test', 'approver');

create function public.t_act_as(uid text, aal text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'aal', aal, 'role', 'authenticated')::text, false);
$$;
grant execute on function public.t_act_as(text, text) to authenticated, anon;

create function public.t_refused(stmt text, label text) returns void
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok: % (%)', label, sqlerrm;
    return;
  end;
  raise exception 'FAIL: % should have been refused', label;
end;
$$;
grant execute on function public.t_refused(text, text) to authenticated, anon;

create function public.t_check(cond boolean, label text) returns void
language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok: %', label;
end;
$$;
grant execute on function public.t_check(boolean, text) to authenticated, anon;

-- Fixture data, as the server (bypasses RLS).
insert into public.clients (id, full_name) values
  ('10000000-0000-0000-0000-000000000001', 'Existing Client');
insert into public.businesses (id, client_id, name) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Biz');
insert into public.contracts (id, client_id, business_id, program, total_fee_paise, status) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '12-month cohort', 12000000, 'awaiting_approval');

-- 1. Anonymous callers get nothing.
set role anon;
select public.t_refused('select * from public.clients', 'anon cannot read clients');
select public.t_refused('insert into public.clients (full_name) values (''x'')', 'anon cannot insert clients');
reset role;

-- 2. Staff without 2FA (aal1) see and change nothing.
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal1');
set role authenticated;
select public.t_check((select count(*) from public.clients) = 0, 'aal1 staff sees no clients');
select public.t_refused('insert into public.clients (full_name) values (''x'')', 'aal1 staff cannot insert');
reset role;

-- 3. A signed-in user who is not staff sees nothing, even with 2FA.
select public.t_act_as('00000000-0000-0000-0000-00000000000c', 'aal2');
set role authenticated;
select public.t_check((select count(*) from public.clients) = 0, 'non-staff sees no clients');
reset role;

-- 4. Admin with 2FA can read and create records.
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
select public.t_check((select count(*) from public.clients) = 1, 'admin sees clients');
insert into public.clients (full_name, phone) values ('New Client', '+91 90000 00000');
select public.t_check((select count(*) from public.clients) = 2, 'admin can add a client');
select public.t_check((select count(*) from public.otp_codes) = 0, 'otp_codes hidden from staff');

-- 5. Admin cannot approve a contract (spec: "Raja's account cannot approve a contract").
select public.t_refused($$insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'approved', 'h')$$,
  'admin cannot approve (as self)');
select public.t_refused($$insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'approved', 'h')$$,
  'admin cannot approve in the approver''s name');
reset role;

-- Even the server cannot record an approval by a non-approver.
select public.t_refused($$insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'approved', 'h')$$,
  'service role cannot record admin approval');

-- 6. Approver can approve; returning needs a comment; decisions are permanent.
select public.t_act_as('00000000-0000-0000-0000-00000000000b', 'aal2');
set role authenticated;
insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'approved', 'h');
select public.t_refused($$insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'returned', 'h')$$,
  'return without comment refused');
select public.t_refused('insert into public.clients (full_name) values (''y'')', 'approver cannot add clients');
reset role;
select public.t_refused('update public.approvals set comment = ''x''', 'approvals cannot be edited');
select public.t_refused('delete from public.approvals', 'approvals cannot be deleted');

-- 7. An accepted contract is never edited, and cannot go back.
update public.contracts set status = 'accepted' where id = '30000000-0000-0000-0000-000000000001';
select public.t_refused($$update public.contracts set total_fee_paise = 1 where id = '30000000-0000-0000-0000-000000000001'$$,
  'accepted contract fee cannot change');
select public.t_refused($$update public.contracts set money_back = true where id = '30000000-0000-0000-0000-000000000001'$$,
  'accepted contract money-back cannot change');
select public.t_refused($$update public.contracts set status = 'draft' where id = '30000000-0000-0000-0000-000000000001'$$,
  'accepted contract cannot return to draft');
select public.t_refused($$delete from public.contracts where id = '30000000-0000-0000-0000-000000000001'$$,
  'accepted contract cannot be deleted');
update public.contracts set status = 'active' where id = '30000000-0000-0000-0000-000000000001';
select public.t_refused($$update public.contracts set status = 'completed' where id = '30000000-0000-0000-0000-000000000001'$$,
  'closing needs a date');
update public.contracts set status = 'completed', closed_on = '2027-12-31', close_reason = 'Program finished'
  where id = '30000000-0000-0000-0000-000000000001';

-- 8. Payments: one Razorpay payment per payment ID; reversed, never edited or deleted.
select public.t_refused($$insert into public.dues (contract_id, number, amount_paise, due_date)
  values ('30000000-0000-0000-0000-000000000001', 1, 100, '2027-01-01')$$, 'no new dues on an accepted contract');
insert into public.contracts (id, client_id, business_id, program, total_fee_paise) values
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '12-month cohort', 12000000);
insert into public.dues (id, contract_id, number, amount_paise, due_date) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 1, 12000000, '2027-01-01');
update public.contracts set status = 'accepted' where id = '30000000-0000-0000-0000-000000000002';
insert into public.payments (id, due_id, amount_paise, method, reference, paid_at) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 12000000, 'razorpay', 'pay_123', now());
select public.t_refused($$insert into public.payments (due_id, amount_paise, method, reference, paid_at)
  values ('40000000-0000-0000-0000-000000000001', 12000000, 'razorpay', 'pay_123', now())$$,
  'duplicate Razorpay payment refused');
select public.t_refused($$update public.payments set amount_paise = 1$$, 'payment amount cannot be edited');
select public.t_refused($$delete from public.payments$$, 'payments cannot be deleted');
select public.t_refused($$update public.payments set reversed_at = now()$$, 'reversal needs a reason');
update public.payments set reversed_at = now(), reversal_reason = 'Entered twice';
select public.t_refused($$update public.payments set reversal_reason = 'other'$$, 'reversed payment is final');

-- 9. One open payment link per due.
insert into public.payment_links (due_id, razorpay_link_id, url) values
  ('40000000-0000-0000-0000-000000000001', 'plink_1', 'https://rzp.io/i/1');
select public.t_refused($$insert into public.payment_links (due_id, razorpay_link_id, url)
  values ('40000000-0000-0000-0000-000000000001', 'plink_2', 'https://rzp.io/i/2')$$,
  'second open link for a due refused');

-- 10. Repeated webhook events are stored once.
insert into public.webhook_events (razorpay_event_id, type, payload) values ('evt_1', 'payment_link.paid', '{}');
select public.t_refused($$insert into public.webhook_events (razorpay_event_id, type, payload)
  values ('evt_1', 'payment_link.paid', '{}')$$, 'duplicate webhook event refused');

-- 11. Published template versions are frozen.
insert into public.templates (id, name, version, body, published_at) values
  ('60000000-0000-0000-0000-000000000001', 'cohort-12-month', 1, 'v1 body', now());
select public.t_refused($$update public.templates set body = 'changed'$$, 'published template cannot change');
select public.t_refused($$delete from public.templates$$, 'published template cannot be deleted');

-- 12. Activity log is append-only.
insert into public.activity_log (client_id, action) values ('10000000-0000-0000-0000-000000000001', 'test');
select public.t_refused($$delete from public.activity_log$$, 'activity cannot be deleted');
select public.t_refused($$update public.activity_log set action = 'x'$$, 'activity cannot be edited');

-- 13. Documents: only PDF/JPG/PNG up to 10 MB.
select public.t_refused($$insert into public.documents (client_id, type, file_path, mime_type, size_bytes)
  values ('10000000-0000-0000-0000-000000000001', 'pan', 'a', 'image/gif', 10)$$, 'gif refused');
select public.t_refused($$insert into public.documents (client_id, type, file_path, mime_type, size_bytes)
  values ('10000000-0000-0000-0000-000000000001', 'pan', 'b', 'application/pdf', 10485761)$$, 'over 10 MB refused');

-- 14. Storage bucket is private and restricted.
select public.t_check(
  (select not public and file_size_limit = 10485760
     and allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png']
   from storage.buckets where id = 'client-files'),
  'client-files bucket is private, 10 MB, PDF/JPG/PNG');

-- ---------------------------------------------------------------------------
-- Step 2: approval, terms changes and acceptance
-- ---------------------------------------------------------------------------
insert into public.contracts (id, client_id, business_id, program, total_fee_paise, money_back) values
  ('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '12-month cohort', 6000000, false);
insert into public.dues (contract_id, number, amount_paise, due_date) values
  ('30000000-0000-0000-0000-000000000003', 1, 3000000, '2027-01-01'),
  ('30000000-0000-0000-0000-000000000003', 2, 3000000, '2027-02-01');

-- 15. The admin cannot approve by changing the status.
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
update public.contracts set status = 'awaiting_approval' where id = '30000000-0000-0000-0000-000000000003';
select public.t_refused($$update public.contracts set status = 'approved' where id = '30000000-0000-0000-0000-000000000003'$$,
  'admin cannot set Approved directly');
select public.t_refused($$update public.contracts set status = 'accepted' where id = '30000000-0000-0000-0000-000000000003'$$,
  'admin cannot set Accepted directly');
reset role;

-- 16. A decision is only possible while awaiting approval, and it moves the contract.
select public.t_refused($$insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'approved', 'h')$$,
  'cannot approve a draft');
select public.t_act_as('00000000-0000-0000-0000-00000000000b', 'aal2');
set role authenticated;
insert into public.approvals (contract_id, user_id, decision, comment, terms_hash)
  values ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000b', 'returned', 'Fix the dates', 'h0');
reset role;
select public.t_check((select status = 'draft' from public.contracts where id = '30000000-0000-0000-0000-000000000003'),
  'returned contract goes back to Draft');
update public.contracts set status = 'awaiting_approval' where id = '30000000-0000-0000-0000-000000000003';
select public.t_act_as('00000000-0000-0000-0000-00000000000b', 'aal2');
set role authenticated;
insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000b', 'approved', 'h1');
reset role;
select public.t_check((select status = 'approved' from public.contracts where id = '30000000-0000-0000-0000-000000000003'),
  'approved contract is Approved');

-- 17. Changing the fee after approval cancels the approval and the open agreement link.
update public.contracts set status = 'sent' where id = '30000000-0000-0000-0000-000000000003';
insert into public.access_links (id, client_id, contract_id, purpose, token_hash, expires_at) values
  ('70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000003', 'agreement', 'hash-1', now() + interval '14 days');
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
update public.contracts set total_fee_paise = 7000000 where id = '30000000-0000-0000-0000-000000000003';
reset role;
select public.t_check((select status = 'draft' from public.contracts where id = '30000000-0000-0000-0000-000000000003'),
  'fee change after approval returns to Draft');
select public.t_check((select revoked_at is not null from public.access_links where id = '70000000-0000-0000-0000-000000000001'),
  'fee change after approval cancels the agreement link');

-- 18. Changing a due after approval does the same.
update public.contracts set total_fee_paise = 6000000, status = 'awaiting_approval' where id = '30000000-0000-0000-0000-000000000003';
insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000b', 'approved', 'h2');
update public.contracts set status = 'sent' where id = '30000000-0000-0000-0000-000000000003';
update public.dues set due_date = '2027-03-01' where contract_id = '30000000-0000-0000-0000-000000000003' and number = 2;
select public.t_check((select status = 'draft' from public.contracts where id = '30000000-0000-0000-0000-000000000003'),
  'due change after approval returns to Draft');

-- 19. Acceptance only with the approved terms, an open link, and only once.
update public.contracts set status = 'awaiting_approval' where id = '30000000-0000-0000-0000-000000000003';
insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000b', 'approved', 'h3');
update public.contracts set status = 'sent' where id = '30000000-0000-0000-0000-000000000003';
insert into public.access_links (id, client_id, contract_id, purpose, token_hash, expires_at) values
  ('70000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000003', 'agreement', 'hash-2', now() + interval '14 days');
select public.t_refused($$select public.record_acceptance('30000000-0000-0000-0000-000000000003',
  '70000000-0000-0000-0000-000000000002', 'h2', 'Client', 'Owner', '[]', 'p', repeat('a', 64), now(), null, null, now())$$,
  'acceptance refused when terms differ from the approved ones');
select public.t_refused($$select public.record_acceptance('30000000-0000-0000-0000-000000000003',
  '70000000-0000-0000-0000-000000000001', 'h3', 'Client', 'Owner', '[]', 'p', repeat('a', 64), now(), null, null, now())$$,
  'acceptance refused through a cancelled link');
select public.record_acceptance('30000000-0000-0000-0000-000000000003',
  '70000000-0000-0000-0000-000000000002', 'h3', 'Client', 'Owner', '[]', 'p', repeat('a', 64), now(), null, null, now());
select public.t_check((select status = 'accepted' from public.contracts where id = '30000000-0000-0000-0000-000000000003'),
  'accepted contract is Accepted');
select public.t_refused($$select public.record_acceptance('30000000-0000-0000-0000-000000000003',
  '70000000-0000-0000-0000-000000000002', 'h3', 'Client', 'Owner', '[]', 'p', repeat('a', 64), now(), null, null, now())$$,
  'a contract is accepted only once');
set role authenticated;
select public.t_refused($$select public.record_acceptance('30000000-0000-0000-0000-000000000003',
  '70000000-0000-0000-0000-000000000002', 'h3', 'Client', 'Owner', '[]', 'p', repeat('a', 64), now(), null, null, now())$$,
  'staff cannot call record_acceptance');
reset role;
select public.t_refused($$update public.dues set amount_paise = 1 where contract_id = '30000000-0000-0000-0000-000000000003'$$,
  'dues of an accepted contract cannot change');
update public.dues set status = 'paid' where contract_id = '30000000-0000-0000-0000-000000000003' and number = 1;
select public.t_check(true, 'due status can still change after acceptance');


-- ---------------------------------------------------------------------------
-- Step 3: payments
-- ---------------------------------------------------------------------------

-- 20. No payment link or payment before acceptance.
insert into public.contracts (id, client_id, business_id, program, total_fee_paise) values
  ('30000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '12-month cohort', 5000000);
insert into public.dues (id, contract_id, number, amount_paise, due_date) values
  ('40000000-0000-0000-0000-000000000005', '30000000-0000-0000-0000-000000000005', 1, 5000000, '2027-01-01');
update public.contracts set status = 'sent' where id = '30000000-0000-0000-0000-000000000005';
select public.t_refused($$insert into public.payment_links (due_id, razorpay_link_id, url)
  values ('40000000-0000-0000-0000-000000000005', 'plink_x', 'https://rzp.io/i/x')$$,
  'no payment link before the client accepts');
select public.t_refused($$insert into public.payments (due_id, amount_paise, method, reference, paid_at)
  values ('40000000-0000-0000-0000-000000000005', 100, 'upi', 'UTR1', now())$$,
  'no payment before the client accepts');

-- 21. A manual payment needs the open Razorpay link cancelled first.
select public.t_check((select status = 'pending' from public.dues where id = '40000000-0000-0000-0000-000000000001'),
  'a reversed payment leaves the due pending');
select public.t_refused($$insert into public.payments (due_id, amount_paise, method, reference, paid_at)
  values ('40000000-0000-0000-0000-000000000001', 100, 'upi', 'UTR1', now())$$,
  'manual payment refused while a Razorpay link is open');
update public.payment_links set status = 'cancelled' where razorpay_link_id = 'plink_1';
select public.t_refused($$update public.payment_links set status = 'created' where razorpay_link_id = 'plink_1'$$,
  'a cancelled link cannot be reopened');
select public.t_refused($$update public.payment_links set url = 'https://evil.example' where razorpay_link_id = 'plink_1'$$,
  'a payment link cannot be edited');
select public.t_refused($$delete from public.payment_links$$, 'payment links cannot be deleted');
select public.t_refused($$insert into public.payments (due_id, amount_paise, method, reference, paid_at)
  values ('40000000-0000-0000-0000-000000000001', 12000001, 'upi', 'UTR1', now())$$,
  'manual payment cannot exceed what is left');
select public.t_refused($$insert into public.payments (due_id, amount_paise, method, reference, paid_at)
  values ('40000000-0000-0000-0000-000000000001', 100, 'upi', 'UTR1', now() + interval '1 day')$$,
  'payment date cannot be in the future');
insert into public.payments (due_id, amount_paise, method, reference, paid_at)
  values ('40000000-0000-0000-0000-000000000001', 2000000, 'upi', 'UTR1', now() - interval '1 day');
select public.t_check((select status = 'pending' from public.dues where id = '40000000-0000-0000-0000-000000000001'),
  'a part payment leaves the due pending');
select public.t_check((select status = 'active' from public.contracts where id = '30000000-0000-0000-0000-000000000002'),
  'the first payment makes the contract Active');
insert into public.payments (id, due_id, amount_paise, method, reference, paid_at)
  values ('50000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000001', 10000000, 'bank_transfer', 'UTR2', now());
select public.t_check((select status = 'paid' from public.dues where id = '40000000-0000-0000-0000-000000000001'),
  'payments covering the due mark it Paid');
select public.t_refused($$insert into public.payment_links (due_id, razorpay_link_id, url)
  values ('40000000-0000-0000-0000-000000000001', 'plink_3', 'https://rzp.io/i/3')$$,
  'no payment link for a paid due');
select public.t_check((select count(distinct receipt_number) = count(*) and bool_and(receipt_number is not null) from public.payments),
  'every payment gets its own receipt number');

-- 22. Reversing a payment puts the due back to Pending.
update public.payments set reversed_at = now(), reversal_reason = 'Wrong client'
  where id = '50000000-0000-0000-0000-000000000003';
select public.t_check((select status = 'pending' from public.dues where id = '40000000-0000-0000-0000-000000000001'),
  'reversal puts the due back to Pending');

-- 23. Razorpay payments are recorded through their link, which then closes.
insert into public.payment_links (id, due_id, razorpay_link_id, url) values
  ('80000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'plink_4', 'https://rzp.io/i/4');
select public.t_refused($$insert into public.payments (due_id, amount_paise, method, reference, paid_at, payment_link_id)
  values ('40000000-0000-0000-0000-000000000001', 10000000, 'razorpay', null, now(), '80000000-0000-0000-0000-000000000001')$$,
  'a Razorpay payment needs its payment ID');
insert into public.payments (due_id, amount_paise, method, reference, paid_at, payment_link_id)
  values ('40000000-0000-0000-0000-000000000001', 10000000, 'razorpay', 'pay_456', now(), '80000000-0000-0000-0000-000000000001');
select public.t_check((select status = 'paid' from public.payment_links where id = '80000000-0000-0000-0000-000000000001'),
  'the paid link is closed');
select public.t_check((select status = 'paid' from public.dues where id = '40000000-0000-0000-0000-000000000001'),
  'the Razorpay payment settles the due');
select public.t_refused($$insert into public.payments (due_id, amount_paise, method, reference, paid_at)
  values ('40000000-0000-0000-0000-000000000001', 10000000, 'razorpay', 'pay_456', now())$$,
  'a repeated Razorpay notification records one payment');

-- 24. Refunds never exceed what was paid, and are permanent.
select public.t_refused($$insert into public.refunds (contract_id, amount_paise, reason, refunded_at)
  values ('30000000-0000-0000-0000-000000000002', 12000001, 'Too much', now())$$,
  'refund cannot exceed payments received');
insert into public.refunds (contract_id, amount_paise, reason, refunded_at)
  values ('30000000-0000-0000-0000-000000000002', 1000000, 'Goodwill', now());
select public.t_refused($$update public.refunds set amount_paise = 1$$, 'refunds cannot be edited');
select public.t_refused($$delete from public.refunds$$, 'refunds cannot be deleted');

-- 25. Staff cannot set a due's status by hand, or delete a due with payments.
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
select public.t_refused($$update public.dues set status = 'paid' where id = '40000000-0000-0000-0000-000000000005'$$,
  'staff cannot mark a due paid by hand');
reset role;

-- 26. Open-ended monthly plans get their next month's due, and nothing else.
insert into public.contracts (id, client_id, business_id, program, plan_type, monthly_fee_paise) values
  ('30000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'Monthly consulting', 'monthly', 2500000);
insert into public.dues (contract_id, number, amount_paise, due_date) values
  ('30000000-0000-0000-0000-000000000006', 1, 2500000, '2027-01-31');
update public.contracts set status = 'accepted' where id = '30000000-0000-0000-0000-000000000006';
select public.t_refused($$insert into public.dues (contract_id, number, amount_paise, due_date)
  values ('30000000-0000-0000-0000-000000000006', 2, 9999999, '2027-02-28')$$,
  'a monthly due at another amount is refused');
select public.t_act_as('00000000-0000-0000-0000-00000000000b', 'aal2');
set role authenticated;
select public.t_refused($$select public.add_next_monthly_due('30000000-0000-0000-0000-000000000006')$$,
  'the approver cannot add dues');
reset role;
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
select public.add_next_monthly_due('30000000-0000-0000-0000-000000000006');
reset role;
select public.t_check((select amount_paise = 2500000 and due_date = '2027-02-28' from public.dues
  where contract_id = '30000000-0000-0000-0000-000000000006' and number = 2), 'next monthly due added at the agreed fee');
select public.t_refused($$select public.add_next_monthly_due('30000000-0000-0000-0000-000000000001')$$,
  'no extra dues on a fixed-fee contract');


-- ---------------------------------------------------------------------------
-- Step 4: launch
-- ---------------------------------------------------------------------------

-- 27. Clients who signed on paper: approval first, then the offline acceptance.
insert into public.contracts (id, client_id, business_id, program, total_fee_paise, accepted_offline) values
  ('30000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '12-month cohort', 6000000, true);
insert into public.dues (contract_id, number, amount_paise, due_date) values
  ('30000000-0000-0000-0000-000000000007', 1, 6000000, '2026-06-01');
insert into public.documents (id, client_id, type, file_path, mime_type, size_bytes) values
  ('90000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'signed_agreement',
   'clients/10000000-0000-0000-0000-000000000001/signed_agreement/a.pdf', 'application/pdf', 1000),
  ('90000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'pan',
   'clients/10000000-0000-0000-0000-000000000001/pan/b.pdf', 'application/pdf', 1000);
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
select public.t_refused($$select public.record_offline_acceptance('30000000-0000-0000-0000-000000000007',
  '90000000-0000-0000-0000-000000000001', 'Existing Client', repeat('b', 64), 'h7', '2026-05-20')$$,
  'offline acceptance needs approval first');
reset role;
update public.contracts set status = 'awaiting_approval' where id = '30000000-0000-0000-0000-000000000007';
insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-00000000000b', 'approved', 'h7');
select public.t_act_as('00000000-0000-0000-0000-00000000000b', 'aal2');
set role authenticated;
select public.t_refused($$select public.record_offline_acceptance('30000000-0000-0000-0000-000000000007',
  '90000000-0000-0000-0000-000000000001', 'Existing Client', repeat('b', 64), 'h7', '2026-05-20')$$,
  'the approver cannot record an offline acceptance');
reset role;
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
select public.t_refused($$update public.contracts set status = 'accepted' where id = '30000000-0000-0000-0000-000000000007'$$,
  'Accepted offline cannot be set directly');
select public.t_refused($$select public.record_offline_acceptance('30000000-0000-0000-0000-000000000007',
  '90000000-0000-0000-0000-000000000001', 'Existing Client', repeat('b', 64), 'other', '2026-05-20')$$,
  'offline acceptance refused when terms differ');
select public.t_refused($$select public.record_offline_acceptance('30000000-0000-0000-0000-000000000007',
  '90000000-0000-0000-0000-000000000002', 'Existing Client', repeat('b', 64), 'h7', '2026-05-20')$$,
  'offline acceptance needs a signed agreement document');
select public.t_refused($$select public.record_offline_acceptance('30000000-0000-0000-0000-000000000007',
  '90000000-0000-0000-0000-000000000001', 'Existing Client', repeat('b', 64), 'h7', '2999-01-01')$$,
  'signing date cannot be in the future');
select public.t_refused($$select public.record_offline_acceptance('30000000-0000-0000-0000-000000000005',
  '90000000-0000-0000-0000-000000000001', 'Existing Client', repeat('b', 64), 'h7', '2026-05-20')$$,
  'only contracts marked as signed on paper');
select public.record_offline_acceptance('30000000-0000-0000-0000-000000000007',
  '90000000-0000-0000-0000-000000000001', 'Existing Client', repeat('b', 64), 'h7', '2026-05-20');
reset role;
select public.t_check((select status = 'accepted' from public.contracts where id = '30000000-0000-0000-0000-000000000007'),
  'offline acceptance makes the contract Accepted');
insert into public.contracts (id, client_id, business_id, program, total_fee_paise) values
  ('30000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '12-month cohort', 6000000);
update public.contracts set status = 'awaiting_approval' where id = '30000000-0000-0000-0000-000000000008';
insert into public.approvals (contract_id, user_id, decision, terms_hash)
  values ('30000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-00000000000b', 'approved', 'h8');
update public.contracts set accepted_offline = true where id = '30000000-0000-0000-0000-000000000008';
select public.t_check((select status = 'draft' from public.contracts where id = '30000000-0000-0000-0000-000000000008'),
  'switching to paper after approval needs a new approval');
select public.t_check((select (accepted_at at time zone 'Asia/Kolkata')::date = '2026-05-20' and otp_verified_at is null
  from public.acceptances where contract_id = '30000000-0000-0000-0000-000000000007'), 'the signing date is kept');
select public.t_check((select verified_at is not null from public.documents where id = '90000000-0000-0000-0000-000000000001'),
  'the signed scan is marked verified');
insert into public.payments (due_id, amount_paise, method, reference, paid_at)
  select id, 6000000, 'bank_transfer', 'UTR-OLD', '2026-06-02T06:30:00Z' from public.dues
   where contract_id = '30000000-0000-0000-0000-000000000007';
select public.t_check((select status = 'active' from public.contracts where id = '30000000-0000-0000-0000-000000000007'),
  'past payments with real dates can be entered');

-- 28. Custom payment links: any client, any amount, outside contracts.
select public.t_act_as('00000000-0000-0000-0000-00000000000b', 'aal2');
set role authenticated;
select public.t_refused($$insert into public.custom_payment_links (client_id, purpose, amount_paise, razorpay_link_id, url)
  values ('10000000-0000-0000-0000-000000000001', 'Workshop fee', 250000, 'plink_X1', 'https://rzp.io/x1')$$,
  'the approver cannot create a custom link');
reset role;
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
select public.t_refused($$insert into public.custom_payment_links (client_id, purpose, amount_paise, razorpay_link_id, url)
  values ('10000000-0000-0000-0000-000000000001', 'x', 250000, 'plink_X0', 'https://rzp.io/x0')$$,
  'a custom link needs a purpose');
select public.t_refused($$insert into public.custom_payment_links (client_id, purpose, amount_paise, razorpay_link_id, url)
  values ('10000000-0000-0000-0000-000000000001', 'Workshop fee', 50, 'plink_X0', 'https://rzp.io/x0')$$,
  'a custom link is at least Rs. 1');
insert into public.custom_payment_links (id, client_id, purpose, amount_paise, razorpay_link_id, url, created_by)
  values ('a0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Workshop fee', 250000,
          'plink_X1', 'https://rzp.io/x1', '00000000-0000-0000-0000-00000000000a');
select public.t_refused($$update public.custom_payment_links set amount_paise = 1000 where id = 'a0000000-0000-0000-0000-000000000001'$$,
  'a custom link cannot be edited');
select public.t_refused($$insert into public.custom_payments (link_id, client_id, amount_paise, reference, paid_at)
  values ('a0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 250000, 'pay_C1', now())$$,
  'staff cannot insert custom payments directly');
reset role;
select public.t_refused($$insert into public.custom_payments (link_id, client_id, amount_paise, reference, paid_at)
  values ('a0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 250000, 'pay_C1', now())$$,
  'a custom payment belongs to the link''s client');
select public.t_refused($$insert into public.custom_payments (link_id, client_id, amount_paise, reference, paid_at)
  values ('a0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 250000, 'UTR-1', now())$$,
  'a custom payment needs a Razorpay payment ID');
insert into public.custom_payments (id, link_id, client_id, amount_paise, reference, paid_at)
  values ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
          '10000000-0000-0000-0000-000000000001', 250000, 'pay_C1', now());
select public.t_refused($$insert into public.custom_payments (link_id, client_id, amount_paise, reference, paid_at)
  values ('a0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 250000, 'pay_C1', now())$$,
  'a repeated Razorpay notification records one custom payment');
select public.t_check((select status = 'paid' from public.custom_payment_links where id = 'a0000000-0000-0000-0000-000000000001'),
  'the custom link turns Paid');
select public.t_refused($$delete from public.custom_payment_links where id = 'a0000000-0000-0000-0000-000000000001'$$,
  'a custom link cannot be deleted, even with full access');
select public.t_refused($$delete from public.custom_payments where id = 'b0000000-0000-0000-0000-000000000001'$$,
  'a custom payment cannot be deleted, even with full access');
select public.t_check((select receipt_number > (select max(receipt_number) from public.payments)
  from public.custom_payments where id = 'b0000000-0000-0000-0000-000000000001'),
  'custom payments share the receipt number series');
select public.t_refused($$update public.custom_payment_links set status = 'created' where id = 'a0000000-0000-0000-0000-000000000001'$$,
  'a paid custom link cannot be reopened');
select public.t_act_as('00000000-0000-0000-0000-00000000000a', 'aal2');
set role authenticated;
select public.t_refused($$update public.custom_payments set amount_paise = 1 where id = 'b0000000-0000-0000-0000-000000000001'$$,
  'a custom payment cannot be edited');
select public.t_refused($$insert into public.refunds (custom_payment_id, amount_paise, reason, refunded_at)
  values ('b0000000-0000-0000-0000-000000000001', 250001, 'Too much', now())$$,
  'a refund cannot be more than the custom payment');
select public.t_refused($$insert into public.refunds (contract_id, custom_payment_id, amount_paise, reason, refunded_at)
  values ('30000000-0000-0000-0000-000000000007', 'b0000000-0000-0000-0000-000000000001', 100, 'Both', now())$$,
  'a refund is for a contract or a custom payment, not both');
insert into public.refunds (custom_payment_id, amount_paise, reason, refunded_at)
  values ('b0000000-0000-0000-0000-000000000001', 100000, 'Workshop cancelled', now());
select public.t_refused($$update public.custom_payments set reversed_at = now(), reversal_reason = 'no' where id = 'b0000000-0000-0000-0000-000000000001'$$,
  'reversing a custom payment needs a reason');
update public.custom_payments set reversed_at = now(), reversed_by = '00000000-0000-0000-0000-00000000000a',
  reversal_reason = 'Entered twice' where id = 'b0000000-0000-0000-0000-000000000001';
reset role;
select public.t_check((select reversed_at is not null from public.custom_payments where id = 'b0000000-0000-0000-0000-000000000001'),
  'a custom payment can be reversed with a reason');
set role anon;
select public.t_refused($$select * from public.custom_payment_links$$, 'the public key cannot read custom links');
reset role;

\echo 'All schema rule checks passed.'
