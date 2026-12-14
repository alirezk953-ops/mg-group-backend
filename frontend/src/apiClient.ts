/**
 * Same-origin API client bootstrap.
 *
 * Protected /api routes require `Authorization: Bearer <jwt>`. Rather than
 * repeating that header in every component, attach the stored token once here
 * and clear the session if the server rejects it.
 */
const TOKEN_KEY = "erp_token";
const USER_KEY = "erp_user";

function isApiRequest(rawUrl: string): boolean {
  if (rawUrl === "/api" || rawUrl.startsWith("/api/")) return true;
  try {
    const url = new URL(rawUrl, window.location.href);
    return url.origin === window.location.origin && url.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

// Dashboard tokens are JWTs. Session tokens used by other apps are not, so we
// never attach them to an Authorization header.
function looksLikeJwt(token: string | null): token is string {
  return !!token && /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(token);
}

export function installApiClient() {
  const w = window as Window & { __apiClientInstalled?: boolean };
  if (w.__apiClientInstalled) return;
  w.__apiClientInstalled = true;

  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const apiRequest = isApiRequest(rawUrl);
    const isLogin = rawUrl.includes("/auth/login");
    const token = localStorage.getItem(TOKEN_KEY);

    let request: RequestInfo | URL = input;
    let options = init;

    if (apiRequest && !isLogin && looksLikeJwt(token)) {
      const headers = new Headers(init?.headers);
      if (!headers.has("Authorization")) {
        headers.set("Authorization", `Bearer ${token}`);
      }
      if (input instanceof Request) {
        request = new Request(input, { ...init, headers });
        options = undefined;
      } else {
        options = { ...init, headers };
      }
    }

    const response = await nativeFetch(request, options);

    if (apiRequest && !isLogin && response.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      window.dispatchEvent(new Event("auth:expired"));
    }

    return response;
  };
}
