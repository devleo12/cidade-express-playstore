const APP_ORIGIN = 'https://www.cidadeexpress.com.br';

export interface ParsedNativeLink {
  route: string;
  code?: string;
  tokens?: {
    access_token: string;
    refresh_token: string;
  };
}

/** Converts only first-party HTTPS app links into safe in-app routes. */
export function parseNativeLink(value: string): ParsedNativeLink | null {
  try {
    const target = new URL(value);
    if (target.origin !== APP_ORIGIN || target.username || target.password) return null;

    const code = target.searchParams.get('code') || undefined;
    if (code) target.searchParams.delete('code');

    const fragment = new URLSearchParams(target.hash.replace(/^#/, ''));
    const accessToken = fragment.get('access_token');
    const refreshToken = fragment.get('refresh_token');
    const tokens = accessToken && refreshToken
      ? { access_token: accessToken, refresh_token: refreshToken }
      : undefined;

    const query = target.searchParams.toString();
    return {
      route: `${target.pathname}${query ? `?${query}` : ''}` || '/',
      ...(code ? { code } : {}),
      ...(tokens ? { tokens } : {}),
    };
  } catch {
    return null;
  }
}
