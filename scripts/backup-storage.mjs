// Copies every file in the private client-files bucket to a local folder.
// Usage: node scripts/backup-storage.mjs <folder>
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const target = process.argv[2];
if (!target) throw new Error("Usage: node scripts/backup-storage.mjs <folder>");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const bucket = db.storage.from("client-files");

async function walk(prefix) {
  const files = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await bucket.list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    for (const entry of data) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      // Folders have no id.
      if (entry.id === null) files.push(...(await walk(path)));
      else files.push(path);
    }
    if (data.length < 1000) break;
  }
  return files;
}

const paths = await walk("");
let done = 0;
for (const path of paths) {
  const { data, error } = await bucket.download(path);
  if (error) throw new Error(`Could not download ${path}: ${error.message}`);
  const file = join(target, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(await data.arrayBuffer()), { mode: 0o600 });
  done += 1;
}
console.log(`Copied ${done} files.`);
