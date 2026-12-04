import { getEventHistory, isVisibleToVisitor, subscribeEvents } from "@/lib/events";
import { requireSession, bad } from "../_lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SSE para el dashboard y el widget. En Vercel la instancia puede cambiar entre
 * peticiones; la interfaz usa polling como fallback (ver AppShell/inbox).
 *
 * Dos modos:
 * - Sin `visitorId`: exige sesión y emite eventos internos (dashboard).
 * - Con `visitorId`: acceso público limitado a eventos etiquetados con ese
 *   visitante. Nunca se reenvían propuestas de IA ni datos de otros contactos.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const visitorId = url.searchParams.get("visitorId");
  if (!visitorId) {
    const denied = await requireSession(req);
    if (denied) return denied;
  } else if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(visitorId)) {
    return bad("INVALID_VISITOR", "Identificador de visitante inválido.", 400);
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(encoder.encode(`event: connected\ndata: {"at":${Date.now()}}\n\n`));

      for (const item of getEventHistory(5, visitorId)) {
        controller.enqueue(encoder.encode(`event: ${item.name}\ndata: ${JSON.stringify(item.payload)}\n\n`));
      }

      const unsubscribe = subscribeEvents((name, payload) => {
        try {
          if (visitorId && !isVisibleToVisitor(payload, visitorId)) return;
          controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`));
        } catch {
          unsubscribe();
        }
      });

      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
        } catch {
          clearInterval(heartbeat);
          unsubscribe();
        }
      }, 20_000);

      req.signal.addEventListener("abort", () => {
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // ya cerrado
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
