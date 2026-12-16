# Weaves Agent Ready Checker API

Base URL: `https://getweaves.com/agent-ready`

OpenAPI 3.1: `https://getweaves.com/api-catalog/agent-ready.openapi.json`

## Endpoints

| Método | Ruta | Uso | Respuestas principales |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Estado de salud del servicio (`{"status":"ok"}`). | `200` |
| `GET` | `/api/config` | Devuelve `turnstile_sitekey` y `bot_page` (`bot.html`). | `200` |
| `POST` | `/api/scan` | Lanza un análisis asíncrono o devuelve resultado en caché (`cached: true`). | `200`, `202`, `400`, `403`, `413`, `415`, `429`, `503` |
| `GET` | `/api/scan/{scan_id}` | Devuelve la instantánea (`status`, `position`, `progress`, `checks_done`, `result`/`error`). | `200`, `404` |
| `DELETE` | `/api/scan/{scan_id}` | Cancela un análisis en cola o en curso y reembolsa cuota una vez. | `200`, `403`, `404` |
| `POST` | `/api/lead` | Registra un contacto asociado a un análisis (`{"ok":true}`). | `200`, `400`, `403`, `413`, `415`, `429` |

## Requisitos de las peticiones

- **Cabeceras en `POST`**: `Content-Type: application/json` obligatorio (`415` si no). Si se envía `Origin` (también en `DELETE`), debe coincidir con `ALLOWED_ORIGINS` o con el `Host` (`403`).
- **Tamaño máximo de cuerpo**: `2048` bytes (`413` si se supera).
- **`POST /api/scan`**: objeto JSON con `url` (HTTPS pública, puerto 443, sin credenciales ni IP privada), `terms_version` (vigente, por defecto `2026-12-11`) y `turnstile_token` (obligatorio cuando `REQUIRE_TURNSTILE=1`). El campo opcional `hp` debe ir vacío o ausente.
- **`POST /api/lead`**: objeto JSON con `name` (2-80 caracteres), `email`, `source` (`popup`, `final_block` o `improve_button`), `consent: true` y, en producción, `turnstile_token`. Opcionales: `url`, `level` (0-5), `terms_version`.

> **Nota sobre Turnstile**: en producción los análisis se solicitan desde la web (`https://getweaves.com/agent-ready/`), que resuelve el reto Cloudflare Turnstile antes de llamar a `POST /api/scan`.

## Límites y tiempos

- **Escaneos**: 5/hora por IP, 3/hora por dominio canónico y 300/día globales UTC (`429` con `Retry-After`). Los aciertos de caché (`200`, TTL por defecto 3600 s; 300 s máx. si el sitio bloqueó) solo cuentan en el límite por IP.
- **Cola y ejecución**: 3 análisis activos simultáneos y 20 en cola (`503` `queue_full` con `Retry-After: 10`). Límite por análisis: 150 s; se aborta tras 60 s sin consultar (`abandoned`) y se purga 900 s después de terminar.
- **Leads**: 3/hora por IP y 2/día UTC por correo (`429` con `Retry-After`).

## Ejemplos `curl`

Comprobar salud del servicio:

```bash
curl -sS https://getweaves.com/agent-ready/api/health
```

Consultar el estado de un análisis en curso o recién completado:

```bash
curl -sS https://getweaves.com/agent-ready/api/scan/<scan_id>
```
