import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function loadHandler(authenticated = false) {
  let handler!: (request: Request) => Promise<Response>;
  class AuthError extends Error { constructor(message: string, public status = 401) { super(message); } }
  const source = readFileSync('supabase/functions/universal-catalog/index.ts', 'utf8')
    .replace(/^import .* from .*;\n/, '');
  const db = { from: () => ({ select: () => ({ eq: () => ({
    maybeSingle: async () => ({ data: { id: 'owned-company' } }),
    order: async () => ({ data: [], error: null }),
  }) }) }) };
  runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    Deno: { serve: (fn: typeof handler) => { handler = fn; } },
    TextEncoder, Request, Response, URL, AuthError,
    console: { error() {} }, serviceClient: () => db,
    requireUser: async () => {
      if (!authenticated) throw new AuthError('Unauthenticated');
      return { role: 'company', userId: 'owner', supabase: db };
    },
  });
  return handler;
}

describe('Universal catalog HTTP and CORS', () => {
  it('answers browser preflight with an empty 204 and all SDK headers', async () => {
    const response = await loadHandler()(new Request('https://local.test', { method: 'OPTIONS' }));
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    const allowed = response.headers.get('access-control-allow-headers')!.split(',');
    for (const header of ['authorization', 'apikey', 'content-type', 'x-client-info']) expect(allowed).toContain(header);
    expect(response.headers.get('access-control-allow-methods')).toContain('POST');
  });
  it('preserves authentication on POST', async () => {
    const response = await loadHandler()(new Request('https://local.test', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(401);
  });
  it('lists the authenticated company sources without changing data', async () => {
    const response = await loadHandler(true)(new Request('https://local.test', { method: 'POST', body: '{"action":"list"}' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sources: [] });
  });
});
