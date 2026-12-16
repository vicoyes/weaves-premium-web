'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('../server.js');

const ROOT = path.resolve(__dirname, '..');
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

function start() {
  const server = createApp({
    env: { MAIL_FROM: 'web@getweaves.com', MAIL_TO: 'info@getweaves.com', TURNSTILE_SECRET: 'test-secret' },
    transporter: { sendMail: async () => ({ messageId: 'ok' }) },
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function request(port, { method = 'GET', reqPath = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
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

describe('agent-ready ronda 2 — apiCatalog, agentSkills, ARD y WebMCP', () => {
  let ctx;
  before(async () => { ctx = await start(); });
  after(() => ctx.server.close());

  test('1. GET /.well-known/api-catalog -> 200 application/linkset+json con linkset RFC 9727', async () => {
    const r = await request(ctx.port, { reqPath: '/.well-known/api-catalog' });
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'], 'application/linkset+json');
    const data = JSON.parse(r.text);
    assert.ok(Array.isArray(data.linkset) && data.linkset.length >= 1);
    const entry = data.linkset[0];
    assert.equal(entry.anchor, 'https://getweaves.com/agent-ready/');
    assert.ok(Array.isArray(entry['service-desc']) && entry['service-desc'].length >= 1);
    assert.ok(Array.isArray(entry['service-doc']) && entry['service-doc'].length >= 1);
    assert.ok(Array.isArray(entry.status) && entry.status.length >= 1);
  });

  test('2. GET /api-catalog/agent-ready.openapi.json -> 200 OpenAPI 3.1 con las 6 operaciones reales', async () => {
    const r = await request(ctx.port, { reqPath: '/api-catalog/agent-ready.openapi.json' });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^application\/json/);
    const spec = JSON.parse(r.text);
    assert.ok(typeof spec.openapi === 'string' && spec.openapi.startsWith('3.1'));
    assert.equal(spec.servers[0].url, 'https://getweaves.com/agent-ready');
    assert.ok(spec.paths['/api/health']?.get);
    assert.ok(spec.paths['/api/config']?.get);
    assert.ok(spec.paths['/api/scan']?.post);
    assert.ok(spec.paths['/api/scan/{scan_id}']?.get);
    assert.ok(spec.paths['/api/scan/{scan_id}']?.delete);
    assert.ok(spec.paths['/api/lead']?.post);
  });

  test('3. GET /api-catalog/agent-ready.md -> 200 text/markdown; charset=utf-8', async () => {
    const r = await request(ctx.port, { reqPath: '/api-catalog/agent-ready.md' });
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'], 'text/markdown; charset=utf-8');
    assert.ok(r.text.includes('https://getweaves.com/agent-ready'));
    assert.ok(r.text.split('\n').length <= 70);
  });

  test('4. GET /.well-known/agent-skills/index.json -> 200 con $schema y digest sha256 exacto de SKILL.md', async () => {
    const r = await request(ctx.port, { reqPath: '/.well-known/agent-skills/index.json' });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^application\/json/);
    const data = JSON.parse(r.text);
    assert.equal(data.$schema, 'https://schemas.agentskills.io/discovery/0.2.0/schema.json');
    assert.ok(Array.isArray(data.skills) && data.skills.length >= 1);

    for (const skill of data.skills) {
      assert.equal(typeof skill.name, 'string');
      assert.ok(skill.name.length > 0);
      assert.ok(skill.type === 'skill-md' || skill.type === 'archive');
      assert.equal(typeof skill.description, 'string');
      assert.ok(skill.description.length > 0);
      assert.equal(typeof skill.url, 'string');
      assert.match(skill.digest, /^sha256:[0-9a-f]{64}$/);
    }

    const skillEntry = data.skills.find((s) => s.name === 'agent-ready-check');
    assert.ok(skillEntry, 'falta la skill agent-ready-check');
    const skillBytes = fs.readFileSync(
      path.join(ROOT, '.well-known', 'agent-skills', 'agent-ready-check', 'SKILL.md'),
    );
    const actualDigest = 'sha256:' + crypto.createHash('sha256').update(skillBytes).digest('hex');
    assert.equal(skillEntry.digest, actualDigest);
  });

  test('5. GET /.well-known/agent-skills/agent-ready-check/SKILL.md -> 200 text/markdown con frontmatter', async () => {
    const r = await request(ctx.port, { reqPath: '/.well-known/agent-skills/agent-ready-check/SKILL.md' });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^text\/markdown/);
    assert.ok(r.text.startsWith('---\n'));
    assert.ok(r.text.includes('name: agent-ready-check'));
  });

  test('6. GET /.well-known/ai-catalog.json -> 200 ARD v0.9 válido con CORS', async () => {
    const r = await request(ctx.port, { reqPath: '/.well-known/ai-catalog.json' });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^application\/json/);
    assert.equal(r.headers['access-control-allow-origin'], '*');
    const data = JSON.parse(r.text);
    assert.ok(typeof data.specVersion === 'string' && data.specVersion.trim().length > 0);
    assert.ok(data.host && typeof data.host.displayName === 'string' && data.host.displayName.length > 0);
    assert.equal(data.host.identifier, 'did:web:getweaves.com');
    assert.ok(Array.isArray(data.entries) && data.entries.length >= 2);

    for (const entry of data.entries) {
      assert.ok(
        typeof entry.identifier === 'string' && entry.identifier.startsWith('urn:air:getweaves.com:'),
        `identifier inválido: ${entry.identifier}`,
      );
      assert.ok(typeof entry.displayName === 'string' && entry.displayName.length > 0);
      assert.ok(typeof entry.type === 'string' && entry.type.includes('/'));
      const hasUrl = Object.prototype.hasOwnProperty.call(entry, 'url') && entry.url !== undefined;
      const hasData = Object.prototype.hasOwnProperty.call(entry, 'data') && entry.data !== undefined;
      assert.equal(hasUrl !== hasData, true, `entrada ${entry.identifier} debe tener exactamente uno de url o data`);
      assert.ok(
        Array.isArray(entry.representativeQueries) &&
          entry.representativeQueries.length >= 2 &&
          entry.representativeQueries.length <= 5,
        `representativeQueries fuera de rango [2,5] en ${entry.identifier}`,
      );
    }
  });

  test('7. GET / contiene atributos WebMCP en <form> y /js/webmcp.js responde 200', async () => {
    const r = await request(ctx.port, { reqPath: '/', headers: { Accept: BROWSER_ACCEPT } });
    assert.equal(r.status, 200);
    const formMatch = r.text.match(/<form\b[^>]*>/i);
    assert.ok(formMatch, 'falta <form> en /');
    assert.ok(formMatch[0].includes('toolname='), 'falta toolname= en <form>');
    assert.ok(formMatch[0].includes('tooldescription='), 'falta tooldescription= en <form>');
    assert.ok(r.text.includes('/js/webmcp.js'), 'falta script /js/webmcp.js en /');

    const js = await request(ctx.port, { reqPath: '/js/webmcp.js' });
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /^text\/javascript/);

    // Sin modelContext: no lanza errores
    vm.runInNewContext(js.text, { document: {}, navigator: {}, window: { location: { pathname: '/' } } });

    // Con document.modelContext: registra pedir_diagnostico
    const registered = [];
    vm.runInNewContext(js.text, {
      AbortController,
      document: {
        modelContext: {
          registerTool(tool, opts) {
            registered.push({ tool, opts });
            return Promise.resolve();
          },
        },
      },
      navigator: {},
      window: { location: { pathname: '/' }, addEventListener() {} },
    });
    assert.equal(registered.length, 1);
    assert.equal(registered[0].tool.name, 'pedir_diagnostico');
    assert.ok(registered[0].opts && registered[0].opts.signal);
    const outHome = registered[0].tool.execute({ proceso: 'WhatsApp' });
    assert.equal(outHome.url, '#contacto');
    assert.equal(outHome.proceso, 'WhatsApp');

    // Respaldo navigator.modelContext en página de contacto
    const fallbackReg = [];
    vm.runInNewContext(js.text, {
      AbortController,
      document: {},
      navigator: {
        modelContext: {
          registerTool(tool, opts) {
            fallbackReg.push({ tool, opts });
            return Promise.resolve();
          },
        },
      },
      window: { location: { pathname: '/pages/contacto.html' }, addEventListener() {} },
    });
    assert.equal(fallbackReg.length, 1);
    const outContact = fallbackReg[0].tool.execute({ proceso: 'Facturas' });
    assert.equal(outContact.url, 'https://getweaves.com/pages/contacto.html');
    assert.equal(outContact.proceso, 'Facturas');
  });

  test('8. Cabecera Link de GET / incluye api-catalog, describedby y sitemap', async () => {
    const r = await request(ctx.port, { reqPath: '/', headers: { Accept: BROWSER_ACCEPT } });
    assert.equal(r.status, 200);
    const link = r.headers.link || '';
    const idxApi = link.indexOf('</.well-known/api-catalog>; rel="api-catalog"');
    const idxDesc = link.indexOf('</llms.txt>; rel="describedby"; type="text/markdown"');
    const idxSite = link.indexOf('</sitemap.xml>; rel="sitemap"; type="application/xml"');
    assert.ok(idxApi !== -1, 'falta api-catalog en Link');
    assert.ok(idxDesc !== -1, 'falta describedby en Link');
    assert.ok(idxSite !== -1, 'falta sitemap en Link');
    assert.ok(idxApi < idxDesc && idxDesc < idxSite, 'api-catalog debe ir delante de describedby y sitemap');
  });

  test('9. GET / con Accept: text/markdown sigue devolviendo markdown (ronda 1 intacta)', async () => {
    const r = await request(ctx.port, { reqPath: '/', headers: { Accept: 'text/markdown' } });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^text\/markdown/);
    assert.ok(r.text.length > 1000);
    assert.ok(!r.text.includes('<div'));
  });
});
