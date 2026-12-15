'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../server.js');
const { htmlToMarkdown } = require('../lib/html-to-md.js');

const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';

function start() {
  const server = createApp({
    env: { MAIL_FROM: 'web@getweaves.com', MAIL_TO: 'info@getweaves.com', TURNSTILE_SECRET: 'test-secret' },
    transporter: { sendMail: async () => ({ messageId: 'ok' }) },
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function request(port, { method = 'GET', path = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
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

describe('agent-ready — servidor', () => {
  let ctx;
  before(async () => { ctx = await start(); });
  after(() => ctx.server.close());

  test('GET /.well-known/security.txt responde 200 text/plain con contacto', async () => {
    const r = await request(ctx.port, { path: '/.well-known/security.txt' });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^text\/plain/);
    assert.ok(r.text.includes('Contact: mailto:info@getweaves.com'));
  });

  test('dotfiles bloqueados -> 403; rutas inexistentes -> 404', async () => {
    for (const p of ['/.env', '/.git/config', '/.agent-ready-probe', '/.well-known/.secreto', '/.well-known-x']) {
      const r = await request(ctx.port, { path: p });
      assert.equal(r.status, 403, `${p} -> ${r.status}`);
    }
    for (const p of ['/no-existe-agent-ready', '/.well-known/no-existe.txt']) {
      const r = await request(ctx.port, { path: p });
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
    }
  });

  test('GET / con Accept de navegador -> 200 text/html con Vary y Link', async () => {
    const r = await request(ctx.port, { path: '/', headers: { Accept: BROWSER_ACCEPT } });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^text\/html/);
    assert.equal(r.headers.vary, 'Accept');
    assert.ok(r.headers.link, 'falta cabecera Link');
    assert.ok(r.headers.link.includes('rel="describedby"'));
    assert.ok(r.headers.link.includes('</llms.txt>'));
    assert.ok(r.headers.link.includes('</sitemap.xml>; rel="sitemap"; type="application/xml"'));
  });

  test('GET / con Accept: text/markdown -> 200 markdown limpio con texto de portada', async () => {
    const r = await request(ctx.port, { path: '/', headers: { Accept: 'text/markdown' } });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^text\/markdown/);
    assert.match(r.headers.vary || '', /\bAccept\b/i);
    assert.equal(r.headers['cache-control'], 'no-cache');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-markdown-tokens'], String(Math.ceil(r.text.length / 4)));
    assert.equal(Number(r.headers['content-length']), Buffer.byteLength(r.text, 'utf8'));
    assert.ok(r.text.length > 1000, `longitud inesperada: ${r.text.length}`);
    assert.ok(!r.text.includes('<div'), 'no debe contener <div');
    assert.ok(!r.text.includes('<script'), 'no debe contener <script');
    assert.ok(r.text.includes('Más capacidad'));
    assert.ok(!r.text.includes('Abrir menú'));
    assert.ok(!r.text.includes('Política de cookies'));

    const head = await request(ctx.port, { method: 'HEAD', path: '/', headers: { Accept: 'text/markdown' } });
    assert.equal(head.status, 200);
    assert.match(head.headers['content-type'], /^text\/markdown/);
    assert.equal(head.text, '');
    assert.equal(head.headers['content-length'], r.headers['content-length']);
  });

  test('negociación Accept con q-values: prefiere markdown o HTML según prioridad', async () => {
    const mdPref = await request(ctx.port, {
      path: '/',
      headers: { Accept: 'text/markdown, text/html;q=0.9' },
    });
    assert.equal(mdPref.status, 200);
    assert.match(mdPref.headers['content-type'], /^text\/markdown/);

    const wildcard = await request(ctx.port, {
      path: '/',
      headers: { Accept: '*/*' },
    });
    assert.equal(wildcard.status, 200);
    assert.match(wildcard.headers['content-type'], /^text\/html/);

    const htmlPref = await request(ctx.port, {
      path: '/',
      headers: { Accept: 'text/markdown;q=0.5, text/html;q=0.9' },
    });
    assert.equal(htmlPref.status, 200);
    assert.match(htmlPref.headers['content-type'], /^text\/html/);

    const zeroMd = await request(ctx.port, {
      path: '/',
      headers: { Accept: 'text/markdown;q=0' },
    });
    assert.equal(zeroMd.status, 200);
    assert.match(zeroMd.headers['content-type'], /^text\/html/);
  });

  test('GET /servicios/ y /en/ con Accept: text/markdown incluyen h1 en markdown', async () => {
    for (const p of ['/servicios/', '/en/']) {
      const r = await request(ctx.port, { path: p, headers: { Accept: 'text/markdown' } });
      assert.equal(r.status, 200, p);
      assert.match(r.headers['content-type'], /^text\/markdown/, p);
      assert.match(r.text, /^# .+/m, `${p} debe contener un # (h1)`);
    }
  });

  test('GET /llms.txt -> 200 y contiene enlace a servicios', async () => {
    const r = await request(ctx.port, { path: '/llms.txt' });
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('https://getweaves.com/servicios/'));
    assert.equal(r.headers.link, undefined, 'solo HTML debe llevar cabecera Link');
  });

  test('GET /robots.txt -> 200 y contiene Content-Signal', async () => {
    const r = await request(ctx.port, { path: '/robots.txt' });
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('Content-Signal: ai-train=yes, search=yes, ai-input=yes'));
  });
});

describe('agent-ready — conversor htmlToMarkdown', () => {
  test('convierte encabezados, párrafos, enlaces relativos, listas, énfasis, imágenes y entidades', () => {
    const html = `<!doctype html>
      <html><head><title>Ignorar título</title><style>body{color:red}</style></head>
      <body>
        <!-- comentario secreto -->
        <header><a href="/">Menú cabecera</a></header>
        <nav><a href="/inicio">Menú nav</a></nav>
        <main>
          <h1>Título &amp; Resumen</h1>
          <h2>Subtítulo</h2>
          <p>Texto con <strong>negrita</strong>, <em>cursiva</em> y <code>código</code> &mdash; precio &lt; 100&#39;00 &quot;EUR&quot;&nbsp;hoy.</p>
          <p>Visita <a href="/servicios/">nuestros servicios</a>, <a href="#ancla">salto interno</a>, <a href="javascript:void(0)">sin js</a> y <a href="/vacio">   </a>.</p>
          <p><img src="/img/foto.webp" alt="Equipo trabajando"></p>
          <p><a href="/caso"><img src="/img/card.webp" alt="Caso real"></a></p>
          <ul>
            <li>Uno</li>
            <li>Dos
              <ul>
                <li>Anidado A</li>
                <li>Anidado B</li>
              </ul>
            </li>
          </ul>
          <ol>
            <li>Paso uno</li>
            <li>Paso dos</li>
          </ol>
          <blockquote><p>Una cita importante.</p></blockquote>
          <pre><code class="language-js">const x = 1;\nconsole.log(x);</code></pre>
          <table>
            <thead><tr><th>Col A</th><th>Col B</th></tr></thead>
            <tbody><tr><td>Val 1</td><td>Val 2</td></tr></tbody>
          </table>
          <hr>
          <div aria-hidden="true">Oculto por aria</div>
          <div hidden>Oculto por atributo</div>
          <form><label>Nombre</label><select><option>Opción</option></select><button>Enviar</button></form>
          <svg><text>SVG interno</text></svg>
        </main>
        <footer>Pie de página legal</footer>
        <script>const secret = "no-aparece";</script>
      </body></html>`;

    const md = htmlToMarkdown(html);
    assert.ok(md.endsWith('\n'));
    assert.ok(md.includes('# Título & Resumen'));
    assert.ok(md.includes('## Subtítulo'));
    assert.ok(md.includes('**negrita**'));
    assert.ok(md.includes('*cursiva*'));
    assert.ok(md.includes('`código`'));
    assert.ok(md.includes('precio < 100\'00 "EUR" hoy.'));
    assert.ok(md.includes('[nuestros servicios](https://getweaves.com/servicios/)'));
    assert.ok(md.includes('salto interno'));
    assert.ok(!md.includes('#ancla'));
    assert.ok(md.includes('sin js'));
    assert.ok(!md.includes('javascript:'));
    assert.ok(!md.includes('https://getweaves.com/vacio'));
    assert.ok(md.includes('![Equipo trabajando](/img/foto.webp)'));
    assert.ok(md.includes('[![Caso real](/img/card.webp)](https://getweaves.com/caso)'));
    assert.ok(md.includes('- Uno\n- Dos\n  - Anidado A\n  - Anidado B'));
    assert.ok(md.includes('1. Paso uno\n2. Paso dos'));
    assert.ok(md.includes('> Una cita importante.'));
    assert.ok(md.includes('```js\nconst x = 1;\nconsole.log(x);\n```'));
    assert.ok(md.includes('| Col A | Col B |\n| --- | --- |\n| Val 1 | Val 2 |'));
    assert.ok(md.includes('---'));

    for (const forbidden of [
      'Ignorar título', 'color:red', 'comentario secreto', 'Menú cabecera',
      'Menú nav', 'Oculto por aria', 'Oculto por atributo', 'Opción',
      'Enviar', 'SVG interno', 'Pie de página legal', 'no-aparece',
    ]) {
      assert.ok(!md.includes(forbidden), `no debe incluir "${forbidden}"`);
    }
  });

  test('tolera HTML mal cerrado o truncado sin lanzar', () => {
    const broken = '<div><h1>Hola <b>mundo<p>Párrafo sin cerrar<ul><li>Uno<li>Dos</foo><div class="trunc';
    const md = htmlToMarkdown(broken);
    assert.equal(typeof md, 'string');
    assert.ok(md.includes('Hola'));
    assert.ok(md.includes('Párrafo sin cerrar'));
    assert.ok(md.includes('- Uno'));
    assert.ok(md.includes('- Dos'));
    assert.ok(!md.includes('<div'));
    assert.equal(htmlToMarkdown(''), '');
    assert.equal(htmlToMarkdown(null), '');
  });
});
