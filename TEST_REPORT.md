# TEST_REPORT — Nexo CRM

Fecha: 2026-12-04. Entorno: Windows 11, Node 24.22.1, Next 15.5.29, PostgreSQL 16.16 local (temporal, UTF-8), sin Docker.

Los resultados siguientes son **pruebas ejecutadas**, no estimaciones. Los datos de prueba son ficticios (`@ejemplo.test`, visitantes `demo-*` e `integration-qa`).

## 1. Verificación de código

| Prueba | Comando | Resultado |
|---|---|---|
| Tipos TypeScript | `npm run typecheck` | ✅ Aprobado (0 errores) |
| Unitarias | `npm test` | ✅ 31/31 pruebas en 7 archivos |
| Build de producción | `npm run build` | ✅ Aprobado, 16 páginas estáticas y 35 rutas dinámicas, 0 errores |

Nota: tras `next build`, `next dev` en OneDrive puede fallar con `EINVAL ... readlink` sobre `.next`. Solución aplicada: borrar `.next` y reiniciar el dev server.

## 2. Persistencia y CRUD (API real contra PostgreSQL)

Ejecutado con sesión HTTP real (cookie `nexo_token`) mediante `api-test.cjs`.

| Caso | Resultado |
|---|---|
| Login con `owner@nexo.local` | ✅ 200, cookie httpOnly |
| `/api/stats` con sesión | ✅ 200 |
| `/api/stats` sin sesión | ✅ 401 (acceso anónimo rechazado) |
| Crear contacto | ✅ 201, UUID persistido |
| Editar contacto (nombre y etapa) | ✅ 200, verificado en BD |
| Buscar contacto por texto | ✅ 200 |
| Crear nota interna | ✅ 201 |
| Leer notas del contacto | ✅ 200, 1 nota |
| Crear etiqueta | ✅ 201 |
| Listar etiquetas | ✅ 200 |
| Listar conversaciones | ✅ 200, 3 conversaciones |
| Cambiar estado/prioridad/etiquetas de conversación | ✅ 200 |
| Cambiar a modo humano | ✅ 200, `automationMode=human` leído de BD |
| Enviar respuesta humana | ✅ 202 |
| Mensaje saliente visible al recargar la conversación | ✅ Confirmado por `GET /api/conversations/[id]` tras varios reinicios del servidor |
| Volver a modo automático | ✅ 200 |
| `/api/agents`, `/api/teams`, `/api/opportunities`, `/api/integrations` | ✅ 200 |

## 3. Integraciones (pruebas reales con servicios simulados en local)

| Caso | Resultado |
|---|---|
| Token de API externa (`Bearer API_ACCESS_TOKEN`) | ✅ 200 en `/api/contacts` sin cookie |
| Token erróneo en `/api/automations/reply` | ✅ 503/401 según configuración; credencial inválida rechazada |
| Mensaje entrante por `/api/widget/message` | ✅ 202, `message.created` persistido |
| Ejecución de `/api/cron/tick` | ✅ 200, 1 webhook entregado, 4 mensajes enviados, 0 errores |
| Contrato del evento hacia n8n | ✅ `{event, contact_id, conversation_id, message_id, channel, direction, automation_mode, content, created_at, ...}` |
| Firma `x-nexo-signature` | ✅ HMAC-SHA256 verificado contra el cuerpo recibido por un receptor HTTP local |
| Respuesta de n8n válida | ✅ 201, crea aprobación pendiente (nunca envía directo) |
| Reenvío del mismo `dedupeKey` | ✅ 200 con `duplicate: true`, sin segunda aprobación |
| Conversación en modo humano | ✅ 409 `HUMAN_MODE`, n8n no puede proponer respuesta |
| Recepción Telegram con bot real | ⏳ Pendiente: no hay `TELEGRAM_BOT_TOKEN` ni bot configurado. Código implementado y cubierto por tests unitarios (3), pero no probado contra la API oficial. |
| `secret_token` de Telegram y dedupe por `update_id` | ⏳ Pendiente de prueba en vivo; implementados en `webhooks/telegram/route.ts` y `lib/channels/telegram.ts`. |

## 4. Seguridad

| Caso | Resultado |
|---|---|
| Endpoint protegido sin sesión | ✅ 401 |
| Bootstrap público en producción | ✅ Corregido: exige `Bearer CRON_SECRET` cuando `NODE_ENV=production` |
| SSE público | ✅ Corregido: exige sesión o `visitorId`; sin replay de eventos ajenos |
| Secretos en logs | ✅ `handleError` redacta valores conocidos de `.env` |
| Token del bot Telegram | ✅ Nunca se devuelve al navegador; los campos secretos se muestran como `••••••` |
| Repositorio GitHub | ✅ Cambiado de público a **privado** (`AsterNodeLab/nexo-crm`) |
| `.env.local` | ✅ Creado solo con valores de desarrollo y cubierto por `.gitignore` |

Se añadió limitación de tasa en memoria para `/api/auth/login` (20 intentos / 15 min por IP) y `/api/widget/message` (60 mensajes / min por IP). En serverless es por instancia: la defensa definitiva debe vivir en el gateway de Vercel.

