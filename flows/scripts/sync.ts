/**
 * Uploads the flows in flows/chatbot-v2 to the dev or homolog builder: updates
 * the draft of each existing typebot (same id and publicId) and publishes it.
 * Production is never a target.
 *
 *   BOTFLOW_API_TOKEN=... bun flows:sync --env homolog --dry-run
 *   BOTFLOW_API_TOKEN=... bun flows:sync --env homolog
 *   BOTFLOW_API_TOKEN=... bun flows:sync --env dev --only menu-inicial,ia
 *   BOTFLOW_API_TOKEN=... bun flows:sync --env homolog --discover [--write]
 *
 * See flows/README.md.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  assertAllowedBuilderUrl,
  comparableContent,
  describeDifferences,
  type EnvironmentConfig,
  type FlowContent,
  findMissingActions,
  type Group,
  isTargetEnv,
  loadManifest,
  MANIFEST_PATH,
  type Manifest,
  omitEnvSettings,
  parseKeyList,
  pickEnvSettings,
  readFlowFile,
  resolvePortableFlow,
  TARGET_ENVS,
  type TargetEnv,
} from "./lib";

const { values: args } = parseArgs({
  options: {
    env: { type: "string" },
    only: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    check: { type: "boolean", default: false },
    discover: { type: "boolean", default: false },
    write: { type: "boolean", default: false },
    "workspace-id": { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (args.help) {
  console.log(
    `Uso: BOTFLOW_API_TOKEN=... bun flows:sync --env <${TARGET_ENVS.join("|")}> [--only k1,k2] [--dry-run]\n` +
      `     bun flows:sync --env <${TARGET_ENVS.join("|")}> --check   # só confere os arquivos, sem rede e sem token\n` +
      `     BOTFLOW_API_TOKEN=... bun flows:sync --env <${TARGET_ENVS.join("|")}> --discover [--workspace-id <id>] [--write]`,
  );
  process.exit(0);
}

const envName: TargetEnv = isTargetEnv(args.env)
  ? args.env
  : fail(
      `--env deve ser ${TARGET_ENVS.join(" ou ")} (veio "${args.env ?? ""}"). Produção não recebe fluxos por aqui.`,
    );

const manifest = loadManifest();
const env = manifest.environments[envName];
assertAllowedBuilderUrl(env.builderUrl);

const token = process.env.BOTFLOW_API_TOKEN;
if (!token && !args.check)
  fail(
    `Defina BOTFLOW_API_TOKEN com um token de API do builder de ${envName} (${env.builderUrl}).`,
  );

type TypebotResponse = {
  typebot: FlowContent & {
    id: string;
    name: string;
    version: string | null;
    workspaceId: string;
  };
  currentUserMode: "guest" | "read" | "write";
};
type PublishedResponse = { publishedTypebot: FlowContent | null };

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function api<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${env.builderUrl}/api/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok)
    throw new ApiError(
      response.status,
      `${method} ${path} → ${response.status}: ${text.slice(0, 500)}`,
    );
  return (text ? JSON.parse(text) : undefined) as T;
}

if (args.discover) {
  await waitForBuilder();
  await discover(manifest);
} else await sync(manifest, env);

async function waitForBuilder() {
  const attempts = 12;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const status = await fetch(`${env.builderUrl}/api/health`)
      .then((response) => response.status)
      .catch(() => 0);
    if (status === 200) return;
    console.log(
      `builder de ${envName} respondeu ${status || "sem resposta"} (tentativa ${attempt}/${attempts})`,
    );
    if (attempt < attempts) await Bun.sleep(10_000);
  }
  fail(
    `O builder de ${envName} (${env.builderUrl}) não respondeu. Fora de 8h–20h de seg a sex o KEDA deixa o builder com 0 réplicas; rode de novo em horário comercial.`,
  );
}

async function sync(manifest: Manifest, env: EnvironmentConfig) {
  const keys = parseKeyList(args.only, manifest);
  const problems: string[] = [];

  if (!env.workspaceId)
    problems.push(`falta workspaceId de ${envName} no environments.json.`);

  const desired = new Map<string, FlowContent>();
  const sourcesCache = new Map<string, string | null>();
  for (const key of keys) {
    let file: ReturnType<typeof readFlowFile>;
    try {
      file = readFlowFile(key);
    } catch {
      problems.push(
        `${key}: falta flows/chatbot-v2/${key}.json (rode bun flows:export).`,
      );
      continue;
    }
    if (!env.typebots[key]) {
      problems.push(
        `${key}: falta typebots["${key}"] de ${envName} no environments.json.`,
      );
      continue;
    }
    for (const action of findMissingActions(file, undefined, sourcesCache))
      problems.push(
        `${key}: usa a ação ${action}, que não existe no código desta branch. O código do bloco tem que chegar em ${envName} antes do fluxo.`,
      );
    const resolved = resolvePortableFlow(file, envName, env);
    problems.push(...resolved.problems.map((problem) => `${key}: ${problem}`));
    desired.set(key, resolved.content);
  }
  if (problems.length > 0) fail(abortMessage(problems));
  if (args.check) {
    console.log(`--check: ${keys.length} fluxo(s) prontos para ${envName}.`);
    return;
  }
  await waitForBuilder();

  type Plan = {
    key: string;
    id: string;
    name: string;
    payload: FlowContent & { version: string | null };
    updateDraft: boolean;
    publish: boolean;
  };
  const plans: Plan[] = [];

  // Read everything first: nothing is written if a single flow is wrong.
  for (const key of keys) {
    const id = env.typebots[key]!;
    const file = readFlowFile(key);
    let current: TypebotResponse;
    let published: PublishedResponse;
    try {
      current = await api<TypebotResponse>("GET", `/typebots/${id}`);
      published = await api<PublishedResponse>(
        "GET",
        `/typebots/${id}/publishedTypebot`,
      );
    } catch (error) {
      problems.push(
        `${key}: não consegui ler o typebot ${id}: ${(error as Error).message}`,
      );
      continue;
    }

    if (current.typebot.workspaceId !== env.workspaceId)
      problems.push(
        `${key}: o typebot ${id} é do workspace ${current.typebot.workspaceId}, não do ${env.workspaceId}.`,
      );
    if (current.typebot.name !== file.name)
      problems.push(
        `${key}: o typebot ${id} se chama "${current.typebot.name}" em ${envName}, não "${file.name}". Confira o id no environments.json.`,
      );
    if (current.currentUserMode !== "write")
      problems.push(
        `${key}: o token não tem permissão de escrita no typebot ${id}.`,
      );

    const content = desired.get(key)!;
    const payload = {
      version: file.version,
      groups: content.groups,
      edges: content.edges,
      variables: content.variables,
      events: content.events,
      settings: {
        ...omitEnvSettings(content.settings),
        ...pickEnvSettings(current.typebot.settings),
      },
    };
    const target = comparableContent(payload);
    const updateDraft = comparableContent(current.typebot) !== target;
    const publish =
      updateDraft ||
      !published.publishedTypebot ||
      comparableContent(published.publishedTypebot) !== target;
    plans.push({ key, id, name: file.name, payload, updateDraft, publish });
  }
  if (problems.length > 0) fail(abortMessage(problems));

  console.log(`Plano para ${envName} (${env.builderUrl}):`);
  for (const plan of plans)
    console.log(
      `  ${plan.key.padEnd(36)} ${plan.updateDraft ? "atualizar e publicar" : plan.publish ? "só publicar" : "igual, nada a fazer"}`,
    );
  if (args["dry-run"]) {
    console.log("--dry-run: nada foi gravado.");
    return;
  }

  // Drafts first. If one fails, nothing gets published.
  const dropped: string[] = [];
  for (const plan of plans.filter((plan) => plan.updateDraft)) {
    try {
      const { typebot } = await api<{ typebot: FlowContent }>(
        "PATCH",
        `/typebots/${plan.id}`,
        { typebot: plan.payload, overwrite: true },
      );
      dropped.push(
        ...describeDifferences(plan.payload, typebot).map(
          (difference) => `${plan.key}: ${difference}`,
        ),
      );
      console.log(`rascunho atualizado: ${plan.key}`);
    } catch (error) {
      fail(
        `Falhou ao atualizar o rascunho de ${plan.key}: ${(error as Error).message}\nNenhum fluxo foi publicado; os rascunhos já atualizados continuam assim.`,
      );
    }
  }

  const failures: string[] = [];
  const mismatches: string[] = [];
  for (const plan of plans.filter((plan) => plan.publish)) {
    try {
      await api("POST", `/typebots/${plan.id}/publish`, {});
      const after = await api<PublishedResponse>(
        "GET",
        `/typebots/${plan.id}/publishedTypebot`,
      );
      if (
        !after.publishedTypebot ||
        comparableContent(after.publishedTypebot) !==
          comparableContent(plan.payload)
      )
        mismatches.push(plan.key);
      console.log(`publicado: ${plan.key}`);
    } catch (error) {
      failures.push(`${plan.key}: ${(error as Error).message}`);
    }
  }

  if (dropped.length > 0)
    console.warn(
      `aviso: o builder de ${envName} gravou diferente do repo. Em geral é opção de bloco que o código lá ainda não conhece:\n${dropped.map((item) => `  - ${item}`).join("\n")}`,
    );
  if (mismatches.length > 0)
    console.warn(
      `aviso: a versão publicada de ${mismatches.join(", ")} ficou diferente do repo.`,
    );
  if (failures.length > 0)
    fail(
      `Falhou ao publicar:\n${failures.map((failure) => `  - ${failure}`).join("\n")}`,
    );
  console.log(
    `Pronto: ${plans.filter((plan) => plan.publish).length} publicado(s), ${plans.filter((plan) => !plan.publish).length} sem mudança.`,
  );
}

/**
 * Finds the ids of the flows and credentials in the target builder by flow
 * name. With --write, saves them in environments.json.
 */
