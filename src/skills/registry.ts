// Per-client skill registry.
//
// The operator maintains a `clients/<client>.json` file per client listing the
// skills enabled for that client, plus a `skills/` directory of `.md` skill
// definitions. Agents resolve their client config at boot and inject the
// enabled skills into their startup prompt (see daemon/agent-process.ts).
// The `cortextos push-skill` command writes to the client config and commits it
// so the next agent restart picks the skill up automatically.

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { atomicWriteSync } from '../utils/atomic.js';

// --- Types ---

export interface ClientConfig {
  /** Client identifier (matches the file name `clients/<client>.json`). */
  client: string;
  /** Skill names enabled for this client. Each resolves to a `.md` in `skills/`. */
  enabled_skills: string[];
  updated_at?: string;
  updated_by?: string;
}

export interface ResolvedSkill {
  name: string;
  /** Absolute path to the resolved skill `.md` file. */
  path: string;
  content: string;
}

export interface RegistryRootOptions {
  /** Daemon-provided framework root; preferred over cwd when locating the registry. */
  frameworkRoot?: string;
}

// Client and skill names are used to build file paths, so keep them strict.
const NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

export function isValidName(name: string): boolean {
  return NAME_PATTERN.test(name);
}

/**
 * Resolve the directory that holds the `clients/` and `skills/` registry.
 *
 * Mirrors the candidate-list approach in cli/list-skills.ts: prefer an explicit
 * override, then the daemon's framework root, then the process working dir, then
 * the repo root relative to the compiled bundle. The first candidate that
 * actually contains a `clients/` or `skills/` directory wins.
 */
export function resolveRegistryRoot(opts: RegistryRootOptions = {}): string {
  const candidates = [
    process.env.CORTEXTOS_REGISTRY_ROOT,
    opts.frameworkRoot,
    process.env.CTX_FRAMEWORK_ROOT,
    process.cwd(),
    join(__dirname, '..', '..'),
  ].filter((c): c is string => Boolean(c));

  for (const dir of candidates) {
    if (existsSync(join(dir, 'clients')) || existsSync(join(dir, 'skills'))) {
      return dir;
    }
  }
  return opts.frameworkRoot || process.cwd();
}

export function clientsDir(root?: string): string {
  return join(root ?? resolveRegistryRoot(), 'clients');
}

export function clientConfigPath(client: string, root?: string): string {
  return join(clientsDir(root), `${client}.json`);
}

/**
 * Read and normalize a client config. Returns null when the file is missing or
 * unparseable so callers can treat "no config" and "bad config" the same way.
 */
export function readClientConfig(client: string, root?: string): ClientConfig | null {
  const configPath = clientConfigPath(client, root);
  if (!existsSync(configPath)) return null;
  try {
    const data = JSON.parse(readFileSync(configPath, 'utf-8'));
    const enabled = Array.isArray(data.enabled_skills)
      ? data.enabled_skills.filter((s: unknown): s is string => typeof s === 'string')
      : [];
    return {
      client: typeof data.client === 'string' ? data.client : client,
      enabled_skills: enabled,
      updated_at: typeof data.updated_at === 'string' ? data.updated_at : undefined,
      updated_by: typeof data.updated_by === 'string' ? data.updated_by : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Resolve a skill name to its `.md` file. Supports both the flat
 * `skills/<name>.md` layout used by the push layer and the existing
 * `skills/<name>/SKILL.md` layout used by built-in skills.
 */
export function resolveSkillFile(name: string, root?: string): string | null {
  const base = root ?? resolveRegistryRoot();
  const candidates = [
    join(base, 'skills', `${name}.md`),
    join(base, 'skills', name, 'SKILL.md'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Load the resolved content of every skill enabled for a client. Skills whose
 * `.md` file is missing or unreadable are skipped (the agent still boots);
 * duplicates in enabled_skills are de-duplicated, preserving order.
 */
export function loadEnabledSkills(client: string, root?: string): ResolvedSkill[] {
  const base = root ?? resolveRegistryRoot();
  const config = readClientConfig(client, base);
  if (!config) return [];

  const skills: ResolvedSkill[] = [];
  const seen = new Set<string>();
  for (const name of config.enabled_skills) {
    if (seen.has(name)) continue;
    seen.add(name);
    const skillPath = resolveSkillFile(name, base);
    if (!skillPath) continue;
    try {
      skills.push({ name, path: skillPath, content: readFileSync(skillPath, 'utf-8') });
    } catch {
      // Unreadable skill file — skip rather than fail the whole load.
    }
  }
  return skills;
}

export interface AddSkillResult {
  config: ClientConfig;
  /** Path of the client config that was written. */
  path: string;
  /** True if the skill was newly added; false if it was already enabled. */
  added: boolean;
}

/**
 * Enable a skill for a client, writing the updated config atomically. Creates
 * the client config if it does not yet exist. Idempotent: enabling an already
 * enabled skill leaves the skill list unchanged (still refreshes the timestamp).
 */
export function addSkillToClient(
  skill: string,
  client: string,
  opts: { root?: string; updatedBy?: string } = {},
): AddSkillResult {
  const base = opts.root ?? resolveRegistryRoot();
  const configPath = clientConfigPath(client, base);
  const existing = readClientConfig(client, base);

  const enabled = existing ? [...existing.enabled_skills] : [];
  let added = false;
  if (!enabled.includes(skill)) {
    enabled.push(skill);
    added = true;
  }

  const config: ClientConfig = {
    client,
    enabled_skills: enabled,
    updated_at: new Date().toISOString(),
    updated_by: opts.updatedBy || 'operator',
  };

  atomicWriteSync(configPath, JSON.stringify(config, null, 2));
  return { config, path: configPath, added };
}
