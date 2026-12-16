import { describe, expect, it } from "bun:test";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertAllowedBuilderUrl,
  comparableContent,
  type EnvironmentConfig,
  FLOWS_DIR,
  type FlowContent,
  findMissingActions,
  loadManifest,
  readFlowFile,
  resolvePortableFlow,
  toPortableFlow,
} from "./lib";

const flow = (
  blocks: FlowContent["groups"][number]["blocks"],
): FlowContent => ({
  groups: [{ id: "g1", title: "Grupo", blocks }],
  edges: [],
  variables: [],
  events: null,
  settings: {},
});

const env: EnvironmentConfig = {
  builderUrl: "https://botflow-builder-homolog.tecpet.dev",
  workspaceId: "ws-hml",
  credentials: { tecpet: "cred-hml" },
  typebots: { "menu-inicial": "menu-hml", atendente: "atendente-hml" },
};

describe("toPortableFlow", () => {
  it("swaps links and credentials for placeholders", () => {
    const { content, credentialsByType, problems } = toPortableFlow(
      flow([
        {
          id: "b1",
          type: "tecpet",
          options: { action: "Buscar", credentialsId: "cred-local" },
        },
        {
          id: "b2",
          type: "Typebot link",
          options: { typebotId: "atendente-local", groupId: "g9" },
        },
        {
          id: "b3",
          type: "Typebot link",
          options: { typebotId: "current", groupId: "g1" },
        },
        {
          id: "b4",
          type: "Typebot link",
          options: { fluxByVariable: true, variableId: "v1" },
        },
      ]),
      new Map([["atendente-local", "atendente"]]),
    );
    expect(problems).toEqual([]);
    expect(content.groups[0].blocks.map((block) => block.options)).toEqual([
      { action: "Buscar", credentialsId: "$credentials:tecpet" },
      { typebotId: "$flow:atendente", groupId: "g9" },
      { typebotId: "current", groupId: "g1" },
      { fluxByVariable: true, variableId: "v1" },
    ]);
    expect([...credentialsByType.get("tecpet")!]).toEqual(["cred-local"]);
  });

  it("reports links to flows outside the manifest", () => {
    const { problems } = toPortableFlow(
      flow([
        { id: "b1", type: "Typebot link", options: { typebotId: "unknown" } },
      ]),
      new Map(),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("unknown");
  });
});

describe("resolvePortableFlow", () => {
  it("puts the ids of the environment back", () => {
    const { content, problems } = resolvePortableFlow(
      flow([
        {
          id: "b1",
          type: "tecpet",
          options: { credentialsId: "$credentials:tecpet" },
        },
        {
          id: "b2",
          type: "Typebot link",
          options: { typebotId: "$flow:menu-inicial" },
        },
      ]),
      "homolog",
      env,
    );
    expect(problems).toEqual([]);
    expect(content.groups[0].blocks.map((block) => block.options)).toEqual([
      { credentialsId: "cred-hml" },
      { typebotId: "menu-hml" },
    ]);
  });

  it("reports ids missing in the environment", () => {
    const { problems } = resolvePortableFlow(
      flow([
        {
          id: "b1",
          type: "tecpet-ai",
          options: { credentialsId: "$credentials:tecpet-ai" },
        },
        { id: "b2", type: "Typebot link", options: { typebotId: "$flow:ia" } },
      ]),
      "homolog",
      env,
    );
    expect(problems).toHaveLength(2);
  });
});

describe("guards", () => {
  it("only accepts https builders in tecpet.dev", () => {
    expect(() =>
      assertAllowedBuilderUrl("https://botflow-builder-homolog.tecpet.dev"),
    ).not.toThrow();
    expect(() =>
      assertAllowedBuilderUrl("https://botflow-builder.tec.pet"),
    ).toThrow();
    expect(() =>
      assertAllowedBuilderUrl("https://botflow-builder-aws.tec.pet"),
    ).toThrow();
    expect(() =>
      assertAllowedBuilderUrl("http://botflow-builder.tecpet.dev"),
    ).toThrow();
    expect(() =>
      assertAllowedBuilderUrl("https://tecpet.dev.evil.com"),
    ).toThrow();
  });

  it("refuses a manifest with a production environment", () => {
    const dir = mkdtempSync(join(tmpdir(), "flows-"));
    const path = join(dir, "environments.json");
    const base = {
      builderUrl: env.builderUrl,
      workspaceId: null,
      credentials: {},
      typebots: {},
    };
    writeFileSync(
      path,
      JSON.stringify({
        flows: {},
        environments: { dev: base, homolog: base, prod: base },
      }),
    );
    expect(() => loadManifest(path)).toThrow(/prod/);
  });
});

describe("comparableContent", () => {
  it("ignores key order and environment settings", () => {
    const a = {
      ...flow([]),
      settings: {
        general: { a: 1, b: 2 },
        security: { allowedOrigins: ["x"] },
      },
    };
    const b = {
      ...flow([]),
      settings: { general: { b: 2, a: 1 }, metadata: { title: "y" } },
    };
    expect(comparableContent(a)).toBe(comparableContent(b));
  });
});

describe("findMissingActions", () => {
  it("finds actions that are not in the block code", () => {
    const missing = findMissingActions(
      flow([
        {
          id: "b1",
          type: "tecpet",
          options: { action: "Ação que não existe" },
        },
        { id: "b2", type: "bloco-sem-pasta", options: { action: "Qualquer" } },
      ]),
    );
    expect(missing).toEqual(['tecpet / "Ação que não existe"']);
  });
});

describe("exported flows", () => {
  const manifest = loadManifest();
  const files = readdirSync(FLOWS_DIR).filter((name) => name.endsWith(".json"));

  it("has one file per flow of the manifest", () => {
    expect(files.map((name) => name.slice(0, -5)).sort()).toEqual(
      Object.keys(manifest.flows).sort(),
    );
  });

  it("resolve with every placeholder replaced", () => {
    const fakeEnv: EnvironmentConfig = {
      ...env,
      credentials: { tecpet: "c1", "tecpet-ai": "c2", "tecpet-gateway": "c3" },
      typebots: Object.fromEntries(
        Object.keys(manifest.flows).map((key) => [key, `id-${key}`]),
      ),
    };
    for (const key of Object.keys(manifest.flows)) {
      const file = readFlowFile(key);
      expect(file.name).toBe(manifest.flows[key]);
      const { problems } = resolvePortableFlow(file, "homolog", fakeEnv);
      expect(problems).toEqual([]);
    }
  });
});
