/**
 * Web intelligence: pluggable search providers.
 * Tavily and Brave are supported; with no key configured the module reports
 * itself unavailable rather than fabricating results.
 */
import { resolveApiKey, credentialInfo } from '../settings.js';
import type { SearchResult } from '../../shared/types.js';
import { redact } from '../config.js';

export type SearchProviderId = 'tavily' | 'brave';

export function activeSearchProvider(): SearchProviderId | null {
  if (credentialInfo('tavily_api_key').configured) return 'tavily';
  if (credentialInfo('brave_search_api_key').configured) return 'brave';
  return null;
}

function sanitizeUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function cleanSnippet(text: unknown, max = 600): string {
  if (typeof text !== 'string') return '';
  return text
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export async function webSearch(query: string, limit = 5, signal?: AbortSignal): Promise<SearchResult[]> {
  const provider = activeSearchProvider();
  if (!provider) throw new Error('No web-search provider is configured.');
  const key = resolveApiKey(provider === 'tavily' ? 'tavily_api_key' : 'brave_search_api_key');
  if (!key) throw new Error('Search provider key is missing.');
  const max = Math.min(Math.max(limit, 1), 8);

  if (provider === 'tavily') {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        query: query.slice(0, 400),
        max_results: max,
        search_depth: 'basic',
        include_answer: false,
        include_raw_content: false,
      }),
      signal,
    });
    if (!res.ok) {
      throw new Error(`Tavily search failed (${res.status}): ${redact((await res.text()).slice(0, 300))}`);
    }
    const data = (await res.json()) as { results?: { title?: string; url?: string; content?: string; score?: number }[] };
    return (data.results ?? [])
      .map((r) => ({
        title: cleanSnippet(r.title, 200) || 'Untitled source',
        url: sanitizeUrl(r.url ?? '') ?? '',
        snippet: cleanSnippet(r.content),
        score: typeof r.score === 'number' ? r.score : undefined,
      }))
      .filter((r) => r.url);
  }

  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', query.slice(0, 400));
  url.searchParams.set('count', String(max));
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': key },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Brave search failed (${res.status}): ${redact((await res.text()).slice(0, 300))}`);
  }
  const data = (await res.json()) as {
    web?: { results?: { title?: string; url?: string; description?: string }[] };
  };
  return (data.web?.results ?? [])
    .map((r) => ({
      title: cleanSnippet(r.title, 200) || 'Untitled source',
      url: sanitizeUrl(r.url ?? '') ?? '',
      snippet: cleanSnippet(r.description),
    }))
    .filter((r) => r.url);
}

/** Fetch a page and strip it to readable text for research summarisation. */
export async function fetchPageText(url: string, signal?: AbortSignal): Promise<{ url: string; title: string; text: string }> {
  const safe = sanitizeUrl(url);
  if (!safe) throw new Error('Only http(s) URLs can be retrieved.');
  const res = await fetch(safe, {
    headers: { 'User-Agent': 'EDITH/1.0 (+local research assistant)', Accept: 'text/html,text/plain' },
    signal,
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`Could not retrieve page (${res.status}).`);
  const type = res.headers.get('content-type') || '';
  if (!type.includes('text/html') && !type.includes('text/plain')) {
    throw new Error('Unsupported page type; only HTML or plain text can be read.');
  }
  const html = (await res.text()).slice(0, 900_000);
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12_000);
  return { url: safe, title: title.slice(0, 200), text };
}
