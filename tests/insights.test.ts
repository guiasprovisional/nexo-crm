import { describe, expect, it } from "vitest";
import { CRM_INTENTS, analyzeConversation, classifyMessage, fillTemplate } from "../src/lib/insights";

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

describe("classifyMessage", () => {
  it("exporta las 5 categorías CRM 3.0", () => {
    expect(CRM_INTENTS).toEqual(["ventas", "soporte", "queja", "humano", "otro"]);
  });
  it("clasifica precio como ventas", () => {
    expect(classifyMessage("¿Cuál es el precio y cuánto cuesta al mes?").intent).toBe("ventas");
  });
  it("clasifica compra como ventas", () => {
    expect(classifyMessage("Me interesa, quiero pagar hoy").intent).toBe("ventas");
  });
  it("clasifica queja y sentimiento negativo", () => {
    const r = classifyMessage("Pésimo servicio, no funciona la plataforma, quiero reembolso");
    expect(r.intent).toBe("queja");
    expect(r.sentiment).toBe("negativo");
  });
  it("clasifica soporte", () => {
    expect(classifyMessage("Tengo un error y no puedo entrar, la contraseña no funciona").intent).toBe("soporte");
  });
  it("humano es prioritario aunque el texto también pida comprar", () => {
    expect(classifyMessage("Quiero pagar, pero antes quiero hablar con una persona real").intent).toBe("humano");
    expect(classifyMessage("talk to someone about the price").intent).toBe("humano");
  });
  it("detecta variantes en inglés de solicitud de humano", () => {
    expect(classifyMessage("Can I talk to a real person?").intent).toBe("humano");
    expect(classifyMessage("I need a human agent please").intent).toBe("humano");
  });
  it.each([
    "Quiero un humano",
    "Necesito una persona",
    "necesito a una persona, por favor",
    "Operador",
    "operadora, por favor",
    "Un humano porfa",
    "agente",
    "Pásame con un operador",
    "¿Me comunicas con alguien?",
    "Quiero hablar con un agente",
    "¿Me puedes pasar con un ejecutivo?",
    "Que me atienda alguien",
    "No quiero hablar con un bot",
    "No, quiero un humano",
  ])("pide humano en español: %s", (text) => {
    expect(classifyMessage(text).intent).toBe("humano");
  });
  it.each([
    "¿Tienen el curso de operador de montacargas?",
    "¿Dan asesorías de matemáticas?",
    "Soy operador logístico y quiero información",
    "Quiero un curso de recursos humanos",
    "¿El diplomado de desarrollo humano tiene certificado?",
    "Una persona",
    "Quiero inscribir a una persona",
    "Quiero ser agente inmobiliario",
    "No necesito un operador",
    "¿Puedo pasar a alguien mi lugar?",
    "Mi sistema operativo no conecta",
  ])("no confunde con pedir un humano: %s", (text) => {
    expect(classifyMessage(text).intent).not.toBe("humano");
  });
  it("saludo o texto sin match cae en otro", () => {
    expect(classifyMessage("Hola, buenos días").intent).toBe("otro");
    expect(classifyMessage("xyz sin palabras clave").intent).toBe("otro");
  });
  it("normaliza acentos y mayúsculas", () => {
    expect(classifyMessage("ATENCIÓN HUMANA por favor").intent).toBe("humano");
    expect(classifyMessage("¿Cuánto cuesta la inscripción?").intent).toBe("ventas");
  });
});

describe("fillTemplate", () => {
  it("reemplaza variables conocidas y deja las desconocidas", () => {
    expect(fillTemplate("Hola {nombre}, soy {agente} {x}", { nombre: "Ana", agente: "Kevin" })).toBe("Hola Ana, soy Kevin {x}");
  });
});
