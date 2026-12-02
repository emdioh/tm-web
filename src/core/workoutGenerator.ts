import { generateId } from './parsers';
import { calculateTimerSummary, difficultyLevelOf } from './summaryCalculator';
import {
  FOLDER_DEFAULT,
  type Behaviour,
  type DifficultyLevel,
  type GroupItem,
  type StepItem,
  type StepNode,
  type TimerRoutine,
} from './types';

export type WorkoutStyleId =
  | 'sweet_spot'
  | 'over_unders'
  | 'vo2_max'
  | 'gear_ramp'
  | 'pyramid'
  | 'micro_bursts'
  | 'torque_climbs'
  | 'cadence_drills'
  | 'rolling_hills'
  | 'progressive_build';

export interface WorkoutStyleInfo {
  id: WorkoutStyleId;
  name: string;
  shortName: string;
  description: string;
}

export const ALLOWED_EFFORTS = [50, 70, 90, 100, 120, 130] as const;
export type AllowedEffort = (typeof ALLOWED_EFFORTS)[number];

export const WORKOUT_STYLES: WorkoutStyleInfo[] = [
  {
    id: 'sweet_spot',
    name: 'Sweet Spot / Tempo',
    shortName: 'Sweet Spot',
    description: 'Sustained 90% aerobic blocks with short recoveries',
  },
  {
    id: 'over_unders',
    name: 'Over-Unders',
    shortName: 'Over-Unders',
    description: 'Alternating just below and above threshold',
  },
  {
    id: 'vo2_max',
    name: 'VO2 Max',
    shortName: 'VO2 Max',
    description: '2–4 min hard intervals with full recovery',
  },
  {
    id: 'gear_ramp',
    name: 'Gear Ramp Climbs',
    shortName: 'Gear Ramps',
    description: 'Progressive +1 gear climbs finishing standing',
  },
  {
    id: 'pyramid',
    name: 'Pyramids / Ladders',
    shortName: 'Pyramid',
    description: 'Ascending and descending interval durations',
  },
  {
    id: 'micro_bursts',
    name: 'Micro-Bursts / HIIT',
    shortName: 'Micro-Bursts',
    description: 'Punchy 20–40s high-power surges with short rest',
  },
  {
    id: 'torque_climbs',
    name: 'Torque / Strength',
    shortName: 'Torque',
    description: 'Low-cadence 60–70 RPM heavy-gear seated & standing work',
  },
  {
    id: 'cadence_drills',
    name: 'Cadence / Spin-Ups',
    shortName: 'Cadence',
    description: 'High-RPM leg-speed drills and controlled resets',
  },
  {
    id: 'rolling_hills',
    name: 'Rolling Hills',
    shortName: 'Rolling Hills',
    description: 'Undulating tempo with standing hill crests & fast descents',
  },
  {
    id: 'progressive_build',
    name: 'Progressive Build',
    shortName: 'Build',
    description: 'Continuous negative-split ramp stepping up intensity',
  },
];

export type StandingPreference = 'none' | 'some' | 'lots';

export interface GeneratorConfig {
  /** Target total workout duration in minutes (10..120) */
  durationMinutes: number;
  /** Target difficulty band */
  difficulty: DifficultyLevel;
  /** Selected block styles to mix & match (empty = all styles) */
  styles: WorkoutStyleId[];
  /** Standing effort frequency */
  standing: StandingPreference;
  /** Warm-up duration in minutes (0..15) */
  warmupMinutes: number;
  /** Cool-down duration in minutes (0..15) */
  cooldownMinutes: number;
  /** Countdown ticks for last N seconds */
  countdownSeconds?: number;
  /** Optional deterministic seed for reproducible shuffling/tests */
  seed?: number;
  /** Optional custom name override */
  customName?: string;
  /** Target folder ID */
  folderId?: number;
}

export const DEFAULT_GENERATOR_CONFIG: GeneratorConfig = {
  durationMinutes: 40,
  difficulty: 'HARD',
  styles: ['sweet_spot', 'over_unders', 'gear_ramp', 'rolling_hills'],
  standing: 'some',
  warmupMinutes: 5,
  cooldownMinutes: 5,
  countdownSeconds: 5,
};