async function discover(manifest: Manifest) {
  const { workspaces } = await api<{
    workspaces: { id: string; name: string }[];
  }>("GET", "/workspaces");
  const candidates = args["workspace-id"]
    ? workspaces.filter((workspace) => workspace.id === args["workspace-id"])
    : workspaces;
  if (candidates.length === 0)
    fail(`O token não enxerga o workspace ${args["workspace-id"] ?? ""}.`);

  const names = new Set(Object.values(manifest.flows));
  const scored = [];
  for (const workspace of candidates) {
    const { typebots } = await api<{
      typebots: { id: string; name: string }[];
    }>("GET", `/typebots?workspaceId=${encodeURIComponent(workspace.id)}`);
    scored.push({
      workspace,
      typebots,
      score: typebots.filter((typebot) => names.has(typebot.name)).length,
    });
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score === 0)
    fail(
      `Nenhum workspace de ${envName} tem fluxos com os nomes do environments.json.`,
    );
  if (scored[1] && scored[1].score === best.score)
    fail(
      `Mais de um workspace tem ${best.score} fluxos com esses nomes. Escolha com --workspace-id:\n${scored
        .filter((item) => item.score > 0)
        .map(
          (item) =>
            `  ${item.workspace.id}  ${item.workspace.name} (${item.score})`,
        )
        .join("\n")}`,
    );

  console.log(
    `Workspace de ${envName}: ${best.workspace.name} (${best.workspace.id})`,
  );
  const typebots: Record<string, string | null> = {};
  const credentialCounts = new Map<string, Map<string, number>>();
  const notes: string[] = [];

  for (const [key, name] of Object.entries(manifest.flows)) {
    const matches = best.typebots.filter((typebot) => typebot.name === name);
    if (matches.length !== 1) {
      typebots[key] = env.typebots[key] ?? null;
      notes.push(
        matches.length === 0
          ? `${key}: não existe "${name}" em ${envName}. Crie no builder e rode --discover de novo.`
          : `${key}: ${matches.length} fluxos "${name}" em ${envName} (${matches.map((m) => m.id).join(", ")}); escolha um à mão.`,
      );
      continue;
    }
    typebots[key] = matches[0].id;
    const { typebot } = await api<TypebotResponse>(
      "GET",
      `/typebots/${matches[0].id}`,
    );
    for (const block of (typebot.groups as Group[]).flatMap(
      (group) => group.blocks,
    )) {
      const id = block.options?.credentialsId;
      if (!id) continue;
      const counts =
        credentialCounts.get(block.type) ?? new Map<string, number>();
      counts.set(id, (counts.get(id) ?? 0) + 1);
      credentialCounts.set(block.type, counts);
    }
    console.log(`  ${key.padEnd(36)} ${matches[0].id}`);
  }

  const credentials: Record<string, string | null> = { ...env.credentials };
  for (const [type, counts] of credentialCounts) {
    const [[id]] = [...counts].sort((a, b) => b[1] - a[1]);
    credentials[type] = id;
    console.log(`  credencial ${type.padEnd(25)} ${id}`);
    if (counts.size > 1)
      notes.push(
        `blocos ${type} de ${envName} usam ${counts.size} credenciais (${[
          ...counts,
        ]
          .map(([credentialId, count]) => `${credentialId}×${count}`)
          .join(", ")}); escolhi a mais usada.`,
      );
  }

  for (const note of notes) console.warn(`aviso: ${note}`);

  if (!args.write) {
    console.log("Sem --write: environments.json não foi alterado.");
    return;
  }
  manifest.environments[envName] = {
    ...env,
    workspaceId: best.workspace.id,
    credentials,
    typebots,
  };
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `environments.json atualizado para ${envName}. Confira o diff antes de commitar.`,
  );
}

function abortMessage(problems: string[]) {
  return `Nada foi gravado em ${envName}:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
