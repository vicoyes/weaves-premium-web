'use strict';

// Convierte páginas HTML del sitio de Weaves a Markdown legible para agentes de IA.
// Sin dependencias externas: tokenizador/árbol HTML tolerante a etiquetas sin cerrar,
// elimina navegación, pie, formularios, scripts, estilos, SVG y nodos ocultos, y
// preserva la jerarquía de encabezados, listas, énfasis, enlaces, imágenes y tablas GFM.

const SITE_ORIGIN = 'https://getweaves.com';

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

// Etiquetas cuyo interior se lee como texto crudo hasta su cierre explícito.
const RAW_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'title']);

// Etiquetas que se descartan por completo junto con todo su contenido.
const DROP_TAGS = new Set([
  'head', 'script', 'style', 'noscript', 'svg', 'template', 'iframe',
  'canvas', 'nav', 'footer', 'button', 'form', 'select', 'option',
]);

// Etiquetas que delimitan secciones/artículos donde un <header> interno actúa como
// cabecera del contenido (título/entradilla) y no como barra de navegación del sitio.
const SECTIONING_ANCESTORS = new Set(['main', 'article', 'section']);

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'dd', 'details', 'div', 'dl',
  'dt', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hgroup', 'hr', 'li', 'main', 'ol', 'p', 'pre', 'section', 'summary',
  'table', 'ul',
]);

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  rarr: '→',
  larr: '←',
  euro: '€',
  times: '×',
  iquest: '¿',
  iexcl: '¡',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  uuml: 'ü',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  Uuml: 'Ü',
};

function decodeEntities(text) {
  if (!text || !text.includes('&')) return text || '';
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return full;
      if (code === 160) return ' ';
      try {
        return String.fromCodePoint(code);
      } catch {
        return full;
      }
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : full;
  });
}

function parseAttributes(raw) {
  const attrs = Object.create(null);
  if (!raw) return attrs;
  let i = 0;
  const n = raw.length;
  while (i < n) {
    while (i < n && /\s/.test(raw[i])) i += 1;
    if (i >= n) break;
    if (raw[i] === '/' || raw[i] === '>') { i += 1; continue; }
    const nameStart = i;
    while (i < n && !/[\s=/>]/.test(raw[i])) i += 1;
    const name = raw.slice(nameStart, i).toLowerCase();
    if (!name) { i += 1; continue; }
    while (i < n && /\s/.test(raw[i])) i += 1;
    let value = '';
    if (i < n && raw[i] === '=') {
      i += 1;
      while (i < n && /\s/.test(raw[i])) i += 1;
      if (i < n && (raw[i] === '"' || raw[i] === "'")) {
        const quote = raw[i];
        i += 1;
        const valStart = i;
        const close = raw.indexOf(quote, i);
        if (close === -1) {
          value = raw.slice(valStart);
          i = n;
        } else {
          value = raw.slice(valStart, close);
          i = close + 1;
        }
      } else {
        const valStart = i;
        while (i < n && !/[\s>]/.test(raw[i])) i += 1;
        value = raw.slice(valStart, i);
      }
    }
    attrs[name] = decodeEntities(value);
  }
  return attrs;
}