// Mulberry32 deterministic PRNG
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)];
}

function shuffle<T>(rng: () => number, list: readonly T[]): T[] {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function snapEffort(val: number): AllowedEffort {
  let closest: AllowedEffort = ALLOWED_EFFORTS[0];
  let bestDist = Math.abs(val - closest);
  for (const e of ALLOWED_EFFORTS) {
    const d = Math.abs(val - e);
    if (d < bestDist) {
      bestDist = d;
      closest = e;
    }
  }
  return closest;
}

function stepEffort(
  current: number,
  deltaSteps: number,
  minEffort: AllowedEffort = 50,
  maxEffort: AllowedEffort = 130,
): AllowedEffort {
  const snapped = snapEffort(current);
  const idx = ALLOWED_EFFORTS.indexOf(snapped);
  const minIdx = ALLOWED_EFFORTS.indexOf(minEffort);
  const maxIdx = ALLOWED_EFFORTS.indexOf(maxEffort);
  const nextIdx = clamp(idx + deltaSteps, minIdx, maxIdx);
  return ALLOWED_EFFORTS[nextIdx];
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function makeStep(
  label: string,
  seconds: number,
  opts?: {
    skipLast?: boolean;
    half?: boolean;
    countdown?: number;
  },
): StepItem {
  const behaviour: Behaviour[] = [];
  if (opts?.skipLast) behaviour.push({ type: 'SKIP', label: '-2' });
  if (opts?.half && seconds >= 120) behaviour.push({ type: 'HALF' });
  if (opts?.countdown && opts.countdown > 0 && seconds >= (opts.countdown + 5)) {
    behaviour.push({ type: 'COUNT', label: String(opts.countdown), content: '1' });
  }
  return {
    kind: 'step',
    label,
    length: Math.max(10, Math.round(seconds)) * 1000,
    behaviour,
    type: 'NORMAL',
  };
}

function positionTag(standing: boolean): string {
  return standing ? 'Standing' : 'Seated';
}

function wantStanding(
  pref: StandingPreference,
  rng: () => number,
  baseChance: number,
): boolean {
  if (pref === 'none') return false;
  if (pref === 'lots') return rng() < Math.min(0.95, baseChance + 0.35);
  return rng() < baseChance;
}

function baseIntensityForDifficulty(difficulty: DifficultyLevel): AllowedEffort {
  switch (difficulty) {
    case 'EASY':
      return 90;
    case 'MODERATE':
      return 90;
    case 'HARD':
      return 100;
    case 'VERY_HARD':
      return 120;
  }
}

function targetFactorRange(difficulty: DifficultyLevel): {
  min: number;
  ideal: number;
  max: number;
} {
  switch (difficulty) {
    case 'EASY':
      return { min: 0.62, ideal: 0.80, max: 0.89 };
    case 'MODERATE':
      return { min: 0.905, ideal: 0.95, max: 0.995 };
    case 'HARD':
      return { min: 1.005, ideal: 1.05, max: 1.095 };
    case 'VERY_HARD':
      return { min: 1.11, ideal: 1.18, max: 1.38 };
  }
}

function buildWarmup(warmupMinutes: number, countdown: number): StepNode[] {
  if (warmupMinutes <= 0) return [];
  const totalSec = warmupMinutes * 60;
  if (warmupMinutes <= 3) {
    return [makeStep('Warm-up 50% @85RPM Seated', totalSec, { countdown })];
  }
  const part1 = Math.round(totalSec * 0.5);
  const part2 = Math.round(totalSec * 0.35);
  const part3 = totalSec - part1 - part2;
  return [
    {
      kind: 'group',
      name: 'Warm-up',
      loop: 1,
      steps: [
        makeStep('Warm-up Easy Spin 50% @85RPM Seated', part1, { countdown }),
        makeStep('Warm-up Build 70% @90RPM Seated', part2, { countdown }),
        makeStep('Warm-up Openers 90% @95RPM Seated', part3, { countdown }),
      ],
    },
  ];
}

function buildCooldown(cooldownMinutes: number, countdown: number): StepNode[] {
  if (cooldownMinutes <= 0) return [];
  const totalSec = cooldownMinutes * 60;
  if (cooldownMinutes <= 3) {
    return [makeStep('Cool-down 50% @80RPM Seated', totalSec, { countdown })];
  }
  const part1 = Math.round(totalSec * 0.55);
  const part2 = totalSec - part1;
  return [
    {
      kind: 'group',
      name: 'Cool-down',
      loop: 1,
      steps: [
        makeStep('Cool-down Spin 70% @85RPM Seated', part1, { countdown }),
        makeStep('Cool-down Easy 50% @75RPM Seated', part2, { countdown }),
      ],
    },
  ];
}

interface BlockResult {
  node: GroupItem;
  style: WorkoutStyleId;
  durationSec: number;
}

function computeGroupDurationSec(node: GroupItem): number {
  let total = 0;
  for (let i = 0; i < node.loop; i++) {
    for (const child of node.steps) {
      if (child.kind === 'step') {
        const skipLast = child.behaviour.some(
          (b) => b.type === 'SKIP' && (b.label === '-2' || b.label === ''),
        );
        if (skipLast && i === node.loop - 1) continue;
        total += Math.round(child.length / 1000);
      } else {
        total += computeGroupDurationSec(child);
      }
    }
  }
  return total;
}

function buildBlock(
  style: WorkoutStyleId,
  budgetSec: number,
  config: GeneratorConfig,
  rng: () => number,
): BlockResult {
  const base = baseIntensityForDifficulty(config.difficulty);
  const cd = config.countdownSeconds ?? 5;
  const safeBudget = Math.max(180, budgetSec);

  switch (style) {
    case 'sweet_spot': {
      const workInt =
        config.difficulty === 'EASY'
          ? 70
          : config.difficulty === 'VERY_HARD'
            ? 100
            : 90;
      const surgeInt = stepEffort(workInt, 1, 90, 120);
      const useSurge = wantStanding(config.standing, rng, 0.55);
      const restSec = safeBudget >= 900 ? 120 : 90;
      const reps = clamp(Math.round((safeBudget + restSec) / 480), 1, 4);
      const workSec = clamp(
        Math.round((safeBudget - (reps - 1) * restSec) / reps / 30) * 30,
        180,
        600,
      );
      const steps: StepNode[] = [];
      if (useSurge && workSec >= 240) {
        const surgeSec = 60;
        steps.push(
          makeStep(`Sweet Spot ${workInt}% @88RPM Seated`, workSec - surgeSec, {
            half: true,
            countdown: cd,
          }),
          makeStep(`Surge ${surgeInt}% @75RPM Standing`, surgeSec, { countdown: cd }),
        );
      } else {
        steps.push(
          makeStep(`Sweet Spot ${workInt}% @88RPM Seated`, workSec, {
            half: true,
            countdown: cd,
          }),
        );
      }
      if (reps > 1) {
        steps.push(
          makeStep('Recovery 50% @85RPM Seated', restSec, {
            skipLast: true,
            countdown: cd,
          }),
        );
      }
      const node: GroupItem = {
        kind: 'group',
        name: 'Sweet Spot Block',
        loop: reps,
        steps,
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'over_unders': {
      const underInt =
        config.difficulty === 'EASY'
          ? 70
          : config.difficulty === 'VERY_HARD'
            ? 100
            : 90;
      const overInt = stepEffort(underInt, 1, 90, 120);
      const standOver = wantStanding(config.standing, rng, 0.5);
      const underSec = pick(rng, [90, 120]);
      const overSec = pick(rng, [45, 60]);
      const pairSec = underSec + overSec;
      const reps = clamp(Math.round(safeBudget / pairSec), 2, 6);
      const node: GroupItem = {
        kind: 'group',
        name: 'Over-Unders',
        loop: reps,
        steps: [
          makeStep(`Under ${underInt}% @90RPM Seated`, underSec, { countdown: cd }),
          makeStep(
            `Over ${overInt}% @${standOver ? 75 : 95}RPM ${positionTag(standOver)}`,
            overSec,
            { countdown: cd },
          ),
        ],
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'vo2_max': {
      const workInt = stepEffort(base, 1, 100, 120);
      const kickInt = stepEffort(workInt, 1, 100, 130);
      const workSec = pick(rng, [120, 150, 180]);
      const restSec = workSec >= 180 ? 150 : 120;
      const reps = clamp(
        Math.round((safeBudget + restSec) / (workSec + restSec)),
        2,
        5,
      );
      const standFinish = wantStanding(config.standing, rng, 0.35);
      const steps: StepNode[] = standFinish
        ? [
            makeStep(`VO2 Push ${workInt}% @95RPM Seated`, workSec - 30, {
              half: true,
              countdown: cd,
            }),
            makeStep(`VO2 Kick ${kickInt}% @80RPM Standing`, 30, {
              countdown: cd,
            }),
          ]
        : [
            makeStep(`VO2 Max ${workInt}% @95RPM Seated`, workSec, {
              half: true,
              countdown: cd,
            }),
          ];
      steps.push(
        makeStep('Recovery 50% @85RPM Seated', restSec, {
          skipLast: true,
          countdown: cd,
        }),
      );
      const node: GroupItem = {
        kind: 'group',
        name: 'VO2 Max Intervals',
        loop: reps,
        steps,
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'gear_ramp': {
      const startInt: AllowedEffort =
        config.difficulty === 'VERY_HARD' ? 90 : 70;
      const stepsUp = pick(rng, [3, 4]);
      const stepSec = 60;
      const restSec = 90;
      const climbSec = (stepsUp + 1) * stepSec;
      const reps = clamp(
        Math.round((safeBudget + restSec) / (climbSec + restSec)),
        1,
        3,
      );
      const standTop = wantStanding(config.standing, rng, 0.85);
      const summitInt = snapEffort(startInt + stepsUp * 10);
      const steps: StepNode[] = [
        makeStep(`Base Climb ${startInt}% @80RPM Seated`, stepSec, { countdown: cd }),
      ];
      for (let i = 1; i <= stepsUp; i++) {
        const isLast = i === stepsUp;
        if (isLast && standTop) {
          steps.push(
            makeStep(`Summit ${summitInt}% @70RPM Standing`, stepSec, {
              countdown: cd,
            }),
          );
        } else {
          steps.push(
            makeStep(`+1 gear @${Math.max(68, 80 - i * 3)}RPM Seated`, stepSec, {
              countdown: cd,
            }),
          );
        }
      }
      if (reps > 1) {
        steps.push(
          makeStep(`Drop ${stepsUp} gears 50% @85RPM Seated`, restSec, {
            skipLast: true,
            countdown: cd,
          }),
        );
      }
      const node: GroupItem = {
        kind: 'group',
        name: 'Gear Ramp Climb',
        loop: reps,
        steps,
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'pyramid': {
      const lowInt: AllowedEffort =
        config.difficulty === 'EASY' ? 70 : 90;
      const midInt = stepEffort(lowInt, 1, 90, 120);
      const peakInt = stepEffort(midInt, 1, 100, 130);
      const standPeak = wantStanding(config.standing, rng, 0.65);
      const scale = safeBudget >= 720 ? 60 : 30;
      const restSec = scale;
      const steps: StepNode[] = [
        makeStep(`Step 1 ${lowInt}% @90RPM Seated`, scale, { countdown: cd }),
        makeStep('Easy Spin 50% @85RPM Seated', restSec, { countdown: cd }),
        makeStep(`Step 2 ${midInt}% @92RPM Seated`, scale * 2, {
          half: true,
          countdown: cd,
        }),
        makeStep('Easy Spin 50% @85RPM Seated', restSec, { countdown: cd }),
        makeStep(
          `Apex ${peakInt}% @${standPeak ? 75 : 95}RPM ${positionTag(standPeak)}`,
          scale * 3,
          { half: true, countdown: cd },
        ),
        makeStep('Easy Spin 50% @85RPM Seated', restSec, { countdown: cd }),
        makeStep(`Step Down ${midInt}% @92RPM Seated`, scale * 2, {
          half: true,
          countdown: cd,
        }),
        makeStep('Easy Spin 50% @85RPM Seated', restSec, { countdown: cd }),
        makeStep(`Final Step ${lowInt}% @95RPM Seated`, scale, { countdown: cd }),
      ];
      const node: GroupItem = {
        kind: 'group',
        name: 'Effort Pyramid',
        loop: 1,
        steps,
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'micro_bursts': {
      const burstInt: AllowedEffort =
        config.difficulty === 'VERY_HARD'
          ? 130
          : config.difficulty === 'EASY'
            ? 100
            : 120;
      const pattern = pick(rng, [
        { work: 30, rest: 30, label: '30/30' },
        { work: 40, rest: 20, label: '40/20' },
        { work: 20, rest: 10, label: '20/10' },
      ]);
      const pairSec = pattern.work + pattern.rest;
      const reps = clamp(
        Math.round((safeBudget + pattern.rest) / pairSec),
        4,
        10,
      );
      const standBurst = wantStanding(config.standing, rng, 0.45);
      const node: GroupItem = {
        kind: 'group',
        name: `Micro-Bursts ${pattern.label}`,
        loop: reps,
        steps: [
          makeStep(
            `Burst ${burstInt}% @${standBurst ? 85 : 105}RPM ${positionTag(standBurst)}`,
            pattern.work,
            { countdown: Math.min(cd, 3) },
          ),
          makeStep('Float 50% @85RPM Seated', pattern.rest, {
            skipLast: true,
            countdown: Math.min(cd, 3),
          }),
        ],
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'torque_climbs': {
      const workInt = stepEffort(base, 0, 90, 120);
      const standInt = stepEffort(workInt, 1, 100, 120);
      const workSec = pick(rng, [120, 180]);
      const restSec = 90;
      const reps = clamp(
        Math.round((safeBudget + restSec) / (workSec + restSec)),
        2,
        4,
      );
      const standPart = wantStanding(config.standing, rng, 0.75);
      const steps: StepNode[] = standPart
        ? [
            makeStep(`Heavy Seated Grind ${workInt}% @65RPM Seated`, Math.round(workSec * 0.65), {
              countdown: cd,
            }),
            makeStep(
              `Standing Torque ${standInt}% @65RPM Standing`,
              workSec - Math.round(workSec * 0.65),
              { countdown: cd },
            ),
          ]
        : [
            makeStep(`Heavy Torque ${workInt}% @65RPM Seated`, workSec, {
              half: true,
              countdown: cd,
            }),
          ];
      steps.push(
        makeStep('Spin Out 50% @90RPM Seated', restSec, {
          skipLast: true,
          countdown: cd,
        }),
      );
      const node: GroupItem = {
        kind: 'group',
        name: 'Torque Strength @65RPM',
        loop: reps,
        steps,
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'cadence_drills': {
      const fastInt = stepEffort(base, 0, 90, 100);
      const highRpm = pick(rng, [100, 105, 110]);
      const fastSec = pick(rng, [60, 90]);
      const resetSec = 60;
      const reps = clamp(
        Math.round((safeBudget + resetSec) / (fastSec + resetSec)),
        3,
        6,
      );
      const node: GroupItem = {
        kind: 'group',
        name: `Cadence Spin-Ups @${highRpm}RPM`,
        loop: reps,
        steps: [
          makeStep(`Fast Spin ${fastInt}% @${highRpm}RPM Seated`, fastSec, {
            countdown: cd,
          }),
          makeStep('Smooth Reset 70% @80RPM Seated', resetSec, {
            skipLast: true,
            countdown: cd,
          }),
        ],
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'rolling_hills': {
      const flatInt: AllowedEffort =
        config.difficulty === 'EASY' ? 70 : 90;
      const crestInt = stepEffort(base, 1, 100, 120);
      const standCrest = wantStanding(config.standing, rng, 0.85);
      const cycleSec = 240; // 2m tempo + 1m crest + 1m descent
      const reps = clamp(Math.round(safeBudget / cycleSec), 2, 4);
      const node: GroupItem = {
        kind: 'group',
        name: 'Rolling Hills',
        loop: reps,
        steps: [
          makeStep(`Approach ${flatInt}% @88RPM Seated`, 120, { countdown: cd }),
          makeStep(
            `Hill Crest ${crestInt}% @${standCrest ? 72 : 80}RPM ${positionTag(standCrest)}`,
            60,
            { countdown: cd },
          ),
          makeStep('Fast Descent 70% @95RPM Seated', 60, {
            skipLast: true,
            countdown: cd,
          }),
        ],
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }

    case 'progressive_build': {
      const ladder: AllowedEffort[] =
        config.difficulty === 'EASY'
          ? [50, 70, 90, 100]
          : config.difficulty === 'VERY_HARD'
            ? [90, 100, 120, 130]
            : [70, 90, 100, 120];
      const segments = ladder.length;
      const segSec = clamp(
        Math.round(safeBudget / segments / 30) * 30,
        60,
        240,
      );
      const standFinal = wantStanding(config.standing, rng, 0.55);
      const steps: StepNode[] = [];
      for (let i = 0; i < segments; i++) {
        const pct = ladder[i];
        const isLast = i === segments - 1;
        const stand = isLast && standFinal;
        const rpm = stand ? 78 : 85 + i * 4;
        steps.push(
          makeStep(
            `Build ${i + 1}/${segments} ${pct}% @${rpm}RPM ${positionTag(stand)}`,
            segSec,
            { half: segSec >= 180, countdown: cd },
          ),
        );
      }
      const node: GroupItem = {
        kind: 'group',
        name: 'Progressive Build',
        loop: 1,
        steps,
      };
      return { node, style, durationSec: computeGroupDurationSec(node) };
    }
  }
}

const PCT_RE = /(\d+(?:\.\d+)?)\s*%/;
const RECOVERY_RE = /recovery|easy|float|spin out|reset|descent|warm|cool/i;

function listAdjustableStepPaths(
  nodes: StepNode[],
  includeRecovery: boolean,
): number[][] {
  const paths: number[][] = [];
  const walk = (list: StepNode[], prefix: number[]) => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i];
      if (node.kind === 'group') {
        if (/warm|cool/i.test(node.name)) continue;
        walk(node.steps, [...prefix, i]);
      } else {
        if (/warm|cool/i.test(node.label)) continue;
        if (!includeRecovery && RECOVERY_RE.test(node.label)) continue;
        if (PCT_RE.test(node.label)) {
          paths.push([...prefix, i]);
        }
      }
    }
  };
  walk(nodes, []);
  return paths;
}

function nudgeStepAtPath(
  nodes: StepNode[],
  path: number[],
  direction: 1 | -1,
  minEffort: AllowedEffort,
  maxEffort: AllowedEffort,
): { nextNodes: StepNode[]; changed: boolean } {
  let changed = false;
  const cloneAt = (list: StepNode[], depth: number): StepNode[] => {
    const idx = path[depth];
    return list.map((node, i) => {
      if (i !== idx) return node;
      if (depth < path.length - 1 && node.kind === 'group') {
        return { ...node, steps: cloneAt(node.steps, depth + 1) };
      }
      if (node.kind === 'step') {
        const match = PCT_RE.exec(node.label);
        if (!match) return node;
        const current = parseFloat(match[1]);
        const nextVal = stepEffort(current, direction, minEffort, maxEffort);
        if (nextVal !== current) {
          changed = true;
          return { ...node, label: node.label.replace(PCT_RE, `${nextVal}%`) };
        }
      }
      return node;
    });
  };
  const nextNodes = cloneAt(nodes, 0);
  return { nextNodes, changed };
}

/**
 * Calibrates active steps along the discrete ALLOWED_EFFORTS ladder
 * (50%, 70%, 90%, 100%, 120%, 130%) until the routine lands inside the requested band.
 */
function calibrateRoutineDifficulty(
  routine: TimerRoutine,
  target: DifficultyLevel,
): TimerRoutine {
  const band = targetFactorRange(target);
  let best = routine;
  let bestSummary = calculateTimerSummary(best);

  const passes: Array<{ includeRecovery: boolean; min: AllowedEffort; max: AllowedEffort }> = [
    {
      includeRecovery: false,
      min: target === 'EASY' ? 50 : 70,
      max: 130,
    },
    {
      includeRecovery: true,
      min: 50,
      max: 130,
    },
  ];

  for (const pass of passes) {
    const paths = listAdjustableStepPaths(best.steps, pass.includeRecovery);
    if (paths.length === 0) continue;

    for (let iter = 0; iter < 24; iter++) {
      if (
        bestSummary.activeDuration <= 0 ||
        difficultyLevelOf(bestSummary.difficultyFactor) === target
      ) {
        return best;
      }

      const direction: 1 | -1 =
        bestSummary.difficultyFactor < band.ideal ? 1 : -1;

      let bestCand: TimerRoutine | null = null;
      let bestCandSummary = bestSummary;
      let bestDist = Math.abs(bestSummary.difficultyFactor - band.ideal);

      for (const path of paths) {
        const { nextNodes, changed } = nudgeStepAtPath(
          best.steps,
          path,
          direction,
          pass.min,
          pass.max,
        );
        if (!changed) continue;
        const candidate: TimerRoutine = { ...best, steps: nextNodes };
        const candSummary = calculateTimerSummary(candidate);
        const inBand = difficultyLevelOf(candSummary.difficultyFactor) === target;
        const dist = Math.abs(candSummary.difficultyFactor - band.ideal);
        const bestInBand =
          bestCand !== null &&
          difficultyLevelOf(bestCandSummary.difficultyFactor) === target;

        if (
          (inBand && !bestInBand) ||
          (inBand === bestInBand && dist < bestDist)
        ) {
          bestCand = candidate;
          bestCandSummary = candSummary;
          bestDist = dist;
        }
      }

      if (!bestCand) break;
      best = bestCand;
      bestSummary = bestCandSummary;
    }
  }

  return best;
}

function formatDifficultyTitle(level: DifficultyLevel): string {
  switch (level) {
    case 'EASY':
      return 'Easy';
    case 'MODERATE':
      return 'Moderate';
    case 'HARD':
      return 'Hard';
    case 'VERY_HARD':
      return 'Very Hard';
  }
}

function buildAutoName(
  durationMinutes: number,
  difficulty: DifficultyLevel,
  usedStyles: WorkoutStyleId[],
): string {
  const unique = Array.from(new Set(usedStyles));
  const styleNames = unique
    .slice(0, 2)
    .map((id) => WORKOUT_STYLES.find((s) => s.id === id)?.shortName ?? id);
  const styleLabel =
    unique.length > 2
      ? `${styleNames.join(' + ')} Mix`
      : styleNames.join(' + ');
  return `${durationMinutes}m ${formatDifficultyTitle(difficulty)} • ${styleLabel}`;
}

export function generateWorkoutRoutine(config: GeneratorConfig): TimerRoutine {
  const seed = config.seed ?? Math.floor(Math.random() * 0xffffffff);
  const rng = createRng(seed);

  const totalMinutes = clamp(Math.round(config.durationMinutes), 10, 120);
  const warmupMinutes = clamp(
    Math.round(config.warmupMinutes),
    0,
    Math.floor(totalMinutes * 0.35),
  );
  const cooldownMinutes = clamp(
    Math.round(config.cooldownMinutes),
    0,
    Math.floor(totalMinutes * 0.35),
  );
  const mainBudgetSec = Math.max(
    180,
    (totalMinutes - warmupMinutes - cooldownMinutes) * 60,
  );
  const cd = config.countdownSeconds ?? 5;

  const pool: WorkoutStyleId[] =
    config.styles.length > 0
      ? [...config.styles]
      : WORKOUT_STYLES.map((s) => s.id);

  // Pick how many main blocks to weave together based on available time
  const desiredBlocks =
    mainBudgetSec < 600
      ? 1
      : mainBudgetSec < 1500
        ? Math.min(2, Math.max(1, pool.length))
        : mainBudgetSec < 2700
          ? Math.min(3, Math.max(2, pool.length))
          : Math.min(4, Math.max(2, pool.length));

  const shuffledPool = shuffle(rng, pool);
  const chosenStyles: WorkoutStyleId[] = [];
  for (let i = 0; i < desiredBlocks; i++) {
    chosenStyles.push(shuffledPool[i % shuffledPool.length]);
  }

  const interBlockRestSec = desiredBlocks > 1 ? (mainBudgetSec >= 1800 ? 150 : 120) : 0;
  const totalRestSec = interBlockRestSec * Math.max(0, desiredBlocks - 1);
  const perBlockBudget = Math.max(
    180,
    Math.floor((mainBudgetSec - totalRestSec) / desiredBlocks),
  );

  const steps: StepNode[] = [...buildWarmup(warmupMinutes, cd)];
  const usedStyles: WorkoutStyleId[] = [];

  for (let i = 0; i < chosenStyles.length; i++) {
    const style = chosenStyles[i];
    const block = buildBlock(style, perBlockBudget, config, rng);
    steps.push(block.node);
    usedStyles.push(block.style);
    if (i < chosenStyles.length - 1 && interBlockRestSec > 0) {
      steps.push(
        makeStep('Block Recovery 50% @85RPM Seated', interBlockRestSec, {
          countdown: cd,
        }),
      );
    }
  }

  // Fine-tune remaining time vs. target budget (add a finisher or trim/pad recovery)
  const mainUsedSec = steps
    .slice(warmupMinutes > 0 ? 1 : 0)
    .reduce(
      (acc, n) =>
        acc +
        (n.kind === 'step'
          ? Math.round(n.length / 1000)
          : computeGroupDurationSec(n)),
      0,
    );
  const gapSec = mainBudgetSec - mainUsedSec;
  if (gapSec >= 120) {
    // Add a short punchy finisher block matching the requested intensity
    const finisherInt = stepEffort(
      baseIntensityForDifficulty(config.difficulty),
      config.difficulty === 'EASY' ? 0 : 1,
      90,
      120,
    );
    const standFin = wantStanding(config.standing, rng, 0.6);
    if (gapSec >= 180) {
      steps.push(
        makeStep('Pre-Finisher Recovery 50% @85RPM Seated', 60, { countdown: cd }),
      );
      steps.push(
        makeStep(
          `Finisher ${finisherInt}% @${standFin ? 80 : 95}RPM ${positionTag(standFin)}`,
          gapSec - 60,
          { half: gapSec - 60 >= 120, countdown: cd },
        ),
      );
    } else {
      steps.push(
        makeStep(
          `Steady Finisher ${finisherInt}% @90RPM Seated`,
          gapSec,
          { countdown: cd },
        ),
      );
    }
  }

  steps.push(...buildCooldown(cooldownMinutes, cd));

  const actualDurationMin = Math.round(
    calculateTimerSummary({
      id: 'tmp',
      name: 'tmp',
      loop: 1,
      steps,
      startStep: null,
      endStep: null,
      more: { showNotif: true, notifCount: true, triggerTimerId: 0 },
      folderId: FOLDER_DEFAULT,
    }).totalDuration / 60_000,
  );

  const initial: TimerRoutine = {
    id: generateId('gen'),
    name:
      config.customName?.trim() ||
      buildAutoName(actualDurationMin || totalMinutes, config.difficulty, usedStyles),
    loop: 1,
    steps,
    startStep: null,
    endStep: null,
    more: { showNotif: true, notifCount: true, triggerTimerId: 0 },
    folderId: config.folderId ?? FOLDER_DEFAULT,
    source: 'generated',
  };

  return calibrateRoutineDifficulty(initial, config.difficulty);
}
