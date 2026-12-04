# Hoja de ruta: de local a producción (sin quemar pasos)

Este documento deja **abierta la puerta** a los despliegues. Nada de lo que aquí aparece se ha ejecutado: cada fase requiere una decisión y credenciales de Kevin.

## Principio

El código ya está listo para construir. Lo que falta no es programación, es **conectarlo a servicios reales de forma segura**: base de datos, dominio, secretos y webhooks. El orden importa porque un paso mal hecho en la base de datos es caro de deshacer.

## Fase 0 — Verificación local (hecha)

- [x] Repo privado creado en `AsterNodeLab/nexo-crm`.
- [x] `typecheck`, 15 tests y `build` de producción pasan.
- [x] Sin secretos reales en el repositorio.
- [ ] Pendiente: ejecutar con Postgres real (Docker no está disponible en esta máquina; alternativa: Supabase).

## Fase 1 — Base de datos (Supabase)

1. Crear proyecto de Supabase.
2. Copiar la **cadena directa** a `DIRECT_URL` y la de **pooler** a `DATABASE_URL`.
3. Activar la extensión `vector` (`CREATE EXTENSION IF NOT EXISTS vector;`).
4. Ejecutar `npm run db:push` con `DIRECT_URL`.
5. Crear el bucket `nexo` en Storage y mapear las credenciales S3 a `S3_*`.
6. Verificar con `node scripts/check-supabase.ts` (y `--ping` si se quiere prueba de red).
7. Ejecutar `POST /api/auth/bootstrap` una sola vez y cambiar la contraseña del owner.

Guía detallada: `supabase-setup.md`.

## Fase 2 — Calidad automática (GitHub)

1. El workflow `.github/workflows/ci.yml` ya ejecuta `npm ci`, typecheck, tests y build en cada PR.
2. Proteger la rama `main` antes de invitar a nadie más.
3. Los secretos de Vercel/Supabase **nunca** van en el repo: se configuran en cada plataforma.
4. Ejercicio de clase: rama `clase/supabase` → cambio → PR → CI verde → merge.

Guía detallada: `clase-github.md`.

## Fase 3 — Publicación (Vercel)

1. `vercel link` apuntando al repo.
2. Configurar TODAS las variables de `.env.example` en Vercel.
3. `vercel env pull .env.local` para trabajar con el mismo entorno.
4. `vercel --prod`.
5. Verificar `GET /api/health` y luego `/inbox`.
6. Cambiar el cron a cada minuto solo si el plan lo permite (Hobby = diario).

Guía detallada: `vercel-checklist.md`.

## Fase 4 — Canales y prueba real (Telegram)

1. Crear bot con @BotFather y obtener token + chat_id.
2. Configurar el canal en `/canales` con whitelist de aprobadores.
3. Registrar `setWebhook` contra `{APP_URL}/api/webhooks/telegram` con secret token.
4. Ejecutar `node scripts/telegram-e2e.mjs --dry-run` (sin red).
5. Con BD y token reales: `node scripts/telegram-e2e.mjs --live`.
6. Observar: mensaje entrante → aprobación pendiente → callback → mensaje enviado → auditoría.

Guía detallada: `prueba-telegram.md`.

## Fase 5 — Ampliación (cuando haya demanda real)

- Email con Gmail Pub/Sub, hilos y rebotes.
- WhatsApp e Instagram después de la verificación de negocio de Meta.
- Centro de ayuda público, CSAT y reportes avanzados.
- Multi-tenant **solo** como decisión de producto separada.

## Límites que no son bugs

- Sin IMAP IDLE en serverless: por eso email está en fase 5.
- SSE por instancia en Vercel: por eso la UI hace polling como fallback.
- Hobby permite cron diario; Pro permite cada minuto.
- Telegram no ofrece Consulta fiable para deduplicar un mensaje ya enviado: ante duda, `unknown` y resolución manual, nunca reenvío automático.

## Qué NO hacer

- No pegar tokens en un chat, un issue o un archivo del repo.
- No exponer service_role de Supabase al navegador.
- No publicar el repo sin revisar el diff por si algún secret se coló.
- No subir a Next 16 sin antes corregir el prerender de `/canales` (averigua el error con un build de desarrollo).