function findTagEnd(html, start) {
  let quote = '';
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function extractBody(html) {
  const openMatch = /<body\b[^>]*>/i.exec(html);
  if (!openMatch) return html;
  const start = openMatch.index + openMatch[0].length;
  const rest = html.slice(start);
  const closeIdx = rest.search(/<\/body\s*>/i);
  return closeIdx === -1 ? rest : rest.slice(0, closeIdx);
}

const INLINE_FORMAT_TAGS = new Set(['b', 'strong', 'i', 'em', 'code', 'small']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function shouldAutoClose(openTag, topTag) {
  if (openTag === 'p' && topTag === 'p') return true;
  if (openTag === 'li' && topTag === 'li') return true;
  if ((openTag === 'td' || openTag === 'th') && (topTag === 'td' || topTag === 'th')) return true;
  if (openTag === 'tr' && (topTag === 'tr' || topTag === 'td' || topTag === 'th')) return true;
  if ((openTag === 'dt' || openTag === 'dd') && (topTag === 'dt' || topTag === 'dd')) return true;
  if (BLOCK_TAGS.has(openTag) && (topTag === 'p' || HEADING_TAGS.has(topTag) || INLINE_FORMAT_TAGS.has(topTag))) {
    return true;
  }
  return false;
}

function parseHtml(html) {
  const root = { type: 'root', tag: '#root', attrs: Object.create(null), children: [] };
  const stack = [root];
  let i = 0;
  const len = html.length;

  const pushText = (raw) => {
    if (!raw) return;
    const parent = stack[stack.length - 1];
    parent.children.push({ type: 'text', value: decodeEntities(raw) });
  };

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      pushText(html.slice(i));
      break;
    }
    if (lt > i) pushText(html.slice(i, lt));

    // Comentario HTML
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // Instrucciones de procesamiento (<?xml ...?>) y declaraciones (<!DOCTYPE ...>)
    if (html[lt + 1] === '?' || html[lt + 1] === '!') {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Etiqueta de cierre </tag>
    if (html[lt + 1] === '/') {
      const end = html.indexOf('>', lt + 2);
      if (end === -1) { i = len; break; }
      const rawName = html.slice(lt + 2, end).trim();
      const nameMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)/.exec(rawName);
      if (nameMatch) {
        const closeName = nameMatch[1].toLowerCase();
        for (let s = stack.length - 1; s >= 1; s -= 1) {
          if (stack[s].tag === closeName) {
            stack.length = s;
            break;
          }
        }
      }
      i = end + 1;
      continue;
    }

    // Etiqueta de apertura <tag ...>
    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt));
    if (!nameMatch) {
      pushText('<');
      i = lt + 1;
      continue;
    }

    const tagName = nameMatch[1].toLowerCase();
    const attrStart = lt + nameMatch[0].length;
    const tagEnd = findTagEnd(html, attrStart);
    if (tagEnd === -1) {
      // Etiqueta truncada al final del documento: ignorarla para no filtrar HTML.
      i = len;
      break;
    }

    const rawAttrs = html.slice(attrStart, tagEnd);
    const selfClosing = /\/\s*$/.test(rawAttrs);
    const attrs = parseAttributes(selfClosing ? rawAttrs.replace(/\/\s*$/, '') : rawAttrs);

    // Contenido crudo (<script>, <style>, etc.): avanzar hasta </tagName>
    if (RAW_TEXT_TAGS.has(tagName) && !selfClosing) {
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
      const rest = html.slice(tagEnd + 1);
      const m = closeRe.exec(rest);
      const inner = m ? rest.slice(0, m.index) : rest;
      if (!DROP_TAGS.has(tagName)) {
        const node = { type: 'element', tag: tagName, attrs, children: inner ? [{ type: 'text', value: inner }] : [] };
        stack[stack.length - 1].children.push(node);
      }
      i = m ? tagEnd + 1 + m.index + m[0].length : len;
      continue;
    }

    while (stack.length > 1 && shouldAutoClose(tagName, stack[stack.length - 1].tag)) {
      stack.pop();
    }

    const node = { type: 'element', tag: tagName, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!VOID_TAGS.has(tagName) && !selfClosing) {
      stack.push(node);
    }
    i = tagEnd + 1;
  }

  return root;
}

function isHiddenNode(node) {
  if (!node || node.type !== 'element') return false;
  const attrs = node.attrs;
  if (Object.prototype.hasOwnProperty.call(attrs, 'hidden')) return true;
  if (Object.prototype.hasOwnProperty.call(attrs, 'aria-hidden')) {
    if (String(attrs['aria-hidden']).trim().toLowerCase() === 'true') return true;
  }
  return false;
}

