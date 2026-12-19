import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/** Razorpay's payment notifications. The route checks Razorpay's signature itself. */
export const WEBHOOK_PATH = "/api/razorpay/webhook";

/** Paths anyone may open: staff sign-in, the private client link pages and the webhook. */
export function isPublicPath(pathname: string): boolean {
  return pathname === "/login" || pathname.startsWith("/d/") || pathname === WEBHOOK_PATH;
}

/**
 * Refreshes the staff session cookie and sends signed-out visitors to /login.
 * Pages and actions still check the session and 2FA themselves; this is only
 * the first gate.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { pathname } = request.nextUrl;

  // Client link pages and the webhook never use the staff session.
  if (pathname.startsWith("/d/") || pathname === WEBHOOK_PATH) return response;

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  // getClaims() verifies the token; do not put code between creating the client and this call.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  if (!signedIn && !isPublicPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}
