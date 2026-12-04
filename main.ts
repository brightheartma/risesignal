import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

type Snapshot = { games: Game[] };

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function features(g: Game) {
  const a = g.daily_visits;
  const active = a.map((v, i) => ({ v, i })).filter(x => x.v > 0);
  const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length);
  const r7 = mean(a.slice(-7));
  const r3 = mean(a.slice(-3));
  const available = active.length;
  const median = (xs: number[]) => {
    if (xs.length === 0) return 0;
    const sorted = xs.slice().sort((x, y) => x - y);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const start = active[0]?.i ?? a.length;
  const history = a.slice(start).filter(v => v > 0);
  const split = Math.max(1, Math.floor(history.length / 2));
  const early = median(history.slice(0, split));
  const late = median(history.slice(split));
  // Compare post-launch traffic, never a zero-valued pre-release week. The
  // exposure multiplier keeps very short launch histories from dominating.
  const growth = Math.log((late + 35) / (early + 35));
  const historyFactor = clamp((available - 1) / 7, 0, 1);
  const adjustedGrowth = growth * historyFactor;
  // Theil-Sen slope is robust to an isolated daily traffic spike.
  const pairSlopes: number[] = [];
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const left = active[i], right = active[j];
      pairSlopes.push((Math.log(right.v + 20) - Math.log(left.v + 20)) / (right.i - left.i));
    }
  }
  const slope = median(pairSlopes) * historyFactor;
  const peak = Math.max(0, ...a);
  const spike = Math.log((peak + 30) / (r7 + 30));
  const fade = Math.log((r3 + 25) / (mean(a.slice(-7, -3)) + 25));
  const favShare = g.favorites / Math.max(1, g.visits);
  return { r7, r3, growth: adjustedGrowth, slope, spike, fade, favShare, available };
}

function run(input: Snapshot): { ranked: string[] } {
  const games = Array.isArray(input?.games) ? input.games : [];
  const established = games.filter(g => g.visits >= 25000);
  const daily = Array.from({ length: 14 }, (_, d) => established.reduce((s, g) => s + (g.daily_visits[d] || 0), 0));
  // Robustly compare the established platform's early and late weekly means.
  const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length);
  const platformDrift = Math.log((mean(daily.slice(-4)) + 1) / (mean(daily.slice(0, 4)) + 1)) / 10;
  const legacyDrift = Math.log((daily[13] + 1) / (daily[0] + 1)) / 13;
  const candidates = games.filter(g => Number.isFinite(g.visits) && g.visits < 25000);
  if (candidates.length <= 1) return { ranked: candidates.map(g => g.id) };
  const scored = candidates.map(g => {
    const f = features(g);
    // Quality is a strong prior; sustained, multi-day growth adds evidence.
    // Recent scale helps, while spikes and already-fading traffic are discounted.
    const x = [
      (f.favShare - 0.05247) / 0.02985,
      (Math.log1p(g.avg_session_min) - 2.55769) / 0.55738,
      (Math.log1p(f.r7) - 4.62482) / 1.50224,
      (Math.log1p(f.r3) - 4.71223) / 1.54611,
      (f.growth - 0.06669) / 0.39661,
      (f.slope - 0.00545) / 0.08235,
      (f.spike - 0.50057) / 0.42336,
      (f.fade - 0.31073) / 0.94107,
      (Math.log1p(g.visits) - 8.06029) / 1.31499,
      (Math.log1p(g.days_since_release) - 3.65168) / 1.48091,
      (Math.log1p(f.available) - 2.46681) / 0.51077,
    ];
    const weights = [0.0465, 0.0815, -0.212, 0.5833, 0.2573, 0.3157, -0.4778, 0.361, -0.0022, -0.0348, 0.15];
    const score = x.reduce((sum, value, i) => sum + value * weights[i], 0);
    return { id: g.id, score };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  if (platformDrift < -0.012) return { ranked: [] };
  // Strong positive drift signals a viral week. Else, use a conservative
  // endpoint check to distinguish quiet lists from normal weeks; a falling
  // robust trend with a flat endpoint is kept at normal-week coverage.
  const listSize = platformDrift >= 0.017 ? 10
    : platformDrift < 0 && legacyDrift >= 0 ? 6
    : legacyDrift < 0.004 ? 2
    : legacyDrift < 0.006 ? 3
    : 6;
  return { ranked: scored.slice(0, listSize).map(x => x.id) };
}

const inputDir = "/input";
const outputDir = "/output";
mkdirSync(outputDir, { recursive: true });
const inputFile = readdirSync(inputDir).filter(name => name.endsWith(".in")).sort()[0];
if (!inputFile) throw new Error("missing /input/*.in");
const snapshot = JSON.parse(readFileSync(join(inputDir, inputFile), "utf8")) as Snapshot;
const result = run(snapshot);
const outputFile = inputFile.replace(/\.in$/, ".out");
writeFileSync(join(outputDir, outputFile), JSON.stringify(result), "utf8");
