import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const FLOWS_ROOT = resolve(import.meta.dir, "..");
const REPO_ROOT = resolve(FLOWS_ROOT, "..");
export const MANIFEST_PATH = join(FLOWS_ROOT, "environments.json");
export const FLOWS_DIR = join(FLOWS_ROOT, "chatbot-v2");

// Only these environments can receive flows. Production is never a target.
export const TARGET_ENVS = ["dev", "homolog"] as const;
export type TargetEnv = (typeof TARGET_ENVS)[number];
const ALLOWED_BUILDER_HOST_SUFFIX = ".tecpet.dev";

export const FLOW_PLACEHOLDER_PREFIX = "$flow:";
export const CREDENTIALS_PLACEHOLDER_PREFIX = "$credentials:";
const TYPEBOT_LINK_BLOCK_TYPE = "Typebot link";

// Settings that belong to each environment: never exported, and kept as they
// are in the target when syncing.
export const ENV_SETTINGS_KEYS = [
  "security",
  "whatsApp",
  "publicShare",
  "metadata",
] as const;

export type BlockOptions = Record<string, unknown> & {
  typebotId?: string;
  credentialsId?: string;
  proxyCredentialsId?: string;
  fluxByVariable?: boolean;
};
export type Block = { id: string; type: string; options?: BlockOptions };
export type Group = { id: string; title: string; blocks: Block[] };

export type FlowContent = {
  groups: Group[];
  edges: unknown[];
  variables: unknown[];
  events: unknown[] | null;
  settings: Record<string, unknown>;
};

export type FlowFile = {
  name: string;
  version: string | null;
} & FlowContent;

export type EnvironmentConfig = {
  builderUrl: string;
  workspaceId: string | null;
  credentials: Record<string, string | null>;
  typebots: Record<string, string | null>;
};

export type Manifest = {
  flows: Record<string, string>;
  environments: Record<TargetEnv, EnvironmentConfig>;
};

export function isTargetEnv(value: unknown): value is TargetEnv {
  return TARGET_ENVS.includes(value as TargetEnv);
}

export function assertAllowedBuilderUrl(url: string) {
  const parsed = new URL(url);
  if (
    parsed.protocol !== "https:" ||
    !parsed.hostname.endsWith(ALLOWED_BUILDER_HOST_SUFFIX)
  )
    throw new Error(
      `builderUrl "${url}" não é permitido: só builders https em *${ALLOWED_BUILDER_HOST_SUFFIX} (dev e homolog).`,
    );
}

export function loadManifest(path = MANIFEST_PATH): Manifest {
  const manifest = JSON.parse(readFileSync(path, "utf8")) as Manifest;
  if (!manifest.flows || typeof manifest.flows !== "object")
    throw new Error(`${path}: falta o objeto "flows".`);
  for (const env of Object.keys(manifest.environments ?? {}))
    if (!isTargetEnv(env))
      throw new Error(
        `${path}: ambiente "${env}" não é permitido (só ${TARGET_ENVS.join(", ")}).`,
      );
  for (const env of TARGET_ENVS) {
    const config = manifest.environments?.[env];
    if (!config) throw new Error(`${path}: falta o ambiente "${env}".`);
    assertAllowedBuilderUrl(config.builderUrl);
  }
  return manifest;
}

export function flowFilePath(key: string) {
  return join(FLOWS_DIR, `${key}.json`);
}

export function readFlowFile(key: string): FlowFile {
  return JSON.parse(readFileSync(flowFilePath(key), "utf8")) as FlowFile;
}

export function parseKeyList(value: string | undefined, manifest: Manifest) {
  if (!value) return Object.keys(manifest.flows);
  const keys = value
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  const unknown = keys.filter((key) => !(key in manifest.flows));
  if (unknown.length > 0)
    throw new Error(
      `Fluxo(s) fora do environments.json: ${unknown.join(", ")}. Fluxos: ${Object.keys(manifest.flows).join(", ")}`,
    );
  return keys;
}

