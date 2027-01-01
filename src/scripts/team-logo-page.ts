/**
 * The Team Logo page's behavior (`TeamLogoPage.astro`): pick a file, prepare
 * and check it, show it on real pages, send it.
 */
import { canSend, type LogoCheck, type LogoGround, type PhotoShape } from '../utils/logo-check';
import { LogoFileError, prepareLogo, type PreparedLogo } from '../utils/logo-prepare';

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** One key per picture: our own assets are the same file on any of our hosts. */
const pictureKey = (src: string) => {
  try {
    const { host, pathname } = new URL(src, location.href);
    return pathname.startsWith('/assets/') ? pathname : host + pathname;
  } catch {
    return '';
  }
};

interface Art { light: string; dark: string }

export function initTeamLogoPage() {
  const root = document.querySelector<HTMLElement>('[data-logo-page]');
  if (!root || root.dataset.bound === '1') return;
  root.dataset.bound = '1';
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const { league = '', franchise = '', holiday = '', icon: liveIcon = '', iconDark: liveDark = '' } = root.dataset;

  const input = $<HTMLInputElement>('[data-logo-file]');
  const drop = $('[data-logo-drop]');
  const progress = $('[data-logo-progress]');
  const sendBtn = $<HTMLButtonElement>('[data-logo-send]');
  const sent = $('[data-logo-sent]');
  const frame = $<HTMLIFrameElement>('[data-logo-frame]');
  let logo: PreparedLogo | null = null;
  // A confirmed logo that isn't live yet shows until a newer one is picked.
  const { ahead, aheadDark } = root.dataset;
  const own = new Set([liveIcon, liveDark].filter(Boolean).map(pictureKey));
  /** Other teams' confirmed logos, by the picture each one replaces. */
  const others = new Map<string, Art>();
  for (const { was, ...next } of JSON.parse(root.dataset.others || '[]') as (Art & { was: (string | null)[] })[]) {
    for (const src of was) if (src) others.set(pictureKey(src), next);
  }
  let art: Art | null = ahead ? { light: ahead, dark: aheadDark || ahead } : null;
  let mode: 'light' | 'dark' = root.dataset.darkOnly !== undefined || document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  let turn = 0;

  const say = (el: HTMLElement, text: string, tone = '') => {
    el.textContent = text;
    el.dataset.tone = tone;
  };

  root.querySelector<HTMLSelectElement>('[data-logo-team]')?.addEventListener('change', (e) => {
    const url = new URL(location.href);
    url.searchParams.set('team', (e.target as HTMLSelectElement).value);
    location.assign(url);
  });

  /* ── The real pages, with every confirmed logo swapped in ── */
  function dressFrame() {
    const doc = frame.contentDocument;
    if (!doc?.body || !frame.getAttribute('src')) return;
    doc.documentElement.classList.toggle('dark', mode === 'dark');
    // Dressed for the holiday this logo is for, or for none, whatever is open today.
    if (holiday) doc.documentElement.dataset.season = holiday;
    else delete doc.documentElement.dataset.season;
    let first = null as HTMLImageElement | null;
    doc.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
      const src = img.dataset.logoWas ?? img.getAttribute('src') ?? '';
      const key = pictureKey(src);
      const mine = own.has(key);
      const shown = (mine ? art : others.get(key))?.[mode];
      // The biggest one in the page itself; the header's and the closed menu's don't count.
      if (mine && img.offsetParent && img.closest('main') && img.offsetWidth > (first?.offsetWidth ?? 0)) first = img;
      if (!shown || img.src === shown) return;
      img.dataset.logoWas = src;
      img.removeAttribute('srcset');
      // The holiday skin repaints these by team, whatever their src.
      delete img.dataset.seasonalFranchise;
      img.src = shown;
    });
    $('[data-logo-frame-note]').textContent = first
      ? 'This is the live page. Scroll around to see more.'
      : "Your team isn't on this page right now. Try another one.";
    return first;
  }

  function loadFrame(src: string) {
    $('[data-logo-frame-note]').textContent = 'Loading the page…';
    frame.src = src;
  }

  let frameWatch: MutationObserver | null = null;
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    if (!doc?.body || !frame.getAttribute('src')) return;
    // A preview, not a second browser: no pop-ups over the logo, no wandering off.
    const style = doc.createElement('style');
    style.textContent = 'dialog, .ui-modal, .ui-scrim { display: none !important; }';
    doc.head.append(style);
    doc.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); }, true);
    dressFrame();
    // Once the page has settled: some pages set their own scroll as they load.
    setTimeout(() => {
      if (frame.contentDocument === doc) dressFrame()?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, 400);
    // Parts of these pages draw themselves after load.
    frameWatch?.disconnect();
    let queued = false;
    frameWatch = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      setTimeout(() => { queued = false; dressFrame(); }, 150);
    });
    frameWatch.observe(doc.body, { childList: true, subtree: true });
  });

  const pressOnly = (sel: string, on: Element) =>
    root.querySelectorAll(sel).forEach((b) => b.setAttribute('aria-pressed', String(b === on)));
  root.querySelectorAll<HTMLElement>('[data-logo-page-src]').forEach((b) =>
    b.addEventListener('click', () => {
      pressOnly('[data-logo-page-src]', b);
      loadFrame(b.dataset.logoPageSrc!);
    }),
  );
  root.querySelectorAll<HTMLElement>('[data-logo-mode]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.logoMode === mode));
    b.addEventListener('click', () => {
      pressOnly('[data-logo-mode]', b);
      mode = b.dataset.logoMode as typeof mode;
      dressFrame();
    });
  });
  // The frame is a whole page, so it waits until someone scrolls to it.
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    const first = root.querySelector<HTMLElement>('[data-logo-page-src][aria-pressed="true"]');
    if (first && !frame.getAttribute('src')) loadFrame(first.dataset.logoPageSrc!);
  }, { rootMargin: '300px' });
  seen.observe(frame);

  /* ── Pick, prepare, check ── */
  function showChecks(checks: LogoCheck[]) {
    $('[data-logo-checks]').replaceChildren(
      ...checks.map((c) => {
        const li = document.createElement('li');
        li.dataset.status = c.status;
        const label = document.createElement('b');
        label.textContent = c.label;
        const detail = document.createElement('span');
        detail.textContent = c.detail;
        li.append(label, detail);
        return li;
      }),
    );
    const ok = canSend(checks);
    const asks = checks.filter((c) => c.ask && (c.status === 'fail' || c.status === 'warn')).map((c) => c.ask!);
    $('[data-logo-ask-box]').hidden = !asks.length;
    $('[data-logo-ask]').textContent = asks.length ? `Keep the same logo, but fix this. ${asks.join(' ')}` : '';
    $('[data-logo-verdict]').textContent = ok
      ? asks.length ? 'It passes, with one thing worth improving.' : 'It passes every check.'
      : 'Not ready yet. Here is what to fix.';
    $('[data-logo-result]').hidden = false;
    sendBtn.disabled = !ok;
    say(sent, ok ? '' : 'Upload a logo that passes every check first.');
  }

  function showArt(files: PreparedLogo) {
    if (art) for (const url of new Set(Object.values(art))) URL.revokeObjectURL(url);
    const light = URL.createObjectURL(files.icon);
    art = { light, dark: files.iconDark ? URL.createObjectURL(files.iconDark) : light };
    // A team with no icon yet has its initials here instead of a picture.
    root!.querySelectorAll<HTMLElement>('[data-logo-art]').forEach((el) => {
      const src = art![el.dataset.logoArt as 'light' | 'dark'];
      if (el instanceof HTMLImageElement) {
        el.loading = 'eager';
        el.src = src;
        return;
      }
      const img = document.createElement('img');
      img.className = el.className.replace(/team-logo--(initials|on-\w+)/g, '');
      img.style.cssText = el.style.cssText;
      img.dataset.logoArt = el.dataset.logoArt;
      img.alt = '';
      img.src = src;
      el.replaceWith(img);
    });
    $('[data-logo-showing]').textContent = 'This is your new logo. Only you can see it until you confirm it.';
    dressFrame();
  }

  const shapes = $('[data-logo-shapes]');
  let picked: File | null = null;

  async function take(file: File | undefined, shape: PhotoShape = 'cutout') {
    if (!file) return;
    const mine = ++turn;
    if (file !== picked) shapes.hidden = true;
    picked = file;
    root!.querySelectorAll<HTMLElement>('[data-logo-shape]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.logoShape === shape)));
    logo = null;
    sendBtn.hidden = false;
    sendBtn.disabled = true;
    $('[data-logo-result]').hidden = true;
    say(progress, 'Checking your logo…');
    // The first photo waits for the cut-out model to download.
    const slow = setTimeout(() => {
      if (mine === turn) say(progress, 'Finding the subject of your photo. The first one can take a few seconds…');
    }, 1500);
    // Let the words paint before the pixel work holds the page.
    await new Promise((done) => setTimeout(done, 30));
    try {
      const prepared = await prepareLogo(file, root!.dataset.ground as LogoGround, shape);
      if (mine !== turn) return;
      logo = prepared;
      shapes.hidden = !prepared.hadBackground;
      showArt(prepared);
      showChecks(prepared.checks);
      say(progress, '');
    } catch (err) {
      if (mine !== turn) return;
      say(progress, err instanceof LogoFileError ? err.message : 'Something went wrong checking that file. Try again.', 'bad');
    } finally {
      clearTimeout(slow);
    }
  }

  root.querySelectorAll<HTMLElement>('[data-logo-shape]').forEach((b) =>
    b.addEventListener('click', () => void take(picked ?? undefined, b.dataset.logoShape as PhotoShape)));

  input.addEventListener('change', () => {
    void take(input.files?.[0]);
    input.value = '';
  });
  for (const type of ['dragover', 'dragleave', 'drop']) {
    drop.addEventListener(type, (e) => {
      e.preventDefault();
      drop.toggleAttribute('data-over', type === 'dragover');
      if (type === 'drop') void take((e as DragEvent).dataTransfer?.files[0]);
    });
  }

  $('[data-logo-ask-copy]').addEventListener('click', async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const ok = await navigator.clipboard?.writeText($('[data-logo-ask]').textContent ?? '').then(() => true, () => false);
    btn.textContent = ok ? 'Copied' : 'Select the text to copy';
    setTimeout(() => (btn.textContent = 'Copy'), 2000);
  });

  /* ── Send ── */
  sendBtn.addEventListener('click', async () => {
    if (!logo) return;
    sendBtn.disabled = true;
    say(sent, 'Saving…');
    try {
      const [icon, master, iconDark] = await Promise.all([
        toBase64(logo.icon),
        toBase64(logo.master),
        logo.iconDark ? toBase64(logo.iconDark) : undefined,
      ]);
      const res = await fetch(`/api/team-logo/submit?league=${encodeURIComponent(league)}${holiday && `&holiday=${holiday}`}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ franchiseId: franchise, icon, master, iconDark }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.ok && out.ok) {
        // Done, so no grayed-out button: it comes back with the next upload.
        sendBtn.hidden = true;
        $('[data-logo-showing]').textContent = "This is the logo you confirmed. It isn't live on the site yet.";
        say(sent, out.status === 'approved' ? 'Saved and approved. Publish it from Team Branding.' : 'Logo confirmed. Your commissioner takes a look before it goes live.', 'ok');
        return;
      }
      say(sent, out.error ?? 'Your logo didn’t go through. Try again.', 'bad');
      if (Array.isArray(out.checks)) return showChecks(out.checks);
      sendBtn.disabled = false;
    } catch {
      say(sent, 'Your logo didn’t go through. Check your connection and try again.', 'bad');
      sendBtn.disabled = false;
    }
  });
}
