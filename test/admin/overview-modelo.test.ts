/**
 * Resumen tiene que enseñar el modelo que de verdad corre, incluido el
 * override del panel (D1). Antes leía solo el env y decía Claude aunque
 * Config tuviera Muse Spark.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createTestMiniflare } from "../helpers/miniflareSetup";
import { adminApp } from "../../src/admin/routes";
import { Db } from "../../src/db/client";
import { SettingsRepo, SETTING_KEYS } from "../../src/db/settings";
import type { Env } from "../../src/env";

const AUTH = { Authorization: `Basic ${Buffer.from("admin:secret123").toString("base64")}` };
const META = "llave-de-meta-0000000000000000";

let env: Env;
let settings: SettingsRepo;

beforeEach(async () => {
  const mf = await createTestMiniflare();
  const d1 = (await mf.getD1Database("DB")) as any;
  env = {
    DB: d1,
    ANTHROPIC_API_KEY: "sk-ant-sistema-000000000000000",
    META_API_KEY: META,
    BOT_NAME: "TestBot",
    BUSINESS_NAME: "Negocio de Prueba",
    BOT_LANGUAGE: "es",
    BOT_TIER: "pro",
    BUFFER_SECONDS: "8",
    DASHBOARD_PASSWORD: "secret123",
  } as unknown as Env;
  settings = new SettingsRepo(new Db(d1));
});

describe("Resumen — modelo activo", () => {
  it("enseña Muse Spark cuando Config lo tiene elegido, no el Claude del env", async () => {
    await settings.set(SETTING_KEYS.llmProvider, "meta");
    await settings.set(SETTING_KEYS.llmModel, "muse-spark-1.3");
    await settings.set(SETTING_KEYS.modelOverride, "sonnet");

    const html = await (await adminApp.request("/overview", { headers: AUTH }, env)).text();
    expect(html).toContain("Modelo activo");
    expect(html).toContain("muse-spark-1.3");
    expect(html).not.toContain("claude-sonnet-4-5-20250929");
  });

  it("un Contributor viejo en D1 se enseña ya como muse-spark-1.3", async () => {
    await settings.set(SETTING_KEYS.llmProvider, "meta");
    await settings.set(SETTING_KEYS.llmModel, "muse-spark-1.2-contributor");
    await settings.set(SETTING_KEYS.modelOverride, "sonnet");

    const overview = await (await adminApp.request("/overview", { headers: AUTH }, env)).text();
    expect(overview).toContain("muse-spark-1.3");
    expect(overview).not.toContain("muse-spark-1.2-contributor");

    const config = await (await adminApp.request("/config", { headers: AUTH }, env)).text();
    expect(config).toContain("muse-spark-1.3");
    expect(config).not.toContain("muse-spark-1.2-contributor");
    expect(config).toContain("Muse Ember 1.1");
  });
});
