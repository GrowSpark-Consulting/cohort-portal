// Uploads a folder written by backup-storage.mjs back into the client-files bucket.
// Use it on a scratch project for the test restore, or on a new project after a loss.
// Usage: node scripts/restore-storage.mjs <folder>
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY of the TARGET project.
// Existing files are never overwritten.
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { createClient } from "@supabase/supabase-js";

const source = process.argv[2];
if (!source) throw new Error("Usage: node scripts/restore-storage.mjs <folder>");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const bucket = db.storage.from("client-files");

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

const types = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
let done = 0;
let skipped = 0;
for (const file of await walk(source)) {
  const path = relative(source, file).split(sep).join("/");
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const { error } = await bucket.upload(path, await readFile(file), {
    contentType: types[ext] ?? "application/octet-stream",
    upsert: false,
  });
  if (error && /exists|duplicate/i.test(error.message)) skipped += 1;
  else if (error) throw new Error(`Could not upload ${path}: ${error.message}`);
  else done += 1;
}
console.log(`Uploaded ${done} files, ${skipped} already there.`);
