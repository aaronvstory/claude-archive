import { marked } from './vendor/marked.esm.js?v=20261212a';
import DOMPurify from './vendor/purify.es.mjs';
import { esc } from './util.js?v=20261212a';

let configured = false;
function configure() {
  if (configured) return;
  configured = true;
  const renderer = {
    code(token) {
      const lang = (token.lang || '').trim().split(/\s+/)[0];
      const cls = lang ? ` language-${esc(lang)}` : '';
      return `<div class="code-block"><div class="code-top"><span class="code-lang">${esc(lang || 'text')}</span><span class="spacer"></span><button class="code-copy" type="button" title="Copy code"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg>Copy</button></div><pre><code class="hljs${cls}">${esc(token.text)}</code></pre></div>`;
    },
    link(token) {
      const href = String(token.href || '');
      const safe = /^(https?:|mailto:|#|\/)/i.test(href) ? href : '#';
      const title = token.title ? ` title="${esc(token.title)}"` : '';
      return `<a href="${esc(safe)}"${title} target="_blank" rel="noopener noreferrer">${this.parser.parseInline(token.tokens)}</a>`;
    },
    image(token) {
      const src = String(token.href || '');
      const safe = /^(https?:|data:image\/|\/)/i.test(src) ? src : '';
      if (!safe) return esc(token.text || '');
      return `<img src="${esc(safe)}" alt="${esc(token.text || '')}" loading="lazy">`;
    },
  };
  marked.use({ gfm: true, breaks: false, renderer });
}

export function renderMarkdown(text) {
  configure();
  const html = marked.parse(String(text ?? ''), { async: false });
  return DOMPurify.sanitize(html, {
    ADD_TAGS: ['details', 'summary', 'mark'],
    ADD_ATTR: ['target', 'rel', 'loading'],
    ALLOW_DATA_ATTR: false,
  });
}

/** Highlight code + wire copy buttons inside a rendered markdown subtree. */
export function enhanceMarkdown(root) {
  if (!root) return;
  root.querySelectorAll('pre code').forEach((el) => {
    if (el.dataset.enhanced) return;
    el.dataset.enhanced = '1';
    if (globalThis.hljs && el.className.includes('language-')) {
      try { globalThis.hljs.highlightElement(el); } catch {}
    }
  });
  root.querySelectorAll('.code-copy').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const code = btn.closest('.code-block')?.querySelector('code')?.textContent || '';
      try {
        await navigator.clipboard.writeText(code);
        const old = btn.lastChild.textContent;
        btn.lastChild.textContent = 'Copied';
        setTimeout(() => { btn.lastChild.textContent = old; }, 1200);
      } catch {}
    });
  });
}
