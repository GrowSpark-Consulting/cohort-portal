# Grow Spark client portal

Client records, agreement acceptance, dues and payment status for Grow Spark Consulting.
Next.js on Vercel, Supabase (Postgres, staff login with 2FA, private file storage).

## Build status

| Step | Scope | Status |
| --- | --- | --- |
| 1. Records | Staff login with 2FA, clients, businesses, documents, client details link | **Built** |
| 2. Contracts | Templates, contract builder, approval, OTP acceptance, locked PDF | Schema only |
| 3. Payments | Dues, Razorpay (test mode), manual payments, receipts | Schema only |
| 4. Launch | Dashboard money figures, import of 3 clients, backups, live keys | Not started |

The full database schema for all four steps is already in place, so later steps add code, not table changes.

## What step 1 does

- **Staff sign-in**: email and password, then an authenticator app code. A session without 2FA sees no data: the database checks it, not only the screens. There is no public sign-up.
- **Clients**: search; filter by status, program and overdue; add a client.
- **Client profile**: Owner, Business, Documents and Activity tabs. Contracts and Payments show placeholders until steps 2 and 3.
- **Details link**: Raja creates a private link (256-bit random token, only its SHA-256 hash is stored). It expires after 14 days, can be cancelled, and creating a new one cancels the old one. **Copy WhatsApp message** gives ready-to-send text. The link is shown once.
- **Client details page** (`/d/<token>`, built for phones): the data notice comes first and nothing is collected until the client agrees. Then the client confirms owner and business details and their signing authority, and uploads PAN and business documents. It warns against uploading Aadhaar and never shows files uploaded earlier. An expired or cancelled link shows no client data.
- **Documents**: PDF, JPG or PNG up to 10 MB. Files go straight from the browser to private storage through a one-time signed URL, then the server checks the file's real type from its first bytes. Staff open files through links that expire in 2 minutes, and mark documents verified.
- **Activity log**: every change, including client actions, is recorded and cannot be edited or deleted.

## Rules enforced by the database

These hold even if someone bypasses the screens. They are covered by `npm run test:db`:

- Only the approver's account can record an approval; returning a contract needs a comment; approvals are permanent.
- An accepted contract cannot be edited or moved back (changes are amendments via `parent_contract_id`).
- Published template versions are frozen, so accepted contracts keep their exact version.
- Payments can only be reversed with a reason, never edited or deleted. One Razorpay payment ID is stored once.
- One open payment link per due. Repeated Razorpay webhook events are stored once.
- Money is whole paise (`bigint`); times are `timestamptz` shown in IST; overdue is calculated, not stored.

## Setup

1. Create a Supabase project (Mumbai region recommended).
2. **Auth settings**: turn off "Allow new users to sign up"; turn on MFA (TOTP).
3. Apply the migration in `supabase/migrations/`, using the Supabase CLI (`supabase db push`) or the SQL editor. This also creates the private `client-files` bucket.
4. Create the two staff users in **Authentication → Users**, then add their rows (the IDs come from the Auth users list):

   ```sql
   insert into public.users (id, name, email, role) values
     ('<raja-auth-id>', 'Raja', '<raja-email>', 'admin'),
     ('<pragadheesh-auth-id>', 'Pragadheesh', '<pragadheesh-email>', 'approver');
   ```

5. Copy `.env.example` to `.env.local` and fill it in. On Vercel, add the same variables in the project settings. `SUPABASE_SERVICE_ROLE_KEY` is server-only.
6. `npm install`, then `npm run dev`. On first sign-in each staff member scans a QR code with their authenticator app.

## Checks

```bash
npm run typecheck
npm run lint
npm test          # unit tests: tokens, uploads, money/IST formatting, validation, links
npm run test:db   # schema and security rules against a local Postgres (needs psql)
npm run build
```

## Still to decide before step 2

See the build spec's open items: details for the 3 existing clients, Grow Spark's legal structure and Pragadheesh's role, exit terms for monthly clients, lawyer review of the templates and acceptance method, and CA confirmation of the GST position.
