import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import {
  createExperiment,
  runExperiment,
  evaluateExperiment,
  listExperiments,
  gatherContext,
  manageCycle,
  rollupCycle,
  backfillExperiments,
} from '../src/bus/experiment.js';

describe('Sprint 3: Experiment Framework', () => {
  const testDir = join(tmpdir(), `cortextos-sprint3-${Date.now()}`);

  beforeEach(() => {
    mkdirSync(join(testDir, 'experiments', 'history'), { recursive: true });
  });

  afterEach(() => {
    try {
      rmSync(testDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  describe('createExperiment', () => {
    it('generates valid ID and JSON', () => {
      const id = createExperiment(testDir, 'testbot', 'engagement_rate', 'Shorter posts get more likes');
      expect(id).toMatch(/^exp_\d+_[a-z0-9]{5}$/);

      const filePath = join(testDir, 'experiments', 'history', `${id}.json`);
      expect(existsSync(filePath)).toBe(true);

      const exp = JSON.parse(readFileSync(filePath, 'utf-8').trim());
      expect(exp.id).toBe(id);
      expect(exp.agent).toBe('testbot');
      expect(exp.metric).toBe('engagement_rate');
      expect(exp.hypothesis).toBe('Shorter posts get more likes');
      expect(exp.status).toBe('proposed');
      expect(exp.baseline_value).toBe(0);
      expect(exp.result_value).toBeNull();
      expect(exp.decision).toBeNull();
      expect(exp.direction).toBe('higher');
      expect(exp.window).toBe('24h');
      expect(exp.started_at).toBeNull();
      expect(exp.completed_at).toBeNull();
      expect(exp.changes_description).toBeNull();
    });

    it('accepts optional surface, direction, window', () => {
      const id = createExperiment(testDir, 'testbot', 'bounce_rate', 'Less text = lower bounce', {
        surface: 'experiments/surfaces/bounce/current.md',
        direction: 'lower',
        window: '48h',
      });

      const filePath = join(testDir, 'experiments', 'history', `${id}.json`);
      const exp = JSON.parse(readFileSync(filePath, 'utf-8').trim());
      expect(exp.surface).toBe('experiments/surfaces/bounce/current.md');
      expect(exp.direction).toBe('lower');
      expect(exp.window).toBe('48h');
    });
  });

  describe('runExperiment', () => {
    it('transitions proposed -> running', () => {
      const id = createExperiment(testDir, 'testbot', 'ctr', 'Bold CTA improves CTR');
      const result = runExperiment(testDir, id, 'Changed button color to red');

      expect(result.status).toBe('running');
      expect(result.started_at).toBeTruthy();
      expect(result.changes_description).toBe('Changed button color to red');

      // active.json should exist
      const activePath = join(testDir, 'experiments', 'active.json');
      expect(existsSync(activePath)).toBe(true);
      const active = JSON.parse(readFileSync(activePath, 'utf-8').trim());
      expect(active.id).toBe(id);
      expect(active.status).toBe('running');
    });

    it('throws if experiment is not proposed', () => {
      const id = createExperiment(testDir, 'testbot', 'ctr', 'test');
      runExperiment(testDir, id);
      expect(() => runExperiment(testDir, id)).toThrow("expected 'proposed'");
    });
  });

  describe('evaluateExperiment', () => {
    it('keeps when higher is better and measured > baseline', () => {
      const id = createExperiment(testDir, 'testbot', 'engagement', 'More emojis', {
        direction: 'higher',
      });
      runExperiment(testDir, id);
      const result = evaluateExperiment(testDir, id, 42, { learning: 'Emojis work' });

      expect(result.status).toBe('completed');
      expect(result.decision).toBe('keep');
      expect(result.result_value).toBe(42);
      expect(result.baseline_value).toBe(42); // updated to measured
      expect(result.completed_at).toBeTruthy();
      expect(result.learning).toBe('Emojis work');

      // active.json should be removed
      const activePath = join(testDir, 'experiments', 'active.json');
      expect(existsSync(activePath)).toBe(false);

      // results.tsv should exist with data
      const tsvPath = join(testDir, 'experiments', 'results.tsv');
      expect(existsSync(tsvPath)).toBe(true);
      const tsvContent = readFileSync(tsvPath, 'utf-8');
      expect(tsvContent).toContain('experiment_id\tagent');
      expect(tsvContent).toContain(id);

      // learnings.md should exist with entry
      const learningsPath = join(testDir, 'experiments', 'learnings.md');
      expect(existsSync(learningsPath)).toBe(true);
      const learnings = readFileSync(learningsPath, 'utf-8');
      expect(learnings).toContain(id);
      expect(learnings).toContain('Emojis work');
    });

    it('discards when measured < baseline (direction=higher)', () => {
      const id = createExperiment(testDir, 'testbot', 'engagement', 'Remove images');
      // Manually set a higher baseline by creating, running, evaluating once
      // then creating a new experiment
      runExperiment(testDir, id);

      // Measured 0 vs baseline 0 should discard (not strictly greater)
      const result = evaluateExperiment(testDir, id, 0);
      expect(result.decision).toBe('discard');
      expect(result.baseline_value).toBe(0); // NOT updated
    });

    it('keeps when lower is better and measured < baseline', () => {
      const id = createExperiment(testDir, 'testbot', 'bounce_rate', 'Simplify nav', {
        direction: 'lower',
      });
      runExperiment(testDir, id);
      // baseline is 0, measured -5 is lower -> keep
      const result = evaluateExperiment(testDir, id, -5);
      expect(result.decision).toBe('keep');
    });

    it('throws if experiment is not running', () => {
      const id = createExperiment(testDir, 'testbot', 'ctr', 'test');
      expect(() => evaluateExperiment(testDir, id, 10)).toThrow("expected 'running'");
    });
  });

  describe('listExperiments', () => {
    it('returns all experiments sorted by created_at desc', () => {
      createExperiment(testDir, 'bot1', 'metric_a', 'hyp1');
      createExperiment(testDir, 'bot2', 'metric_b', 'hyp2');
      const list = listExperiments(testDir);
      expect(list).toHaveLength(2);
      // Most recent first
      expect(new Date(list[0].created_at).getTime()).toBeGreaterThanOrEqual(
        new Date(list[1].created_at).getTime(),
      );
    });

    it('filters by status', () => {
      const id1 = createExperiment(testDir, 'bot1', 'ctr', 'h1');
      createExperiment(testDir, 'bot1', 'ctr', 'h2');
      runExperiment(testDir, id1);

      const running = listExperiments(testDir, { status: 'running' });
      expect(running).toHaveLength(1);
      expect(running[0].id).toBe(id1);

      const proposed = listExperiments(testDir, { status: 'proposed' });
      expect(proposed).toHaveLength(1);
    });

    it('filters by metric', () => {
      createExperiment(testDir, 'bot1', 'ctr', 'h1');
      createExperiment(testDir, 'bot1', 'engagement', 'h2');

      const ctrOnly = listExperiments(testDir, { metric: 'ctr' });
      expect(ctrOnly).toHaveLength(1);
      expect(ctrOnly[0].metric).toBe('ctr');
    });

    it('filters by agent', () => {
      createExperiment(testDir, 'alpha', 'ctr', 'h1');
      createExperiment(testDir, 'beta', 'ctr', 'h2');

      const alphaOnly = listExperiments(testDir, { agent: 'alpha' });
      expect(alphaOnly).toHaveLength(1);
      expect(alphaOnly[0].agent).toBe('alpha');
    });

    it('returns empty array when no experiments exist', () => {
      const emptyDir = join(testDir, 'empty-agent');
      mkdirSync(emptyDir, { recursive: true });
      const list = listExperiments(emptyDir);
      expect(list).toEqual([]);
    });
  });

  describe('gatherContext', () => {
    it('calculates keep rate from completed experiments', () => {
      // Create 3 experiments: 2 keep, 1 discard
      const id1 = createExperiment(testDir, 'testbot', 'engagement', 'h1');
      runExperiment(testDir, id1);
      evaluateExperiment(testDir, id1, 10); // keep (10 > 0)

      const id2 = createExperiment(testDir, 'testbot', 'engagement', 'h2');
      runExperiment(testDir, id2);
      evaluateExperiment(testDir, id2, 5); // keep (5 > 0)

      const id3 = createExperiment(testDir, 'testbot', 'engagement', 'h3');
      runExperiment(testDir, id3);
      evaluateExperiment(testDir, id3, 0); // discard (0 not > 0)

      const ctx = gatherContext(testDir, 'testbot');
      expect(ctx.agent).toBe('testbot');
      expect(ctx.total_experiments).toBe(3);
      expect(ctx.keeps).toBe(2);
      expect(ctx.discards).toBe(1);
      expect(ctx.keep_rate).toBeCloseTo(2 / 3);
      expect(ctx.learnings).toContain('Experiment Learnings');
      expect(ctx.results_tsv).toContain('experiment_id');
    });

    it('reads IDENTITY.md and GOALS.md if present', () => {
      const { writeFileSync } = require('fs');
      writeFileSync(join(testDir, 'IDENTITY.md'), '# Test Agent\nI am a test agent.\n');
      writeFileSync(join(testDir, 'GOALS.md'), '# Goals\n- Be awesome\n');

      const ctx = gatherContext(testDir, 'testbot');
      expect(ctx.identity).toContain('Test Agent');
      expect(ctx.goals).toContain('Be awesome');
    });

    it('returns empty strings when no experiments exist', () => {
      const emptyDir = join(testDir, 'empty');
      mkdirSync(emptyDir, { recursive: true });
      const ctx = gatherContext(emptyDir, 'testbot');
      expect(ctx.total_experiments).toBe(0);
      expect(ctx.keeps).toBe(0);
      expect(ctx.discards).toBe(0);
      expect(ctx.keep_rate).toBe(0);
      expect(ctx.learnings).toBe('');
      expect(ctx.results_tsv).toBe('');
    });
  });

  describe('manageCycle', () => {
    it('creates a cycle', () => {
      const cycles = manageCycle(testDir, 'create', {
        name: 'daily-engagement',
        agent: 'testbot',
        metric: 'engagement_rate',
        surface: 'surfaces/engagement.md',
        direction: 'higher',
        window: '24h',
      });

      expect(cycles).toHaveLength(1);
      expect(cycles[0].name).toBe('daily-engagement');
      expect(cycles[0].metric).toBe('engagement_rate');

      // Verify config.json was written
      const configPath = join(testDir, 'experiments', 'config.json');
      expect(existsSync(configPath)).toBe(true);
    });

    it('modifies an existing cycle', () => {
      manageCycle(testDir, 'create', {
        name: 'weekly',
        agent: 'testbot',
        metric: 'ctr',
      });

      const cycles = manageCycle(testDir, 'modify', {
        name: 'weekly',
        metric: 'bounce_rate',
        direction: 'lower',
      });

      expect(cycles).toHaveLength(1);
      expect(cycles[0].metric).toBe('bounce_rate');
      expect(cycles[0].direction).toBe('lower');
    });

    it('removes a cycle', () => {
      manageCycle(testDir, 'create', {
        name: 'to-remove',
        agent: 'testbot',
        metric: 'ctr',
      });

      const cycles = manageCycle(testDir, 'remove', { name: 'to-remove' });
      expect(cycles).toHaveLength(0);
    });

    it('lists cycles', () => {
      manageCycle(testDir, 'create', { name: 'c1', agent: 'a', metric: 'm1' });
      manageCycle(testDir, 'create', { name: 'c2', agent: 'b', metric: 'm2' });

      const cycles = manageCycle(testDir, 'list', {});
      expect(cycles).toHaveLength(2);
    });

    it("list with agent filter returns only that agent's cycles", () => {
      manageCycle(testDir, 'create', { name: 'c1', agent: 'alice', metric: 'm1' });
      manageCycle(testDir, 'create', { name: 'c2', agent: 'alice', metric: 'm2' });
      manageCycle(testDir, 'create', { name: 'c3', agent: 'widgetbot', metric: 'm3' });

      const aliceCycles = manageCycle(testDir, 'list', { agent: 'alice' });
      expect(aliceCycles.map((c) => c.name).sort()).toEqual(['c1', 'c2']);

      const widgetCycles = manageCycle(testDir, 'list', { agent: 'widgetbot' });
      expect(widgetCycles.map((c) => c.name)).toEqual(['c3']);

      // No filter still returns all (back-compat)
      const all = manageCycle(testDir, 'list', {});
      expect(all).toHaveLength(3);
    });

    it('throws when modifying non-existent cycle', () => {
      expect(() => manageCycle(testDir, 'modify', { name: 'ghost' })).toThrow('not found');
    });

    it('throws when removing non-existent cycle', () => {
      expect(() => manageCycle(testDir, 'remove', { name: 'ghost' })).toThrow('not found');
    });

    it('throws when creating without required fields', () => {
      expect(() => manageCycle(testDir, 'create', { name: 'x' })).toThrow('requires');
    });
  });

  describe('rollupCycle', () => {
    const agent = 'qtest';
    const cycleName = 'uptime_test';
    const dataDir = () => join(testDir, 'experiments', 'data');
    const jsonlPath = () => join(dataDir(), `${cycleName}.jsonl`);

    beforeEach(() => {
      mkdirSync(dataDir(), { recursive: true });
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'composite_uptime',
        surface: 'http://x,http://y',
        direction: 'higher',
        window: '7d',
        measurement: 'curl-poll-success-ratio',
      });
    });

    function writeLines(lines: string[]): void {
      writeFileSync(jsonlPath(), lines.join('\n') + '\n');
    }

    function yesterdayISO(hour = 12): string {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 1);
      d.setUTCHours(hour, 0, 0, 0);
      return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }

    function yesterdayDay(): string {
      return yesterdayISO().slice(0, 10);
    }

    function todayISO(hour = 12): string {
      const d = new Date();
      d.setUTCHours(hour, 0, 0, 0);
      return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }

    it('creates one experiment record per closed UTC day', () => {
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
        JSON.stringify({ ts: yesterdayISO(2), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
        JSON.stringify({ ts: yesterdayISO(3), composite_ok: false, hs: { ok: false }, tm: { ok: true } }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(1);
      expect(created[0].id).toBe(`exp_rollup_${cycleName}_${yesterdayDay().replace(/-/g, '')}`);
      expect(created[0].status).toBe('completed');
      expect(created[0].result_value).toBeCloseTo((2 / 3) * 100, 2);
      expect(created[0].decision).toBe('discard'); // 66.67 < 95 baseline
    });

    it('is idempotent — running twice produces no new records', () => {
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
      ]);
      const first = rollupCycle(testDir, agent, cycleName);
      const second = rollupCycle(testDir, agent, cycleName);
      expect(first).toHaveLength(1);
      expect(second).toHaveLength(0);
      const all = listExperiments(testDir);
      expect(all.filter((e) => e.id.startsWith('exp_rollup_'))).toHaveLength(1);
    });

    it('excludes today by default', () => {
      writeLines([
        JSON.stringify({ ts: todayISO(1), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(0);
    });

    it('includes today when --include-partial set', () => {
      writeLines([
        JSON.stringify({ ts: todayISO(1), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName, { includePartial: true });
      expect(created).toHaveLength(1);
    });

    it('computes composite_ok from nested hs.ok + tm.ok for legacy lines missing top-level', () => {
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), hs: { ok: true }, tm: { ok: true } }),
        JSON.stringify({ ts: yesterdayISO(2), hs: { ok: true }, tm: { ok: false } }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(1);
      expect(created[0].result_value).toBeCloseTo(50, 2);
    });

    it('skips malformed JSONL lines without failing', () => {
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
        'not-valid-json',
        '{"incomplete": ',
        JSON.stringify({ ts: yesterdayISO(2), composite_ok: false, hs: { ok: false }, tm: { ok: true } }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(1);
      expect(created[0].result_value).toBeCloseTo(50, 2);
    });

    it('rolls up target-date only when specified', () => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 2);
      const twoDaysAgoISO = d.toISOString().replace(/\.\d{3}Z$/, 'Z');
      const twoDaysAgoDay = twoDaysAgoISO.slice(0, 10);
      writeLines([
        JSON.stringify({ ts: twoDaysAgoISO, composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
        JSON.stringify({ ts: yesterdayISO(1), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName, { targetDate: twoDaysAgoDay });
      expect(created).toHaveLength(1);
      expect(created[0].id).toContain(twoDaysAgoDay.replace(/-/g, ''));
    });

    it('throws when cycle not found', () => {
      expect(() => rollupCycle(testDir, agent, 'ghost_cycle')).toThrow('not found');
    });

    it('returns empty when data file missing', () => {
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(0);
    });

    it('counts polls with composite_ok=null toward total but not valid denominator', () => {
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), composite_ok: null, hs: { ok: null }, tm: { ok: null } }),
        JSON.stringify({ ts: yesterdayISO(2), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(1);
      expect(created[0].result_value).toBeCloseTo(100, 2); // 1 of 1 valid
      expect(created[0].learning).toContain('1/1 polls ok, 2 total');
    });

    it('backfillExperiments is an alias matching rollupCycle behavior', () => {
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), composite_ok: true, hs: { ok: true }, tm: { ok: true } }),
      ]);
      const created = backfillExperiments(testDir, agent, cycleName);
      expect(created).toHaveLength(1);
    });
  });

  describe('rollupCycle — quantitative branch', () => {
    const agent = 'btest';
    const cycleName = 'cycle_time';
    const dataDir = () => join(testDir, 'experiments', 'data');
    const jsonlPath = () => join(dataDir(), `${cycleName}.jsonl`);

    beforeEach(() => {
      mkdirSync(dataDir(), { recursive: true });
    });

    function writeLines(lines: string[]): void {
      writeFileSync(jsonlPath(), lines.join('\n') + '\n');
    }

    function yesterdayISO(hour = 12): string {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 1);
      d.setUTCHours(hour, 0, 0, 0);
      return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }

    it('computes mean + median of rollup_field', () => {
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'pr_cycle_time',
        metric_type: 'quantitative',
        direction: 'lower',
        rollup_field: 'cycle_minutes',
      });
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), cycle_minutes: 10 }),
        JSON.stringify({ ts: yesterdayISO(2), cycle_minutes: 20 }),
        JSON.stringify({ ts: yesterdayISO(3), cycle_minutes: 30 }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(1);
      expect(created[0].result_value).toBeCloseTo(20, 5);
      expect(created[0].learning).toContain('mean=20.000');
      expect(created[0].learning).toContain('median=20.000');
      expect(created[0].learning).toContain('n=3');
      expect(created[0].learning).toContain('field=cycle_minutes');
    });

    it('computes median correctly for even count', () => {
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'pr_cycle_time',
        metric_type: 'quantitative',
        direction: 'lower',
        rollup_field: 'cycle_minutes',
      });
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), cycle_minutes: 10 }),
        JSON.stringify({ ts: yesterdayISO(2), cycle_minutes: 20 }),
        JSON.stringify({ ts: yesterdayISO(3), cycle_minutes: 30 }),
        JSON.stringify({ ts: yesterdayISO(4), cycle_minutes: 40 }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created[0].learning).toContain('median=25.000');
    });

    it('direction=lower: decision=keep when mean <= baseline', () => {
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'pr_cycle_time',
        metric_type: 'quantitative',
        direction: 'lower',
        rollup_field: 'cycle_minutes',
      });
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), cycle_minutes: 50 }),
        JSON.stringify({ ts: yesterdayISO(2), cycle_minutes: 60 }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created[0].result_value).toBeCloseTo(55, 5);
      expect(created[0].decision).toBe('keep'); // 55 <= 95 baseline
    });

    it('direction=higher: decision=keep when mean >= baseline', () => {
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'score',
        metric_type: 'quantitative',
        direction: 'higher',
        rollup_field: 'val',
      });
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), val: 100 }),
        JSON.stringify({ ts: yesterdayISO(2), val: 120 }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created[0].decision).toBe('keep'); // 110 >= 95 baseline
    });

    it('SKIPS empty day (no valid numeric values)', () => {
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'pr_cycle_time',
        metric_type: 'quantitative',
        direction: 'lower',
        rollup_field: 'cycle_minutes',
      });
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), unrelated: 'x' }),
        JSON.stringify({ ts: yesterdayISO(2), cycle_minutes: 'not-a-number' }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(0);
    });

    it('skips lines where rollup_field is missing, counts only valid values', () => {
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'pr_cycle_time',
        metric_type: 'quantitative',
        direction: 'lower',
        rollup_field: 'cycle_minutes',
      });
      writeLines([
        JSON.stringify({ ts: yesterdayISO(1), cycle_minutes: 10 }),
        JSON.stringify({ ts: yesterdayISO(2), note: 'no field here' }),
        JSON.stringify({ ts: yesterdayISO(3), cycle_minutes: 30 }),
      ]);
      const created = rollupCycle(testDir, agent, cycleName);
      expect(created).toHaveLength(1);
      expect(created[0].result_value).toBeCloseTo(20, 5);
      expect(created[0].learning).toContain('n=2');
    });

    it('THROWS when quantitative cycle has no rollup_field configured', () => {
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'pr_cycle_time',
        metric_type: 'quantitative',
        direction: 'lower',
      });
      writeLines([JSON.stringify({ ts: yesterdayISO(1), cycle_minutes: 10 })]);
      expect(() => rollupCycle(testDir, agent, cycleName)).toThrow(/rollup_field/);
    });

    it('is idempotent for quantitative cycles', () => {
      manageCycle(testDir, 'create', {
        name: cycleName,
        agent,
        metric: 'pr_cycle_time',
        metric_type: 'quantitative',
        direction: 'lower',
        rollup_field: 'cycle_minutes',
      });
      writeLines([JSON.stringify({ ts: yesterdayISO(1), cycle_minutes: 10 })]);
      const first = rollupCycle(testDir, agent, cycleName);
      const second = rollupCycle(testDir, agent, cycleName);
      expect(first).toHaveLength(1);
      expect(second).toHaveLength(0);
    });

    it('mixed qualitative + quantitative cycles on same agent work independently', () => {
      manageCycle(testDir, 'create', {
        name: 'qual_cycle',
        agent,
        metric: 'uptime',
        metric_type: 'qualitative',
      });
      manageCycle(testDir, 'create', {
        name: 'quant_cycle',
        agent,
        metric: 'latency',
        metric_type: 'quantitative',
        direction: 'lower',
        rollup_field: 'ms',
      });
      const qualPath = join(dataDir(), 'qual_cycle.jsonl');
      const quantPath = join(dataDir(), 'quant_cycle.jsonl');
      writeFileSync(qualPath, JSON.stringify({ ts: yesterdayISO(1), composite_ok: true, hs: { ok: true }, tm: { ok: true } }) + '\n');
      writeFileSync(quantPath, JSON.stringify({ ts: yesterdayISO(1), ms: 42 }) + '\n');

      const qualCreated = rollupCycle(testDir, agent, 'qual_cycle');
      const quantCreated = rollupCycle(testDir, agent, 'quant_cycle');
      expect(qualCreated).toHaveLength(1);
      expect(qualCreated[0].result_value).toBe(100);
      expect(quantCreated).toHaveLength(1);
      expect(quantCreated[0].result_value).toBe(42);
    });
  });
});
