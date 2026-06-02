import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  addSkillToClient,
  clientConfigPath,
  isValidName,
  loadEnabledSkills,
  readClientConfig,
  resolveSkillFile,
} from '../../../src/skills/registry.js';

// Exercises the per-client skill registry against a temporary root so the
// real repo `clients/` and `skills/` directories are never touched. The
// registry root is passed explicitly to every call to keep tests hermetic.

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctx-registry-'));
  mkdirSync(join(root, 'clients'), { recursive: true });
  mkdirSync(join(root, 'skills'), { recursive: true });
});

afterEach(() => {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // best-effort cleanup
  }
});

function writeSkillFlat(name: string, content: string): void {
  writeFileSync(join(root, 'skills', `${name}.md`), content, 'utf-8');
}

function writeSkillNested(name: string, content: string): void {
  mkdirSync(join(root, 'skills', name), { recursive: true });
  writeFileSync(join(root, 'skills', name, 'SKILL.md'), content, 'utf-8');
}

describe('isValidName', () => {
  it('accepts alphanumeric/dash/underscore', () => {
    expect(isValidName('small-business')).toBe(true);
    expect(isValidName('skill_1')).toBe(true);
  });

  it('rejects path traversal and separators', () => {
    expect(isValidName('../etc/passwd')).toBe(false);
    expect(isValidName('a/b')).toBe(false);
    expect(isValidName('with space')).toBe(false);
    expect(isValidName('')).toBe(false);
  });
});

describe('addSkillToClient', () => {
  it('creates a new client config with the skill enabled', () => {
    const result = addSkillToClient('small-business', 'hydrocon', { root });

    expect(result.added).toBe(true);
    expect(result.config.client).toBe('hydrocon');
    expect(result.config.enabled_skills).toEqual(['small-business']);
    expect(existsSync(clientConfigPath('hydrocon', root))).toBe(true);

    const onDisk = JSON.parse(readFileSync(clientConfigPath('hydrocon', root), 'utf-8'));
    expect(onDisk.enabled_skills).toEqual(['small-business']);
    expect(typeof onDisk.updated_at).toBe('string');
  });

  it('appends to an existing config without dropping prior skills', () => {
    addSkillToClient('alpha', 'hydrocon', { root });
    const result = addSkillToClient('beta', 'hydrocon', { root });

    expect(result.added).toBe(true);
    expect(result.config.enabled_skills).toEqual(['alpha', 'beta']);
  });

  it('is idempotent when the skill is already enabled', () => {
    addSkillToClient('alpha', 'hydrocon', { root });
    const result = addSkillToClient('alpha', 'hydrocon', { root });

    expect(result.added).toBe(false);
    expect(result.config.enabled_skills).toEqual(['alpha']);
  });

  it('does not affect other clients', () => {
    addSkillToClient('alpha', 'hydrocon', { root });
    addSkillToClient('beta', 'other-client', { root });

    expect(readClientConfig('hydrocon', root)?.enabled_skills).toEqual(['alpha']);
    expect(readClientConfig('other-client', root)?.enabled_skills).toEqual(['beta']);
  });
});

describe('readClientConfig', () => {
  it('returns null for a missing client', () => {
    expect(readClientConfig('nobody', root)).toBeNull();
  });

  it('returns null for unparseable JSON', () => {
    writeFileSync(clientConfigPath('broken', root), '{ not json', 'utf-8');
    expect(readClientConfig('broken', root)).toBeNull();
  });

  it('filters non-string entries out of enabled_skills', () => {
    writeFileSync(
      clientConfigPath('messy', root),
      JSON.stringify({ enabled_skills: ['ok', 42, null, 'fine'] }),
      'utf-8',
    );
    expect(readClientConfig('messy', root)?.enabled_skills).toEqual(['ok', 'fine']);
  });
});

describe('resolveSkillFile', () => {
  it('resolves the flat skills/<name>.md layout', () => {
    writeSkillFlat('flat', '# flat');
    expect(resolveSkillFile('flat', root)).toBe(join(root, 'skills', 'flat.md'));
  });

  it('resolves the nested skills/<name>/SKILL.md layout', () => {
    writeSkillNested('nested', '# nested');
    expect(resolveSkillFile('nested', root)).toBe(join(root, 'skills', 'nested', 'SKILL.md'));
  });

  it('returns null when the skill file is absent', () => {
    expect(resolveSkillFile('ghost', root)).toBeNull();
  });
});

describe('loadEnabledSkills', () => {
  it('returns empty when the client has no config', () => {
    expect(loadEnabledSkills('nobody', root)).toEqual([]);
  });

  it('loads content for each enabled skill', () => {
    writeSkillFlat('small-business', '# Small Business\nbe concise');
    addSkillToClient('small-business', 'hydrocon', { root });

    const skills = loadEnabledSkills('hydrocon', root);
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe('small-business');
    expect(skills[0].content).toContain('be concise');
  });

  it('skips enabled skills whose file is missing', () => {
    writeSkillFlat('present', '# present');
    addSkillToClient('present', 'hydrocon', { root });
    addSkillToClient('missing', 'hydrocon', { root });

    const skills = loadEnabledSkills('hydrocon', root);
    expect(skills.map(s => s.name)).toEqual(['present']);
  });

  it('de-duplicates repeated skill names', () => {
    writeSkillFlat('dup', '# dup');
    writeFileSync(
      clientConfigPath('hydrocon', root),
      JSON.stringify({ client: 'hydrocon', enabled_skills: ['dup', 'dup'] }),
      'utf-8',
    );

    expect(loadEnabledSkills('hydrocon', root)).toHaveLength(1);
  });
});
