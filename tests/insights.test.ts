import { describe, expect, it } from "vitest";
import { analyzeConversation, fillTemplate } from "../src/lib/insights";

const inb = (text: string) => ({ direction: "inbound", text });

describe("analyzeConversation", () => {
  it("detecta intención de compra y sube el lead score", () => {
    const r = analyzeConversation([inb("¿Cuánto cuesta?"), inb("Me interesa, quiero pagar hoy")]);
    expect(r.intent).toBe("compra");
    expect(r.leadScore).toBeGreaterThan(50);
    expect(r.urgency).toBeGreaterThan(0);
  });
  it("marca quejas como sentimiento negativo", () => {
    const r = analyzeConversation([inb("Pésimo servicio, no funciona la plataforma, quiero reembolso")]);
    expect(r.intent).toBe("queja");
    expect(r.sentiment).toBe("negativo");
  });
  it("sin mensajes entrantes es saludo neutral", () => {
    const r = analyzeConversation([]);
    expect(r.intent).toBe("saludo");
    expect(r.sentiment).toBe("neutral");
  });
});

describe("fillTemplate", () => {
  it("reemplaza variables conocidas y deja las desconocidas", () => {
    expect(fillTemplate("Hola {nombre}, soy {agente} {x}", { nombre: "Ana", agente: "Kevin" })).toBe("Hola Ana, soy Kevin {x}");
  });
});
