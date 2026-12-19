# Grow Spark client portal

Client records, agreement acceptance, dues and payment status for Grow Spark Consulting.
Next.js on Vercel, Supabase (Postgres, staff login with 2FA, private file storage).

## Build status

| Step | Scope | Status |
| --- | --- | --- |
| 1. Records | Staff login with 2FA, clients, businesses, documents, client details link | **Built** |
| 2. Contracts | Templates, contract builder, approval, OTP acceptance, locked PDF | **Built** (templates need the real clauses) |
| 3. Payments | Dues, Razorpay (test mode), manual payments, receipts | **Built** (needs Razorpay test keys) |
| 4. Launch | Dashboard money figures, import of 3 clients, backups, live keys | **Built** (launch tasks in [docs/LAUNCH.md](docs/LAUNCH.md)) |

The full database schema for all four steps is already in place, so later steps add code, not table changes.

## What step 1 does

- **Staff sign-in**: email and password, then an authenticator app code. A session without 2FA sees no data: the database checks it, not only the screens. There is no public sign-up.
- **Clients**: search; filter by status, program and overdue; add a client.
- **Client profile**: Owner, Business, Contracts, Documents, Payments and Activity tabs.
- **Details link**: Raja creates a private link (256-bit random token, only its SHA-256 hash is stored). It expires after 14 days, can be cancelled, and creating a new one cancels the old one. **Copy WhatsApp message** gives ready-to-send text. The link is shown once.
- **Client details page** (`/d/<token>`, built for phones): the data notice comes first and nothing is collected until the client agrees. Then the client confirms owner and business details and their signing authority, and uploads PAN and business documents. It warns against uploading Aadhaar and never shows files uploaded earlier. An expired or cancelled link shows no client data.
- **Documents**: PDF, JPG or PNG up to 10 MB. Files go straight from the browser to private storage through a one-time signed URL, then the server checks the file's real type from its first bytes. Staff open files through links that expire in 2 minutes, and mark documents verified.
- **Activity log**: every change, including client actions, is recorded and cannot be edited or deleted.

## What step 2 does

- **Templates** (Settings): two templates, `cohort` (12-month cohort) and `consulting` (personalised and monthly). Each change is a new version; a version is edited as a draft and then published, after which it is frozen. A contract keeps the version it was built on, so editing a template never changes an accepted contract.
  - Syntax: `{{placeholder}}` (the editor lists them), `{{dues_table}}` on its own line, `[[if money_back]] … [[/if]]` and `[[if not money_back]] … [[/if]]` (also `open_ended`, `has_tax`), `#`/`##`/`###` headings, `- ` bullets, `**bold**`.
  - Publishing is refused if the template has an unknown placeholder, unbalanced blocks, or any money-back wording that would still show with money-back off. The preview shows money-back off, on, and an open-ended monthly plan.
  - **The seeded v1 templates are skeletons.** They mark every money-back place the spec lists (5.4 second paragraph, all of Section 6, 7.1 last bullet, the Section 11 paragraph, 11.1 point 3, Annexure A) but the clause text must be pasted in from the current agreement and reviewed by the lawyer before publishing.
