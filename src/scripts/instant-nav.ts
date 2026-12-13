/**
 * Instant navigation — start loading the next page the moment a finger lands
 * on a link (or a mouse rests on one), and hand that response to the
 * ClientRouter when the tap completes.
 *
 * WHY NOT ASTRO'S OWN `prefetch`. Astro's prefetch warms the HTTP cache with
 * `<link rel="prefetch">`, and the ClientRouter then loads the page with a
 * plain `fetch()`. Every SSR page here answers `max-age=0, must-revalidate`,
 * so that fetch goes back to the server anyway: measured on production
 * 2026-12-13, a prefetched /standings was requested twice and the second
 * request was not served from any cache. The prefetch bought nothing. Making
 * the HTML cacheable instead would risk serving a personalized page stale
 * after an owner changes something, so this module keeps its own short-lived,
 * in-memory copy and gives it to the router directly through the documented
 * `astro:before-preparation` loader hook.
 *
 * FRESHNESS. An entry is used at most once and only within ENTRY_TTL_MS of
 * when its request started. Any write `fetch` on the page (`isWriteRequest`) (a lineup save,
 * a claim, a watch toggle) empties the store, so a page warmed before an
 * owner changed something is never shown after it. The store is also emptied
 * after every swap.
 *
 * LIFECYCLE. A bundled module runs once per document; `document` survives
 * every ClientRouter swap, so each listener below is registered exactly once.
 */

/** How long a warmed page may be handed to the router. */
export const ENTRY_TTL_MS = 15_000;
/** Mouse must rest this long on a link before it counts as intent. */
export const HOVER_DELAY_MS = 65;

export interface WarmEntry {
  startedAt: number;
  response: Promise<WarmResponse | null>;
}

export interface WarmResponse {
  html: string;
  mediaType: string;
  /** Final URL when the server redirected, else undefined. */
  redirected?: string;
}

/** Store key: the URL without its fragment. */
export function cacheKey(href: string): string {
  const i = href.indexOf('#');
  return i === -1 ? href : href.slice(0, i);
}

/**
 * Would the ClientRouter soft-navigate this link, and is it worth warming?
 * Mirrors the router's own opt-outs so we never fetch a page it would load
 * with a full reload anyway.
 */
export function isWarmableLink(
  a: HTMLAnchorElement | null,
  location: { origin: string; pathname: string; search: string },
): boolean {
  if (!a || !a.href) return false;
  if (a.hasAttribute('download')) return false;
  if (a.target && a.target !== '_self') return false;
  if (a.hasAttribute('data-astro-reload')) return false;
  if (a.dataset.astroPrefetch === 'false') return false;
  const rel = (a.getAttribute('rel') || '').toLowerCase();
  if (/\bexternal\b/.test(rel)) return false;
  let url: URL;
  try {
    url = new URL(a.href);
  } catch {
    return false;
  }
  if (url.origin !== location.origin) return false;
  // Same page (hash jump or a no-op tap): nothing to load.
  if (url.pathname === location.pathname && url.search === location.search) return false;
  // API routes and files are not pages.
  if (url.pathname.startsWith('/api/')) return false;
  if (/\.[a-z0-9]{2,5}$/i.test(url.pathname)) return false;
  return true;
}

export function isFresh(entry: WarmEntry | undefined, now: number): entry is WarmEntry {
  return !!entry && now - entry.startedAt < ENTRY_TTL_MS;
}

/**
 * Does this request change something an owner could then see on another
 * page? Telemetry does not: Vercel's analytics scripts post to `/_vercel/*`
 * and the visit beacon to `/api/track-visit` on their own clock, and counting
 * them as writes would throw away a warmed page for nothing. Fire-and-forget
 * `keepalive` posts are telemetry by construction.
 */
export function isWriteRequest(input: RequestInfo | URL, init: RequestInit | undefined, origin: string): boolean {
  const req = typeof Request !== 'undefined' && input instanceof Request ? input : null;
  const method = (init?.method || req?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  if (init?.keepalive || req?.keepalive) return false;
  let path = '';
  try {
    path = new URL(req ? req.url : String(input), origin).pathname;
  } catch {
    return true;
  }
  if (path.startsWith('/_vercel/')) return false;
  if (path === '/api/track-visit') return false;
  return true;
}

function slowConnection(): boolean {
  const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } })
    .connection;
  return !!conn && (!!conn.saveData || /2g/.test(conn.effectiveType || ''));
}

async function loadPage(href: string): Promise<WarmResponse | null> {
  try {
    const res = await fetch(href, { credentials: 'same-origin', priority: 'high' } as RequestInit);
    if (!res.ok && res.status !== 404) return null;
    const contentType = res.headers.get('content-type') ?? '';
    const mediaType = contentType.split(';', 1)[0].trim();
    if (mediaType !== 'text/html' && mediaType !== 'application/xhtml+xml') return null;
    const html = await res.text();
    return { html, mediaType, redirected: res.redirected ? res.url : undefined };
  } catch {
    return null;
  }
}

