/**
 * Exports the Chatbot V2 flows from the local Typebot database to
 * flows/chatbot-v2/<key>.json, without the ids that change between environments.
 *
 *   bun flows:export                       # published version of every flow
 *   bun flows:export --only menu-inicial   # just some flows (comma separated)
 *   bun flows:export --draft ia            # draft of some flows (or "all") instead of the published version
 *
 * Reads DATABASE_URL (the root .env is loaded by bun) or --database-url.
 * See flows/README.md.
 */
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { parseArgs } from "node:util";
import { typebotV6Schema } from "@typebot.io/typebot/schemas/typebot";
import { SQL } from "bun";
import {
  comparableContent,
  describeDifferences,
  FLOWS_DIR,
  type FlowContent,
  type FlowFile,
  findLocalUrls,
  flowFilePath,
  loadManifest,
  omitEnvSettings,
  parseKeyList,
  toPortableFlow,
} from "./lib";

const { values: args } = parseArgs({
  options: {
    "database-url": { type: "string" },
    workspace: { type: "string", default: "LOCAL" },
    "workspace-id": { type: "string" },
    only: { type: "string" },
    draft: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (args.help) {
  console.log(
    "Uso: bun flows:export [--only k1,k2] [--draft k1,k2|all] [--workspace LOCAL | --workspace-id <id>] [--database-url <url>]",
  );
  process.exit(0);
}

// The same parse the builder runs when it saves a flow: options this checkout's
// block code doesn't know are dropped, so the JSON matches what the builder stores.
const builderContentSchema = typebotV6Schema.pick({
  groups: true,
  edges: true,
  variables: true,
  events: true,
  settings: true,
});

const databaseUrl = args["database-url"] ?? process.env.DATABASE_URL;
if (!databaseUrl)
  fail("Defina DATABASE_URL (no .env da raiz) ou passe --database-url.");

const manifest = loadManifest();
const keys = parseKeyList(args.only, manifest);
const draftKeys = new Set(
  args.draft === "all"
    ? keys
    : args.draft
      ? parseKeyList(args.draft, manifest)
      : [],
);

type Row = {
  workspaceId: string;
  workspaceName: string;
  id: string;
  name: string;
  version: string | null;
  draft: FlowContent;
  published: (FlowContent & { version: string | null }) | null;
};

const workspaceId = args["workspace-id"] ?? "";
const workspacePattern = `%${args.workspace}%`;
const sql = new SQL(databaseUrl!);
const rawRows = await sql`
  select w.id as "workspaceId", w.name as "workspaceName", t.id, t.name, t.version,
         t.groups as "draftGroups", t.edges as "draftEdges", t.variables as "draftVariables",
         t.events as "draftEvents", t.settings as "draftSettings",
         p.id as "publishedId", p.version as "publishedVersion", p.groups as "publishedGroups",
         p.edges as "publishedEdges", p.variables as "publishedVariables",
         p.events as "publishedEvents", p.settings as "publishedSettings"
  from "Typebot" t
  join "Workspace" w on w.id = t."workspaceId"
  left join "PublicTypebot" p on p."typebotId" = t.id
  where t."isArchived" = false
    and (w.id = ${workspaceId} or (${workspaceId} = '' and w.name ilike ${workspacePattern}))
`;
await sql.close();

const json = (value: unknown) =>
  typeof value === "string" ? JSON.parse(value) : value;

const rows: Row[] = rawRows.map((row: Record<string, unknown>) => ({
  workspaceId: row.workspaceId as string,
  workspaceName: row.workspaceName as string,
  id: row.id as string,
  name: row.name as string,
  version: row.version as string | null,
  draft: {
    groups: json(row.draftGroups),
    edges: json(row.draftEdges),
    variables: json(row.draftVariables),
    events: json(row.draftEvents),
    settings: json(row.draftSettings),
  },
  published: row.publishedId
    ? {
        version: row.publishedVersion as string | null,
        groups: json(row.publishedGroups),
        edges: json(row.publishedEdges),
        variables: json(row.publishedVariables),
        events: json(row.publishedEvents),
        settings: json(row.publishedSettings),
      }
    : null,
}));

const workspaces = new Map(
  rows.map((row) => [row.workspaceId, row.workspaceName]),
);
if (workspaces.size === 0)
  fail(
    `Nenhum typebot num workspace com "${args["workspace-id"] ?? args.workspace}" no nome.`,
  );
if (workspaces.size > 1)
  fail(
    `Mais de um workspace bate com "${args.workspace}". Escolha com --workspace-id:\n${[
      ...workspaces,
    ]
      .map(([id, name]) => `  ${id}  ${name}`)
      .join("\n")}`,
  );
const [workspaceName] = [...workspaces.values()];

const errors: string[] = [];
const warnings: string[] = [];

// Every flow of the manifest is looked up, even with --only: links need the
// id -> key map of all of them.
const localIdToKey = new Map<string, string>();
const rowByKey = new Map<string, Row>();
for (const [key, name] of Object.entries(manifest.flows)) {
  const matches = rows.filter((row) => row.name === name);
  if (matches.length === 1) {
    localIdToKey.set(matches[0].id, key);
    rowByKey.set(key, matches[0]);
  } else if (keys.includes(key))
    errors.push(
      matches.length === 0
        ? `${key}: não achei o fluxo "${name}" no workspace ${workspaceName}.`
        : `${key}: ${matches.length} fluxos chamados "${name}" no workspace ${workspaceName} (${matches.map((m) => m.id).join(", ")}).`,
    );
}

const credentialsSeen = new Map<string, Map<string, string[]>>();
const files: { key: string; file: FlowFile }[] = [];

for (const key of keys) {
  const row = rowByKey.get(key);
  if (!row) continue;

  const useDraft = draftKeys.has(key);
  if (!useDraft && !row.published) {
    errors.push(
      `${key}: "${row.name}" não está publicado no local. Publique no builder local ou exporte o rascunho com --draft ${key}.`,
    );
    continue;
  }
  const content = useDraft ? row.draft : row.published!;
  if (
    !useDraft &&
    comparableContent(row.draft) !== comparableContent(row.published!)
  )
    warnings.push(
      `${key}: o rascunho tem alterações não publicadas; exportei a versão publicada.`,
    );

  const portable = toPortableFlow(content, localIdToKey);
  errors.push(...portable.problems.map((problem) => `${key}: ${problem}`));
  for (const [type, ids] of portable.credentialsByType)
    for (const id of ids) {
      const byId = credentialsSeen.get(type) ?? new Map<string, string[]>();
      byId.set(id, [...(byId.get(id) ?? []), key]);
      credentialsSeen.set(type, byId);
    }

  for (const place of findLocalUrls(portable.content))
    warnings.push(`${key}: menciona localhost em ${place}.`);

  const parsed = builderContentSchema.safeParse(portable.content);
  if (!parsed.success) {
    errors.push(
      `${key}: o builder deste checkout recusaria o fluxo: ${parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`,
    );
    continue;
  }
  const stored = parsed.data as FlowContent;
  for (const difference of describeDifferences(portable.content, stored))
    warnings.push(
      `${key}: ${difference} (o código deste checkout não conhece; ficou fora do JSON).`,
    );

  files.push({
    key,
    file: {
      name: row.name,
      version: useDraft ? row.version : (row.published!.version ?? row.version),
      groups: stored.groups,
      edges: stored.edges,
      variables: stored.variables,
      events: stored.events,
      settings: omitEnvSettings(stored.settings),
    },
  });
}

// Each block type must use a single credential, which becomes one id per
// environment in environments.json.
for (const [type, byId] of credentialsSeen)
  if (byId.size > 1)
    errors.push(
      `blocos ${type} usam ${byId.size} credenciais diferentes no local: ${[
        ...byId,
      ]
        .map(([id, flowKeys]) => `${id} (${[...new Set(flowKeys)].join(", ")})`)
        .join("; ")}. Deixe uma só por tipo de bloco.`,
    );

for (const warning of warnings) console.warn(`aviso: ${warning}`);
if (errors.length > 0)
  fail(
    `Nada foi gravado:\n${errors.map((error) => `  - ${error}`).join("\n")}`,
  );

mkdirSync(FLOWS_DIR, { recursive: true });
const written = files.map(({ key, file }) => {
  const path = flowFilePath(key);
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
  return path;
});

const format = Bun.spawnSync(
  ["bunx", "biome", "format", "--write", ...written],
  {
    stdout: "ignore",
    stderr: "pipe",
  },
);
if (format.exitCode !== 0)
  console.warn(
    `aviso: não consegui formatar com o Biome; rode "bunx biome format --write flows/chatbot-v2".\n${format.stderr.toString()}`,
  );

const extra = readdirSync(FLOWS_DIR).filter(
  (name) => name.endsWith(".json") && !(name.slice(0, -5) in manifest.flows),
);
for (const name of extra)
  console.warn(
    `aviso: ${name} não está no environments.json e não é sincronizado.`,
  );

console.log(
  `Exportei ${written.length} fluxo(s) do workspace "${workspaceName}"${draftKeys.size > 0 ? ` (rascunho: ${[...draftKeys].join(", ")})` : ""}:`,
);
for (const path of written) console.log(`  ${relative(process.cwd(), path)}`);
console.log(
  `Credenciais por tipo de bloco: ${[...credentialsSeen.keys()].join(", ") || "nenhuma"}.`,
);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
