---
name: agent-ready-check
description: Comprueba si un sitio web público está preparado para agentes de IA con el Agent Ready Checker de Weaves.
---

# Agent Ready Checker (Weaves)

El **Agent Ready Checker** evalúa URLs HTTPS públicas y calcula qué tan preparadas están para ser descubiertas, leídas y operadas por agentes de IA.

- **Interfaz web pública:** `https://getweaves.com/agent-ready/`
- **Catálogo y especificación API:** `https://getweaves.com/.well-known/api-catalog` (`https://getweaves.com/api-catalog/agent-ready.openapi.json`)

## Cómo solicitar un análisis

1. **Desde la web (recomendado):** abre `https://getweaves.com/agent-ready/`, introduce una URL HTTPS pública, acepta las condiciones vigentes y completa el reto Cloudflare Turnstile.
2. **Por API (si ya dispones de un token Turnstile válido):**
   - Envía `POST https://getweaves.com/agent-ready/api/scan` con `Content-Type: application/json` y cuerpo `{"url":"https://ejemplo.com","terms_version":"2026-12-11","turnstile_token":"<token>"}`.
   - Si existe resultado reciente en caché devuelve `200` con `cached: true`; si se inicia un análisis nuevo devuelve `202` con `scan_id`.
   - Consulta el progreso y resultado en `GET https://getweaves.com/agent-ready/api/scan/{scan_id}` (o cancela con `DELETE`).

## Qué mide

El escáner (`weaves-v1`) agrupa las comprobaciones en cinco categorías:

- **Descubrimiento:** `robots.txt`, `sitemap.xml`, cabeceras `Link` y DNS-AID.
- **Contenido:** negociación Markdown (`Accept: text/markdown`), `llms.txt` y búsqueda para agentes; además de señales auxiliares como SSR, JSON-LD y bloqueo de dotfiles.
- **Control de bots:** reglas para bots de IA en `robots.txt`, directivas `Content-Signal` y Web Bot Auth.
- **API, auth, MCP y skills:** `/.well-known/api-catalog`, OAuth/OIDC, `auth.md`, MCP Server Card, A2A Agent Card, Agent Skills (`/.well-known/agent-skills/index.json`), WebMCP y ARD (`/.well-known/ai-catalog.json`).
- **Comercio (cuando aplica):** `x402`, MPP, UCP, ACP y AP2.

## Niveles 0 a 5

- **0 — Sin preparación:** puntuación global inferior a 15.
- **1 — Presencia web básica:** puntuación global ≥ 15.
- **2 — Descubrible por agentes:** puntuación ≥ 40, descubrimiento ≥ 50 y contenido o bots ≥ 50.
- **3 — Contenido y control listos:** puntuación ≥ 55, descubrimiento ≥ 50, contenido = 100 y bots ≥ 50.
- **4 — Preparado para agentes:** puntuación ≥ 70, descubrimiento ≥ 75, contenido = 100, bots = 100 y API/MCP/skills ≥ 50.
- **5 — Agéntico completo:** puntuación ≥ 90, descubrimiento ≥ 75, contenido = 100, bots = 100, API/MCP/skills ≥ 80 (y comercio ≥ 60 si aplica).

## Verificación independiente

Cualquier persona o agente puede contrastar el resultado en el escáner público `https://isitagentready.com`.
