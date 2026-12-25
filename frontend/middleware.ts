import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

const PORTAL_PREFIXES: { prefix: string; loginPath: string; publicPaths: string[] }[] = [
  { prefix: "/admin", loginPath: "/admin/login", publicPaths: ["/admin/login"] },
  { prefix: "/ward-coordinator", loginPath: "/ward-coordinator/login", publicPaths: ["/ward-coordinator/login"] },
  { prefix: "/nurse", loginPath: "/nurse/login", publicPaths: ["/nurse/login"] },
  { prefix: "/clinician", loginPath: "/clinician/login", publicPaths: ["/clinician/login"] },
  { prefix: "/pharmacy", loginPath: "/pharmacy/login", publicPaths: ["/pharmacy/login"] },
  { prefix: "/billing", loginPath: "/billing/login", publicPaths: ["/billing/login"] },
  {
    prefix: "/patient",
    loginPath: "/patient/login",
    publicPaths: ["/patient/login", "/patient/signup", "/patient/forgot-password", "/patient/activate"],
  },
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  const hasDemoCookie =
    Boolean(request.cookies.get("wardrelay_demo_session")?.value) ||
    Boolean(request.cookies.get("wardrelay_demo_active")?.value);

  // Skip protection for portal login/signup/forgot-password pages
  for (const portal of PORTAL_PREFIXES) {
    if (portal.publicPaths.includes(pathname)) {
      return NextResponse.next();
    }
  }

  if (!supabaseUrl || !supabaseKey) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isAppRoute = pathname.startsWith("/app");
  const isOnboarding = pathname.startsWith("/onboarding");

  if (!user && isOnboarding) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  if (!user && isAppRoute && !hasDemoCookie) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  for (const portal of PORTAL_PREFIXES) {
    if (pathname.startsWith(portal.prefix) && !user) {
      const loginUrl = new URL(portal.loginPath, request.url);
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/app/:path*",
    "/onboarding",
    "/admin/:path*",
    "/ward-coordinator/:path*",
    "/nurse/:path*",
    "/clinician/:path*",
    "/pharmacy/:path*",
    "/billing/:path*",
    "/patient/:path*",
  ],
};
