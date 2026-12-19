# Grow Spark client portal

Client records, agreement acceptance, dues and payment status for Grow Spark Consulting.
Next.js on Vercel, Supabase (Postgres, staff login with 2FA, private file storage).

## Build status

| Step | Scope | Status |
| --- | --- | --- |
| 1. Records | Staff login with 2FA, clients, businesses, documents, client details link | **Built** |
| 2. Contracts | Templates, contract builder, approval, OTP acceptance, locked PDF | **Built** (templates need the real clauses) |
| 3. Payments | Dues, Razorpay (test mode), manual payments, receipts | Schema only |
| 4. Launch | Dashboard money figures, import of 3 clients, backups, live keys | Not started |

The full database schema for all four steps is already in place, so later steps add code, not table changes.

## What step 1 does

- **Staff sign-in**: email and password, then an authenticator app code. A session without 2FA sees no data: the database checks it, not only the screens. There is no public sign-up.
- **Clients**: search; filter by status, program and overdue; add a client.
- **Client profile**: Owner, Business, Contracts, Documents and Activity tabs. Payments shows a placeholder until step 3.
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
- Opening the first payment link after acceptance arrives with step 3.

## Rules enforced by the database

These hold even if someone bypasses the screens. They are covered by `npm run test:db`:

- Only the approver's account can record an approval; returning a contract needs a comment; approvals are permanent.
- An accepted contract cannot be edited or moved back (changes are amendments via `parent_contract_id`).
- Published template versions are frozen, so accepted contracts keep their exact version.
- Contract status moves only along the allowed path. Approved and Accepted can only be set by an approval and by the acceptance function, never directly.
- Changing terms or dues after approval returns the contract to Draft and cancels its agreement links. Dues of an accepted contract cannot change (only their payment status).
- Payments can only be reversed with a reason, never edited or deleted. One Razorpay payment ID is stored once.
- One open payment link per due. Repeated Razorpay webhook events are stored once.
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
7. In Settings, paste the real clauses into each template draft, have them reviewed, then publish.
8. `npm install`, then `npm run dev`. On first sign-in each staff member scans a QR code with their authenticator app.

## Checks

```bash
npm run typecheck
npm run lint
npm test          # unit tests: tokens, uploads, formatting, validation, links, templates, dues, OTP
npm run test:db   # schema and security rules against a local Postgres (needs psql)
npm run build
```

## Still to decide

See the build spec's open items: details for the 3 existing clients, Grow Spark's legal structure and Pragadheesh's role, exit terms for monthly clients, lawyer review of the templates and acceptance method, and CA confirmation of the GST position (including tax on monthly plans).
