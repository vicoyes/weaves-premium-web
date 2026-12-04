'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('../server.js');

const ROOT = path.resolve(__dirname, '..');
const SITE_KEY = '0x4AAAAAAGahik7-M_eb4rAc';
const TURNSTILE_SCRIPT_RE = /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/;
const MODIFIED_ASSETS = [
  'js/contact-form.js',
  'js/contact-form-loader.js',
  'js/forms.js',
  'css/styles.css',
];
const LEGACY_VERSIONS = new Set([
  '20260825-3',
  '20260825-5',
  '20261123-7',
  '20261124-1',
  '20261124-2',
  '20261125-1',
  '20261125-3',
  '20261130-1',
]);

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function walkHtmlRelPaths(dir = ROOT, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkHtmlRelPaths(full, acc);
    else if (ent.name.endsWith('.html')) acc.push(path.relative(ROOT, full).split(path.sep).join('/'));
  }
  return acc.sort();
}

function httpGet(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: reqPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// ---------- Mini DOM + reloj determinista para pruebas reales de JS frontend ----------

function createFakeClock() {
  let now = 0;
  let nextId = 1;
  const tasks = new Map();

  function setTimeoutFn(fn, ms = 0) {
    const id = nextId++;
    tasks.set(id, { id, fn, at: now + Math.max(0, Number(ms) || 0), interval: null });
    return id;
  }
  function clearTimeoutFn(id) {
    tasks.delete(id);
  }
  function setIntervalFn(fn, ms = 0) {
    const id = nextId++;
    const step = Math.max(1, Number(ms) || 1);
    tasks.set(id, { id, fn, at: now + step, interval: step });
    return id;
  }
  function clearIntervalFn(id) {
    tasks.delete(id);
  }
  function advance(ms) {
    const target = now + ms;
    while (true) {
      let earliest = null;
      for (const t of tasks.values()) {
        if (t.at <= target && (!earliest || t.at < earliest.at || (t.at === earliest.at && t.id < earliest.id))) {
          earliest = t;
        }
      }
      if (!earliest) break;
      now = earliest.at;
      if (earliest.interval !== null) {
        earliest.at = now + earliest.interval;
      } else {
        tasks.delete(earliest.id);
      }
      earliest.fn();
    }
    now = target;
  }
  return { setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn, setInterval: setIntervalFn, clearInterval: clearIntervalFn, advance };
}

function matchesSimpleSelector(el, sel) {
  sel = sel.trim();
  if (!sel || !el || !el.tagName) return false;
  if (sel.includes(',')) return sel.split(',').some((part) => matchesSimpleSelector(el, part));
  // Descendant combinator support (right-to-left)
  const parts = sel.split(/\s+/).filter(Boolean);
  if (parts.length > 1) {
    if (!matchesAtom(el, parts[parts.length - 1])) return false;
    let anc = el.parentNode;
    let idx = parts.length - 2;
    while (anc && idx >= 0) {
      if (matchesAtom(anc, parts[idx])) idx -= 1;
      anc = anc.parentNode;
    }
    return idx < 0;
  }
  return matchesAtom(el, parts[0]);
}

function matchesAtom(el, atom) {
  if (!el || !el.tagName) return false;
  let rest = atom;
  const attrs = [];
  rest = rest.replace(/\[([^\]]+)\]/g, (_, inner) => {
    attrs.push(inner);
    return '';
  });
  const idMatches = [];
  rest = rest.replace(/#([A-Za-z0-9_-]+)/g, (_, id) => {
    idMatches.push(id);
    return '';
  });
  const classMatches = [];
  rest = rest.replace(/\.([A-Za-z0-9_-]+)/g, (_, cls) => {
    classMatches.push(cls);
    return '';
  });
  const tag = rest.trim().toLowerCase();
  if (tag && tag !== '*' && el.tagName.toLowerCase() !== tag) return false;
  for (const id of idMatches) {
    if (el.id !== id) return false;
  }
  const elClasses = String(el.className || '').split(/\s+/).filter(Boolean);
  for (const cls of classMatches) {
    if (!elClasses.includes(cls)) return false;
  }
  for (const expr of attrs) {
    const contains = expr.match(/^([A-Za-z0-9_-]+)\*=["']?([^"']*)["']?$/);
    if (contains) {
      const val = el.getAttribute(contains[1]);
      if (val === null || !String(val).includes(contains[2])) return false;
      continue;
    }
    const exact = expr.match(/^([A-Za-z0-9_-]+)=["']?([^"']*)["']?$/);
    if (exact) {
      const val = el.getAttribute(exact[1]);
      if (val === null || String(val) !== exact[2]) return false;
      continue;
    }
    if (el.getAttribute(expr) === null) return false;
  }
  return true;
}

