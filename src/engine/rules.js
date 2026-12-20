// Every tuning knob for v1 lives here, so balancing a playtest is a one-file change.
export const RULES = {
  turnLimit: 30, // Chaser wins if the Runner hasn't escaped by the end of this turn
  sightRange: 50, // metres: max distance you can spot your opponent
  // Degrees either side of your facing that you can see. 180 = all round: Street View
  // lets you look anywhere, so anyone in line of sight is drawn wherever they are.
  viewCone: 180,
  nearSight: 12, // metres: closer than this you always notice each other
  straightTolerance: 25, // degrees: how far off a street's axis still counts as "same street"
  hearRange: 80, // metres: footsteps are heard (out of sight) within this range
  tagRange: 18, // metres: a tag lands if the Runner ends the turn this close and in line
  catchRange: 6, // metres: ending a turn this close (or on the same spot) is an automatic catch
  escapeRadius: 15, // metres: Runner escapes by ending a turn this close to the escape point
  pingEvery: 5, // every N turns the Chaser gets a fuzzy fix on the Runner
  pingEveryFrequent: 3, // ...with the 'exit compass + frequent tip-offs' option on
  pingFuzz: 40, // metres: how far the fuzzy fix can be from the real spot
  duel: {
    hits: 3, // hits you can take
    turnLimit: 40, // then the player with more health left wins
    pingEvery: 4, // both players get a rough fix on each other this often
    surpriseAngle: 110, // caught from behind if they face more than this far away from you
    sureShot: 15, // metres: shots always hit this close
    longShot: 60, // metres: shots hit only minShot of the time this far away (or further)
    minShot: 0.35,
    meleeRange: 18, // Charge tackles if you're within this, on the same spot or the next one
  },
  setup: {
    // Distances from the arena centre (metres) used to place the start points.
    // Runner and Chaser start about 60 m apart (within earshot), exit about 100 m from the Runner.
    escapeFromCentre: 60,
    runnerFromCentre: 40,
    chaserFromCentre: 45,
    snapRadius: 60,
    duelFromCentre: 50, // duellists start about 100 m apart, on opposite sides
  },
};
