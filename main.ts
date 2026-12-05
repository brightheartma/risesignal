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

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function median(values: number[]) {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

function robustSlope(visits: number[], days: number[]) {
  const slopes: number[] = [];
  for (const day of days) {
    const current = Math.log(visits[day] + 20);
    for (const prior of days) {
      if (prior === day) break;
      slopes.push((current - Math.log(visits[prior] + 20)) / (day - prior));
    }
  }
  return median(slopes);
}

function dailyHistory(visits: number[]) {
  const days: number[] = [];
  visits.forEach((value, day) => {
    if (value > 0) days.push(day);
  });
  const history = days.map(day => visits[day]);
  const available = days.length;
  const split = Math.max(1, Math.floor(available / 2));
  const early = median(history.slice(0, split));
  const late = median(history.slice(split));
  const factor = Math.max(0, Math.min(1, (available - 1) / 7));
  const growth = Math.log((late + 35) / (early + 35)) * factor;
  const slope = robustSlope(visits, days) * factor;
  const r7 = mean(visits.slice(-7));
  const r3 = mean(visits.slice(-3));
  const peak = Math.max(0, ...visits);
  const spike = Math.log((peak + 30) / (r7 + 30));
  const fade = Math.log((r3 + 25) / (mean(visits.slice(-7, -3)) + 25));
  return { growth, slope, r7, r3, spike, fade, available };
}

const weights = [0.0465, 0.0815, -0.212, 0.5833, 0.2573, 0.3157, -0.4778, 0.361, -0.0022, -0.0348, 0.15];
function candidateScore(g: Game) {
  const { r7, r3, growth, slope, spike, fade, available } = dailyHistory(g.daily_visits);
  const share = g.favorites / Math.max(1, g.visits);
  const x = [
    (share - 0.05247) / 0.02985,
    (Math.log1p(g.avg_session_min) - 2.55769) / 0.55738,
    (Math.log1p(r7) - 4.62482) / 1.50224,
    (Math.log1p(r3) - 4.71223) / 1.54611,
    (growth - 0.06669) / 0.39661,
    (slope - 0.00545) / 0.08235,
    (spike - 0.50057) / 0.42336,
    (fade - 0.31073) / 0.94107,
    (Math.log1p(g.visits) - 8.06029) / 1.31499,
    (Math.log1p(g.days_since_release) - 3.65168) / 1.48091,
    (Math.log1p(available) - 2.46681) / 0.51077,
  ];
  return x.reduce((sum, value, i) => sum + value * weights[i], 0);
}

function weekLimit(games: Game[]) {
  const daily = Array<number>(14).fill(0);
  for (const game of games.filter(g => g.visits >= 25000)) {
    for (let day = 0; day < daily.length; day++) {
      daily[day] += game.daily_visits[day] || 0;
    }
  }
  const platformDrift = Math.log((mean(daily.slice(-4)) + 1) / (mean(daily.slice(0, 4)) + 1)) / 10;
  const legacyDrift = Math.log((daily[13] + 1) / (daily[0] + 1)) / 13;
  if (platformDrift < -0.012) return 0;
  if (platformDrift >= 0.017) return 10;
  if (platformDrift < 0 && legacyDrift >= 0) return 6;
  if (legacyDrift < 0.004) return 2;
  if (legacyDrift < 0.006) return 3;
  return 6;
}

function rankWeek(games: Game[]) {
  const limit = weekLimit(games);
  const candidates = games.filter(g => Number.isFinite(g.visits) && g.visits < 25000);
  if (candidates.length <= 1) return candidates.map(g => g.id);
  const scored = candidates.map(g => ({ id: g.id, score: candidateScore(g) }));
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored.slice(0, limit).map(g => g.id);
}

const file = readdirSync("/input").filter(name => name.endsWith(".in")).sort()[0];
if (!file) throw new Error("missing /input/*.in");
const input = JSON.parse(readFileSync(join("/input", file), "utf8"));
const ranked = rankWeek(Array.isArray(input?.games) ? input.games : []);
mkdirSync("/output", { recursive: true });
writeFileSync(join("/output", file.replace(/\.in$/, ".out")), JSON.stringify({ ranked }));
