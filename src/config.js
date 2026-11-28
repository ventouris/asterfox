// Shared constants for Asterfox. Every module may import from here.
// Units: 1 unit ~ 1 meter. The fox is ~1.2 units tall.

export const LANES = [-2.2, 0, 2.2];     // x positions of the 3 lanes (index 0 = left)
export const LANE_WIDTH = 2.2;
export const TRACK_WIDTH = 7.4;          // full width of the running stage
export const TRACK_Y = 0;                // surface of the stage at z = 0

// The world scrolls toward the camera: an object that is `ahead` units in front
// of the fox sits at z = -ahead. The fox is always at z = 0.
export const VIEW_AHEAD = 170;           // spawn things when they are this far ahead
export const VIEW_BEHIND = 12;           // remove things once they are this far behind (z > VIEW_BEHIND)

// "Mini planet" curvature: the stage bends downward with distance, like it wraps
// over the planet below. Anything placed on the stage at depth z must add bendY(z)
// to its y and may tilt by bendAngle(z) around the x axis.
export const BEND_K = 0.0016;
export function bendY(z) { return z < 0 ? -BEND_K * z * z : 0; }
export function bendAngle(z) { return z < 0 ? Math.atan(2 * BEND_K * z) : 0; } // rotation.x to apply (negative z -> tilts forward/down)

// Fox physics (game.js owns these, other modules may read)
export const FOX = {
  halfWidth: 0.45,
  height: 1.3,          // standing hitbox height
  slideHeight: 0.6,     // hitbox height while sliding
  halfDepth: 0.5,
  jumpVelocity: 11.5,
  gravity: 32,          // multiplied by level.gravity
  slideTime: 0.75,
  laneChangeSpeed: 14,  // units / s toward the target lane
};

export const POWER = {
  ghostTime: 10,        // yellow star: run through obstacles
  boostTime: 5,         // red star: run faster (and smash obstacles)
  boostMultiplier: 1.7,
};

export const LIVES = 3;
export const HURT_INVULN = 1.6;          // seconds of blink after a hit

export const CAMERA = {
  fov: 62,
  pos: [0, 3.0, 6.3],
  lookAt: [0, 1.1, -8],
};

export const SAVE_KEY = 'asterfox-save-v1';