function shouldDropNode(node, ctx) {
  if (!node || node.type !== 'element') return false;
  if (DROP_TAGS.has(node.tag)) return true;
  if (node.tag === 'header' && !ctx.inSectioning) return true;
  if (isHiddenNode(node)) return true;
  return false;
}

function collapseSpaces(str) {
  return str.replace(/[\t\r\n\f\u00a0 ]+/g, ' ');
}

function resolveHref(href) {
  const clean = String(href || '').trim();
  if (!clean) return '';
  if (clean.startsWith('#') || /^javascript:/i.test(clean)) return null;
  if (clean.startsWith('/') && !clean.startsWith('//')) return SITE_ORIGIN + clean;
  return clean;
}

function extractRawText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.value;
  if (node.type === 'element' && node.tag === 'br') return '\n';
  return (node.children || []).map(extractRawText).join('');
}

function wrapInline(marker, raw) {
  if (!raw || !raw.trim()) return '';
  const lead = /^\s*/.exec(raw)[0];
  const trail = /\s*$/.exec(raw)[0];
  const inner = raw.trim();
  return `${lead}${marker}${inner}${marker}${trail}`;
}

function renderCodeInline(raw) {
  const text = String(raw || '').replace(/[\r\n]+/g, ' ').trim();
  if (!text) return '';
  const ticks = text.includes('`') ? '``' : '`';
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${text}${pad}${ticks}`;
}

function renderPre(node) {
  let lang = '';
  if (node.children.length === 1 && node.children[0].type === 'element' && node.children[0].tag === 'code') {
    const cls = node.children[0].attrs.class || '';
    const m = /language-([a-zA-Z0-9_+-]+)/.exec(cls);
    if (m) lang = m[1];
  }
  const raw = extractRawText(node).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
  if (!raw.trim()) return '';
  const fence = raw.includes('```') ? '````' : '```';
  return `${fence}${lang}\n${raw}\n${fence}`;
}

function needsInlineGap(prev, curr) {
  if (!prev || !curr) return false;
  if (/\s$/.test(prev) || /^\s/.test(curr)) return false;
  const endsWordOrClose = /[\p{L}\p{N})*`]$|\]$/u.test(prev);
  const startsWordOrOpen = /^[\p{L}\p{N}[!*`¿¡]/u.test(curr);
  return endsWordOrClose && startsWordOrOpen;
}

function renderInlineChildren(nodes, ctx) {
  let out = '';
  for (const child of nodes) {
    const piece = renderInlineNode(child, ctx);
    if (!piece) continue;
    if (needsInlineGap(out, piece)) out += ' ';
    out += piece;
  }
  return out;
}

function renderInlineNode(node, ctx) {
  if (!node) return '';
  if (node.type === 'text') {
    return collapseSpaces(node.value);
  }
  if (shouldDropNode(node, ctx)) return '';

  const tag = node.tag;
  const nextCtx = SECTIONING_ANCESTORS.has(tag) ? { ...ctx, inSectioning: true } : ctx;

  if (tag === 'br') return ctx.singleLine ? ' ' : '\n';
  if (tag === 'hr') return '';

  if (tag === 'img') {
    const src = String(node.attrs.src || '').trim();
    const alt = collapseSpaces(String(node.attrs.alt || '')).trim();
    if (!src) return '';
    if (!alt && !ctx.allowEmptyAltImg) return '';
    return `![${alt}](${src})`;
  }

  if (tag === 'strong' || tag === 'b') {
    return wrapInline('**', renderInlineChildren(node.children, nextCtx));
  }

  if (tag === 'em' || tag === 'i') {
    return wrapInline('*', renderInlineChildren(node.children, nextCtx));
  }

  if (tag === 'code') {
    return renderCodeInline(extractRawText(node));
  }

  if (tag === 'a') {
    const href = resolveHref(node.attrs.href);
    const linkCtx = { ...nextCtx, singleLine: true };
    const nonEmptyChildren = node.children.filter((c) => {
      if (c.type === 'text') return c.value.trim().length > 0;
      return !shouldDropNode(c, linkCtx);
    });

    // Enlace que envuelve únicamente una imagen: [![alt](src)](href)
    const onlyImg = nonEmptyChildren.length === 1 && nonEmptyChildren[0].type === 'element' && nonEmptyChildren[0].tag === 'img';
    let inner;
    if (onlyImg) {
      inner = renderInlineNode(nonEmptyChildren[0], { ...linkCtx, allowEmptyAltImg: true }).trim();
    } else {
      inner = renderInlineChildren(node.children, linkCtx).replace(/\s+/g, ' ').trim();
    }

    if (!inner) return '';
    if (!href) return inner;
    return `[${inner}](${href})`;
  }

  // Elementos de bloque dentro de un contexto inline (ej. <div> dentro de <a> o <td>)
  if (BLOCK_TAGS.has(tag)) {
    const inner = renderInlineChildren(node.children, nextCtx).trim();
    return inner ? ` ${inner} ` : '';
  }

  return renderInlineChildren(node.children, nextCtx);
}

function collectTableRows(node, rows, inHead, ctx) {
  if (!node || node.type !== 'element') return;
  if (shouldDropNode(node, ctx)) return;
  const tag = node.tag;
  if (tag === 'tr') {
    const cells = [];
    let hasTh = inHead;
    for (const child of node.children) {
      if (child.type === 'element' && (child.tag === 'th' || child.tag === 'td') && !shouldDropNode(child, ctx)) {
        if (child.tag === 'th') hasTh = true;
        const text = renderInlineChildren(child.children, { ...ctx, singleLine: true })
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/\|/g, '\\|');
        cells.push(text);
      }
    }
    if (cells.length > 0) rows.push({ cells, hasTh });
    return;
  }
  const childInHead = inHead || tag === 'thead';
  for (const child of node.children) {
    if (child.type === 'element') collectTableRows(child, rows, childInHead, ctx);
  }
}

function renderTable(node, ctx) {
  const rows = [];
  collectTableRows(node, rows, false, ctx);
  if (rows.length === 0) return '';
  const cols = Math.max(...rows.map((r) => r.cells.length));
  if (cols === 0) return '';

  const formatRow = (cells) => {
    const padded = [];
    for (let c = 0; c < cols; c += 1) padded.push(cells[c] || '');
    return `| ${padded.join(' | ')} |`;
  };

  const lines = [formatRow(rows[0].cells)];
  if (rows[0].hasTh) {
    lines.push(`| ${Array(cols).fill('---').join(' | ')} |`);
  }
  for (let r = 1; r < rows.length; r += 1) {
    lines.push(formatRow(rows[r].cells));
  }
  return lines.join('\n');
}

function renderList(node, ctx) {
  const ordered = node.tag === 'ol';
  const startAttr = ordered ? parseInt(node.attrs.start, 10) : 1;
  let index = Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1;
  const indent = '  '.repeat(ctx.listDepth);
  const items = [];

  for (const child of node.children) {
    if (child.type !== 'element' || child.tag !== 'li' || shouldDropNode(child, ctx)) continue;
    const prefix = ordered ? `${index}. ` : '- ';
    const itemLines = renderListItem(child, { ...ctx, listDepth: ctx.listDepth + 1 });
    if (!itemLines) continue;
    const split = itemLines.split('\n');
    const first = `${indent}${prefix}${split[0]}`;
    const rest = split.slice(1).map((line) => {
      if (!line) return '';
      // Las sublistas ya vienen indentadas con ctx.listDepth + 1
      if (/^\s*(- |\d+\. )/.test(line)) return line;
      return `${indent}  ${line}`;
    });
    items.push([first, ...rest].join('\n'));
    index += 1;
  }

  return items.join('\n');
}

function renderListItem(node, ctx) {
  const blocks = [];
  let inlineBuf = [];

  const flushInline = () => {
    if (inlineBuf.length === 0) return;
    const text = renderInlineChildren(inlineBuf, ctx)
      .split('\n')
      .map((l) => l.replace(/ +/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
    inlineBuf = [];
    if (text) blocks.push({ kind: 'text', value: text });
  };

  for (const child of node.children) {
    if (child.type === 'element' && shouldDropNode(child, ctx)) continue;
    if (child.type === 'element' && (child.tag === 'ul' || child.tag === 'ol')) {
      flushInline();
      const sub = renderList(child, ctx);
      if (sub) blocks.push({ kind: 'list', value: sub });
    } else if (child.type === 'element' && BLOCK_TAGS.has(child.tag)) {
      flushInline();
      const rendered = renderBlockNode(child, ctx);
      if (rendered) blocks.push({ kind: 'block', value: rendered });
    } else {
      inlineBuf.push(child);
    }
  }
  flushInline();

  if (blocks.length === 0) return '';
  return blocks.map((b) => b.value).join('\n');
}

function renderBlockChildren(nodes, ctx) {
  const chunks = [];
  let inlineBuf = [];

  const flushInline = () => {
    if (inlineBuf.length === 0) return;
    const text = renderInlineChildren(inlineBuf, ctx)
      .split('\n')
      .map((l) => l.replace(/ +/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    inlineBuf = [];
    if (text) chunks.push(text);
  };

  for (const child of nodes) {
    if (child.type === 'element' && shouldDropNode(child, ctx)) continue;
    if (child.type === 'element' && BLOCK_TAGS.has(child.tag)) {
      flushInline();
      const rendered = renderBlockNode(child, ctx);
      if (rendered) chunks.push(rendered);
    } else {
      inlineBuf.push(child);
    }
  }
  flushInline();

  return chunks.join('\n\n');
}

function renderBlockNode(node, ctx) {
  if (!node || node.type !== 'element') return '';
  if (shouldDropNode(node, ctx)) return '';

  const tag = node.tag;
  const nextCtx = SECTIONING_ANCESTORS.has(tag) ? { ...ctx, inSectioning: true } : ctx;

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const text = renderInlineChildren(node.children, { ...nextCtx, singleLine: true })
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return '';
    return `${'#'.repeat(level)} ${text}`;
  }

  if (tag === 'hr') return '---';
  if (tag === 'pre') return renderPre(node);
  if (tag === 'table') return renderTable(node, nextCtx);
  if (tag === 'ul' || tag === 'ol') return renderList(node, nextCtx);

  if (tag === 'blockquote') {
    const inner = renderBlockChildren(node.children, nextCtx);
    if (!inner) return '';
    return inner.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
  }

  if (tag === 'dt') {
    const text = renderInlineChildren(node.children, { ...nextCtx, singleLine: true })
      .replace(/\s+/g, ' ')
      .trim();
    return text ? `**${text}**` : '';
  }

  if (tag === 'p' || tag === 'summary' || tag === 'figcaption' || tag === 'dd') {
    return renderInlineChildren(node.children, nextCtx)
      .split('\n')
      .map((l) => l.replace(/ +/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  return renderBlockChildren(node.children, nextCtx);
}

function normalizeOutput(md) {
  if (!md) return '';
  const lines = md.split('\n');
  const out = [];
  let inFence = false;
  for (const rawLine of lines) {
    if (/^`{3,}/.test(rawLine.trim())) {
      inFence = !inFence;
      out.push(rawLine.trimEnd());
      continue;
    }
    if (inFence) {
      out.push(rawLine);
    } else {
      out.push(rawLine.replace(/[ \t]+$/g, ''));
    }
  }
  const cleaned = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return cleaned ? `${cleaned}\n` : '';
}

function htmlToMarkdown(html) {
  if (typeof html !== 'string' || !html.trim()) return '';
  try {
    const body = extractBody(html);
    const tree = parseHtml(body);
    const raw = renderBlockChildren(tree.children, {
      listDepth: 0,
      singleLine: false,
      inSectioning: false,
      allowEmptyAltImg: false,
    });
    return normalizeOutput(raw);
  } catch {
    return '';
  }
}

module.exports = { htmlToMarkdown };
