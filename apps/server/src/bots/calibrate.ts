// `pnpm bots:calibrate [games]`: plays the ladder-bot move policy against reference players
// (random, greedy win/block, depth-limited minimax) with no clocks and prints win rates.
// Tune BASE_STRENGTH in policy.ts with it. Seeded: the same run gives the same numbers.
import { playMatch, type Player } from './calibration.js';
import {
  BASE_STRENGTH,
  chooseMove,
  greedyMove,
  minimaxMove,
  randomMove,
  scaledStrength,
} from './policy.js';
import { BOT_STRENGTH_FACTORS } from './config.js';

const games = Number(process.argv[2] ?? 1000);
const minimaxGames = Math.min(games, 200);

const refs: [string, Player, number][] = [
  ['random', randomMove, games],
  ['greedy (win/block)', greedyMove, games],
  ['minimax (depth 7)', (p, r) => minimaxMove(p, r, 7), minimaxGames],
];

const pct = (n: number, d: number): string => `${((100 * n) / d).toFixed(1)}%`.padStart(6);

const variants: [string, number][] = [
  ['base', 1],
  ['weakest', Math.max(...BOT_STRENGTH_FACTORS)],
  ['strongest', Math.min(...BOT_STRENGTH_FACTORS)],
];

console.log(`Bot policy ${JSON.stringify(BASE_STRENGTH)}; colours alternate; no clocks.\n`);
for (const [label, factor] of variants) {
  const s = scaledStrength(factor);
  const bot: Player = (p, r) => chooseMove(p, s, r);
  console.log(`${label} bot (error factor ${factor}):`);
  for (const [name, ref, n] of refs) {
    const t0 = performance.now();
    const m = playMatch(bot, ref, n, 42);
    const ms = Math.round(performance.now() - t0);
    console.log(
      `  vs ${name.padEnd(20)} bot ${pct(m.a, n)}  ref ${pct(m.b, n)}  unfinished ${pct(m.unfinished, n)}  (${n} games, ${ms} ms)`,
    );
  }
}
console.log('\nReference check:');
for (const [name, a, b] of [
  ['greedy vs random', greedyMove, randomMove],
  ['minimax vs greedy', (p, r) => minimaxMove(p, r, 7), greedyMove],
] as [string, Player, Player][]) {
  const m = playMatch(a, b, minimaxGames, 7);
  console.log(
    `  ${name.padEnd(20)} ${pct(m.a, m.games)} : ${pct(m.b, m.games)}  unfinished ${pct(m.unfinished, m.games)}`,
  );
}
