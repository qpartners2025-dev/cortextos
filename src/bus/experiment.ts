import { readdirSync, readFileSync, existsSync, appendFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { atomicWriteSync, ensureDir } from '../utils/atomic.js';
import { randomString } from '../utils/random.js';

// --- Types ---

export interface Experiment {
  id: string;
  agent: string;
  metric: string;
  hypothesis: string;
  surface: string;
  direction: 'higher' | 'lower';
  window: string;
  measurement: string;
  status: 'proposed' | 'running' | 'completed';
  baseline_value: number;
  result_value: number | null;
  decision: 'keep' | 'discard' | null;
  learning: string;
  experiment_commit: string | null;
  tracking_commit: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  changes_description: string | null;
}

export interface ExperimentCreateOptions {
  surface?: string;
  direction?: 'higher' | 'lower';
  window?: string;
  measurement?: string;
  approval_required?: boolean;
}

export interface ExperimentEvaluateOptions {
  learning?: string;
  score?: number;
  justification?: string;
}

export interface ExperimentFilters {
  status?: string;
  metric?: string;
  agent?: string;
}

export interface GatherContextOptions {
  format?: 'json' | 'markdown';
}

export interface ExperimentContext {
  agent: string;
  total_experiments: number;
  keeps: number;
  discards: number;
  keep_rate: number;
  learnings: string;
  results_tsv: string;
  identity: string;
  goals: string;
}

export interface ExperimentCycle {
  name: string;
  agent: string;
  metric: string;
  metric_type: 'quantitative' | 'qualitative';
  surface: string;
  direction: 'higher' | 'lower';
  window: string;
  measurement: string;
  loop_interval: string;
  enabled: boolean;
  created_by: string;
  created_at: string;
  rollup_field?: string;
}

export interface ExperimentConfig {
  approval_required?: boolean;
  cycles?: ExperimentCycle[];
  theta_wave?: {
    enabled?: boolean;
    interval?: string;
    metric?: string;
    metric_type?: string;
    direction?: string;
    auto_create_agent_cycles?: boolean;
    auto_modify_agent_cycles?: boolean;
  };
  monitoring?: Record<string, unknown>;
}

// --- Helpers ---

function nowISO(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function historyDir(agentDir: string): string {
  return join(agentDir, 'experiments', 'history');
}

function loadExperiment(agentDir: string, experimentId: string): Experiment {
  const filePath = join(historyDir(agentDir), `${experimentId}.json`);
  if (!existsSync(filePath)) {
    throw new Error(`Experiment ${experimentId} not found`);
  }
  return JSON.parse(readFileSync(filePath, 'utf-8').trim());
}

function saveExperiment(agentDir: string, experiment: Experiment): void {
  const dir = historyDir(agentDir);
  ensureDir(dir);
  atomicWriteSync(join(dir, `${experiment.id}.json`), JSON.stringify(experiment, null, 2));
}

export function loadExperimentConfig(agentDir: string): ExperimentConfig {
  return loadConfig(agentDir);
}

function loadConfig(agentDir: string): ExperimentConfig {
  const configPath = join(agentDir, 'experiments', 'config.json');
  if (!existsSync(configPath)) {
    return {};
  }
  return JSON.parse(readFileSync(configPath, 'utf-8').trim());
}

function saveConfig(agentDir: string, config: ExperimentConfig): void {
  const dir = join(agentDir, 'experiments');
  ensureDir(dir);
  atomicWriteSync(join(dir, 'config.json'), JSON.stringify(config, null, 2));
}

// --- Public API ---

/**
 * Create a new experiment proposal.
 */
export function createExperiment(
  agentDir: string,
  agentName: string,
  metric: string,
  hypothesis: string,
  options?: ExperimentCreateOptions,
): string {
  const epoch = Math.floor(Date.now() / 1000);
  const rand = randomString(5);
  const id = `exp_${epoch}_${rand}`;

  const experiment: Experiment = {
    id,
    agent: agentName,
    metric,
    hypothesis,
    surface: options?.surface || '',
    direction: options?.direction || 'higher',
    window: options?.window || '24h',
    measurement: options?.measurement || '',
    status: 'proposed',
    baseline_value: 0,
    result_value: null,
    decision: null,
    learning: '',
    experiment_commit: null,
    tracking_commit: null,
    created_at: nowISO(),
    started_at: null,
    completed_at: null,
    changes_description: null,
  };

  saveExperiment(agentDir, experiment);

  return id;
}

/**
 * Start running a proposed experiment.
 */
export function runExperiment(
  agentDir: string,
  experimentId: string,
  changesDescription?: string,
): Experiment {
  const experiment = loadExperiment(agentDir, experimentId);

  if (experiment.status !== 'proposed') {
    throw new Error(`Experiment ${experimentId} is '${experiment.status}', expected 'proposed'`);
  }

  experiment.status = 'running';
  experiment.started_at = nowISO();
  if (changesDescription) {
    experiment.changes_description = changesDescription;
  }

  saveExperiment(agentDir, experiment);

  // Write active.json
  const activeDir = join(agentDir, 'experiments');
  ensureDir(activeDir);
  atomicWriteSync(join(activeDir, 'active.json'), JSON.stringify(experiment, null, 2));

  return experiment;
}

/**
 * Evaluate a running experiment with a measured value.
 */
export function evaluateExperiment(
  agentDir: string,
  experimentId: string,
  measuredValue: number,
  options?: ExperimentEvaluateOptions,
): Experiment {
  const experiment = loadExperiment(agentDir, experimentId);

  if (experiment.status !== 'running') {
    throw new Error(`Experiment ${experimentId} is '${experiment.status}', expected 'running'`);
  }

  // Compare measured vs baseline using direction
  let decision: 'keep' | 'discard';
  if (experiment.direction === 'higher') {
    decision = measuredValue > experiment.baseline_value ? 'keep' : 'discard';
  } else {
    decision = measuredValue < experiment.baseline_value ? 'keep' : 'discard';
  }

  experiment.status = 'completed';
  experiment.completed_at = nowISO();
  experiment.result_value = measuredValue;
  experiment.decision = decision;

  // For qualitative metrics: if score is provided, use it as the measured value
  // (agent passes 0 as placeholder measuredValue and --score 7 as the actual value)
  if (options?.score !== undefined) {
    measuredValue = options.score;
    // Re-evaluate decision with the correct measured value
    if (experiment.direction === 'higher') {
      decision = measuredValue > experiment.baseline_value ? 'keep' : 'discard';
    } else {
      decision = measuredValue < experiment.baseline_value ? 'keep' : 'discard';
    }
    experiment.result_value = measuredValue;
    experiment.decision = decision;
  }

  // Build learning from options
  const learningParts: string[] = [];
  if (options?.learning) learningParts.push(options.learning);
  if (options?.justification) learningParts.push(options.justification);
  if (learningParts.length > 0) {
    experiment.learning = learningParts.join(' — ');
  }

  // If keep, baseline becomes the measured value
  if (decision === 'keep') {
    experiment.baseline_value = measuredValue;
  }

  saveExperiment(agentDir, experiment);

  // Append to results.tsv
  const expDir = join(agentDir, 'experiments');
  ensureDir(expDir);
  const tsvPath = join(expDir, 'results.tsv');
  if (!existsSync(tsvPath)) {
    appendFileSync(
      tsvPath,
      'experiment_id\tagent\tmetric\tmeasured_value\tbaseline\tdecision\thypothesis\ttimestamp\n',
      'utf-8',
    );
  }
  const tsvLine = [
    experiment.id,
    experiment.agent,
    experiment.metric,
    String(measuredValue),
    String(decision === 'keep' ? measuredValue : experiment.baseline_value),
    decision,
    experiment.hypothesis,
    experiment.completed_at,
  ].join('\t');
  appendFileSync(tsvPath, tsvLine + '\n', 'utf-8');

  // Append to learnings.md
  const learningsPath = join(expDir, 'learnings.md');
  if (!existsSync(learningsPath)) {
    appendFileSync(learningsPath, '# Experiment Learnings\n\n', 'utf-8');
  }
  const learningEntry = [
    `## ${experiment.id} (${decision})`,
    `- **Metric:** ${experiment.metric}`,
    `- **Hypothesis:** ${experiment.hypothesis}`,
    `- **Result:** ${measuredValue} (baseline: ${decision === 'keep' ? measuredValue : experiment.baseline_value})`,
    experiment.learning ? `- **Learning:** ${experiment.learning}` : '',
    '',
  ]
    .filter(Boolean)
    .join('\n');
  appendFileSync(learningsPath, learningEntry + '\n', 'utf-8');

  // Remove active.json
  const activePath = join(expDir, 'active.json');
  if (existsSync(activePath)) {
    try {
      unlinkSync(activePath);
    } catch {
      // ignore
    }
  }

  return experiment;
}

/**
 * List experiments with optional filters.
 */
export function listExperiments(
  agentDir: string,
  filters?: ExperimentFilters,
): Experiment[] {
  const dir = historyDir(agentDir);
  let files: string[];
  try {
    files = readdirSync(dir).filter(f => f.endsWith('.json'));
  } catch {
    return [];
  }

  let experiments: Experiment[] = [];
  for (const file of files) {
    try {
      const content = readFileSync(join(dir, file), 'utf-8').trim();
      experiments.push(JSON.parse(content));
    } catch {
      // skip corrupt files
    }
  }

  if (filters?.status) {
    experiments = experiments.filter(e => e.status === filters.status);
  }
  if (filters?.metric) {
    experiments = experiments.filter(e => e.metric === filters.metric);
  }
  if (filters?.agent) {
    experiments = experiments.filter(e => e.agent === filters.agent);
  }

  // Sort by created_at desc
  experiments.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return experiments;
}

/**
 * Gather experiment context for an agent: learnings, stats, identity, goals.
 */
export function gatherContext(
  agentDir: string,
  agentName: string,
  _options?: GatherContextOptions,
): ExperimentContext {
  const expDir = join(agentDir, 'experiments');

  // Read learnings
  const learningsPath = join(expDir, 'learnings.md');
  const learnings = existsSync(learningsPath) ? readFileSync(learningsPath, 'utf-8') : '';

  // Read results TSV
  const tsvPath = join(expDir, 'results.tsv');
  const resultsTsv = existsSync(tsvPath) ? readFileSync(tsvPath, 'utf-8') : '';

  // Calculate stats from history
  const all = listExperiments(agentDir);
  const completed = all.filter(e => e.status === 'completed');
  const keeps = completed.filter(e => e.decision === 'keep').length;
  const discards = completed.filter(e => e.decision === 'discard').length;
  const total = all.length;
  const keepRate = completed.length > 0 ? keeps / completed.length : 0;

  // Read agent IDENTITY.md and GOALS.md
  const identityPath = join(agentDir, 'IDENTITY.md');
  const identity = existsSync(identityPath) ? readFileSync(identityPath, 'utf-8') : '';

  const goalsPath = join(agentDir, 'GOALS.md');
  const goals = existsSync(goalsPath) ? readFileSync(goalsPath, 'utf-8') : '';

  return {
    agent: agentName,
    total_experiments: total,
    keeps,
    discards,
    keep_rate: keepRate,
    learnings,
    results_tsv: resultsTsv,
    identity,
    goals,
  };
}

/**
 * Manage experiment cycles in config.json.
 */
export function manageCycle(
  agentDir: string,
  action: 'create' | 'modify' | 'remove' | 'list',
  options: {
    agent?: string;
    name?: string;
    metric?: string;
    metric_type?: 'quantitative' | 'qualitative';
    surface?: string;
    direction?: 'higher' | 'lower';
    window?: string;
    measurement?: string;
    loop_interval?: string;
    enabled?: boolean;
    rollup_field?: string;
  },
): ExperimentCycle[] {
  const config = loadConfig(agentDir);
  if (!config.cycles) {
    config.cycles = [];
  }

  switch (action) {
    case 'create': {
      if (!options.name || !options.agent || !options.metric) {
        throw new Error('Cycle create requires name, agent, and metric');
      }
      const cycle: ExperimentCycle = {
        name: options.name,
        agent: options.agent,
        metric: options.metric,
        metric_type: options.metric_type || 'qualitative',
        surface: options.surface || '',
        direction: options.direction || 'higher',
        window: options.window || '24h',
        measurement: options.measurement || '',
        loop_interval: options.loop_interval || options.window || '24h',
        enabled: true,
        created_by: options.agent,
        created_at: nowISO(),
        rollup_field: options.rollup_field,
      };
      config.cycles.push(cycle);
      saveConfig(agentDir, config);
      return config.cycles;
    }

    case 'modify': {
      if (!options.name) {
        throw new Error('Cycle modify requires name');
      }
      const idx = config.cycles.findIndex(c => c.name === options.name);
      if (idx === -1) {
        throw new Error(`Cycle '${options.name}' not found`);
      }
      if (options.metric) config.cycles[idx].metric = options.metric;
      if (options.metric_type) config.cycles[idx].metric_type = options.metric_type;
      if (options.surface) config.cycles[idx].surface = options.surface;
      if (options.direction) config.cycles[idx].direction = options.direction;
      if (options.enabled !== undefined) config.cycles[idx].enabled = options.enabled;
      if (options.window) config.cycles[idx].window = options.window;
      if (options.measurement) config.cycles[idx].measurement = options.measurement;
      if (options.loop_interval) config.cycles[idx].loop_interval = options.loop_interval;
      if (options.agent) config.cycles[idx].agent = options.agent;
      if (options.rollup_field !== undefined) config.cycles[idx].rollup_field = options.rollup_field;
      saveConfig(agentDir, config);
      return config.cycles;
    }

    case 'remove': {
      if (!options.name) {
        throw new Error('Cycle remove requires name');
      }
      const removeIdx = config.cycles.findIndex(c => c.name === options.name);
      if (removeIdx === -1) {
        throw new Error(`Cycle '${options.name}' not found`);
      }
      config.cycles.splice(removeIdx, 1);
      saveConfig(agentDir, config);
      return config.cycles;
    }

    case 'list': {
      // When an agent filter is supplied, return only that agent's cycles.
      // Omitting the agent returns the full list (back-compat for callers
      // that explicitly want a global view).
      if (options.agent) {
        return config.cycles.filter((c) => c.agent === options.agent);
      }
      return config.cycles;
    }

    default:
      throw new Error(`Unknown cycle action: ${action}`);
  }
}

// --- Cycle rollup (continuous-monitoring cycles -> experiment records) ---

export interface CycleRollupOptions {
  targetDate?: string;
  includePartial?: boolean;
  dataSource?: string;
}

interface PollLine {
  ts?: string;
  composite_ok?: boolean | null;
  hs?: { ok?: boolean | null };
  tm?: { ok?: boolean | null };
}

function dayUTC(iso: string): string {
  return iso.slice(0, 10);
}

function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

function rollupIdFor(cycleName: string, day: string): string {
  return `exp_rollup_${cycleName}_${day.replace(/-/g, '')}`;
}

function defaultDataSource(agentDir: string, cycleName: string): string {
  return join(agentDir, 'experiments', 'data', `${cycleName}.jsonl`);
}

function parseJSONLLines(path: string): PollLine[] {
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, 'utf-8');
  const out: PollLine[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as PollLine);
    } catch {
      console.error(`[rollup] skipped malformed JSONL line: ${trimmed.slice(0, 80)}`);
    }
  }
  return out;
}

