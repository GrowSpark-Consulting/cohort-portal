# Launch guide

Step 4 of the build: what has to be done, by whom, before clients use the portal.
Work through it in order. **Settings → Launch checks** shows what is still missing (it shows whether each setting is set, never its value).

1. [Backups](#1-backups)
2. [One test restore](#2-one-test-restore)
3. [Import the 3 existing clients](#3-import-the-3-existing-clients)
4. [Switch Razorpay to live keys](#4-switch-razorpay-to-live-keys)
5. [Check that version 1 is ready](#5-check-that-version-1-is-ready)

---

## 1. Backups

There are two parts, because Supabase's backups do not include uploaded files.

**Database: Supabase daily backups.** The Free plan has no automatic backups. The **Pro plan** keeps 7 days of daily backups (Team keeps 14). Before launch, upgrade the project to Pro, then check that **Database → Backups** lists a backup from the last 24 hours.

**Files and an off-site copy: `scripts/backup.sh`.** Supabase's database backups do not contain the files in Storage: PAN copies, signed agreements, payment screenshots and signed PDFs. The script copies those and makes a separate database dump, so there is a copy outside Supabase.

Run it from a trusted computer that has `pg_dump` (PostgreSQL 15 or later), `psql` and Node. Set the three values in that terminal only, never in a file in the project:

```bash
export SUPABASE_DB_URL='postgresql://postgres:...@db.<project>.supabase.co:5432/postgres'
export NEXT_PUBLIC_SUPABASE_URL='https://<project>.supabase.co'
export SUPABASE_SERVICE_ROLE_KEY='...'
```

```bash
bash scripts/backup.sh
```

The script writes `backups/<date-time>/` with:

- `database.dump`: the database.
- `files/`: every stored file.
- `totals.txt`: counts and money totals.
- `SHA256SUMS`

`backups/` is ignored by git.

- Run it at least weekly, and on the day the 3 clients are imported.
- The folder contains client personal data. Move it to encrypted storage (for example an encrypted disk or a password-protected archive), keep the last few, and delete it from the laptop.
- `SUPABASE_DB_URL` is only for this script. Do not add it to the hosting settings.

## 2. One test restore

Do this once before launch. Do it again after any large change to the database.

1. Run `bash scripts/backup.sh` against production.
2. Create a **new, empty Supabase project** as a scratch copy. A Free project is fine; delete it afterwards. Do not restore into production.
3. Restore the database into the scratch project. Use its connection string, not production's:

   ```bash
   export SCRATCH_DB_URL='postgresql://postgres:...@db.<scratch-project>.supabase.co:5432/postgres'
   ```

   ```bash
   pg_restore --exit-on-error --no-owner --no-privileges --data-only --schema=auth --table=users -d "$SCRATCH_DB_URL" backups/<date-time>/database.dump
   ```

   ```bash
   pg_restore --exit-on-error --no-owner --no-privileges --schema=public -d "$SCRATCH_DB_URL" backups/<date-time>/database.dump
   ```

   The first command restores the staff sign-ins. The second restores all portal data.

4. Create the files bucket in the scratch project. In the SQL editor, run the `insert into storage.buckets …` statement at the end of `supabase/migrations/20261219000000_initial_schema.sql`.
5. Upload the files. Use the scratch project's URL and service role key:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL='https://<scratch-project>.supabase.co' SUPABASE_SERVICE_ROLE_KEY='<scratch key>' node scripts/restore-storage.mjs backups/<date-time>/files
   ```

6. Compare the totals:

   ```bash
   psql "$SCRATCH_DB_URL" --no-psqlrc --quiet --tuples-only --file=scripts/verify-totals.sql > restored-totals.txt
   ```

   ```bash
   diff backups/<date-time>/totals.txt restored-totals.txt && echo "Restore matches"
   ```

   No differences means the restore worked. Write down the date, then delete the scratch project and `restored-totals.txt`.

`npm run test:db` runs the same restore commands against a local database on every check. That shows the commands work. It does not replace this one real restore.

If production is ever lost, use the same steps with a new project as the target. Then:

- point the hosting settings at the new project;
- run the migrations that are newer than the backup (none, if the backup is recent);
- re-enter the staff 2FA. Sign-ins are restored, but have each person check they can sign in.

With the Pro plan, Supabase's own **Restore** on the Backups page restores the database in place. It does not restore files. Use `scripts/restore-storage.mjs` for those.

## 3. Import the 3 existing clients

For every client:

1. Add the client and their business, as for any new client.
2. Send the client details link if their details or PAN are missing. Or upload documents from the Documents tab.

Then follow the case that applies.

### Already signed on paper

1. **Documents tab:** upload the signed agreement scan as a PDF, with type **Signed agreement (offline)**. A photo must be converted to PDF first.
2. **New contract:**
   - Tick **Already signed on paper**.
   - Enter the terms exactly as on paper: program, fee, dues, money-back on or off, dates.
   - A template is optional. Choose **None (paper agreement only)** if the paper agreement doesn't match one.
3. **Submit for approval.** Pragadheesh checks the entered terms against the scan and approves. The fingerprint check works as for any contract: changing the fee after approval needs a new approval.
4. On the approved contract, use **Record offline acceptance**:
   - choose the scan
   - enter the signer's name and the date it was signed
   - confirm

   The contract becomes **Accepted**, and the scan is marked verified and becomes its signed PDF. This cannot be undone or edited.
5. **Payments tab:** enter each past payment as a **manual payment** with its real date, method and reference.
   - No Razorpay link is opened automatically for these contracts, so past payments can go in first.
   - The due statuses and the contract status (Active) follow the payments.
6. Only then, create a Razorpay link for what is still due, if anything.

### Not signed yet

1. Create the contract normally from the template. Submit it, have Pragadheesh approve it, and **Send agreement link**.
2. The client accepts on their phone with the email code.
3. If they already paid something before accepting, record it as a **manual payment** with its real date once the contract is accepted. The portal refuses payments before acceptance.
4. The first Razorpay link is created for what remains.

### After the import

Compare the **Dashboard** with each client's **Payments tab** and with your own records (bank statement, Razorpay dashboard). "Collected this month", "Overdue" and the money-back table must match. Then run `bash scripts/backup.sh`.

## 4. Switch Razorpay to live keys

Only Pragadheesh handles keys. He creates them and types them into the hosting settings himself. They are never sent by chat, email or WhatsApp, and never stored in the project.

1. Razorpay account activated (KYC done) for live payments.
2. In Razorpay, switch to **Live mode → Settings → API Keys** and generate a key. Then, in Vercel, go to **Project → Settings → Environment Variables**. For **Production** only, replace:
   - `RAZORPAY_KEY_ID` (starts `rzp_live_`)
   - `RAZORPAY_KEY_SECRET`

   Keep the test keys on Preview and Development.
3. Still in live mode, go to **Settings → Webhooks** and add a webhook:
   - URL: `https://<portal address>/api/razorpay/webhook`
   - Events: `payment_link.paid`, `payment_link.cancelled`, `payment_link.expired`
   - A new secret, which he enters as `RAZORPAY_WEBHOOK_SECRET` (Production).

   Live and test webhooks are separate.
4. Check the other settings:
   - `NEXT_PUBLIC_SITE_URL` is the real `https://` address.
   - `RESEND_API_KEY` and `EMAIL_FROM` are set.

   Redeploy so the new values are used.
5. Open **Settings → Launch checks** on the production site. Every line must be green. "Razorpay keys" is red if production still has a test key.
6. Do one small real payment: set up a test client with a Rs. 1 contract (approved and accepted), create its link, pay it, and check that:
   - the payment appears once;
   - the receipt email arrives;
   - Razorpay shows the webhook as delivered.

   Then refund it in Razorpay and record the refund.

Payment links created with test keys do not work after the switch. Cancel any open test links before switching.

## 5. Check that version 1 is ready

Tick each line from the build spec. "Enforced" lines are also covered by `npm run test:db` or the unit tests; check them once on the live site anyway.

| Ready when | How to check |
| --- | --- |
| A client can complete details, acceptance and payment on a phone without help | Ask someone who hasn't seen the portal to do it on their own phone with a test client. Watch and don't help. Note anything they got stuck on. |
| No payment link before approval and acceptance | Enforced by the database. On a draft or approved contract the Payments tab offers no link. |
| Changing a fee after approval requires a new approval | Edit a fee on an approved contract: it goes back to Draft and its agreement links are cancelled. |
| With money-back off, no money-back promise anywhere | Create a contract with money-back off, open its PDF and search for "money back", "refund" and "guarantee". The builder's check also blocks it. |
| Editing a template does not change an accepted contract | Publish a new template version, then open an accepted contract's PDF. It is the stored copy, unchanged. |
| A repeated Razorpay notification records one payment | Razorpay dashboard → Webhooks → resend a delivered event. The Payments tab still shows one payment. |
| A manual payment cancels the open Razorpay link | Create a link, then record a manual payment for that due. The link shows Cancelled, here and in Razorpay. |
| Raja's account cannot approve | Sign in as Raja: no Approve button. The database also refuses the approval. |
| An expired or cancelled client link shows no client data | Cancel a client link and open it. It shows only "This link is no longer active", with no client details. |
| Dashboard totals match the payment records for all 3 clients | See "After the import" above. |

Also before launch:

- Supabase **Authentication**: sign-ups off, MFA on, both staff have set up 2FA.
- The templates contain the reviewed clauses and are published.
- **Settings → Business details** are filled in (shown on receipts and agreements).

## Open items from the build spec

These still need answers from Grow Spark. The portal works without them, but the agreements and receipts depend on them:

- Grow Spark's legal structure, and Pragadheesh's role as signatory.
- Exit terms for monthly clients.
- Lawyer review of the templates and of the email-code acceptance method.
- CA confirmation of the GST position, including tax on monthly plans.
