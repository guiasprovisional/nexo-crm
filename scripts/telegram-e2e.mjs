#!/usr/bin/env node
/**
 * Prueba de extremo a extremo del canal de Telegram de Nexo.
 *
 * Uso:
 *   node scripts/telegram-e2e.mjs              # dry-run (por defecto, sin red)
 *   node scripts/telegram-e2e.mjs --dry-run    # igual que arriba
 *   node scripts/telegram-e2e.mjs --live       # llama a la Bot API (solo con token real)
 *   node scripts/telegram-e2e.mjs --live --timeout-ms=120000
 *
 * Regla de seguridad: el token del bot y el secret del webhook NUNCA se imprimen.
 * En su lugar se muestra ***. Este script no guarda secretos en ningún archivo.
 */

const MASK = "***";
const WEBHOOK_PATH = "/api/webhooks/telegram";

const REQUIRED = [
  ["TELEGRAM_BOT_TOKEN", "token entregado por @BotFather"],
  ["APP_URL", "URL pública de Nexo (sin barra final)"],
  ["TELEGRAM_WEBHOOK_SECRET", "secret usado como secret_token en setWebhook"],
  ["TELEGRAM_APPROVER_CHAT_IDS", "chat IDs con permiso de aprobación, separados por coma"],
];

/** dotenv es opcional: si no está, seguimos con process.env tal cual. */
async function loadEnv() {
  try {
    const dotenv = await import("dotenv");
    for (const path of [".env.local", ".env"]) {
      try {
        dotenv.config({ path, quiet: true });
      } catch {
        // Un archivo ausente no es error: puede venir todo del entorno.
      }
    }
  } catch {
    // Sin dotenv: el despliegue aporta las variables por entorno.
  }
}

