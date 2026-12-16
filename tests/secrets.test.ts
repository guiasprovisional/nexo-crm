import { afterEach, describe, expect, it, vi } from "vitest";
import {
  maskSecretValue,
  redactSecrets,
  requireConfigured,
  safeEnvSummary,
} from "@/lib/secrets";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("redactSecrets", () => {
  it("sustituye todos los secretos no vacíos y ignora los valores vacíos", () => {
    const log = "token=abc123; otra=xyz; vacio=;";
    expect(redactSecrets(log, ["abc123", "", "   ", "xyz"])).toBe(
      "token=[REDACTED]; otra=[REDACTED]; vacio=;",
    );
  });

  it("no altera el texto cuando no hay secretos que redactar", () => {
    expect(redactSecrets("sin secretos", [])).toBe("sin secretos");
    expect(redactSecrets("sin secretos", [""])).toBe("sin secretos");
  });

  it("redacta variantes codificadas en URL, con hexadecimal en minúsculas y con '+'", () => {
    const secret = "abc+/x=y z";
    const encoded = encodeURIComponent(secret);
    expect(encoded).toBe("abc%2B%2Fx%3Dy%20z");

    expect(redactSecrets(`url=${encoded}`, [secret])).toBe("url=[REDACTED]");
    expect(redactSecrets(`url=${encoded.toLowerCase()}`, [secret])).toBe("url=[REDACTED]");
    expect(redactSecrets("url=abc%2b%2fx%3dy%20z", [secret])).toBe("url=[REDACTED]");
    expect(redactSecrets("url=abc%2B%2Fx%3Dy+z", [secret])).toBe("url=[REDACTED]");
  });

  it("redacta secretos con caracteres especiales de expresión regular", () => {
    expect(redactSecrets("clave=a.b(c)[d]", ["a.b(c)[d]"])).toBe("clave=[REDACTED]");
  });

  it("redacta primero el secreto más largo durante una rotación real", () => {
    // El valor nuevo contiene al viejo: sin ordenar por longitud quedaría un fragmento.
    const anterior = "token";
    const nuevo = "token-nuevo-4821";
    expect(redactSecrets(`cabecera=${nuevo}`, [anterior, nuevo])).toBe("cabecera=[REDACTED]");
  });

  it("una rotación de placebo no oculta el secreto real en los logs", () => {
    const real = "sk-test-ABCDEF1234";
    const placebo = "cambia-esto";
    expect(() => requireConfigured("OPENROUTER_API_KEY", placebo)).toThrow(/OPENROUTER_API_KEY/);
    expect(redactSecrets(`usando ${real}`, [placebo])).toContain(real);
    expect(redactSecrets(`usando ${real}`, [real])).not.toContain(real);
  });
});

describe("safeEnvSummary", () => {
  it("devuelve solo estados, nunca valores", () => {
    vi.stubEnv("JWT_SECRET", "valor-de-prueba-largo-y-aleatorio");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.stubEnv("S3_SECRET_KEY", "PEGA_AQUÍ");

    const summary = safeEnvSummary();
    expect(summary.JWT_SECRET).toBe("set");
    expect(summary.OPENROUTER_API_KEY).toBe("missing");
    expect(summary.S3_SECRET_KEY).toBe("placeholder");
    expect(Object.values(summary).every((status) => ["set", "missing", "placeholder"].includes(status))).toBe(true);
    expect(JSON.stringify(summary)).not.toContain("valor-de-prueba-largo-y-aleatorio");
  });

  it("incluye las variables de env.ts y detecta los placeholders típicos", () => {
    expect(safeEnvSummary()).toHaveProperty("CRON_SECRET");
    expect(safeEnvSummary()).toHaveProperty("SEED_OWNER_PASSWORD");
    expect(safeEnvSummary()).toHaveProperty("OUTBOUND_WEBHOOK_SECRET");

    for (const placeholder of ["PEGA_AQUÍ", "PEGA_AQUI", "cambia-esto", "dev-only-change-me", "nexo123"]) {
      vi.stubEnv("INGEST_TOKEN", placeholder);
      expect(safeEnvSummary().INGEST_TOKEN).toBe("placeholder");
    }
  });
});