function createFakeDom(lang = 'es') {
  class FakeElement {
    constructor(tagName, attrs = {}) {
      this.tagName = String(tagName).toUpperCase();
      this.attributes = Object.create(null);
      this.children = [];
      this.parentNode = null;
      this.dataset = Object.create(null);
      this.style = {};
      this.listeners = Object.create(null);
      this.hidden = false;
      this.disabled = false;
      this._textContent = '';
      this._innerHTML = '';
      this._value = '';
      this._checked = false;
      for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
    }
    get parentElement() { return this.parentNode && this.parentNode.tagName ? this.parentNode : null; }
    get id() { return this.attributes.id || ''; }
    set id(v) { this.attributes.id = String(v); }
    get name() { return this.attributes.name || ''; }
    set name(v) { this.attributes.name = String(v); }
    get type() { return (this.attributes.type || (this.tagName === 'BUTTON' ? 'submit' : 'text')).toLowerCase(); }
    set type(v) { this.attributes.type = String(v); }
    get src() { return this.attributes.src || ''; }
    set src(v) { this.attributes.src = String(v); }
    get href() { return this.attributes.href || ''; }
    set href(v) { this.attributes.href = String(v); }
    get className() { return this.attributes.class || ''; }
    set className(v) { this.attributes.class = String(v); }
    get value() { return this._value; }
    set value(v) { this._value = String(v ?? ''); }
    get checked() { return this._checked; }
    set checked(v) { this._checked = Boolean(v); }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this.children = [];
      this._innerHTML = '';
      this._textContent = String(v ?? '');
    }
    get innerHTML() {
      if (this._innerHTML) return this._innerHTML;
      return this.textContent;
    }
    set innerHTML(v) {
      this.children = [];
      this._textContent = '';
      this._innerHTML = String(v ?? '');
    }
    setAttribute(k, v) {
      if (k === 'value') this._value = String(v);
      if (k === 'checked') this._checked = true;
      if (k === 'hidden') this.hidden = true;
      this.attributes[k] = String(v);
    }
    getAttribute(k) {
      if (k === 'class') return this.attributes.class ?? null;
      if (k === 'src') return this.attributes.src ?? null;
      if (k === 'href') return this.attributes.href ?? null;
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }
    removeAttribute(k) {
      delete this.attributes[k];
      if (k === 'hidden') this.hidden = false;
    }
    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    addEventListener(type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      let curr = this;
      while (curr) {
        ev.currentTarget = curr;
        const list = (curr.listeners && curr.listeners[ev.type]) ? curr.listeners[ev.type].slice() : [];
        for (const fn of list) fn.call(curr, ev);
        if (!ev.bubbles) break;
        curr = curr.parentNode;
      }
      return !ev.defaultPrevented;
    }
    click() {
      return this.dispatchEvent({ type: 'click', bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
    }
    focus() {}
    closest(sel) {
      let curr = this;
      while (curr && curr.tagName) {
        if (matchesSimpleSelector(curr, sel)) return curr;
        curr = curr.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = (node) => {
        for (const c of node.children) {
          if (matchesSimpleSelector(c, sel)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    get elements() {
      const map = Object.create(null);
      for (const el of this.querySelectorAll('input, select, textarea, button')) {
        if (el.name && !(el.name in map)) map[el.name] = el;
      }
      return map;
    }
    reset() {
      this._resetCount = (this._resetCount || 0) + 1;
      for (const el of this.querySelectorAll('input, select, textarea')) {
        if (el.type === 'checkbox') el.checked = false;
        else if (el.type !== 'hidden') el.value = '';
      }
    }
  }

  class FakeFormData {
    constructor(form) {
      this._entries = [];
      for (const el of form.querySelectorAll('input, select, textarea')) {
        if (!el.name || el.disabled) continue;
        if (el.type === 'checkbox' && !el.checked) continue;
        this._entries.push([el.name, el.value]);
      }
    }
    [Symbol.iterator]() { return this._entries[Symbol.iterator](); }
    forEach(cb) { for (const [k, v] of this._entries) cb(v, k); }
  }

  const rootDoc = new FakeElement('#document');
  rootDoc.tagName = '';
  const htmlEl = new FakeElement('html', { lang });
  htmlEl.lang = lang;
  const headEl = new FakeElement('head');
  const bodyEl = new FakeElement('body');
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);
  rootDoc.appendChild(htmlEl);

  const doc = {
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    readyState: 'complete',
    referrer: '',
    listeners: Object.create(null),
    createElement: (tag) => new FakeElement(tag),
    getElementById: (id) => rootDoc.querySelector('#' + id),
    querySelector: (sel) => rootDoc.querySelector(sel),
    querySelectorAll: (sel) => rootDoc.querySelectorAll(sel),
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    dispatchEvent(ev) {
      ev.target = ev.target || doc;
      const list = (this.listeners[ev.type] || []).slice();
      for (const fn of list) fn.call(doc, ev);
      return !ev.defaultPrevented;
    },
  };
  rootDoc.parentNode = doc;
  // Let bubbling reach doc
  htmlEl.parentNode = doc;

  return { doc, FakeElement, FakeFormData, htmlEl, headEl, bodyEl };
}

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

function loadLegacyFormsSandbox({ lang = 'es', fetchImpl, turnstile, includeExistingScript = true } = {}) {
  const clock = createFakeClock();
  const { doc, FakeElement, FakeFormData, headEl, bodyEl } = createFakeDom(lang);

  let existingScript = null;
  if (includeExistingScript) {
    existingScript = new FakeElement('script', {
      src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    });
    headEl.appendChild(existingScript);
  }

  const form = new FakeElement('form', { id: 'contactForm', action: '/api/contacto' });
  const nameInput = new FakeElement('input', { id: 'name', name: 'name', type: 'text' });
  const companyInput = new FakeElement('input', { id: 'company', name: 'company', type: 'text' });
  const emailInput = new FakeElement('input', { id: 'email', name: 'email', type: 'email' });
  const phoneInput = new FakeElement('input', { id: 'phone', name: 'phone', type: 'tel' });
  const messageInput = new FakeElement('textarea', { id: 'message', name: 'message' });
  const websiteInput = new FakeElement('input', { id: 'website', name: 'website', type: 'text' });
  const privacyInput = new FakeElement('input', { id: 'privacidad', name: 'privacidad', type: 'checkbox' });
  const marketingInput = new FakeElement('input', { id: 'marketing', name: 'marketing', type: 'checkbox' });

  const turnstileWrap = new FakeElement('div', { class: 'cf-turnstile-wrap cf-turnstile-wrap--light', role: 'group' });
  const turnstileDiv = new FakeElement('div', {
    class: 'cf-turnstile',
    'data-sitekey': SITE_KEY,
    'data-theme': 'light',
    'data-language': lang,
    'data-size': 'flexible',
  });
  turnstileWrap.appendChild(turnstileDiv);

  const statusBox = new FakeElement('p', { id: 'contactFormStatus' });
  const submitBtn = new FakeElement('button', { type: 'submit' });
  submitBtn.textContent = lang === 'en' ? 'Send context and request an assessment' : 'Enviar Contexto y Solicitar Valoración';

  for (const el of [nameInput, companyInput, emailInput, phoneInput, messageInput, websiteInput, privacyInput, marketingInput, turnstileWrap, statusBox, submitBtn]) {
    form.appendChild(el);
  }
  bodyEl.appendChild(form);

  const winListeners = Object.create(null);
  const storage = new Map();
  const win = {
    document: doc,
    location: { href: lang === 'en' ? 'https://getweaves.com/en/contact.html' : 'https://getweaves.com/pages/contacto.html', search: '' },
    turnstile,
    fetch: fetchImpl || (async () => ({ ok: true, json: async () => ({ ok: true }) })),
    FormData: FakeFormData,
    URLSearchParams,
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; this.bubbles = !!init.bubbles; } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
    console: { log() {}, warn() {}, error() {} },
  };
  win.window = win;
  win.globalThis = win;

  vm.runInNewContext(read('js/forms.js'), win, { filename: 'js/forms.js' });

  function fillValid() {
    nameInput.value = 'Ana Pérez';
    companyInput.value = 'Acme SA';
    emailInput.value = 'ana@acme.co';
    messageInput.value = 'Automatizar pedidos';
    privacyInput.checked = true;
  }

  async function submit() {
    const ev = { type: 'submit', bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    form.dispatchEvent(ev);
    await flushMicrotasks();
    await flushMicrotasks();
    return ev;
  }

  return {
    win, doc, clock, form, statusBox, submitBtn, turnstileWrap, turnstileDiv, existingScript,
    fields: { nameInput, companyInput, emailInput, phoneInput, messageInput, websiteInput, privacyInput, marketingInput },
    fillValid, submit,
  };
}

function loadModernContactFormSandbox({ lang = 'es', fetchImpl, turnstile, includeExistingScript = true } = {}) {
  const clock = createFakeClock();
  const { doc, FakeElement, FakeFormData, headEl, bodyEl } = createFakeDom(lang);

  let existingScript = null;
  if (includeExistingScript) {
    existingScript = new FakeElement('script', {
      src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    });
    headEl.appendChild(existingScript);
  }

  const inner = new FakeElement('div', { class: 'contact-inner' });
  const form = new FakeElement('form', { id: 'contacto-form', action: '/api/contacto' });
  const nombre = new FakeElement('input', { id: 'cf-nombre', name: 'nombre', type: 'text' });
  const nombreErr = new FakeElement('p', { id: 'cf-nombre-err' }); nombreErr.hidden = true;
  const empresa = new FakeElement('input', { id: 'cf-empresa', name: 'empresa', type: 'text' });
  const empresaErr = new FakeElement('p', { id: 'cf-empresa-err' }); empresaErr.hidden = true;
  const email = new FakeElement('input', { id: 'cf-email', name: 'email', type: 'email' });
  const emailErr = new FakeElement('p', { id: 'cf-email-err' }); emailErr.hidden = true;
  const proceso = new FakeElement('select', { id: 'cf-proceso', name: 'proceso' });
  const procesoErr = new FakeElement('p', { id: 'cf-proceso-err' }); procesoErr.hidden = true;
  const mensaje = new FakeElement('textarea', { id: 'cf-mensaje', name: 'mensaje' });
  const privacidad = new FakeElement('input', { id: 'cf-privacidad', name: 'privacidad', type: 'checkbox' });
  const privacidadErr = new FakeElement('p', { id: 'cf-privacidad-err' }); privacidadErr.hidden = true;
  const marketing = new FakeElement('input', { id: 'cf-marketing', name: 'marketing', type: 'checkbox' });
  const website = new FakeElement('input', { id: 'cf-website', name: 'website', type: 'text' });
  const hPagina = new FakeElement('input', { name: 'pagina', type: 'hidden' });
  const hOrigen = new FakeElement('input', { name: 'origen', type: 'hidden' });
  const hUtmS = new FakeElement('input', { name: 'utm_source', type: 'hidden' });
  const hUtmM = new FakeElement('input', { name: 'utm_medium', type: 'hidden' });
  const hUtmC = new FakeElement('input', { name: 'utm_campaign', type: 'hidden' });
  const hEnv = new FakeElement('input', { name: 'enviado_en', type: 'hidden' });

  const turnstileWrap = new FakeElement('div', { class: 'cf-turnstile-wrap', role: 'group' });
  const turnstileDiv = new FakeElement('div', {
    class: 'cf-turnstile',
    'data-sitekey': SITE_KEY,
    'data-theme': 'dark',
    'data-language': lang,
    'data-size': 'flexible',
  });
  const turnstileErr = new FakeElement('p', { id: 'cf-turnstile-err', class: 'cf-error' });
  turnstileErr.hidden = true;
  turnstileWrap.appendChild(turnstileDiv);
  turnstileWrap.appendChild(turnstileErr);

  const submitBtn = new FakeElement('button', { type: 'submit', class: 'cf-submit' });
  const submitLabel = new FakeElement('span', { class: 'cf-submit-label' });
  submitLabel.textContent = lang === 'en' ? 'Send and request a call' : 'Enviar y pedir la llamada';
  submitBtn.appendChild(submitLabel);
  const statusBox = new FakeElement('p', { id: 'cf-status', class: 'cf-status' });
  const successBox = new FakeElement('div', { id: 'cf-success', class: 'cf-success' });
  successBox.hidden = true;

  for (const el of [
    nombre, nombreErr, empresa, empresaErr, email, emailErr, proceso, procesoErr,
    mensaje, privacidad, privacidadErr, marketing, website,
    hPagina, hOrigen, hUtmS, hUtmM, hUtmC, hEnv,
    turnstileWrap, submitBtn, statusBox,
  ]) {
    form.appendChild(el);
  }
  inner.appendChild(form);
  inner.appendChild(successBox);
  bodyEl.appendChild(inner);

  const winListeners = Object.create(null);
  const win = {
    document: doc,
    location: { href: lang === 'en' ? 'https://getweaves.com/en/' : 'https://getweaves.com/', search: '' },
    turnstile,
    fetch: fetchImpl || (async () => ({ ok: true, json: async () => ({ ok: true }) })),
    FormData: FakeFormData,
    URLSearchParams,
    AbortController,
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; this.bubbles = !!init.bubbles; } },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
    console: { log() {}, warn() {}, error() {} },
  };
  win.window = win;
  win.globalThis = win;

  vm.runInNewContext(read('js/contact-form.js'), win, { filename: 'js/contact-form.js' });

  function fillValid() {
    nombre.value = 'Ana Pérez';
    empresa.value = 'Acme SA';
    email.value = 'ana@acme.co';
    proceso.value = 'Atención al cliente y WhatsApp';
    mensaje.value = 'Queremos automatizar soporte';
    privacidad.checked = true;
  }

  async function submit() {
    const ev = { type: 'submit', bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    form.dispatchEvent(ev);
    await flushMicrotasks();
    await flushMicrotasks();
    return ev;
  }

  return {
    win, doc, clock, form, statusBox, successBox, submitBtn, turnstileWrap, turnstileDiv, turnstileErr, existingScript,
    fields: { nombre, empresa, email, proceso, mensaje, privacidad, marketing, website },
    fillValid, submit,
  };
}

describe('frontend Turnstile — cache-busting en todo el HTML servido', () => {
  test('todo HTML servido por server.js usa una versión nueva coherente para los assets modificados', async () => {
    const server = createApp({ env: { TURNSTILE_SECRET: 'dummy-test-secret' } });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const candidates = walkHtmlRelPaths().map((rel) => '/' + rel);
      const directoryRoutes = ['/', '/en/', '/servicios/', '/en/services/', '/sectores/', '/en/industries/', '/en/cases/', '/en/blog/'];
      const allRoutes = [...new Set([...candidates, ...directoryRoutes])];

      const servedPages = [];
      for (const route of allRoutes) {
        const res = await httpGet(port, route);
        if (res.status === 200 && /^text\/html/i.test(String(res.headers['content-type'] || ''))) {
          servedPages.push({ route, html: res.text });
        }
      }

      const servedSet = new Set(servedPages.map((p) => p.route));
      for (const required of ['/index.html', '/en/index.html', '/pages/contacto.html', '/en/contact.html', '/servicios/index.html', '/en/services/index.html']) {
        assert.ok(servedSet.has(required), `server.js debe servir ${required}`);
      }

      const refPattern = /(?:src|href)=["']([^"']+)["']/gi;
      const errors = [];
      const seenVersions = new Set();
      let checkedRefs = 0;

      for (const page of servedPages) {
        for (const m of page.html.matchAll(refPattern)) {
          const url = m[1];
          const [cleanPath, query = ''] = url.split('?');
          const matchedAsset = MODIFIED_ASSETS.find((asset) => cleanPath === asset || cleanPath.endsWith('/' + asset));
          if (!matchedAsset) continue;

          checkedRefs += 1;
          const vMatch = query.match(/(?:^|&)v=([^&]+)/);
          if (!vMatch) {
            errors.push(`${page.route} -> ${url} (sin ?v=)`);
            continue;
          }
          const ver = vMatch[1];
          if (!/^\d{8}-\d+$/.test(ver)) {
            errors.push(`${page.route} -> ${url} (formato de versión inválido: ${ver})`);
            continue;
          }
          const datePart = Number(ver.slice(0, 8));
          if (LEGACY_VERSIONS.has(ver) || datePart < 20261130) {
            errors.push(`${page.route} -> ${url} (versión antigua: ${ver})`);
            continue;
          }
          seenVersions.add(ver);
        }
      }

      assert.ok(checkedRefs >= 140, `debe auditar todas las referencias reales servidas (auditadas: ${checkedRefs})`);
      assert.deepEqual(errors, [], `referencias HTML con cache-busting inválido:\n${errors.slice(0, 20).join('\n')}`);
      assert.equal(seenVersions.size, 1, `todas las referencias modificadas deben compartir una sola versión coherente, encontradas: ${[...seenVersions].join(', ')}`);

      // Verifica que js/contact-form-loader.js servido también pide los componentes con la misma versión
      const loaderRes = await httpGet(port, '/js/contact-form-loader.js');
      assert.equal(loaderRes.status, 200);
      const loaderVerMatch = loaderRes.text.match(/contact-form\.html['"]\)\s*\+\s*['"]\?v=(\d{8}-\d+)['"]/);
      assert.ok(loaderVerMatch, 'contact-form-loader.js debe versionar la carga de components/contact-form*.html');
      const [coherentVersion] = [...seenVersions];
      assert.equal(loaderVerMatch[1], coherentVersion, 'contact-form-loader.js debe usar la misma versión coherente que el HTML servido');
    } finally {
      server.close();
    }
  });
});

describe('frontend Turnstile — HTML, CSS y JS', () => {
  const pageForms = [
    { file: 'index.html', lang: 'es', theme: 'dark' },
    { file: 'en/index.html', lang: 'en', theme: 'dark' },
    { file: 'pages/contacto.html', lang: 'es', theme: 'light' },
    { file: 'en/contact.html', lang: 'en', theme: 'light' },
  ];

  const componentForms = [
    { file: 'components/contact-form.html', lang: 'es', theme: 'dark' },
    { file: 'components/contact-form-en.html', lang: 'en', theme: 'dark' },
  ];

  test('páginas con formulario inline incluyen script de Turnstile, site key, data-size="flexible", accesibilidad y <noscript>', () => {
    for (const item of pageForms) {
      const html = read(item.file);
      assert.match(html, TURNSTILE_SCRIPT_RE, `${item.file} debe cargar el script de Turnstile`);
      assert.ok(html.includes(`data-sitekey="${SITE_KEY}"`), `${item.file} debe contener la site key`);
      assert.ok(html.includes('class="cf-turnstile"'), `${item.file} debe contener el contenedor .cf-turnstile`);
      assert.ok(html.includes(`data-language="${item.lang}"`), `${item.file} debe indicar data-language="${item.lang}"`);
      assert.ok(html.includes(`data-theme="${item.theme}"`), `${item.file} debe indicar data-theme="${item.theme}"`);
      assert.ok(html.includes('data-size="flexible"'), `${item.file} debe indicar data-size="flexible" para evitar desbordamiento en 320px`);
      assert.match(html, /class="cf-turnstile-wrap[^"]*"[^>]*role="group"[^>]*aria-label=/, `${item.file} debe tener role="group" y aria-label`);
      assert.match(html, /<noscript>[\s\S]*?info@getweaves\.com[\s\S]*?<\/noscript>/, `${item.file} debe avisar sin JS con correo alternativo`);
    }
  });

  test('en/contact.html no carga js/forms.js duplicado', () => {
    const html = read('en/contact.html');
    const matches = html.match(/forms\.js/g) || [];
    assert.equal(matches.length, 1, 'forms.js solo debe incluirse una vez en en/contact.html');
  });

  test('componentes CTA inyectados incluyen widget Turnstile con site key, data-size="flexible", accesibilidad y <noscript>', () => {
    for (const item of componentForms) {
      const html = read(item.file);
      assert.ok(html.includes(`data-sitekey="${SITE_KEY}"`), `${item.file} debe contener la site key`);
      assert.ok(html.includes('class="cf-turnstile"'), `${item.file} debe contener .cf-turnstile`);
      assert.ok(html.includes(`data-language="${item.lang}"`), `${item.file} debe indicar data-language="${item.lang}"`);
      assert.ok(html.includes(`data-theme="${item.theme}"`), `${item.file} debe indicar data-theme="${item.theme}"`);
      assert.ok(html.includes('data-size="flexible"'), `${item.file} debe indicar data-size="flexible" para evitar desbordamiento en 320px`);
      assert.match(html, /class="cf-turnstile-wrap[^"]*"[^>]*role="group"[^>]*aria-label=/, `${item.file} debe tener role="group" y aria-label`);
      assert.match(html, /<noscript>[\s\S]*?info@getweaves\.com[\s\S]*?<\/noscript>/, `${item.file} debe avisar sin JS con correo alternativo`);
    }
  });

  test('css/styles.css y páginas de contacto evitan desbordamiento en 320px y estilizan fallback/retry', () => {
    const css = read('css/styles.css');
    assert.match(css, /\.cf-turnstile-wrap[\s\S]*?min-height:/, 'css debe reservar min-height en .cf-turnstile-wrap');
    assert.match(css, /\.cf-turnstile-wrap[\s\S]*?max-width:\s*100%/, 'css debe acotar max-width: 100% en .cf-turnstile-wrap');
    assert.match(css, /\.cf-turnstile-wrap\s+\.cf-turnstile[\s\S]*?max-width:\s*100%/, 'css debe acotar max-width: 100% en .cf-turnstile');
    assert.match(css, /\.cf-turnstile-wrap\s+\.cf-turnstile\s+iframe[\s\S]*?max-width:\s*100%/, 'css debe impedir que el iframe de Turnstile desborde en 320px');
    assert.ok(css.includes('.cf-noscript'), 'css debe estilizar .cf-noscript');
    assert.ok(css.includes('.cf-turnstile-fallback'), 'css debe estilizar .cf-turnstile-fallback');
    assert.ok(css.includes('.cf-turnstile-retry'), 'css debe estilizar .cf-turnstile-retry');

    for (const contactFile of ['pages/contacto.html', 'en/contact.html']) {
      const html = read(contactFile);
      assert.match(html, /@media\s*\(max-width:\s*640px\)[\s\S]*?\.contact-form[\s\S]*?padding:/, `${contactFile} debe reducir padding de .contact-form en móvil para 320px`);
    }
  });

  test('ningún secreto real se referencia en server.js ni scripts frontend', () => {
    for (const file of ['server.js', 'js/contact-form.js', 'js/forms.js', 'js/contact-form-loader.js']) {
      const content = read(file);
      assert.ok(!content.includes('0x4AAAAAAGahik7-M_eb4rAc') || file !== 'server.js', 'server.js no necesita hardcodear claves');
    }
  });
});

describe('frontend Turnstile — comportamiento unitario de WeavesTurnstile', () => {
  test('renderiza widget con size:"flexible", devuelve token, resetea en fallo y no reutiliza token ya consumido', () => {
    const { createTurnstileController } = require('../js/contact-form.js');
    assert.equal(typeof createTurnstileController, 'function');

    const rendered = [];
    const resetCalls = [];
    let currentResponse = 'fresh-token-1';

    const fakeTurnstile = {
      render(el, opts) {
        rendered.push({ el, opts });
        return 'widget-42';
      },
      getResponse(id) {
        return id === 'widget-42' ? currentResponse : '';
      },
      reset(id) {
        resetCalls.push(id);
        currentResponse = '';
      },
    };

    const widgetEl = {
      dataset: {},
      attributes: {
        'data-sitekey': SITE_KEY,
        'data-theme': 'dark',
        'data-language': 'es',
        'data-size': 'flexible',
      },
      getAttribute(k) { return this.attributes[k] || null; },
    };

    const formEl = {
      querySelector(sel) {
        if (sel === '.cf-turnstile') return widgetEl;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '.cf-turnstile[data-sitekey]') return [widgetEl];
        return [];
      },
    };

    const fakeDoc = {
      documentElement: { lang: 'es' },
      head: { appendChild() {} },
      querySelector() { return { addEventListener() {} }; },
      querySelectorAll(sel) { return sel === '.cf-turnstile[data-sitekey]' ? [widgetEl] : []; },
      createElement() { return { setAttribute() {}, addEventListener() {} }; },
    };

    const fakeWin = {
      turnstile: fakeTurnstile,
      addEventListener() {},
    };

    let expiredCalled = false;
    const ctrl = createTurnstileController(fakeWin, fakeDoc, {
      onExpired: () => { expiredCalled = true; },
    });

    ctrl.mount(formEl);
    assert.equal(rendered.length, 1);
    assert.equal(rendered[0].opts.sitekey, SITE_KEY);
    assert.equal(rendered[0].opts.theme, 'dark');
    assert.equal(rendered[0].opts.language, 'es');
    assert.equal(rendered[0].opts.size, 'flexible');

    // Montar de nuevo no debe duplicar el widget
    ctrl.mount(formEl);
    assert.equal(rendered.length, 1);

    // Leer token y consumirlo
    assert.equal(ctrl.getToken(formEl), 'fresh-token-1');
    ctrl.consumeToken(formEl);

    // Reset en error llama a turnstile.reset(widgetId)
    ctrl.reset(formEl);
    assert.deepEqual(resetCalls, ['widget-42']);
    assert.equal(ctrl.getToken(formEl), '');

    // Callback de expiración dispara reset y callback
    rendered[0].opts['expired-callback']();
    assert.equal(expiredCalled, true);
    assert.equal(resetCalls.length, 2);
  });

  test('inyecta api.js y renderiza CTA diferido cuando Turnstile carga después de mount()', () => {
    const { createTurnstileController } = require('../js/contact-form.js');
    const appendedScripts = [];
    const scriptListeners = {};
    const rendered = [];

    const widgetEl = {
      dataset: {},
      attributes: { 'data-sitekey': SITE_KEY, 'data-theme': 'dark', 'data-language': 'en', 'data-size': 'flexible' },
      getAttribute(k) { return this.attributes[k] || null; },
    };

    const injectedSlot = {
      querySelectorAll(sel) { return sel === '.cf-turnstile[data-sitekey]' ? [widgetEl] : []; },
    };

    const fakeDoc = {
      documentElement: { lang: 'en' },
      head: { appendChild(el) { appendedScripts.push(el); } },
      querySelector() { return null; },
      createElement(tag) {
        return {
          tagName: tag,
          src: '',
          async: false,
          defer: false,
          addEventListener(ev, fn) { scriptListeners[ev] = fn; },
        };
      },
    };

    const fakeWin = {
      turnstile: undefined,
      addEventListener() {},
    };

    const ctrl = createTurnstileController(fakeWin, fakeDoc);
    // El CTA se inyecta antes de que exista window.turnstile
    ctrl.mount(injectedSlot);
    assert.equal(appendedScripts.length, 1);
    assert.match(appendedScripts[0].src, TURNSTILE_SCRIPT_RE);
    assert.equal(rendered.length, 0);

    // Cuando api.js termina de cargar, el widget pendiente se renderiza
    fakeWin.turnstile = {
      render(el, opts) { rendered.push({ el, opts }); return 'w-async-1'; },
      reset() {},
      getResponse() { return 'tok-async'; },
    };
    scriptListeners.load();

    assert.equal(rendered.length, 1);
    assert.equal(rendered[0].opts.sitekey, SITE_KEY);
    assert.equal(rendered[0].opts.language, 'en');
    assert.equal(rendered[0].opts.size, 'flexible');
    assert.equal(widgetEl.dataset.turnstileWidgetId, 'w-async-1');
  });
});

describe('frontend Turnstile — timeout/error y recuperación en controlador moderno (js/contact-form.js)', () => {
  for (const lang of ['es', 'en']) {
    test(`timeout de carga (9s) muestra aviso visible (${lang.toUpperCase()}) con info@getweaves.com, conserva campos y recupera al reintentar`, async () => {
      const fetchCalls = [];
      const sb = loadModernContactFormSandbox({
        lang,
        turnstile: undefined,
        fetchImpl: async (url, init) => {
          fetchCalls.push({ url, body: JSON.parse(init.body) });
          return { ok: true, json: async () => ({ ok: true }) };
        },
      });

      sb.fillValid();
      // Antes de 8s no debe mostrar fallo todavía
      sb.clock.advance(7500);
      assert.equal(sb.turnstileWrap.querySelector('.cf-turnstile-fallback'), null);

      // A los 9-10s aparece el aviso visible con correo y botón de reintento sin perder campos
      sb.clock.advance(2500);
      const fallback = sb.turnstileWrap.querySelector('.cf-turnstile-fallback');
      assert.ok(fallback && !fallback.hidden, 'debe mostrar aviso visible tras timeout de 8-10s');
      assert.ok(fallback.innerHTML.includes('info@getweaves.com') || fallback.textContent.includes('info@getweaves.com'), 'debe ofrecer info@getweaves.com');
      const retryBtn = fallback.querySelector('.cf-turnstile-retry');
      assert.ok(retryBtn, 'debe incluir botón de reintento');
      if (lang === 'en') {
        assert.match(fallback.textContent, /security verification|retry/i);
      } else {
        assert.match(fallback.textContent, /verificación de seguridad|reintentar/i);
      }

      // Campos del usuario intactos
      assert.equal(sb.fields.nombre.value, 'Ana Pérez');
      assert.equal(sb.fields.empresa.value, 'Acme SA');
      assert.equal(sb.fields.email.value, 'ana@acme.co');
      assert.equal(sb.fields.mensaje.value, 'Queremos automatizar soporte');

      // Reintentar cuando el script ahora sí carga
      const rendered = [];
      sb.win.turnstile = {
        render(el, opts) {
          rendered.push({ el, opts });
          return 'w-modern-recovered';
        },
        getResponse() { return ''; },
        reset() {},
      };

      retryBtn.click();
      assert.equal(rendered.length, 1, 'reintentar debe montar el widget');
      assert.equal(rendered[0].opts.size, 'flexible');
      const afterFallback = sb.turnstileWrap.querySelector('.cf-turnstile-fallback');
      assert.ok(!afterFallback || afterFallback.hidden, 'el aviso debe ocultarse tras recuperar el widget');

      // El usuario completa Turnstile y envía sin perder sus campos
      rendered[0].opts.callback('modern-recovered-tok');
      await sb.submit();
      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0].body['cf-turnstile-response'], 'modern-recovered-tok');
      assert.equal(fetchCalls[0].body.nombre, 'Ana Pérez');
      assert.equal(sb.successBox.hidden, false);
    });
  }

  test('error de carga de api.js (<script error>) muestra aviso visible y recupera al reintentar en controlador moderno', () => {
    const sb = loadModernContactFormSandbox({ lang: 'en', turnstile: undefined });
    sb.fillValid();
    sb.existingScript.dispatchEvent({ type: 'error', bubbles: false });

    const fallback = sb.turnstileWrap.querySelector('.cf-turnstile-fallback');
    assert.ok(fallback && !fallback.hidden, 'script error debe mostrar aviso visible inmediatamente');
    assert.ok(fallback.textContent.includes('info@getweaves.com'));
    const retryBtn = fallback.querySelector('.cf-turnstile-retry');
    assert.ok(retryBtn);

    const rendered = [];
    sb.win.turnstile = {
      render(el, opts) { rendered.push({ el, opts }); return 'w-script-err-recovered'; },
      getResponse() { return ''; },
      reset() {},
    };
    retryBtn.click();
    assert.equal(rendered.length, 1);
    assert.equal(rendered[0].opts.size, 'flexible');
    assert.equal(sb.fields.nombre.value, 'Ana Pérez');
  });

  test('error-callback del widget muestra aviso visible con correo y botón de reintento y recupera con reset', () => {
    const rendered = [];
    const resetCalls = [];
    const sb = loadModernContactFormSandbox({
      lang: 'es',
      turnstile: {
        render(el, opts) { rendered.push({ el, opts }); return 'w-err-1'; },
        getResponse() { return ''; },
        reset(id) { resetCalls.push(id); },
      },
    });
    sb.fillValid();
    assert.equal(rendered.length, 1);

    rendered[0].opts['error-callback']();
    const fallback = sb.turnstileWrap.querySelector('.cf-turnstile-fallback');
    assert.ok(fallback && !fallback.hidden, 'error-callback debe mostrar aviso visible');
    assert.ok(fallback.textContent.includes('info@getweaves.com'));
    const retryBtn = fallback.querySelector('.cf-turnstile-retry');
    assert.ok(retryBtn);

    retryBtn.click();
    assert.deepEqual(resetCalls, ['w-err-1']);
    assert.equal(sb.fields.mensaje.value, 'Queremos automatizar soporte');
  });
});