export function omitEnvSettings(settings: Record<string, unknown> | null) {
  const result: Record<string, unknown> = { ...(settings ?? {}) };
  for (const key of ENV_SETTINGS_KEYS) delete result[key];
  return result;
}

export function pickEnvSettings(settings: Record<string, unknown> | null) {
  const result: Record<string, unknown> = {};
  for (const key of ENV_SETTINGS_KEYS)
    if (settings?.[key] !== undefined) result[key] = settings[key];
  return result;
}

function mapBlocks(
  groups: Group[],
  map: (block: Block, group: Group) => Block,
) {
  return groups.map((group) => ({
    ...group,
    blocks: group.blocks.map((block) => map(block, group)),
  }));
}

const describeBlock = (group: Group, block: Block) =>
  `grupo "${group.title}", bloco ${block.type} (${block.id})`;

/**
 * Turns a flow taken from one environment into a portable one: links to other
 * flows become `$flow:<key>` and credentials become `$credentials:<block type>`.
 */
export function toPortableFlow(
  content: FlowContent,
  localIdToKey: Map<string, string>,
) {
  const problems: string[] = [];
  const credentialsByType = new Map<string, Set<string>>();

  const groups = mapBlocks(content.groups, (block, group) => {
    if (!block.options) return block;
    const options: BlockOptions = { ...block.options };

    if (options.proxyCredentialsId)
      problems.push(
        `${describeBlock(group, block)} usa proxyCredentialsId, que a sincronização não trata.`,
      );

    if (options.credentialsId) {
      const ids = credentialsByType.get(block.type) ?? new Set<string>();
      ids.add(options.credentialsId);
      credentialsByType.set(block.type, ids);
      options.credentialsId = `${CREDENTIALS_PLACEHOLDER_PREFIX}${block.type}`;
    }

    if (
      block.type === TYPEBOT_LINK_BLOCK_TYPE &&
      !options.fluxByVariable &&
      options.typebotId &&
      options.typebotId !== "current"
    ) {
      const key = localIdToKey.get(options.typebotId);
      if (key) options.typebotId = `${FLOW_PLACEHOLDER_PREFIX}${key}`;
      else
        problems.push(
          `${describeBlock(group, block)} liga para o typebot ${options.typebotId}, que não está no environments.json.`,
        );
    }

    return { ...block, options };
  });

  return { content: { ...content, groups }, credentialsByType, problems };
}

/** Replaces the placeholders of a portable flow with the ids of one environment. */
export function resolvePortableFlow(
  content: FlowContent,
  envName: string,
  env: EnvironmentConfig,
) {
  const problems: string[] = [];

  const groups = mapBlocks(content.groups, (block, group) => {
    if (!block.options) return block;
    const options: BlockOptions = { ...block.options };

    if (options.credentialsId?.startsWith(CREDENTIALS_PLACEHOLDER_PREFIX)) {
      const type = options.credentialsId.slice(
        CREDENTIALS_PLACEHOLDER_PREFIX.length,
      );
      const id = env.credentials[type];
      if (id) options.credentialsId = id;
      else
        problems.push(
          `${describeBlock(group, block)}: falta credentials["${type}"] de ${envName} no environments.json.`,
        );
    }

    if (options.typebotId?.startsWith(FLOW_PLACEHOLDER_PREFIX)) {
      const key = options.typebotId.slice(FLOW_PLACEHOLDER_PREFIX.length);
      const id = env.typebots[key];
      if (id) options.typebotId = id;
      else
        problems.push(
          `${describeBlock(group, block)}: falta typebots["${key}"] de ${envName} no environments.json.`,
        );
    }

    return { ...block, options };
  });

  const resolved = { ...content, groups };
  if (problems.length === 0) {
    const text = JSON.stringify(resolved);
    for (const prefix of [
      FLOW_PLACEHOLDER_PREFIX,
      CREDENTIALS_PLACEHOLDER_PREFIX,
    ])
      if (text.includes(`"${prefix}`))
        problems.push(
          `sobrou um "${prefix}..." fora de typebotId/credentialsId depois de resolver.`,
        );
  }
  return { content: resolved, problems };
}

