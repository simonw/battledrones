/** Afterglow uses tiles and seconds. Positive Y points south, as in the RTS. */
export interface Point { x: number; y: number }
export interface Input extends Point { dash: boolean; nova: boolean }
export type EnemyKind = "wasp" | "stinger" | "mastodon" | "mortar" | "goliath" | "scout";
export interface Enemy extends Point {
  id: number;
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  radius: number;
  /** Radians, 0 east, pi/2 south */
  angle: number;
}
export interface Shot extends Point {
  id: number;
  vx: number;
  vy: number;
  radius: number;
  hostile: boolean;
}
export interface Warning extends Point {
  radius: number;
  remaining: number;
  duration: number;
}
export interface Shard extends Point { id: number; value: number }
export interface Upgrade {
  id: string;
  name: string;
  description: string;
}
export interface Pilot extends Point {
  hp: number;
  maxHp: number;
  /** Facing (movement) and auto-fire target angle, radians as for Enemy */
  angle: number;
  aim: number;
  dashTime: number;
  /** Both 0..1, ready at 1 */
  dash: number;
  nova: number;
  level: number;
  xp: number;
  nextXp: number;
}
export interface Run {
  pilot: Pilot;
  enemies: Enemy[];
  shots: Shot[];
  warnings: Warning[];
  shards: Shard[];
  /** Seconds survived */
  time: number;
  kills: number;
  score: number;
  combo: number;
  bestCombo: number;
  escorts: number;
  upgrades: Upgrade[];
  /** Nonempty iff simulation is frozen for level-up */
  choices: Upgrade[];
  result: "won" | "lost" | null;
}
export interface Effect extends Point {
  kind: "fire" | "hit" | "hurt" | "kill" | "nova" | "dash" | "pickup" | "boss" | "heal" | "blast" | "chain" | "escort" | "intercept";
  /** Optional size in tiles, end of a beam, or score points for a kill */
  radius?: number;
  to?: Point;
  points?: number;
  /** Beam endpoints, or the enemy at a hit or kill. Fire starts at the pilot. */
  sourceKind?: EnemyKind;
  targetKind?: EnemyKind;
}
