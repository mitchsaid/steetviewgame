// One line of story after each turn, gamebook style: "Safe for now..."
// The line depends on what just happened and who you are. It is picked with a
// per-turn seed, so it doesn't flicker on re-render and rarely repeats back to back.

const LINES = {
  spotted: {
    runner: ['Run!', 'They\'ve seen you. Don\'t look back.', 'Eyes on you. Move.', 'Your stomach drops. They\'re here.'],
    chaser: ['There! Don\'t lose them.', 'Got you in sight.', 'Now it\'s a race.', 'That\'s them. No mistake.'],
  },
  tagMissed: {
    chaser: ['Your fingers close on air.', 'So close you felt their jacket.', 'They twist away at the last second.'],
  },
  tagDodged: {
    runner: ['Too close. Far too close.', 'A hand brushes your shoulder. You keep going.', 'You duck, and they grab nothing.'],
  },
  lost: {
    runner: ['You slip round the corner. Gone.', 'Out of sight. Keep it that way.', 'You melt into the side streets.'],
    chaser: ['Gone. Think. Where would they go?', 'They\'ve vanished round a corner.', 'Lost them. For now.'],
  },
  footsteps: {
    runner: ['A dog starts barking behind you.', 'Was that a shadow?', 'Your heart is pounding.', 'Someone is walking quickly. Not you.', 'A shutter rattles somewhere close.'],
    chaser: ['Fresh footprints in a puddle.', 'A pigeon scatters up ahead.', 'Hurried steps echo off the walls.', 'Someone is breathing hard nearby.', 'A door bangs. They\'re close.'],
  },
  ping: {
    chaser: ['A witness points down the street.', 'A shopkeeper saw someone running.', 'Your phone buzzes: a tip.'],
  },
  pinged: {
    runner: ['Someone\'s talking about you...', 'A shopkeeper watches you a little too long.', 'You hear your description on a stranger\'s phone.'],
  },
  standoff: {
    chaser: ['Time slows down.', 'Neither of you blinks.', 'Your hand twitches. So does theirs.', 'Somewhere, a bell starts to ring.'],
  },
  breakaway: {
    chaser: ['Cover. Breathe. Think.', 'You hit the ground and roll.', 'Not today.'],
  },
  nearEscape: {
    runner: ['Almost there. Don\'t blow it now.', 'You can almost smell freedom.', 'The exit is just ahead.'],
  },
  lateGame: {
    runner: ['Time is running out.', 'Not much longer. Move.', 'The light is fading.'],
    chaser: ['Hurry. They\'re slipping away.', 'Time\'s nearly up.', 'Now or never.'],
  },
  fled: {
    runner: ['Footsteps fade into the alleys.', 'A door slams somewhere. The street is empty again.', 'Gone, for now.'],
    chaser: ['Footsteps fade into the alleys.', 'A door slams somewhere. The street is empty again.', 'Gone, for now.'],
  },
  stalk: {
    runner: ['Steel glints under the lamp.', 'Your footsteps sound too loud.', 'Somewhere a window slams. Neither of you looks.'],
    chaser: ['Steel glints under the lamp.', 'Your footsteps sound too loud.', 'Somewhere a window slams. Neither of you looks.'],
  },
  stillStandoff: {
    runner: ['Neither of you blinks.', 'Your heart hammers. They\'re still there.', 'The street holds its breath.'],
    chaser: ['Neither of you blinks.', 'Your heart hammers. They\'re still there.', 'The street holds its breath.'],
  },
  quiet: {
    runner: ['Safe for now...', 'Your footsteps echo off the shutters.', 'A scooter buzzes past. Nobody follows.', 'You catch your breath in a doorway.', 'Church bells ring somewhere. Nothing else.', 'So far, so good.'],
    chaser: ['The street is empty. Too empty.', 'Somewhere out there, they\'re running.', 'A café owner shrugs at you.', 'Nothing. Keep looking.', 'A cat watches you pass.', 'Quiet. Too quiet.'],
  },
};

const PRIORITY = ['standoff', 'fled', 'stalk', 'stillStandoff', 'breakaway', 'tagMissed', 'tagDodged', 'spotted', 'lost', 'footsteps', 'ping', 'pinged'];

/** Pick the story line for this turn, or null if there's nothing to say (e.g. game over). */
export function storyLine({ role, events = [], turn = 1, turnLimit = 30, escapeDistance = null, seed = 1 }) {
  const types = new Set(events.map((e) => e.type));
  if (types.has('gameOver') || types.has('start')) return null;
  let key = PRIORITY.find((k) => types.has(k) && LINES[k][role]);
  if (!key && role === 'runner' && escapeDistance !== null && escapeDistance <= 35) key = 'nearEscape';
  if (!key && turnLimit - turn < 5) key = 'lateGame';
  if (!key) key = 'quiet';
  const options = LINES[key][role];
  return options[hash(seed, turn, key) % options.length];
}

function hash(seed, turn, key) {
  let h = (seed * 31 + turn * 7919) >>> 0;
  for (const c of key) h = (Math.imul(h ^ c.charCodeAt(0), 16777619) + turn) >>> 0;
  return h;
}
