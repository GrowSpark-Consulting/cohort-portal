import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

let cached: SupabaseClient | undefined;

/**
 * Service-role client. Bypasses row level security, so use it only on the server
 * and only after checking a client link token or a staff session:
 *   - client link pages (clients have no login and no database access), and
 *   - private storage (signed upload and download URLs).
 */
export function createAdminClient(): SupabaseClient {
  if (!cached) {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw new Error("Missing environment variable SUPABASE_SERVICE_ROLE_KEY.");
    cached = createClient(publicEnv.supabaseUrl, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cached;
}

export { FILES_BUCKET } from "@/lib/storage";
