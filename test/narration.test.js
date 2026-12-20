import { describe, it, expect } from 'vitest';
import { storyLine } from '../src/ui/narration.js';

describe('story lines', () => {
  it('fits the moment and the role', () => {
    expect(['Run!', 'They\'ve seen you. Don\'t look back.', 'Eyes on you. Move.', 'Your stomach drops. They\'re here.']).toContain(
      storyLine({ role: 'runner', events: [{ type: 'spotted' }], turn: 3 }),
    );
    expect(storyLine({ role: 'chaser', events: [{ type: 'tagMissed' }, { type: 'spotted' }], turn: 3 })).toMatch(/air|jacket|twist/);
    expect(storyLine({ role: 'runner', events: [], turn: 3, escapeDistance: 20 })).toMatch(/exit|freedom|Almost/);
  });
  it('is stable for a turn and says nothing at the start or end', () => {
    const a = storyLine({ role: 'chaser', events: [], turn: 4, seed: 9 });
    expect(storyLine({ role: 'chaser', events: [], turn: 4, seed: 9 })).toBe(a);
    expect(storyLine({ role: 'runner', events: [{ type: 'start' }] })).toBeNull();
    expect(storyLine({ role: 'runner', events: [{ type: 'gameOver' }] })).toBeNull();
  });
});
