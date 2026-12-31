import type { ModelSpec } from './providers';

type Route = Pick<ModelSpec, 'kind' | 'baseUrl'>;
const fixed: Record<string, string> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openrouter: 'https://openrouter.ai/api/v1',
};

export function validateRoute({ kind, baseUrl }: Route): URL {
  const pinned = fixed[kind];
  const local = kind === 'ollama' || kind === 'lmstudio';
  const raw = baseUrl?.trim() || pinned || (local ? 'http://localhost:' + (kind === 'ollama' ? 11434 : 1234) : '');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Enter a complete provider URL.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    /[?#\\]/.test(raw) ||
    (pinned && url.href.replace(/\/+$/, '') !== pinned) ||
    (local && (!loopback || !/^\/(v1\/?)?$/.test(url.pathname))) ||
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
    (!local && !pinned && kind !== 'openai-compatible')
  ) {
    throw new Error(
      'Check the provider address. Use the official API, HTTPS for custom servers, or localhost for local models.',
    );
  }
  return url;
}

/** Validate at dispatch, including SDK-built URLs. No redirects, cookies or ambient credentials. */
export function providerFetch(route: Route, transport: typeof fetch = globalThis.fetch): typeof fetch {
  const destination = validateRoute(route);
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== destination.origin || url.username || url.password)
      throw new Error('Provider destination changed.');
    return transport(input, { ...init, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
  };
}
