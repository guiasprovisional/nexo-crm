# Índice de documentación de Nexo

Todo lo que necesitas para entender, operar y enseñar el proyecto.

## Producto y arquitectura

| Documento | Para qué sirve |
|---|---|
| `arquitectura.md` | Componentes, frontera de credenciales, estados de aprobación y diagrama. |
| `investigacion.md` | Verificación de APIs reales (Next.js, Vercel, OpenRouter, Telegram, Meta, IMAP). |
| `runbook.md` | Operación diaria: backups, restore, rotación de tokens, costes. |

## Conexión de herramientas

| Documento | Para qué sirve |
|---|---|
| `canales.md` | IDs y tokens de cada canal, paso a paso, con la URL de webhook correcta. |
| `supabase-setup.md` | Postgres + Storage en Supabase, cadena directa vs pooler, extensiones y RLS. |
| `seguridad-apis.md` | Cómo fluyen y se rotan los secretos; checklist antes de conectar APIs reales. |
| `vercel-checklist.md` | Checklist ordenado para desplegar (sin desplegar todavía). |
| `prueba-telegram.md` | Prueba end-to-end de Telegram: del bot al mensaje enviado. |

## Material de clase

| Documento | Clase |
|---|---|
| `clase-supabase.md` | Base de datos gestionada, pooler, Storage y RLS. |
| `clase-vercel.md` | Serverless, entornos, preview deployments y cron. |
| `clase-github.md` | Repositorio, ramas, PRs, CI y secretos del repo. |

## Orden sugerido de lectura

1. `arquitectura.md` → entiende por qué la IA no puede enviar mensajes.
2. `canales.md` → configura un canal.
3. `clase-supabase.md` + `supabase-setup.md` → dónde viven los datos.
4. `clase-github.md` → cómo se versiona y se valida con CI.
5. `clase-vercel.md` + `vercel-checklist.md` → cómo se publica.
6. `prueba-telegram.md` → prueba real de extremo a extremo.

## Estado del proyecto

- Código, types, tests y build verificados localmente.
- Repo: `AsterNodeLab/nexo-crm` (privado).
- **No hay despliegue activo**: Supabase y Vercel están preparados, no conectados.
