'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createApp } = require('../server.js');

const ROOT = path.resolve(__dirname, '..');

const EXPECTED_ASSETS = [
  { url: '/favicon.ico', mime: /^image\/x-icon\b/i },
  { url: '/favicon.svg', mime: /^image\/svg\+xml\b/i },
  { url: '/favicon-32x32.png', mime: /^image\/png\b/i, width: 32, height: 32 },
  { url: '/favicon-16x16.png', mime: /^image\/png\b/i, width: 16, height: 16 },
  { url: '/apple-touch-icon.png', mime: /^image\/png\b/i, width: 180, height: 180 },
  { url: '/icon-192.png', mime: /^image\/png\b/i, width: 192, height: 192 },
  { url: '/icon-512.png', mime: /^image\/png\b/i, width: 512, height: 512 },
  { url: '/manifest.json', mime: /^application\/json\b/i },
];

const REDIRECT_STUBS = [
  'servicios/capacitacion-soporte.html',
  'servicios/chatbot.html',
  'servicios/consultoria.html',
  'servicios/dashboard.html',
  'servicios/embudo.html',
  'servicios/integraciones.html',
  'servicios/mantenimiento.html',
  'servicios/marketing.html',
  'servicios/plantilla.html',
  'servicios/procesos.html',
  'servicios/web.html',
];

function walkHtmlRelPaths(dir = ROOT, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkHtmlRelPaths(full, acc);
    else if (ent.name.endsWith('.html')) acc.push(path.relative(ROOT, full).split(path.sep).join('/'));
  }
  return acc.sort();
}

function isRedirectStub(html) {
  return /<script>\s*window\.location\.replace\(/.test(html) && /<body>\s*<\/body>/.test(html);
}

function realPageRelPaths() {
  return walkHtmlRelPaths().filter((rel) => {
    if (rel.startsWith('components/')) return false;
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    return !isRedirectStub(html);
  });
}

function extractHead(html) {
  const m = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  return m ? m[1] : '';
}

function parseIconLinks(headHtml) {
  const links = [];
  const tagRe = /<link\b([^>]*)>/gi;
  let m;
  while ((m = tagRe.exec(headHtml)) !== null) {
    const attrs = {};
    const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let a;
    while ((a = attrRe.exec(m[1])) !== null) {
      attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    }
    const rel = String(attrs.rel || '').toLowerCase().trim();
    if (rel === 'icon' || rel === 'shortcut icon' || rel === 'apple-touch-icon' || rel === 'manifest') {
      links.push({ rel, href: attrs.href || '', type: attrs.type || '', sizes: attrs.sizes || '' });
    }
  }
  return links;
}

function readPngDimensions(buf) {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIG), 'PNG inválido (firma incorrecta)');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function readIcoSizes(buf) {
  assert.ok(buf.length >= 22, 'ICO demasiado pequeño');
  assert.equal(buf.readUInt16LE(0), 0, 'ICO reserved debe ser 0');
  assert.equal(buf.readUInt16LE(2), 1, 'ICO type debe ser 1');
  const count = buf.readUInt16LE(4);
  assert.ok(count >= 1, 'ICO debe tener al menos una entrada');
  const sizes = [];
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    const w = buf[off] || 256;
    const h = buf[off + 1] || 256;
    sizes.push(`${w}x${h}`);
  }
  return sizes;
}

