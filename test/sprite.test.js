import { describe, it, expect } from 'vitest';
import { project, poseOf } from '../src/ui/sprite.js';
import { offset } from '../src/engine/geo.js';

describe('sprite projection', () => {
  const pov = { heading: 0, pitch: 0, zoom: 1 };
  it('centres a target straight ahead, below the horizon', () => {
    const p = project(pov, 800, 600, 0, 20);
    expect(p.x).toBeCloseTo(400, 5);
    expect(p.feet).toBeGreaterThan(300);
  });
  it('moves right for targets to the right and hides them behind you', () => {
    expect(project(pov, 800, 600, 30, 20).x).toBeGreaterThan(400);
    expect(project(pov, 800, 600, 180, 20)).toBeNull();
  });
  it('draws closer people bigger', () => {
    expect(project(pov, 800, 600, 0, 10).height).toBeGreaterThan(project(pov, 800, 600, 0, 40).height);
  });
});

describe('sprite pose', () => {
  const viewer = { lat: 51.5, lng: -0.13 };
  const north = offset(viewer, 30, 0);
  it('shows the front when they face you, the back when they face away', () => {
    expect(poseOf({ ...north, facing: 180 }, viewer).pose).toBe('front');
    expect(poseOf({ ...north, facing: 0 }, viewer).pose).toBe('back');
  });
  it('shows a side view, facing the right way', () => {
    expect(poseOf({ ...north, facing: 90 }, viewer)).toEqual({ pose: 'side', flip: false }); // walking to our right
    expect(poseOf({ ...north, facing: 270 }, viewer)).toEqual({ pose: 'side', flip: true });
  });
});