/** Mirror of the router's own stylesheet preload, so the swap never flashes unstyled. */
function preloadNewStyles(newDocument: Document): Promise<unknown> {
  const pending: Promise<unknown>[] = [];
  for (const el of Array.from(newDocument.querySelectorAll<HTMLLinkElement>('head link[rel=stylesheet]'))) {
    const href = el.getAttribute('href');
    if (!href) continue;
    if (document.querySelector(`[rel=stylesheet][href="${CSS.escape(href)}"], [rel=preload][href="${CSS.escape(href)}"]`)) continue;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'style';
    link.href = href;
    pending.push(
      new Promise((resolve) => {
        link.addEventListener('load', resolve);
        link.addEventListener('error', resolve);
        document.head.append(link);
      }),
    );
  }
  return Promise.all(pending);
}

export function initInstantNav(): void {
  const w = window as unknown as { __instantNavInit?: boolean };
  if (w.__instantNavInit) return;
  w.__instantNavInit = true;

  const store = new Map<string, WarmEntry>();
  const clear = () => store.clear();

  function warm(a: HTMLAnchorElement | null) {
    if (!isWarmableLink(a, window.location)) return;
    if (slowConnection()) return;
    const key = cacheKey(a!.href);
    if (isFresh(store.get(key), Date.now())) return;
    store.set(key, { startedAt: Date.now(), response: loadPage(key) });
  }

  const anchorFrom = (t: EventTarget | null) =>
    (t instanceof Element ? t.closest('a[href]') : null) as HTMLAnchorElement | null;

  // The hover timer must die the moment a press starts: a tap (and a quick
  // click) emits mouseover right before mousedown, and a timer left running
  // fired AFTER the router had taken the warmed entry, fetching the page a
  // second time (seen on the preview, 2026-12-13).
  let hoverTimer = 0;
  const press = (e: Event) => {
    window.clearTimeout(hoverTimer);
    warm(anchorFrom(e.target));
  };
  // Phones: touchstart lands 100-300 ms before the click fires.
  document.addEventListener('touchstart', press, { passive: true, capture: true });
  // Desktop: mousedown is ~100 ms ahead of click; a resting hover is further ahead.
  document.addEventListener('mousedown', press, { passive: true, capture: true });
  document.addEventListener(
    'mouseover',
    (e) => {
      const a = anchorFrom(e.target);
      window.clearTimeout(hoverTimer);
      if (!a) return;
      hoverTimer = window.setTimeout(() => warm(a), HOVER_DELAY_MS);
    },
    { passive: true },
  );
  document.addEventListener('mouseout', () => window.clearTimeout(hoverTimer), { passive: true });
  // Keyboard users: focusing a link is the same signal as hovering it.
  document.addEventListener('focusin', (e) => warm(anchorFrom(e.target)), { passive: true });

  // Any write empties the store, so nothing warmed before it can be shown after it.
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (isWriteRequest(input, init, window.location.origin)) clear();
    return originalFetch(input, init);
  };
  document.addEventListener('submit', clear, { capture: true });

  document.addEventListener('astro:before-preparation', (event) => {
    window.clearTimeout(hoverTimer);
    const ev = event as Event & {
      to: URL;
      from: URL;
      formData?: FormData;
      newDocument: Document;
      loader: () => Promise<void>;
    };
    if (ev.formData) return;
    const key = cacheKey(ev.to.href);
    const entry = store.get(key);
    store.delete(key);
    if (!isFresh(entry, Date.now())) return;

    const defaultLoader = ev.loader;
    ev.loader = async () => {
      const warmed = await entry.response;
      if (!warmed) return defaultLoader();
      if (warmed.redirected) {
        const redirectedTo = new URL(warmed.redirected);
        // A redirect off-site, or one the router must follow itself: let it.
        if (redirectedTo.origin !== ev.to.origin) return defaultLoader();
        redirectedTo.hash = ev.to.hash;
        ev.to = redirectedTo;
      }
      const doc = new DOMParser().parseFromString(warmed.html, warmed.mediaType as DOMParserSupportedType);
      doc.querySelectorAll('noscript').forEach((el) => el.remove());
      // A page without the router cannot be swapped in; the default loader
      // knows how to turn that into a full navigation.
      if (!doc.querySelector('[name="astro-view-transitions-enabled"]')) return defaultLoader();
      ev.newDocument = doc;
      await preloadNewStyles(doc);
    };
  });

  document.addEventListener('astro:after-swap', clear);
}
