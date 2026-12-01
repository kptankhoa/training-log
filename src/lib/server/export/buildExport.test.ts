// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildExport, type RawData } from './buildExport';

const now = new Date('2026-11-30T10:00:00.000Z');

function raw(overrides: Partial<RawData> = {}): RawData {
  return {
    days: {},
    exercises: [{ id: 'e1', name: 'Bench', deleted: false, type: 'weight', splitIds: ['s1'] }],
    tags: [{ id: 't1', name: 'Lifting', color: 'blue', deleted: false }],
    tasks: [{ id: 'k1', name: 'Stretch', deleted: false }],
    splits: [{ id: 's1', label: 'Push', sortOrder: 0, content: '# Push', color: 'red' }],
    generalRules: 'rules',
    coachPrompt: 'be brief',
    metrics: [],
    measurements: [],
    ...overrides,
  };
}

describe('buildExport', () => {
  it('resolves ids to names in day history', () => {
    const out = buildExport(
      raw({
        days: {
          '2026-11-01': {
            tags: ['t1'],
            label: '',
            note: '',
            tasks: ['k1'],
            splitIds: ['s1'],
            exercises: [{ exerciseId: 'e1', sets: [{ type: 'weight', weight: 60, reps: 8, equipment: 'dumbbell' }] }],
          },
        },
      }),
      now
    );
    expect(out.days[0]).toEqual({
      date: '2026-11-01',
      tags: ['Lifting'],
      label: '',
      note: '',
      tasksDone: ['Stretch'],
      splits: ['Push'],
      exercises: [{ name: 'Bench', sets: ['60×8 DB'] }],
    });
  });

  it('keeps names of soft-deleted catalog items in history but drops them from catalogs', () => {
    const out = buildExport(
      raw({
        exercises: [{ id: 'e2', name: 'Old Row', deleted: true }],
        tags: [{ id: 't2', name: 'Boxing', color: 'red', deleted: true }],
        tasks: [{ id: 'k2', name: 'Old task', deleted: true }],
        days: {
          '2026-10-01': {
            tags: ['t2'],
            label: '',
            note: '',
            tasks: ['k2'],
            exercises: [{ exerciseId: 'e2', sets: [] }],
          },
        },
      }),
      now
    );
    expect(out.days[0].exercises[0].name).toBe('Old Row');
    expect(out.days[0].tags).toEqual(['Boxing']);
    expect(out.days[0].tasksDone).toEqual(['Old task']);
    expect(out.exercises).toEqual([]);
    expect(out.tags).toEqual([]);
    expect(out.tasks).toEqual([]);
  });

  it('falls back to raw id for unknown references', () => {
    const out = buildExport(
      raw({ days: { '2026-11-01': { tags: ['nope'], label: '', note: '', splitIds: ['gone'] } } }),
      now
    );
    expect(out.days[0].splits).toEqual(['gone']);
    expect(out.days[0].tags).toEqual(['nope']);
  });

  it('formats legacy and non-weight sets', () => {
    const out = buildExport(
      raw({
        days: {
          '2026-11-01': {
            tags: [],
            label: '',
            note: '',
            exercises: [
              {
                exerciseId: 'e1',
                sets: [{ weight: 60, reps: 8 }, { type: 'bodyweight', reps: 20 }, { type: 'time', seconds: 45 }],
              },
            ],
          },
        },
      }),
      now
    );
    expect(out.days[0].exercises[0].sets).toEqual(['60×8', '×20', '45s']);
  });

  it('sorts days, metrics and measurements by date and splits by sortOrder', () => {
    const empty = { tags: [], label: '', note: '' };
    const out = buildExport(
      raw({
        days: { '2026-11-02': empty, '2026-10-15': empty, '2026-11-01': empty },
        splits: [
          { id: 'b', label: 'Pull', sortOrder: 2, content: '', color: 'blue' },
          { id: 'a', label: 'Push', sortOrder: 1, content: '', color: 'red' },
        ],
        metrics: [
          { id: '2026-11-02', weight: 80, muscleMass: 40, fatMass: 12, bfp: 15, score: 80 },
          { id: '2026-11-01', weight: 81, muscleMass: 40, fatMass: 12, bfp: 15, score: 80 },
        ],
        measurements: [{ id: '2026-11-03', waist: 80 }, { id: '2026-10-03', waist: 82 }],
      }),
      now
    );
    expect(out.days.map((d) => d.date)).toEqual(['2026-10-15', '2026-11-01', '2026-11-02']);
    expect(out.splits.map((s) => s.label)).toEqual(['Push', 'Pull']);
    expect(out.metrics.map((m) => m.id)).toEqual(['2026-11-01', '2026-11-02']);
    expect(out.measurements.map((m) => m.id)).toEqual(['2026-10-03', '2026-11-03']);
    expect(out.exportedAt).toBe('2026-11-30T10:00:00.000Z');
    expect(out.generalRules).toBe('rules');
  });

  it('defaults missing optional fields', () => {
    const out = buildExport(
      raw({
        exercises: [{ id: 'e1', name: 'Bench', deleted: false }],
        days: { '2026-11-01': { tags: [], label: 'L', note: 'n' } },
      }),
      now
    );
    expect(out.exercises).toEqual([{ name: 'Bench', type: 'weight', singleArm: false, splits: [] }]);
    expect(out.tags).toEqual([{ name: 'Lifting', color: 'blue', subscriptionPeriods: [] }]);
    expect(out.tasks).toEqual(['Stretch']);
    expect(out.days[0]).toEqual({
      date: '2026-11-01',
      tags: [],
      label: 'L',
      note: 'n',
      tasksDone: [],
      splits: [],
      exercises: [],
    });
  });
});