function computeCompositeOk(line: PollLine): boolean | null {
  if (typeof line.composite_ok === 'boolean') return line.composite_ok;
  if (line.composite_ok === null) return null;
  const hs = line.hs?.ok;
  const tm = line.tm?.ok;
  if (hs === null || tm === null || hs === undefined || tm === undefined) return null;
  return hs === true && tm === true;
}

export function rollupCycle(
  agentDir: string,
  agentName: string,
  cycleName: string,
  options?: CycleRollupOptions,
): Experiment[] {
  const cycles = manageCycle(agentDir, 'list', { agent: agentName });
  const cycle = cycles.find((c) => c.name === cycleName);
  if (!cycle) {
    throw new Error(`Cycle '${cycleName}' not found for agent '${agentName}'`);
  }

  const dataPath = options?.dataSource || defaultDataSource(agentDir, cycleName);
  const lines = parseJSONLLines(dataPath);
  const today = todayUTC();
  const includePartial = options?.includePartial === true;

  const byDay = new Map<string, PollLine[]>();
  for (const line of lines) {
    if (!line.ts) continue;
    const day = dayUTC(line.ts);
    const arr = byDay.get(day);
    if (arr) arr.push(line);
    else byDay.set(day, [line]);
  }

  let days: string[];
  if (options?.targetDate) {
    days = byDay.has(options.targetDate) ? [options.targetDate] : [];
  } else {
    days = Array.from(byDay.keys()).sort();
    if (!includePartial) {
      days = days.filter((d) => d < today);
    }
  }

  const isQuantitative = cycle.metric_type === 'quantitative';
  if (isQuantitative && !cycle.rollup_field) {
    throw new Error(
      `Cycle '${cycleName}' has metric_type=quantitative but no rollup_field configured — set cycle.rollup_field to the numeric field name in the JSONL data`,
    );
  }

  const created: Experiment[] = [];
  const histDir = historyDir(agentDir);
  ensureDir(histDir);

  for (const day of days) {
    const id = rollupIdFor(cycleName, day);
    const filePath = join(histDir, `${id}.json`);
    if (existsSync(filePath)) continue;

    const dayLines = byDay.get(day)!;
    const dayEndISO = `${day}T23:59:59Z`;
    const baseDefaults = { baseline: 95.0 };

    let exp: Experiment | null = null;

    if (isQuantitative) {
      const values: number[] = [];
      for (const line of dayLines) {
        const v = readNumericField(line, cycle.rollup_field!);
        if (v !== null) values.push(v);
      }
      if (values.length === 0) continue;
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const sorted = values.slice().sort((a, b) => a - b);
      const median =
        sorted.length % 2 === 0
          ? (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
          : sorted[(sorted.length - 1) / 2];
      const baseline = baseDefaults.baseline;
      const decision: 'keep' | 'discard' =
        cycle.direction === 'lower' ? (mean <= baseline ? 'keep' : 'discard') : mean >= baseline ? 'keep' : 'discard';
      const meanStr = mean.toFixed(3);
      const medianStr = median.toFixed(3);
      exp = {
        id,
        agent: agentName,
        metric: cycle.metric,
        hypothesis: `${agentName}/${cycleName} rolling 24h UTC — ${cycle.metric} ${cycle.direction === 'lower' ? '<=' : '>='} ${baseline} (calibration)`,
        surface: cycle.surface,
        direction: cycle.direction,
        window: '24h',
        measurement: `${cycle.measurement} over 24h UTC day ${day}`,
        status: 'completed',
        baseline_value: baseline,
        result_value: mean,
        decision,
        learning: `${agentName}/${cycleName} ${day} UTC: mean=${meanStr} median=${medianStr} n=${values.length} field=${cycle.rollup_field}`,
        experiment_commit: null,
        tracking_commit: null,
        created_at: dayEndISO,
        started_at: dayEndISO,
        completed_at: dayEndISO,
        changes_description: null,
      };
    } else {
      let valid = 0;
      let ok = 0;
      for (const line of dayLines) {
        const c = computeCompositeOk(line);
        if (c === null) continue;
        valid++;
        if (c) ok++;
      }
      const resultValue = valid > 0 ? (ok / valid) * 100 : 0;
      const baseline = baseDefaults.baseline;
      const decision: 'keep' | 'discard' = resultValue >= baseline ? 'keep' : 'discard';
      exp = {
        id,
        agent: agentName,
        metric: cycle.metric,
        hypothesis: `${agentName}/${cycleName} rolling 24h UTC — composite uptime >= ${baseline}%`,
        surface: cycle.surface,
        direction: cycle.direction,
        window: '24h',
        measurement: `${cycle.measurement} over 24h UTC day ${day}`,
        status: 'completed',
        baseline_value: baseline,
        result_value: resultValue,
        decision,
        learning: `${agentName}/${cycleName} ${day} UTC: ${resultValue.toFixed(2)}% (${ok}/${valid} polls ok, ${dayLines.length} total)`,
        experiment_commit: null,
        tracking_commit: null,
        created_at: dayEndISO,
        started_at: dayEndISO,
        completed_at: dayEndISO,
        changes_description: null,
      };
    }

    saveExperiment(agentDir, exp);
    created.push(exp);
  }

  return created;
}

function readNumericField(line: PollLine, fieldName: string): number | null {
  const obj = line as unknown as Record<string, unknown>;
  const raw = obj[fieldName];
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  return null;
}

export function backfillExperiments(
  agentDir: string,
  agentName: string,
  cycleName: string,
  options?: CycleRollupOptions,
): Experiment[] {
  return rollupCycle(agentDir, agentName, cycleName, options);
}
