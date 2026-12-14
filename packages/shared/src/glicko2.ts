/**
 * Glicko-2 (Mark Glickman, "Example of the Glicko-2 system", 2012). Pure functions, no I/O.
 *
 * Tic Tac Time treats every rated game as its own rating period: both players are updated right
 * after the game, each against the other's pre-game rating.
 */

export interface Glicko2Rating {
  rating: number;
  /** Rating deviation. */
  rd: number;
  /** Volatility. */
  vol: number;
}

export const GLICKO2_DEFAULT: Readonly<Glicko2Rating> = { rating: 1500, rd: 350, vol: 0.06 };
/** System constant: how much volatility may change. 0.3–1.2 are sensible; 0.5 is common. */
export const GLICKO2_TAU = 0.5;
/** RD is kept within these bounds after each game (the floor keeps ratings from going stale). */
export const MAX_RD = 350;
export const MIN_RD = 45;
/** Ratings with an RD above this are provisional: shown as "1500?" and not ranked. */
export const PROVISIONAL_RD = 110;

const SCALE = 173.7178;
const EPSILON = 0.000001;

export interface Glicko2Result {
  opponent: Pick<Glicko2Rating, 'rating' | 'rd'>;
  /** 1 = win, 0.5 = draw, 0 = loss. */
  score: number;
}

const g = (phi: number): number => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const expected = (mu: number, muJ: number, phiJ: number): number =>
  1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));

/** One rating period for `player` with the given results (steps 2–8 of the paper). */
export function updateGlicko2(
  player: Glicko2Rating,
  results: readonly Glicko2Result[],
  tau = GLICKO2_TAU,
): Glicko2Rating {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.vol;

  if (results.length === 0) {
    // Step 6 only: an idle period just widens the deviation.
    return { ...player, rd: Math.sqrt(phi * phi + sigma * sigma) * SCALE };
  }

  const opps = results.map((r) => {
    const muJ = (r.opponent.rating - 1500) / SCALE;
    const phiJ = r.opponent.rd / SCALE;
    return { gJ: g(phiJ), e: expected(mu, muJ, phiJ), s: r.score };
  });

  // Step 3: estimated variance; step 4: estimated improvement.
  const v = 1 / opps.reduce((acc, o) => acc + o.gJ * o.gJ * o.e * (1 - o.e), 0);
  const sum = opps.reduce((acc, o) => acc + o.gJ * (o.s - o.e), 0);
  const delta = v * sum;

  // Step 5: new volatility (Illinois algorithm).
  const a = Math.log(sigma * sigma);
  const phi2 = phi * phi;
  const f = (x: number): number => {
    const ex = Math.exp(x);
    return (
      (ex * (delta * delta - phi2 - v - ex)) / (2 * (phi2 + v + ex) ** 2) - (x - a) / (tau * tau)
    );
  };
  let A = a;
  let B: number;
  if (delta * delta > phi2 + v) {
    B = Math.log(delta * delta - phi2 - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) k += 1;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPSILON) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  const newSigma = Math.exp(A / 2);

  // Steps 6–8.
  const phiStar = Math.sqrt(phi2 + newSigma * newSigma);
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const newMu = mu + newPhi * newPhi * sum;

  return { rating: newMu * SCALE + 1500, rd: newPhi * SCALE, vol: newSigma };
}

const clampRd = (r: Glicko2Rating): Glicko2Rating => ({
  ...r,
  rd: Math.min(MAX_RD, Math.max(MIN_RD, r.rd)),
});

/** Rates one decisive game: returns the winner's and loser's new ratings. */
export function rateGame(
  winner: Glicko2Rating,
  loser: Glicko2Rating,
): { winner: Glicko2Rating; loser: Glicko2Rating } {
  return {
    winner: clampRd(updateGlicko2(winner, [{ opponent: loser, score: 1 }])),
    loser: clampRd(updateGlicko2(loser, [{ opponent: winner, score: 0 }])),
  };
}

export const isProvisional = (rd: number): boolean => rd > PROVISIONAL_RD;

/** Display form: "1512", or "1500?" while provisional. */
export function formatRating(rating: number, provisional: boolean): string {
  return `${Math.round(rating)}${provisional ? '?' : ''}`;
}