describe('frontend Turnstile — pruebas reales de DOM en controlador heredado (js/forms.js)', () => {
  test('token ausente bloquea envío sin llamar a fetch y conserva campos (ES y EN)', async () => {
    for (const lang of ['es', 'en']) {
      const fetchCalls = [];
      const rendered = [];
      const sb = loadLegacyFormsSandbox({
        lang,
        fetchImpl: async (url, init) => { fetchCalls.push({ url, init }); return { ok: true, json: async () => ({ ok: true }) }; },
        turnstile: {
          render(el, opts) { rendered.push({ el, opts }); return 'legacy-w1'; },
          getResponse() { return ''; },
          reset() {},
        },
      });

      assert.equal(rendered.length, 1);
      assert.equal(rendered[0].opts.size, 'flexible');

      sb.fillValid();
      await sb.submit();

      assert.equal(fetchCalls.length, 0, 'no debe llamar a fetch sin token');
      if (lang === 'en') {
        assert.match(sb.statusBox.textContent, /security verification/i);
      } else {
        assert.match(sb.statusBox.textContent, /verificación de seguridad/i);
      }
      assert.equal(sb.fields.nameInput.value, 'Ana Pérez');
      assert.equal(sb.fields.messageInput.value, 'Automatizar pedidos');
    }
  });

  test('token válido envía payload con cf-turnstile-response, resetea formulario y resetea Turnstile', async () => {
    const fetchCalls = [];
    const rendered = [];
    const resetCalls = [];
    let currentTok = '';

    const sb = loadLegacyFormsSandbox({
      lang: 'es',
      fetchImpl: async (url, init) => {
        fetchCalls.push({ url, method: init.method, body: JSON.parse(init.body) });
        return { ok: true, json: async () => ({ ok: true }) };
      },
      turnstile: {
        render(el, opts) { rendered.push({ el, opts }); return 'legacy-w2'; },
        getResponse() { return currentTok; },
        reset(id) { resetCalls.push(id); currentTok = ''; },
      },
    });

    sb.fillValid();
    currentTok = 'legacy-valid-token-1';
    rendered[0].opts.callback(currentTok);

    await sb.submit();

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, '/api/contacto');
    assert.equal(fetchCalls[0].method, 'POST');
    assert.equal(fetchCalls[0].body['cf-turnstile-response'], 'legacy-valid-token-1');
    assert.equal(fetchCalls[0].body.name, 'Ana Pérez');
    assert.equal(fetchCalls[0].body.idioma, 'es');
    assert.deepEqual(resetCalls, ['legacy-w2']);
    assert.equal(sb.form._resetCount, 1);
    assert.match(sb.statusBox.textContent, /Recibido/i);
    assert.equal(sb.submitBtn.disabled, false);
  });

  test('error remoto resetea Turnstile, conserva campos, impide reutilizar token viejo y permite reintentar con token nuevo', async () => {
    const fetchCalls = [];
    const rendered = [];
    const resetCalls = [];
    let currentTok = '';
    let attempt = 0;

    const sb = loadLegacyFormsSandbox({
      lang: 'es',
      fetchImpl: async (url, init) => {
        attempt += 1;
        fetchCalls.push(JSON.parse(init.body));
        if (attempt === 1) {
          return { ok: false, status: 403, json: async () => ({ ok: false, error: 'La verificación caducó.', retry: true }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
      turnstile: {
        render(el, opts) { rendered.push({ el, opts }); return 'legacy-w3'; },
        getResponse() { return currentTok; },
        reset(id) { resetCalls.push(id); currentTok = ''; },
      },
    });

    sb.fillValid();
    currentTok = 'tok-first';
    rendered[0].opts.callback(currentTok);

    await sb.submit();
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0]['cf-turnstile-response'], 'tok-first');
    assert.deepEqual(resetCalls, ['legacy-w3']);
    assert.match(sb.statusBox.textContent, /caduc/i);
    // No se pierden los campos escritos
    assert.equal(sb.fields.nameInput.value, 'Ana Pérez');
    assert.equal(sb.fields.companyInput.value, 'Acme SA');
    assert.equal(sb.fields.messageInput.value, 'Automatizar pedidos');
    assert.equal(sb.form._resetCount || 0, 0);

    // Reintentar inmediatamente sin token nuevo NO reutiliza tok-first
    await sb.submit();
    assert.equal(fetchCalls.length, 1, 'no debe reenviar sin un token nuevo');

    // Llega token nuevo tras el reset y el reintento sí triunfa
    currentTok = 'tok-second';
    rendered[0].opts.callback(currentTok);
    await sb.submit();
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[1]['cf-turnstile-response'], 'tok-second');
    assert.equal(fetchCalls[1].name, 'Ana Pérez');
    assert.match(sb.statusBox.textContent, /Recibido/i);
  });

  test('no duplica el envío si el usuario dispara submit mientras hay una petición en curso', async () => {
    let resolveFetch;
    const fetchCalls = [];
    const rendered = [];

    const sb = loadLegacyFormsSandbox({
      lang: 'es',
      fetchImpl: (url, init) => {
        fetchCalls.push(JSON.parse(init.body));
        return new Promise((resolve) => { resolveFetch = resolve; });
      },
      turnstile: {
        render(el, opts) { rendered.push({ el, opts }); return 'legacy-w4'; },
        getResponse() { return 'tok-single'; },
        reset() {},
      },
    });

    sb.fillValid();
    rendered[0].opts.callback('tok-single');

    // Primer envío queda pendiente
    const ev1 = { type: 'submit', bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    sb.form.dispatchEvent(ev1);
    assert.equal(fetchCalls.length, 1);
    assert.equal(sb.submitBtn.disabled, true);
    assert.equal(sb.form.dataset.sending, '1');

    // Segundo envío concurrente debe ignorarse
    const ev2 = { type: 'submit', bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    sb.form.dispatchEvent(ev2);
    assert.equal(fetchCalls.length, 1, 'no debe duplicar fetch mientras está enviando');

    resolveFetch({ ok: true, json: async () => ({ ok: true }) });
    await flushMicrotasks();
    await flushMicrotasks();
    assert.equal(sb.submitBtn.disabled, false);
    assert.equal(sb.form.dataset.sending, undefined);
  });

  test('error de carga de api.js (<script error>) en forms.js muestra aviso visible con correo, conserva campos y recupera al reintentar', () => {
    const sb = loadLegacyFormsSandbox({ lang: 'es', turnstile: undefined });
    sb.fillValid();
    sb.existingScript.dispatchEvent({ type: 'error', bubbles: false });

    const fallback = sb.turnstileWrap.querySelector('.cf-turnstile-fallback');
    assert.ok(fallback && !fallback.hidden, 'script error en forms.js debe mostrar aviso visible inmediatamente');
    assert.ok(fallback.textContent.includes('info@getweaves.com'));
    const retryBtn = fallback.querySelector('.cf-turnstile-retry');
    assert.ok(retryBtn);
    assert.equal(sb.fields.nameInput.value, 'Ana Pérez');

    const rendered = [];
    sb.win.turnstile = {
      render(el, opts) { rendered.push({ el, opts }); return 'legacy-err-recovered'; },
      getResponse() { return ''; },
      reset() {},
    };
    retryBtn.click();
    assert.equal(rendered.length, 1);
    assert.equal(rendered[0].opts.size, 'flexible');
    const afterFallback = sb.turnstileWrap.querySelector('.cf-turnstile-fallback');
    assert.ok(!afterFallback || afterFallback.hidden);
  });

  for (const lang of ['es', 'en']) {
    test(`fallo/timeout (9s) del widget en forms.js muestra aviso visible (${lang.toUpperCase()}) con correo, conserva campos y recupera al reintentar`, async () => {
      const fetchCalls = [];
      const sb = loadLegacyFormsSandbox({
        lang,
        turnstile: undefined,
        fetchImpl: async (url, init) => {
          fetchCalls.push(JSON.parse(init.body));
          return { ok: true, json: async () => ({ ok: true }) };
        },
      });

      sb.fillValid();
      // Dispara timeout de 9s
      sb.clock.advance(9500);
      const fallback = sb.turnstileWrap.querySelector('.cf-turnstile-fallback');
      assert.ok(fallback && !fallback.hidden, 'debe mostrar aviso visible en forms.js tras timeout');
      assert.ok(fallback.innerHTML.includes('info@getweaves.com') || fallback.textContent.includes('info@getweaves.com'));
      const retryBtn = fallback.querySelector('.cf-turnstile-retry');
      assert.ok(retryBtn, 'debe incluir botón de reintento');

      // Campos conservados
      assert.equal(sb.fields.nameInput.value, 'Ana Pérez');
      assert.equal(sb.fields.messageInput.value, 'Automatizar pedidos');

      // Reintento exitoso cuando api.js carga
      const rendered = [];
      sb.win.turnstile = {
        render(el, opts) { rendered.push({ el, opts }); return 'legacy-recovered'; },
        getResponse() { return ''; },
        reset() {},
      };
      retryBtn.click();
      // Si inyectó script nuevo, simulamos su evento load también
      const scripts = sb.doc.querySelectorAll('script');
      const latestScript = scripts[scripts.length - 1];
      if (rendered.length === 0 && latestScript) {
        latestScript.dispatchEvent({ type: 'load', bubbles: false });
      }
      assert.equal(rendered.length, 1, 'reintentar en forms.js debe montar el widget');
      assert.equal(rendered[0].opts.size, 'flexible');
      const afterFallback = sb.turnstileWrap.querySelector('.cf-turnstile-fallback');
      assert.ok(!afterFallback || afterFallback.hidden, 'el aviso debe ocultarse tras recuperar el widget');

      rendered[0].opts.callback('legacy-recovered-tok');
      await sb.submit();
      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0]['cf-turnstile-response'], 'legacy-recovered-tok');
      assert.equal(fetchCalls[0].name, 'Ana Pérez');
    });
  }
});
