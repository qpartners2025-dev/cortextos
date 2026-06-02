import { Command } from 'commander';
import { execFileSync } from 'child_process';
import { relative } from 'path';
import {
  addSkillToClient,
  resolveRegistryRoot,
  resolveSkillFile,
  isValidName,
} from '../skills/registry.js';

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
}

function isGitRepo(cwd: string): boolean {
  try {
    git(['rev-parse', '--is-inside-work-tree'], cwd);
    return true;
  } catch {
    return false;
  }
}

/**
 * Push the current branch, retrying on transient network failures with
 * exponential backoff (2s, 4s, 8s, 16s) per the project's git conventions.
 */
async function pushWithRetry(cwd: string): Promise<void> {
  const delays = [2000, 4000, 8000, 16000];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      git(['push'], cwd);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < delays.length) {
        const wait = delays[attempt];
        console.error(`  push failed, retrying in ${wait / 1000}s...`);
        await sleep(wait);
      }
    }
  }
  throw lastErr;
}

export const pushSkillCommand = new Command('push-skill')
  .description('Enable a skill for a client and commit + push the updated registry')
  .argument('<skill-name>', 'Skill to enable (resolves to skills/<skill-name>.md)')
  .argument('<client-name>', 'Client to push to (updates clients/<client-name>.json)')
  .option('--no-push', 'Commit the client config but do not push to the remote')
  .option('--no-commit', 'Update the client config only; skip git commit and push')
  .option('--allow-missing-skill', 'Push even if the skill .md file does not exist yet')
  .action(async (
    skill: string,
    client: string,
    options: { push: boolean; commit: boolean; allowMissingSkill?: boolean },
  ) => {
    if (!isValidName(skill) || !isValidName(client)) {
      process.stderr.write('Error: skill and client names must be alphanumeric/dash/underscore only\n');
      process.exit(1);
    }

    const root = resolveRegistryRoot();

    // Guard against typos: refuse to enable a skill that has no definition,
    // unless the operator explicitly opts in (e.g. authoring the .md later).
    if (!options.allowMissingSkill && !resolveSkillFile(skill, root)) {
      process.stderr.write(
        `Error: no skill file found for "${skill}" (looked for skills/${skill}.md and skills/${skill}/SKILL.md)\n` +
        `       Create the skill first, or pass --allow-missing-skill to proceed anyway.\n`,
      );
      process.exit(1);
    }

    const result = addSkillToClient(skill, client, { root });
    const relPath = relative(root, result.path);

    if (result.added) {
      console.log(`Enabled "${skill}" for client "${client}" → ${relPath}`);
    } else {
      console.log(`"${skill}" was already enabled for client "${client}" → ${relPath}`);
    }
    console.log(`  enabled_skills: ${result.config.enabled_skills.join(', ')}`);

    if (!options.commit) {
      console.log('Skipped git commit (--no-commit). The agent picks up the change on its next restart.');
      return;
    }

    if (!isGitRepo(root)) {
      process.stderr.write(`Warning: ${root} is not a git repo; wrote the config but skipped commit/push.\n`);
      return;
    }

    try {
      git(['add', '--', relPath], root);
      // Nothing staged means the config was already at this state — skip the commit.
      const staged = git(['diff', '--cached', '--name-only'], root);
      if (!staged) {
        console.log('No changes to commit (client config already up to date).');
        return;
      }
      git(['commit', '-m', `chore(skills): enable ${skill} for ${client}`, '--', relPath], root);
      console.log('Committed client config update.');
    } catch (err) {
      process.stderr.write(`Error: git commit failed: ${(err as Error).message}\n`);
      process.exit(1);
    }

    if (!options.push) {
      console.log('Skipped git push (--no-push).');
      return;
    }

    try {
      await pushWithRetry(root);
      console.log('Pushed to remote. The agent picks up the skill on its next restart.');
    } catch (err) {
      process.stderr.write(`Error: git push failed after retries: ${(err as Error).message}\n`);
      process.exit(1);
    }
  });