function httpRequest(port, method, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('favicon — activos de marca, formato y entrega HTTP', () => {
  test('activos binarios y SVG son válidos, legibles y fieles a la marca', () => {
    const icoSizes = readIcoSizes(fs.readFileSync(path.join(ROOT, 'favicon.ico')));
    for (const reqSize of ['16x16', '32x32', '48x48']) {
      assert.ok(icoSizes.includes(reqSize), `favicon.ico debe incluir ${reqSize} (tiene: ${icoSizes.join(', ')})`);
    }

    const svg = fs.readFileSync(path.join(ROOT, 'favicon.svg'), 'utf8');
    assert.match(svg, /^<svg\b[^>]*viewBox="0 0 64 64"/, 'favicon.svg debe tener viewBox 0 0 64 64');
    assert.match(svg, /#00B4A6/i, 'favicon.svg debe usar el teal oficial de Weaves (#00B4A6)');
    assert.match(svg, /#0B1220/i, 'favicon.svg debe usar el fondo oscuro de Weaves (#0B1220)');
    assert.doesNotMatch(svg, /<image\b|xlink:href|\bhref=/i, 'favicon.svg debe ser vector autocontenido');

    for (const asset of EXPECTED_ASSETS) {
      if (asset.width && asset.height) {
        const dims = readPngDimensions(fs.readFileSync(path.join(ROOT, asset.url.slice(1))));
        assert.deepEqual(dims, { width: asset.width, height: asset.height }, `${asset.url} debe ser ${asset.width}x${asset.height}`);
      }
    }

    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    assert.equal(manifest.name, 'Weaves');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2, 'manifest.json debe declarar iconos');
    for (const icon of manifest.icons) {
      assert.ok(icon.src.startsWith('/'), `manifest icon src debe ser relativo a raíz: ${icon.src}`);
      const fullPath = path.join(ROOT, icon.src.slice(1));
      assert.ok(fs.existsSync(fullPath), `icono de manifest no existe: ${icon.src}`);
      const dims = readPngDimensions(fs.readFileSync(fullPath));
      assert.equal(`${dims.width}x${dims.height}`, icon.sizes, `tamaño de ${icon.src} no coincide con manifest`);
    }
  });

  test('server.js sirve todos los activos de favicon con 200 y Content-Type correcto', async () => {
    const server = createApp({ env: { TURNSTILE_SECRET: 'dummy-test-secret' } });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      for (const asset of EXPECTED_ASSETS) {
        const res = await httpRequest(port, 'GET', asset.url);
        assert.equal(res.status, 200, `GET ${asset.url} debe devolver 200`);
        assert.match(String(res.headers['content-type'] || ''), asset.mime, `Content-Type inesperado para ${asset.url}`);
        assert.ok(res.body.length > 0, `GET ${asset.url} devolvió cuerpo vacío`);

        const head = await httpRequest(port, 'HEAD', asset.url);
        assert.equal(head.status, 200, `HEAD ${asset.url} debe devolver 200`);
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('favicon — cobertura y enlaces válidos en todas las páginas ES/EN', () => {
  test('todas las páginas reales ES/EN (incluyendo rutas profundas) referencian activos existentes y servibles', async () => {
    const pages = realPageRelPaths();
    assert.ok(pages.length >= 58, `se esperaban al menos 58 páginas reales ES/EN, encontradas: ${pages.length}`);

    const enPages = pages.filter((p) => p.startsWith('en/'));
    const esPages = pages.filter((p) => !p.startsWith('en/'));
    assert.ok(esPages.length >= 30, `cobertura ES insuficiente: ${esPages.length}`);
    assert.ok(enPages.length >= 28, `cobertura EN insuficiente: ${enPages.length}`);

    const server = createApp({ env: { TURNSTILE_SECRET: 'dummy-test-secret' } });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    const checkedUrls = new Map();

    try {
      for (const rel of pages) {
        const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        const head = extractHead(html);
        assert.ok(head.length > 0, `${rel} debe tener <head>`);

        const links = parseIconLinks(head);
        assert.ok(links.length >= 6, `${rel} debe declarar el conjunto completo de enlaces favicon (encontrados: ${links.length})`);

        const hrefs = new Set(links.map((l) => l.href));
        for (const required of ['/favicon.ico', '/favicon.svg', '/favicon-32x32.png', '/favicon-16x16.png', '/apple-touch-icon.png', '/manifest.json']) {
          assert.ok(hrefs.has(required), `${rel} debe referenciar ${required}`);
        }
        assert.match(head, /<meta\s+name="theme-color"\s+content="#0B1220"\s*\/?>/i, `${rel} debe declarar theme-color #0B1220`);

        for (const link of links) {
          assert.ok(link.href.startsWith('/'), `${rel}: href de favicon debe ser relativo a raíz para rutas profundas (${link.href})`);
          const resolved = new URL(link.href, `https://getweaves.com/${rel}`).pathname;
          assert.ok(fs.existsSync(path.join(ROOT, resolved.slice(1))), `${rel}: referencia rota en disco ${link.href} -> ${resolved}`);

          if (!checkedUrls.has(resolved)) {
            const res = await httpRequest(port, 'GET', resolved);
            checkedUrls.set(resolved, res.status);
          }
          assert.equal(checkedUrls.get(resolved), 200, `${rel}: server.js no sirve ${resolved}`);
        }
      }

      // Verificar también todas las URLs listadas en sitemap.xml
      const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
      const locs = [...sitemap.matchAll(/<loc>https:\/\/getweaves\.com([^<]+)<\/loc>/g)].map((m) => m[1]);
      assert.ok(locs.length >= 50, `sitemap.xml debe contener las URLs del sitio (encontradas: ${locs.length})`);
      for (const route of locs) {
        const res = await httpRequest(port, 'GET', route);
        assert.equal(res.status, 200, `sitemap route ${route} debe responder 200`);
        const links = parseIconLinks(extractHead(res.body.toString('utf8')));
        assert.ok(links.some((l) => l.href === '/favicon.svg'), `sitemap route ${route} debe servir favicon.svg`);
        assert.ok(links.some((l) => l.href === '/favicon.ico'), `sitemap route ${route} debe servir favicon.ico`);
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('las páginas de redirección de servicios se preservan intactas', () => {
    for (const rel of REDIRECT_STUBS) {
      const fullPath = path.join(ROOT, rel);
      assert.ok(fs.existsSync(fullPath), `falta página de redirección ${rel}`);
      const html = fs.readFileSync(fullPath, 'utf8');
      assert.ok(isRedirectStub(html), `${rel} debe conservar su redirección intacta`);
    }
  });
});

describe('favicon — generadores estáticos (tools/build_blog.py y tools/build_casos.py)', () => {
  const REQUIRED_HREFS = [
    '/favicon.ico',
    '/favicon.svg',
    '/favicon-32x32.png',
    '/favicon-16x16.png',
    '/apple-touch-icon.png',
    '/manifest.json',
  ];

  function assertGeneratedHeadHasFavicon(label, html) {
    const head = extractHead(html);
    assert.ok(head.length > 0, `${label}: debe tener <head>`);
    const links = parseIconLinks(head);
    const hrefs = new Set(links.map((l) => l.href));
    for (const required of REQUIRED_HREFS) {
      assert.ok(hrefs.has(required), `${label}: falta enlace ${required}`);
    }
    for (const link of links) {
      assert.ok(link.href.startsWith('/'), `${label}: href debe ser relativo a raíz (${link.href})`);
      assert.ok(fs.existsSync(path.join(ROOT, link.href.slice(1))), `${label}: activo inexistente ${link.href}`);
    }
    assert.match(head, /<meta\s+name="theme-color"\s+content="#0B1220"\s*\/?>/i, `${label}: falta meta theme-color #0B1220`);
  }

  test('tools/build_blog.py genera artículos con el bloque completo de favicon', () => {
    const py = [
      'import json, sys',
      `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})`,
      'import build_blog',
      'posts = build_blog.load_posts()',
      'out = [{"slug": p["slug"], "html": build_blog.article(p, posts, "", "")} for p in posts]',
      'print(json.dumps(out))',
    ].join('\n');

    const raw = execFileSync('python3', ['-c', py], {
      cwd: ROOT,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
      encoding: 'utf8',
    });
    const generated = JSON.parse(raw);
    assert.ok(generated.length >= 1, 'build_blog.py debe generar al menos un artículo');
    for (const item of generated) {
      assertGeneratedHeadHasFavicon(`build_blog:${item.slug}`, item.html);
    }
  });

  test('tools/build_casos.py genera fichas de casos con el bloque completo de favicon sin escribir al importar', () => {
    const py = [
      'import json, sys',
      `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})`,
      'import build_casos',
      'out = [{"slug": c["slug"], "html": build_casos.page(c)} for c in build_casos.CASOS]',
      'print(json.dumps(out))',
    ].join('\n');

    const raw = execFileSync('python3', ['-c', py], {
      cwd: ROOT,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
      encoding: 'utf8',
    });
    const generated = JSON.parse(raw);
    assert.ok(generated.length >= 1, 'build_casos.py debe definir al menos un caso');
    for (const item of generated) {
      assertGeneratedHeadHasFavicon(`build_casos:${item.slug}`, item.html);
    }
  });
});
