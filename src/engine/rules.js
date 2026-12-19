// Every tuning knob for v1 lives here, so balancing a playtest is a one-file change.
export const RULES = {
  turnLimit: 30, // Chaser wins if the Runner hasn't escaped by the end of this turn
  sightRange: 50, // metres: max distance you can spot your opponent
  viewCone: 60, // degrees either side of your facing that you can see
  nearSight: 12, // metres: closer than this you always notice each other
  straightTolerance: 25, // degrees: how far off a street's axis still counts as "same street"
  hearRange: 80, // metres: footsteps are heard (out of sight) within this range
  tagRange: 18, // metres: a tag lands if the Runner ends the turn this close and in line
  catchRange: 6, // metres: ending a turn this close (or on the same spot) is an automatic catch
  escapeRadius: 15, // metres: Runner escapes by ending a turn this close to the escape point
  pingEvery: 5, // every N turns the Chaser gets a fuzzy fix on the Runner
  pingFuzz: 40, // metres: how far the fuzzy fix can be from the real spot
  setup: {
    // Distances from the arena centre (metres) used to place the start points.
    escapeFromCentre: 75,
    runnerFromCentre: 75,
    chaserFromCentre: 100,
    snapRadius: 60,
  },
};
