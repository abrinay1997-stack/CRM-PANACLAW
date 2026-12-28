/**
 * Stream vacío / modelo retirado: el bot tiene que intentar el respaldo
 * ANTES de contestarle al cliente «algo falló de nuestro lado».
 *
 * El SDK no lanza al fallar el proveedor: `textStream` termina vacío y
 * `result.steps` rechaza con «No output generated. Check the stream for errors.»
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("agents", () => ({
  Agent: class {
    ctx: any;
    env: any;
    state: any;
    constructor(ctx: any, env: any) {
      this.ctx = ctx;
      this.env = env;
    }
    setState(s: any) {
      this.state = s;
    }
    sql(..._args: any[]) {
      return undefined;
    }
  },
}));

const streamTextMock = vi.fn();
vi.mock("ai", () => ({
  streamText: (...args: any[]) => streamTextMock(...args),
  tool: (def: any) => def,
}));
vi.mock("@ai-sdk/anthropic", () => ({
  createAnthropic: () => (modelId: string) => ({ modelId }),
}));
vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: () => (modelId: string) => ({ modelId }),
}));
vi.mock("@ai-sdk/xai", () => ({
  createXai: () => (modelId: string) => ({ modelId }),
}));

vi.mock("../src/tools/escalate", () => ({
  openTicketAndNotify: async () => ({ ticketId: "t-1", notified: true }),
}));

import { SupportAgent } from "../src/agent";
import { ConversationsRepo } from "../src/db/conversations";
import { MessagesRepo } from "../src/db/messages";
import { SettingsRepo } from "../src/db/settings";
import * as senderMod from "../src/replies/sender";
import * as ultimoFallo from "../src/llm/ultimoFallo";

const FALLO = "Disculpe, algo falló de nuestro lado";
const META = "llave-de-meta-0000000000000000";

function streamOk(text: string) {
  async function* gen() {
    yield text;
  }
  return {
    textStream: gen(),
    steps: Promise.resolve([{ toolCalls: [] }]),
    totalUsage: Promise.resolve({ inputTokens: 4, outputTokens: 6 }),
  };
}

/** Como el SDK real cuando el proveedor no devolvió ningún paso. */
function streamVacio(errorReal: Error) {
  async function* gen() {
    /* vacío */
  }
  const vacio = Promise.reject(new Error("No output generated. Check the stream for errors."));
  return {
    textStream: gen(),
    steps: vacio,
    totalUsage: Promise.reject(errorReal),
    errorReal,
  };
}

async function correr(opts: {
  ajustes: Record<string, string>;
  env?: Record<string, unknown>;
  alLlamar: (args: any) => any;
}) {
  vi.spyOn(SettingsRepo.prototype, "all").mockResolvedValue(opts.ajustes);
  const env: any = {
    DB: {},
    AI: { run: vi.fn() },
    ANTHROPIC_API_KEY: "sk-ant-test-000000000000",
    META_API_KEY: META,
    BOT_TIER: "pro",
    BOT_LANGUAGE: "es",
    BUFFER_SECONDS: "8",
    BOT_NAME: "PanaClaw",
    BUSINESS_NAME: "PanaClaw",
    ...opts.env,
  };
  const agent: any = new (SupportAgent as any)({ storage: { setAlarm: vi.fn() } }, env);
  agent.setState({
    conversationId: "conv-1",
    channel: "whatsapp",
    channelUserId: "50760000000",
    pendingMessages: [{ text: "Hola", receivedAt: Date.now() }],
    lastAlarmAt: 0,
    lastUserLang: "es",
    toolCallsInLast2Turns: 0,
    lastSearchKbScore: 1,
    imageRetryCount: 0,
  });

  streamTextMock.mockReset();
  streamTextMock.mockImplementation((args: any) => {
    const r = opts.alLlamar(args);
    if (r?.errorReal) args.onError?.({ error: r.errorReal });
    return r;
  });

  vi.spyOn(MessagesRepo.prototype, "append").mockResolvedValue("m1" as any);
  vi.spyOn(MessagesRepo.prototype, "lastN").mockResolvedValue([{ role: "user", content: "Hola" }] as any);
  vi.spyOn(ConversationsRepo.prototype, "touchLastMessage").mockResolvedValue(undefined as any);
  vi.spyOn(ConversationsRepo.prototype, "isPaused").mockResolvedValue(false);
  const sendReply = vi.fn(async () => {});
  vi.spyOn(senderMod, "pickAdapter").mockReturnValue({ sendReply } as any);
  const anotar = vi.spyOn(ultimoFallo, "anotarFalloLlm").mockResolvedValue(undefined);

  await agent.processBuffer();
  const enviado = (sendReply.mock.calls[0] as any)?.[0]?.chunks?.join("\n") ?? "";
  return {
    enviado,
    modelos: streamTextMock.mock.calls.map((c) => c[0]?.model?.modelId as string),
    anotar,
  };
}

describe("respaldo ante stream vacío o Contributor retirado", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("un Contributor guardado en D1 se llama ya como muse-spark-1.3", async () => {
    const { modelos, enviado } = await correr({
      ajustes: {
        llm_provider: "meta",
        llm_model: "muse-spark-1.2-contributor",
        model_override: "sonnet",
      },
      alLlamar: () => streamOk("Hola, ¿en qué le ayudo?"),
    });
    expect(modelos[0]).toBe("muse-spark-1.3");
    expect(modelos.some((m) => /contributor/i.test(m))).toBe(false);
    expect(enviado).toContain("Hola");
    expect(enviado).not.toContain(FALLO);
  });

  it("si Meta deja el stream vacío, contesta el respaldo y no FALLO_DEL_MODELO", async () => {
    const causa = new Error("404 model muse-spark-1.3 is not available");
    const { enviado, modelos, anotar } = await correr({
      ajustes: {
        llm_provider: "meta",
        llm_model: "muse-spark-1.3",
        model_override: "sonnet",
      },
      alLlamar: (args) => {
        const id = String(args.model?.modelId ?? "");
        if (id.startsWith("muse-")) return streamVacio(causa);
        return streamOk("Le atiende el respaldo.");
      },
    });
    expect(modelos.some((m) => m.startsWith("muse-"))).toBe(true);
    expect(modelos.some((m) => m.startsWith("claude-"))).toBe(true);
    expect(enviado).toContain("Le atiende el respaldo.");
    expect(enviado).not.toContain(FALLO);
    expect(anotar).toHaveBeenCalled();
    const fallo = anotar.mock.calls[0][1];
    expect(fallo.recuperado).toBe(true);
    expect(fallo.mensaje).toContain("404 model muse-spark-1.3");
    expect(fallo.mensaje).not.toBe("No output generated. Check the stream for errors.");
  });
});
