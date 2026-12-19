-- Counts and money totals used to check a restore (and the dashboard).
-- Run against production and against the restored copy; the output must match.
select 'clients', count(*)::text from public.clients
union all select 'businesses', count(*)::text from public.businesses
union all select 'documents', count(*)::text from public.documents
union all select 'contracts', count(*)::text from public.contracts
union all select 'contracts accepted or later', count(*)::text from public.contracts
  where status in ('accepted', 'active', 'completed', 'ended_early')
union all select 'acceptances', count(*)::text from public.acceptances
union all select 'approvals', count(*)::text from public.approvals
union all select 'dues', count(*)::text from public.dues
union all select 'dues total (paise)', coalesce(sum(amount_paise), 0)::text from public.dues where status <> 'cancelled'
union all select 'payments', count(*)::text from public.payments
union all select 'payments received (paise)', coalesce(sum(amount_paise), 0)::text from public.payments where reversed_at is null
union all select 'payments reversed', count(*)::text from public.payments where reversed_at is not null
union all select 'custom links', count(*)::text from public.custom_payment_links
union all select 'custom payments', count(*)::text from public.custom_payments
union all select 'custom payments received (paise)', coalesce(sum(amount_paise), 0)::text from public.custom_payments where reversed_at is null
union all select 'last receipt number', greatest(
  coalesce((select max(receipt_number) from public.payments), 0),
  coalesce((select max(receipt_number) from public.custom_payments), 0))::text
union all select 'refunds (paise)', coalesce(sum(amount_paise), 0)::text from public.refunds
union all select 'activity entries', count(*)::text from public.activity_log
union all select 'stored files', count(*)::text from storage.objects where bucket_id = 'client-files';