- **Contract builder** (client profile → Contracts → New contract): business, program, template version, dates, plan (one-time, instalments, monthly), fee, tax, dues (generated, then editable), scope and the money-back switch, with a live preview. Money-back is forced off for open-ended monthly plans. Dues must add up to the final amount. Tax is not offered on monthly plans yet.
- **Approval**: Raja submits; Pragadheesh approves or returns with a comment (Approvals page). Only the approver's account can decide, checked by the database. The approval stores a SHA-256 fingerprint of the exact terms. Any change to the terms or dues after approval sends the contract back to Draft and cancels any open agreement link.
- **Sending**: an approved contract gets a 14-day agreement link (resend replaces it, cancel stops it) with a ready WhatsApp message.
- **Client acceptance** (`/d/<token>`): the client reads the agreement on the page (PDF download available), ticks each statement (payment schedule, early exit, money-back only when on, personal data, full agreement), types their full name, and enters a 6-digit code emailed to them (10 minutes, 5 tries, at most one code a minute and five an hour).
- **Locked PDF**: on acceptance the server builds the PDF with an acceptance page (typed name, statements, OTP time, IST date and time, IP, browser, template version, Pragadheesh's approval with name and time, terms fingerprint), stores it privately with its SHA-256, and emails it to the client and both staff. The database refuses acceptance unless the contract is Sent, the latest approval matches the terms exactly, and the link is still open.
- **After acceptance**: the contract cannot be edited; a change is an **amendment** (a new contract linked to the original) that goes through approval and acceptance again. Raja closes a contract as Completed or Ended early with a date and reason.
- On acceptance, the first due's Razorpay link opens automatically (when Razorpay is set up), and the client's page shows **Pay now**.

## What step 3 does

- **Payments tab** (client profile): per accepted contract, the dues with what is left, overdue days, and how late each was settled (over 15 days is flagged on money-back contracts). Totals for dues, paid, outstanding and refunded.
- **Razorpay links**: **Create link** makes a Payment Link for what is left on one due (no part-payment; Razorpay sends no SMS or email, Raja sends the link). Blocked until the contract is accepted, by the screen and the database. **Copy pay link**, **Check** (asks Razorpay, in case a notification was missed) and **Cancel link**.
- **Payment notifications**: `/api/razorpay/webhook` checks Razorpay's signature on the raw body, stores each event once by its event ID, and records the payment once by its payment ID. The payment ID and the date paid are saved; the due turns Paid and the contract Active. A failure asks Razorpay to retry.
- **Manual payments**: amount, date, method, UTR or reference, optional screenshot, and an option to email the receipt. Any open Razorpay link for the due is cancelled at Razorpay first; if Razorpay says it was paid in the meantime, that payment is recorded instead and nothing is double-counted. Part payments are allowed; the due turns Paid when covered.
- **Reversals**: a wrong entry is reversed with a reason and stays visible, struck through. The due goes back to Pending.
- **Receipts**: each payment gets the next receipt number (`GS-R-00001`). The PDF shows the amount, method, reference, due, total fee, paid to date and outstanding balance after that payment; a reversed payment's receipt is marked REVERSED. Emailed to the client for Razorpay payments and, when ticked, manual ones.
- **Refunds**: made in the Razorpay dashboard or by bank transfer, then recorded with amount, date, reason and reference. Never more than was paid.
- **Open-ended monthly plans**: **Add next month's due** adds one more due at the agreed fee, one month after the last.
- **Closed contracts**: remaining pending dues can be cancelled so they stop counting as owed.
- **Client payments page** (`/d/<token>`, per contract): dues with **Pay now**, receipts and the signed agreement. 14-day link, replaceable and cancellable like the others.

## What step 4 does

- **Dashboard**:
  - Collected and refunded this month (IST).
  - Due in the next 30 days.
  - Overdue, with the number of clients.
  - Contracts waiting for action: awaiting approval, approved but not sent, sent (with expired links), drafts, client details and documents to verify.
  - Lists of overdue dues and dues coming up.
  - Fees received under money-back contracts, net of refunds, with late payments counted.
  - Totals use the same calculation as the Payments tab, and count only accepted or active contracts.
- **Paper agreements** (importing clients who already signed):
  - In the contract builder, tick **Already signed on paper**; a template is optional.
  - The contract still needs Pragadheesh's approval. Then **Record offline acceptance** links the uploaded signed PDF, the signer's name and the date.
  - The database checks the approval, the terms fingerprint, and that the file is that client's signed agreement.
  - Past payments go in as manual payments with their real dates; no Razorpay link is opened automatically.
- **Launch checks** (Settings): shows what is missing before launch, including live Razorpay keys on production. It shows whether each value is set, never the value itself.
- **Backups**:
  - `scripts/backup.sh` dumps the database and copies the private files, which Supabase backups do not include.
  - `scripts/restore-storage.mjs` puts the files back.
  - `scripts/verify-totals.sql` gives totals to compare after a restore.
  - The restore steps are in [docs/LAUNCH.md](docs/LAUNCH.md).

## Custom payment links

- **Payments tab → Custom payment links → New payment link**: a Razorpay link for any amount and purpose (a workshop, an extra session), for any client, with or without an agreement. Choose when it expires (1–30 days, or never).
- Payments arrive through the same webhook, once per Razorpay payment ID. Each gets the next receipt number and an emailed receipt showing the purpose.
- Open links can be copied, checked with Razorpay, or cancelled. Payments can be reversed with a reason, and refunds made in Razorpay are recorded against the payment.
- They count in the dashboard's "Collected this month". They are kept apart from contract dues, so the contract rules (no link before acceptance, dues follow payments) are unchanged.
- Needs the migration `supabase/migrations/20261223000000_custom_payment_links.sql`.

## Rules enforced by the database

These hold even if someone bypasses the screens. They are covered by `npm run test:db`:

- Only the approver's account can record an approval; returning a contract needs a comment; approvals are permanent.
- An accepted contract cannot be edited or moved back (changes are amendments via `parent_contract_id`).
- Published template versions are frozen, so accepted contracts keep their exact version.
- Contract status moves only along the allowed path. Approved and Accepted can only be set by an approval and by the acceptance function, never directly.
- Changing terms or dues after approval returns the contract to Draft and cancels its agreement links. Dues of an accepted contract cannot change (only their payment status).
- Payments can only be reversed with a reason, never edited or deleted. One Razorpay payment ID is stored once.
- One open payment link per due. Repeated Razorpay webhook events are stored once.
- No payment link or payment before acceptance. A manual payment is refused while a Razorpay link is open for the due, and cannot be more than what is left on it.
- A due's status follows its payments; staff cannot mark it Paid by hand. Payment links and refunds cannot be edited or deleted; refunds never exceed payments.
- A paper acceptance needs the approver's approval of the same terms and that client's signed PDF; switching a contract to or from paper after approval returns it to Draft.
- Money is whole paise (`bigint`); times are `timestamptz` shown in IST; overdue is calculated, not stored.

## Setup

1. Create a Supabase project (Mumbai region recommended).
2. **Auth settings**: turn off "Allow new users to sign up"; turn on MFA (TOTP).
3. Apply the migrations in `supabase/migrations/` in order, using the Supabase CLI (`supabase db push`) or the SQL editor. This also creates the private `client-files` bucket.
4. Create the two staff users in **Authentication → Users**, then add their rows (the IDs come from the Auth users list):

   ```sql
   insert into public.users (id, name, email, role) values
     ('<raja-auth-id>', 'Raja', '<raja-email>', 'admin'),
     ('<pragadheesh-auth-id>', 'Pragadheesh', '<pragadheesh-email>', 'approver');
   ```

5. Set up email: create a Resend account, verify the sending domain, and have Pragadheesh create the API key and enter `RESEND_API_KEY` and `EMAIL_FROM` in the hosting settings (not by chat or email).
6. Copy `.env.example` to `.env.local` and fill it in. On Vercel, add the same variables in the project settings. `SUPABASE_SERVICE_ROLE_KEY` is server-only.
7. Set up Razorpay in **test mode**: Pragadheesh creates the test API keys and enters `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in the hosting settings. In Razorpay, add a webhook to `<site>/api/razorpay/webhook` for `payment_link.paid`, `payment_link.cancelled` and `payment_link.expired`, with a secret he enters as `RAZORPAY_WEBHOOK_SECRET`. Live keys are switched in at launch.
8. In Settings, paste the real clauses into each template draft, have them reviewed, then publish.
9. `npm install`, then `npm run dev`. On first sign-in each staff member scans a QR code with their authenticator app.

## Checks

```bash
npm run typecheck
npm run lint
npm test          # unit tests: tokens, uploads, formatting, validation, links, templates, dues, OTP, payments, webhook
npm run test:db   # schema and security rules, then a dump-and-restore check, against a local Postgres (needs psql, pg_dump)
npm run build
```

## Launch

Follow [docs/LAUNCH.md](docs/LAUNCH.md): backups and one test restore, importing the 3 existing clients, live Razorpay keys, and the ready checklist.

## Still to decide

See the build spec's open items: details for the 3 existing clients, Grow Spark's legal structure and Pragadheesh's role, exit terms for monthly clients, lawyer review of the templates and acceptance method, and CA confirmation of the GST position (including tax on monthly plans).
