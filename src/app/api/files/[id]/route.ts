import { NextResponse } from "next/server";
import { getSessionState } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { signedFileUrl } from "@/lib/uploads";

/**
 * Opens a private file for staff: checks the session and 2FA, then redirects to a
 * signed URL that expires in two minutes.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/files/[id]">) {
  const state = await getSessionState();
  if (state.kind !== "staff") return new NextResponse("Not found", { status: 404 });

  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Not found", { status: 404 });

  // Read through RLS, so only a staff member with 2FA can resolve the path.
  const db = await createClient();
  const { data: doc } = await db.from("documents").select("file_path").eq("id", id).maybeSingle();
  if (!doc) return new NextResponse("Not found", { status: 404 });

  const url = await signedFileUrl(doc.file_path as string);
  if (!url) return new NextResponse("File unavailable", { status: 502 });

  return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "no-store" } });
}