/** Blocks that mention localhost, which would not work outside the local machine. */
export function findLocalUrls(content: FlowContent) {
  const found: string[] = [];
  for (const group of content.groups)
    for (const block of group.blocks) {
      const text = JSON.stringify(block);
      if (/localhost|127\.0\.0\.1/i.test(text))
        found.push(describeBlock(group, block));
    }
  return found;
}

function readSources(dir: string): string {
  return readdirSync(dir, { withFileTypes: true })
    .map((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return readSources(path);
      return /\.tsx?$/.test(entry.name) ? readFileSync(path, "utf8") : "";
    })
    .join("\n");
}

/**
 * Forge block actions used by the flow that are not in this checkout's block
 * code (packages/forge/blocks/<type>/src). A builder without the action drops
 * its options, so the flow must wait for the code to reach the branch.
 */
export function findMissingActions(
  content: FlowContent,
  repoRoot = REPO_ROOT,
  sourcesCache = new Map<string, string | null>(),
) {
  const missing = new Set<string>();
  for (const group of content.groups)
    for (const block of group.blocks) {
      const action = block.options?.action;
      if (typeof action !== "string") continue;
      if (!sourcesCache.has(block.type)) {
        const dir = join(repoRoot, "packages/forge/blocks", block.type, "src");
        sourcesCache.set(block.type, existsSync(dir) ? readSources(dir) : null);
      }
      const sources = sourcesCache.get(block.type);
      if (sources !== null && sources !== undefined)
        if (!sources.includes(JSON.stringify(action)))
          missing.add(`${block.type} / "${action}"`);
    }
  return [...missing];
}

/**
 * Explains how `actual` differs from `expected` (e.g. the flow sent vs. the
 * one the builder stored): block options dropped or changed, or else which
 * part of the flow changed.
 */
export function describeDifferences(
  expected: FlowContent,
  actual: FlowContent,
) {
  const differences: string[] = [];
  const actualGroups = new Map(actual.groups.map((group) => [group.id, group]));
  for (const group of expected.groups) {
    const actualGroup = actualGroups.get(group.id);
    if (!actualGroup) {
      differences.push(`grupo "${group.title}" sumiu`);
      continue;
    }
    const actualBlocks = new Map(
      actualGroup.blocks.map((block) => [block.id, block]),
    );
    for (const block of group.blocks) {
      const actualBlock = actualBlocks.get(block.id);
      if (!actualBlock) {
        differences.push(`${describeBlock(group, block)} sumiu`);
        continue;
      }
      const options = block.options ?? {};
      const actualOptions = actualBlock.options ?? {};
      for (const key of Object.keys(options)) {
        if (options[key] === undefined) continue;
        if (!(key in actualOptions))
          differences.push(
            `${describeBlock(group, block)}: opção "${key}" descartada`,
          );
        else if (
          stableStringify(options[key]) !== stableStringify(actualOptions[key])
        )
          differences.push(
            `${describeBlock(group, block)}: opção "${key}" mudou`,
          );
      }
    }
  }
  if (differences.length === 0)
    for (const part of ["groups", "edges", "variables", "events"] as const)
      if (
        stableStringify(expected[part] ?? null) !==
        stableStringify(actual[part] ?? null)
      )
        differences.push(`"${part}" mudou`);
  if (
    differences.length === 0 &&
    stableStringify(omitEnvSettings(expected.settings)) !==
      stableStringify(omitEnvSettings(actual.settings))
  )
    differences.push(`"settings" mudou`);
  return differences;
}

/** JSON with sorted keys, to compare contents regardless of key order. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(
          Object.keys(val)
            .sort()
            .map((key) => [key, val[key]]),
        )
      : val,
  );
}

/** The part of a flow the sync manages, used to compare two versions. */
export function comparableContent(content: FlowContent) {
  return stableStringify({
    groups: content.groups,
    edges: content.edges,
    variables: content.variables,
    events: content.events ?? null,
    settings: omitEnvSettings(content.settings),
  });
}
