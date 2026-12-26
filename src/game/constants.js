export const TABLE = {
  width: 12.0,
  halfW: 6.0,
  length: 20.0,
  halfL: 10.0,
  goalWidth: 3.8,
  wideGoalWidth: 5.4,
  goalDepth: 1.65,
  wallHeight: 1.55,
  cornerBevel: 1.35, // angled corner ramps keep ball out of dead corners
  ballRadius: 0.42,
  rodHeight: 1.15,
  playerHalfW: 0.34,
  playerHalfL: 0.24,
  playerReachZ: 0.78, // kicking sweep radius around rod axis
  maxBallSpeed: 29.0,
  minBallSpeedForTrail: 11.5,
  fixedDt: 1 / 60,
  subSteps: 4,
};

/**
 * 8-rod classic tabletop layout (GK 1, DEF 2, MID 4, FWD 3 per side).
 * Team 1 (Blue) defends +Z and attacks -Z.
 * Team 2 (Red) defends -Z and attacks +Z.
 */
export const ROD_LAYOUT = [
  { id: 0, team: 1, role: 'gk', z: 8.65, offsets: [0], maxSlide: 2.35 },
  { id: 1, team: 1, role: 'def', z: 6.1, offsets: [-2.15, 2.15], maxSlide: 2.45 },
  { id: 2, team: 2, role: 'fwd', z: 3.7, offsets: [-2.6, 0, 2.6], maxSlide: 2.1 },
  { id: 3, team: 1, role: 'mid', z: 1.35, offsets: [-3.4, -1.15, 1.15, 3.4], maxSlide: 1.75 },
  { id: 4, team: 2, role: 'mid', z: -1.35, offsets: [-3.4, -1.15, 1.15, 3.4], maxSlide: 1.75 },
  { id: 5, team: 1, role: 'fwd', z: -3.7, offsets: [-2.6, 0, 2.6], maxSlide: 2.1 },
  { id: 6, team: 2, role: 'def', z: -6.1, offsets: [-2.15, 2.15], maxSlide: 2.45 },
  { id: 7, team: 2, role: 'gk', z: -8.65, offsets: [0], maxSlide: 2.35 },
];

export const POWERUP_DEFS = [
  { id: 'thunder', label: 'Thunder Shot', icon: '⚡', color: '#38e8ff', duration: 8, desc: 'Next shot blasts at 1.85× speed' },
  { id: 'freeze', label: 'Freeze Rods', icon: '🧊', color: '#8ae8ff', duration: 4.2, desc: 'Locks opponent rods briefly' },
  { id: 'shield', label: 'Goal Shield', icon: '🛡️', color: '#45f59e', duration: 6.5, desc: 'Energy barrier blocks half your goal' },
  { id: 'twinball', label: 'Gold Ball', icon: '⚽', color: '#ffd54f', duration: 15, desc: 'Drops a bonus 2-point golden ball' },
  { id: 'magnet', label: 'Magnet Curve', icon: '🧲', color: '#ff66d9', duration: 7.5, desc: 'Curves shots toward rival goal' },
  { id: 'giant', label: 'Giant Keepers', icon: '↔️', color: '#ff9e40', duration: 7.5, desc: 'Widens your players by 1.5×' },
];

export const TWIST_DEFS = [
  { id: 'low_g', label: 'LOW-G FLOAT', icon: '🌙', color: '#6ae3ff', duration: 10, desc: 'Low friction & bouncy floaty shots' },
  { id: 'mag_vortex', label: 'MAG-CURVE PITCH', icon: '🌀', color: '#e175ff', duration: 10, desc: 'Center vortex bends ball trajectories' },
  { id: 'wide_goals', label: 'OVERDRIVE GOALS', icon: '🚨', color: '#ff6259', duration: 11, desc: 'Both goal mouths expand wide open' },
  { id: 'multiball', label: 'MULTIBALL FRENZY', icon: '🔥', color: '#ffbe3d', duration: 14, desc: 'Extra chrome ball enters play' },
];

export const DEFAULT_PHYSICS_TUNING = {
  speedMult: 1.0,
  kickPowerMult: 1.0,
  restitution: 0.84,
  friction: 0.992,
  twistIntervalSec: 22,
  powerupIntervalSec: 8.5,
};
