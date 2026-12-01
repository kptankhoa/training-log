import {
  formatSet,
  type BodyMeasurement,
  type BodyMeasurementEntry,
  type DailyTask,
  type DayEntry,
  type Exercise,
  type ExerciseType,
  type Split,
  type SubscriptionPeriod,
  type TrainingTag,
} from '$lib/types';

export interface RawData {
  days: Record<string, DayEntry>; // key = YYYY-MM-DD
  exercises: Exercise[];
  tags: TrainingTag[];
  tasks: DailyTask[];
  splits: Split[];
  generalRules: string;
  coachPrompt: string;
  metrics: BodyMeasurement[]; // Firestore 'metrics'
  measurements: BodyMeasurementEntry[]; // Firestore 'measurements'
}

export interface AgentExport {
  exportedAt: string;
  generalRules: string;
  coachPrompt: string;
  splits: { label: string; color: string; content: string }[];
  exercises: { name: string; type: ExerciseType; singleArm: boolean; splits: string[] }[];
  tags: { name: string; color: string; subscriptionPeriods: SubscriptionPeriod[] }[];
  tasks: string[];
  days: {
    date: string;
    tags: string[];
    label: string;
    note: string;
    tasksDone: string[];
    splits: string[];
    exercises: { name: string; sets: string[] }[];
  }[];
  metrics: BodyMeasurement[];
  measurements: BodyMeasurementEntry[];
}

const byId = <T extends { id: string }>(a: T, b: T) => a.id.localeCompare(b.id);

export function buildExport(raw: RawData, now: Date): AgentExport {
  // Lookups include soft-deleted items so old history keeps its names; unknown ids fall back to the id.
  const namer = (pairs: [string, string][]) => {
    const m = new Map(pairs);
    return (ids: string[] = []) => ids.map((id) => m.get(id) ?? id);
  };
  const exerciseName = namer(raw.exercises.map((e) => [e.id, e.name]));
  const tagName = namer(raw.tags.map((t) => [t.id, t.name]));
  const taskName = namer(raw.tasks.map((t) => [t.id, t.name]));
  const splitName = namer(raw.splits.map((s) => [s.id, s.label]));

  return {
    exportedAt: now.toISOString(),
    generalRules: raw.generalRules,
    coachPrompt: raw.coachPrompt,
    splits: [...raw.splits]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(({ label, color, content }) => ({ label, color, content })),
    exercises: raw.exercises
      .filter((e) => !e.deleted)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({
        name: e.name,
        type: e.type ?? 'weight',
        singleArm: e.singleArm ?? false,
        splits: splitName(e.splitIds),
      })),
    tags: raw.tags
      .filter((t) => !t.deleted)
      .map((t) => ({ name: t.name, color: t.color, subscriptionPeriods: t.subscriptionPeriods ?? [] })),
    tasks: raw.tasks.filter((t) => !t.deleted).map((t) => t.name),
    days: Object.keys(raw.days)
      .sort()
      .map((date) => {
        const d = raw.days[date];
        return {
          date,
          tags: tagName(d.tags),
          label: d.label ?? '',
          note: d.note ?? '',
          tasksDone: taskName(d.tasks),
          splits: splitName(d.splitIds),
          exercises: (d.exercises ?? []).map((x) => ({
            name: exerciseName([x.exerciseId])[0],
            sets: x.sets.map(formatSet),
          })),
        };
      }),
    metrics: [...raw.metrics].sort(byId),
    measurements: [...raw.measurements].sort(byId),
  };
}