Pendiente de auditoría externa: rotación de secretos de ejemplo y revisión de RLS contra una instancia real de Supabase (el SQL está generado en `docs/rls-policies.sql`, no ejecutado contra Supabase).

## 5. Interfaz

- La navegación lateral, dashboard, bandeja, contactos, pipeline, equipos, etiquetas, automatizaciones e integraciones compilan y se sirven con HTTP 200.
- ⏳ No se pudo hacer verificación visual con capturas: el navegador integrado se desconectó al reiniciar la sesión de OpenCode. Para revisarla, abre la sesión en la app de escritorio y navega a `http://localhost:3000/inbox`.

## 6. Despliegue

| Caso | Resultado |
|---|---|
| Build de producción | ✅ Aprobado |
| `vercel whoami` | ❌ Sin autenticar: «Logged out». No hay `VERCEL_TOKEN` en el entorno. |
| Base de datos de producción | ⏳ Sin `DATABASE_URL`/`DIRECT_URL` de Supabase u otro Postgres hosts. |
| URL HTTPS desplegada | ⏳ **No existe todavía.** No se reporta URL ficticia. |

## 7. Errores corregidos durante la sesión

1. Inbox sin `AppShell` (sin navegación): envuelto y navegación ampliada.
2. SSE anónimo con historial: restringido.
3. `/api/auth/bootstrap` público: protegido en producción.
4. Respuestas humanas con `recipient = contactId` (UUID interno): resuelto con dirección externa por canal.
5. Doble aprobación concurrente: guardia atómica + `idempotencyKey` estable.
6. Subconsultas de Drizzle sin alias (`count()`): corregidas.
7. `Date` enviado como texto no parseable por Postgres en `firstResponseAt`: convertido a ISO con cast.
8. `message_id` de Telegram leído del nivel incorrecto de la respuesta: corregido a `result.message_id`.
9. Flujo «Editar» de Telegram dependiente de memoria: migrado a la tabla `event`.
10. Webhook hacia n8n sin productor: implementado, con dedupe y firma.
11. Build roto por `.next` de OneDrive: limpieza documentada.

## 8. Estado de niveles

- **N1** (CRM funcional y desplegado): ⏳ No asignado. Falta despliegue real con base de datos y Vercel autenticado.
- **N2** (conectado realmente con Telegram): ⏳ No asignado. Implementado, sin bot real configurado.
- **N3** (automatizado mediante n8n): ⏳ No asignado. El contrato, la firma, la deduplicación y la respuesta fueron verificados contra un receptor local; falta conectar un workflow de n8n real.

## Actualización 2026-12-08 — bandeja rediseñada

| Prueba | Resultado |
|---|---|
| `npx tsc --noEmit` | ✅ 0 errores |
| `npx vitest run` | ✅ 31/31 |
| Paleta Ctrl K: buscar y abrir conversación | ✅ verificado en navegador |
| Atajo J (siguiente conversación) | ✅ |
| Guardar nota interna desde el composer y verla tras recargar | ✅ |
| Cambiar a modo Humano, persiste tras recargar | ✅ |
| Resolver con E, persiste tras recargar (botón pasa a "Reabrir") | ✅ |

Datos: semilla ficticia `scripts/seed-demo.mjs` (contactos "(demo)", `@example.com`), base local.

## Actualización 2026-12-08 — dashboard analítico

- Nuevo `GET /api/analytics?days=7|14|30` (requiere sesión), datos reales de la BD.
- `npx tsc --noEmit` ✅ · `npx vitest run` ✅ 31/31 · dashboard cargado en navegador con datos de la semilla ✅

## Actualización 2026-12-08 — copiloto, respuestas rápidas y acciones en lote

| Prueba | Resultado |
|---|---|
| `npx tsc --noEmit` | ✅ 0 errores |
| `npx vitest run` | ✅ 35/35 (4 nuevas en `tests/insights.test.ts`) |
| Copiloto: intención, tono y sugerencias sobre el composer | ✅ visto en navegador |
| Tarjeta de inteligencia (lead score, urgencia, señales) | ✅ visto en navegador |
| `/pre` + Enter inserta "Precio y formas de pago" con el nombre del contacto | ✅ |
| Selección múltiple → "Pendiente" actualiza la BD | ✅ verificado por API |

La inteligencia es local (reglas transparentes, sin IA externa ni costo).

## Actualización 2026-12-08 — Kanban de conversaciones (`/kanban`)

| Prueba | Resultado |
|---|---|
| `npx tsc --noEmit` | ✅ 0 errores |
| `npx vitest run` | ✅ 35/35 |
| Tablero por etapa de venta (Lead, Calificado, Negociando, Cliente) | ✅ visto en navegador |
| Arrastrar y soltar (eventos de arrastre reales) guarda la etapa del contacto | ✅ Diego Castro → `qualified`, verificado por API |
| Mover con el selector accesible guarda la etapa | ✅ Marco Díaz → `opportunity`, verificado por API |
| Vista por estado (Abiertas, Pendientes, Resueltas) | ✅ visto en navegador |
