import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';

const { save, init } = vi.hoisted(() => ({ save: vi.fn(), init: vi.fn(() => () => {}) }));
vi.mock('$lib/stores/coachPrompt', async () => {
  const { readable } = await import('svelte/store');
  return { coachPrompt: readable('old'), coachPromptLoading: readable(false), initCoachPrompt: init, saveCoachPrompt: save };
});

import CoachPrompt from './CoachPrompt.svelte';

describe('CoachPrompt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    save.mockResolvedValue(undefined);
  });

  it('loads the saved prompt and saves an edit', async () => {
    const { container, getByText } = render(CoachPrompt, { userId: 'u1' });
    expect(init).toHaveBeenCalledWith('u1');
    const box = container.querySelector('textarea')!;
    expect(box.value).toBe('old');
    expect(getByText('Save')).toBeDisabled();
    await fireEvent.input(box, { target: { value: 'new' } });
    await fireEvent.click(getByText('Save'));
    expect(save).toHaveBeenCalledWith('u1', 'new');
  });
});