function readConfig() {
  return {
    botToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    appUrl: (process.env.APP_URL || "").trim().replace(/\/+$/, ""),
    secret: (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim(),
    approverIds: (process.env.TELEGRAM_APPROVER_CHAT_IDS || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  };
}

function missingKeys(config) {
  const values = {
    TELEGRAM_BOT_TOKEN: config.botToken,
    APP_URL: config.appUrl,
    TELEGRAM_WEBHOOK_SECRET: config.secret,
    TELEGRAM_APPROVER_CHAT_IDS: config.approverIds.join(","),
  };
  return REQUIRED.filter(([key]) => !values[key]).map(([key]) => key);
}

/** Sustituye cualquier secreto conocido antes de escribir en consola. */
function redact(value, config) {
  let out = String(value);
  if (config.botToken) out = out.split(config.botToken).join(MASK);
  if (config.secret) out = out.split(config.secret).join(MASK);
  return out;
}

function printConfigStatus(config, missing) {
  console.log("Configuración (valores nunca mostrados):");
  for (const [key, description] of REQUIRED) {
    const present = !missing.includes(key);
    console.log(`  ${present ? "[OK]    " : "[FALTA] "} ${key} - ${description}${present ? ` = ${MASK}` : ""}`);
  }
  if (missing.length > 0) {
    console.log(`\nFaltan ${missing.length} variable(s): ${missing.join(", ")}.`);
  }
}

/** Comandos curl listos para copiar, con el token y el secret enmascarados. */
function curlCommands(config) {
  const token = config.botToken ? MASK : "<TOKEN>";
  const secret = config.secret ? MASK : "<SECRETO>";
  const url = `${config.appUrl || "<APP_URL>"}${WEBHOOK_PATH}`;
  const chat = config.approverIds[0] || "<CHAT_ID>";
  const base = `https://api.telegram.org/bot${token}`;

  return [
    {
      title: "1. Registrar el webhook",
      command: [
        `curl -sS -X POST "${base}/setWebhook" \\`,
        '  -H "Content-Type: application/json" \\',
        `  -d '{"url":"${url}","secret_token":"${secret}","allowed_updates":["message","callback_query"]}'`,
      ].join("\n"),
    },
    {
      title: "2. Comprobar el registro",
      command: `curl -sS "${base}/getWebhookInfo"`,
    },
    {
      title: "3. Enviar un mensaje de prueba con botón de aprobación",
      command: [
        `curl -sS -X POST "${base}/sendMessage" \\`,
        '  -H "Content-Type: application/json" \\',
        `  -d '{"chat_id":"${chat}","text":"Prueba de Nexo: pulsa Aprobar para verificar el callback.","reply_markup":{"inline_keyboard":[[{"text":"Aprobar prueba","callback_data":"nexo-test:demo"}]]}}'`,
      ].join("\n"),
    },
    {
      title: "4. Verificar el callback por long polling (requiere deleteWebhook previo)",
      command: [
        `curl -sS -X POST "${base}/deleteWebhook" -H "Content-Type: application/json" -d '{"drop_pending_updates":false}'`,
        `curl -sS "${base}/getUpdates?timeout=10&allowed_updates=%5B%22callback_query%22%5D"`,
      ].join("\n"),
    },
    {
      title: "5. Restaurar el webhook al terminar",
      command: [
        `curl -sS -X POST "${base}/setWebhook" \\`,
        '  -H "Content-Type: application/json" \\',
        `  -d '{"url":"${url}","secret_token":"${secret}","allowed_updates":["message","callback_query"]}'`,
      ].join("\n"),
    },
  ];
}

function printPlan(config, missing) {
  console.log("\nPlan exacto (modo dry-run: no se hace ninguna petición):");
  console.log(`  URL del webhook: ${config.appUrl || "<APP_URL>"}${WEBHOOK_PATH}`);
  console.log(`  Chat de prueba:  ${config.approverIds[0] || "<CHAT_ID>"}`);
  console.log(`  Orden: setWebhook -> sendMessage -> esperar aprobación humana -> deleteWebhook -> getUpdates -> setWebhook`);
  console.log("\nComandos curl (token y secret reemplazados por ***):");
  for (const step of curlCommands(config)) {
    console.log(`\n${step.title}:\n${step.command}`);
  }
  if (missing.length > 0) {
    console.log("\nEl dry-run termina con código 1 porque faltan variables. El plan se ha impreso igual.");
  }
}

/** Llama a un método de la Bot API sin filtrar el token en los errores. */
async function api(config, method, payload, timeoutMs = 15_000) {
  const url = `https://api.telegram.org/bot${config.botToken}/${method}`;
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${method}: sin respuesta (${redact(reason, config)})`);
  }
  const json = await response.json().catch(() => null);
  if (!response.ok || !json || json.ok !== true) {
    const code = json?.error_code ?? response.status;
    const description = json?.description ?? "sin descripción";
    throw new Error(`${method}: HTTP ${code} - ${redact(description, config)}`);
  }
  return json.result;
}

function webhookPayload(config) {
  return {
    url: `${config.appUrl}${WEBHOOK_PATH}`,
    secret_token: config.secret,
    allowed_updates: ["message", "callback_query"],
  };
}

async function waitForApprovalCallback(config, expectedData, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let offset = 0;

  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const longPollSeconds = Math.max(1, Math.min(10, Math.floor(remaining / 1000)));
    const updates = await api(
      config,
      "getUpdates",
      { offset, timeout: longPollSeconds, allowed_updates: ["callback_query"] },
      longPollSeconds * 1000 + 5_000,
    );
    for (const update of updates) {
      offset = Math.max(offset, Number(update.update_id || 0) + 1);
      const query = update.callback_query;
      if (query && query.data === expectedData) return query;
    }
  }
  return null;
}

async function live(config, timeoutMs) {
  console.log("Modo --live: se realizan llamadas reales a la Bot API de Telegram.");
  await api(config, "setWebhook", webhookPayload(config));
  console.log(`Webhook registrado en ${config.appUrl}${WEBHOOK_PATH} (secret ${MASK}).`);

  const callbackData = `nexo-test:${Date.now()}`;
  const chat = config.approverIds[0];
  const sent = await api(config, "sendMessage", {
    chat_id: chat,
    text: "Prueba de Nexo: pulsa Aprobar para verificar el callback.",
    reply_markup: {
      inline_keyboard: [[{ text: "Aprobar prueba", callback_data: callbackData }]],
    },
  });
  console.log(`Mensaje de prueba enviado al chat ${chat} (message_id=${sent?.message_id ?? "desconocido"}).`);
  console.log(`Esperando la aprobación durante ${Math.round(timeoutMs / 1000)} s. No pegues el token en el chat.`);

  let query = null;
  let webhookRemoved = false;
  try {
    // Telegram devuelve 409 en getUpdates mientras el webhook está activo.
    // Lo quitamos solo durante la comprobación y lo restauramos siempre.
    await api(config, "deleteWebhook", { drop_pending_updates: false });
    webhookRemoved = true;
    query = await waitForApprovalCallback(config, callbackData, timeoutMs);
  } finally {
    if (webhookRemoved) {
      try {
        await api(config, "setWebhook", webhookPayload(config));
        console.log("Webhook restaurado.");
      } catch (error) {
        console.error(`No se pudo restaurar el webhook: ${redact(error.message, config)}`);
      }
    }
  }

  if (!query) {
    throw new Error(
      `No se recibió el callback de aprobación en ${Math.round(timeoutMs / 1000)} s. ` +
        "Comprueba que pulsaste el botón y que el chat está en TELEGRAM_APPROVER_CHAT_IDS.",
    );
  }

  await api(config, "answerCallbackQuery", {
    callback_query_id: query.id,
    text: "Callback de prueba verificado",
  });
  console.log(`Callback verificado (update_id=${query.id}, desde ${chat}). Prueba completada.`);
}

async function main() {
  await loadEnv();
  const config = readConfig();
  const missing = missingKeys(config);

  if (process.argv.includes("--live")) {
    printConfigStatus(config, missing);
    if (missing.length > 0) {
      console.error("\nNo se puede ejecutar --live sin la configuración completa. Revisa .env.local o las variables del entorno.");
      process.exitCode = 1;
      return;
    }
    const flag = process.argv.find((arg) => arg.startsWith("--timeout-ms="));
    const parsed = flag ? Number(flag.split("=")[1]) : 180_000;
    const timeoutMs = Number.isFinite(parsed) && parsed > 0 ? Math.max(1_000, parsed) : 180_000;
    try {
      await live(config, timeoutMs);
    } catch (error) {
      console.error(`Error en la prueba: ${redact(error instanceof Error ? error.message : String(error), config)}`);
      process.exitCode = 1;
    }
    return;
  }

  printConfigStatus(config, missing);
  printPlan(config, missing);
  if (missing.length > 0) process.exitCode = 1;
}

await main();