describe("requireConfigured", () => {
  it("acepta un valor real y rechaza vacíos y placeholders con mensaje claro", () => {
    expect(() => requireConfigured("CRON_SECRET", "   ")).toThrow(/CRON_SECRET.*valor vacío/);
    expect(() => requireConfigured("CRON_SECRET", "PEGA_AQUÍ")).toThrow(/CRON_SECRET.*ejemplo/);
    expect(() => requireConfigured("CRON_SECRET", "cron-real-aleatorio-2026")).not.toThrow();
  });

  it("productionOnly solo exige el valor en producción", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(() => requireConfigured("TELEGRAM_BOT_TOKEN", "", true)).not.toThrow();

    vi.stubEnv("NODE_ENV", "production");
    expect(() => requireConfigured("TELEGRAM_BOT_TOKEN", "", true)).toThrow(/TELEGRAM_BOT_TOKEN/);
  });

  it("en producción rechaza los valores por defecto de desarrollo", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => requireConfigured("INGEST_TOKEN", "dev-ingest-token")).toThrow(/producción/);
    expect(() => requireConfigured("APP_URL", "http://localhost:3000")).toThrow(/producción/);
    expect(() => requireConfigured("INGEST_TOKEN", "ingesta-real-aleatoria-4821")).not.toThrow();
  });
});

describe("secretos de producción (env.ts)", () => {
  const NAMES = ["JWT_SECRET", "INGEST_TOKEN", "CRON_SECRET", "SEED_OWNER_PASSWORD"] as const;

  /** env.ts parsea al importarse: cada caso lo recarga con su propio entorno. */
  async function loadEnv(value: (name: string) => string | undefined, nodeEnv = "production") {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", nodeEnv);
    for (const name of NAMES) vi.stubEnv(name, value(name));
    return import("@/lib/env");
  }

  it("una variable sin definir usa el default público y se rechaza", async () => {
    const mod = await loadEnv(() => undefined);
    expect(mod.insecureProductionSecrets()).toEqual([...NAMES]);
    expect(() => mod.assertProductionSecrets()).toThrow(/CONFIGURACIÓN_INSEGURA.*JWT_SECRET/);
  });

  it("rechaza vacíos y valores que empiezan por REEMPLAZAR", async () => {
    for (const bad of ["", "   ", "REEMPLAZAR_CON_CADENA_LARGA_Y_ALEATORIA"]) {
      const mod = await loadEnv(() => bad);
      expect(mod.insecureProductionSecrets()).toEqual([...NAMES]);
    }
  });

  it("acepta valores reales y no incluye el valor en ningún mensaje", async () => {
    const mod = await loadEnv((name) => `valor-real-${name}-4821`);
    expect(mod.insecureProductionSecrets()).toEqual([]);
    expect(() => mod.assertProductionSecrets()).not.toThrow();
  });

  it("señala solo la variable que falla", async () => {
    const mod = await loadEnv((name) => (name === "CRON_SECRET" ? undefined : "valor-real-4821"));
    expect(mod.insecureProductionSecrets()).toEqual(["CRON_SECRET"]);
  });

  it("en desarrollo no exige nada", async () => {
    const mod = await loadEnv(() => undefined, "development");
    expect(mod.insecureProductionSecrets()).toEqual([]);
  });

  it("OPENROUTER_MODEL de pago o ausente se convierte en el gratuito por defecto", async () => {
    for (const configured of ["openai/gpt-4o-mini", "", undefined]) {
      vi.stubEnv("OPENROUTER_MODEL", configured);
      const mod = await loadEnv(() => undefined, "development");
      expect(mod.env.OPENROUTER_MODEL).toBe("google/gemma-4-31b-it:free");
    }
    vi.stubEnv("OPENROUTER_MODEL", "z-ai/glm-5.3:free");
    expect((await loadEnv(() => undefined, "development")).env.OPENROUTER_MODEL).toBe("z-ai/glm-5.3:free");
  });
});

describe("maskSecretValue", () => {
  it("deja ver solamente los cuatro caracteres finales", () => {
    expect(maskSecretValue("sk_live_ABCDEF1234")).toBe("********1234");
    expect(maskSecretValue("abcde")).toBe("*bcde");
  });

  it("nunca muestra secretos cortos ni valores vacíos", () => {
    expect(maskSecretValue("")).toBe("");
    expect(maskSecretValue("a")).toBe("*");
    expect(maskSecretValue("abcd")).toBe("****");
  });
});
