/**
 * Lightweight FSRS-4.5 scheduler for Kaoyan mistake spaced repetition.
 * Pure ES module — runs identically in Android WebView and Node.js.
 */

export const INITIAL_STABILITY = Object.freeze({
  1: 1.0, // Again
  2: 2.5, // Hard
  3: 5.0, // Good
  4: 9.0, // Easy
});

export const INITIAL_DIFFICULTY = Object.freeze({
  1: 7.8,
  2: 6.5,
  3: 5.0,
  4: 3.5,
});

export const RATING_LABELS = Object.freeze({
  1: "Again",
  2: "Hard",
  3: "Good",
  4: "Easy",
});

export function clamp(val, low, high) {
  return Math.max(low, Math.min(high, val));
}

/**
 * Deterministic round-half-to-even (banker's rounding) for FSRS stability & intervals.
 */
export function pyRound(value, digits = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return num;
  const factor = digits === 0 ? 1 : Math.pow(10, digits);
  const scaled = num * factor;
  const floor = Math.floor(scaled);
  const diff = scaled - floor;
  const eps = 1e-12;
  let rounded;
  if (Math.abs(diff - 0.5) <= eps) {
    rounded = floor % 2 === 0 ? floor : floor + 1;
  } else {
    rounded = Math.round(scaled);
  }
  const out = digits === 0 ? rounded : rounded / factor;
  return Object.is(out, -0) ? 0 : out;
}

/**
 * Format a Date (default: local today) as YYYY-MM-DD.
 */
export function todayStr(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseIsoDateUtc(dateStr) {
  if (!dateStr || typeof dateStr !== "string") return null;
  const m = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return ms;
}

/**
 * Add `days` calendar days to an ISO `YYYY-MM-DD` string.
 */
export function addDays(dateStr, days) {
  const baseMs = parseIsoDateUtc(dateStr);
  if (baseMs === null) {
    throw new Error(`Invalid ISO date string: ${dateStr}`);
  }
  const target = new Date(baseMs + Math.trunc(Number(days) || 0) * 86400000);
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, "0");
  const d = String(target.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Return integer day difference `dateStrB - dateStrA`.
 */
export function daysBetween(dateStrA, dateStrB) {
  const a = parseIsoDateUtc(dateStrA);
  const b = parseIsoDateUtc(dateStrB);
  if (a === null || b === null) {
    throw new Error(`Invalid ISO date string(s): ${dateStrA}, ${dateStrB}`);
  }
  return Math.round((b - a) / 86400000);
}

/**
 * Map score/maxScore percentage to FSRS rating (1-4) and traffic-light status.
 * Maps exam score rate to FSRS rating & traffic-light status:
 *   < 60%   -> rating 1 (Again), 🔴 红灯
 *   60-73%  -> rating 2 (Hard),  🟡 黄灯
 *   74-89%  -> rating 3 (Good),  🟡 黄灯
 *   >= 90%  -> rating 4 (Easy),  🟢 绿灯
 */
export function scoreToRatingAndStatus(score, maxScore = 15.0) {
  const maxS = Number(maxScore);
  if (!Number.isFinite(maxS) || maxS <= 0) {
    throw new Error("max_score must be positive");
  }
  const s = Number(score);
  const ratio = clamp(s / maxS, 0.0, 1.0);
  const pct = ratio * 100.0;
  let rating;
  let status;
  let light;
  if (pct < 60.0) {
    rating = 1;
    status = "🔴 红灯";
    light = "red";
  } else if (pct < 74.0) {
    rating = 2;
    status = "🟡 黄灯";
    light = "yellow";
  } else if (pct < 90.0) {
    rating = 3;
    status = "🟡 黄灯";
    light = "yellow";
  } else {
    rating = 4;
    status = "🟢 绿灯";
    light = "green";
  }
  return {
    rating,
    rating_label: RATING_LABELS[rating],
    status,
    light,
    ratio,
    score_rate: pyRound(ratio * 100.0, 1),
  };
}

function statusFromRating(rating) {
  if (rating <= 1) return "🔴 红灯";
  if (rating <= 3) return "🟡 黄灯";
  return "🟢 绿灯";
}

function formatScoreValue(val) {
  const n = Number(val);
  return Math.abs(n % 1) < 1e-12 ? Math.round(n) : pyRound(n, 2);
}

/**
 * Compute updated FSRS scheduling state.
 *
 * Supports two calling conventions:
 * 1) Options object:
 *    `computeFsrs({ score, maxScore = 15, stability = null, difficulty = null, reps = 0, lapses = 0, today = null, lastReview = null, rating = null, elapsedDays = null })`
 * 2) Positional low-level form:
 *    `computeFsrs(stability, difficulty, reps, lapses, rating, elapsedDays)`
 */
export function computeFsrs(arg0, difficultyArg, repsArg, lapsesArg, ratingArg, elapsedDaysArg) {
  let score = null;
  let maxScore = 15.0;
  let stability = null;
  let difficulty = null;
  let reps = 0;
  let lapses = 0;
  let today = null;
  let lastReview = null;
  let rating = null;
  let elapsedDays = null;

  if (arg0 !== null && typeof arg0 === "object" && !Array.isArray(arg0)) {
    score = arg0.score !== undefined ? Number(arg0.score) : null;
    maxScore = arg0.maxScore !== undefined ? Number(arg0.maxScore) : (arg0.max_score !== undefined ? Number(arg0.max_score) : 15.0);
    stability = arg0.stability !== undefined && arg0.stability !== null ? Number(arg0.stability) : null;
    difficulty = arg0.difficulty !== undefined && arg0.difficulty !== null ? Number(arg0.difficulty) : null;
    reps = Number(arg0.reps || 0);
    lapses = Number(arg0.lapses || 0);
    today = arg0.today || null;
    lastReview = arg0.lastReview || arg0.last_review || null;
    rating = arg0.rating !== undefined && arg0.rating !== null ? Number(arg0.rating) : null;
    elapsedDays = arg0.elapsedDays !== undefined && arg0.elapsedDays !== null ? Number(arg0.elapsedDays) : null;
  } else {
    stability = arg0 !== undefined && arg0 !== null ? Number(arg0) : null;
    difficulty = difficultyArg !== undefined && difficultyArg !== null ? Number(difficultyArg) : null;
    reps = Number(repsArg || 0);
    lapses = Number(lapsesArg || 0);
    rating = Number(ratingArg || 3);
    elapsedDays = elapsedDaysArg !== undefined && elapsedDaysArg !== null ? Number(elapsedDaysArg) : null;
  }

  const todayIso = today ? String(today) : todayStr();
  let status;
  let ratio = null;

  if (score !== null && Number.isFinite(score)) {
    const mapped = scoreToRatingAndStatus(score, maxScore);
    if (rating === null) rating = mapped.rating;
    status = mapped.status;
    ratio = mapped.ratio;
  } else {
    rating = clamp(Math.round(Number(rating) || 1), 1, 4);
    status = statusFromRating(rating);
  }

  const isFirst = reps <= 0 || stability === null || stability <= 0 || difficulty === null;

  let newD;
  let newS;
  let newReps;
  let newLapses;
  let interval;

  if (isFirst) {
    newD = INITIAL_DIFFICULTY[rating];
    newS = INITIAL_STABILITY[rating];
    newReps = Math.max(0, reps) + 1;
    newLapses = Math.max(0, lapses) + (rating === 1 ? 1 : 0);
    if (rating === 1) interval = 1;
    else if (rating === 2) interval = 2;
    else if (rating === 3) interval = 5;
    else interval = 9;
  } else {
    let elapsed;
    if (elapsedDays !== null && Number.isFinite(elapsedDays)) {
      elapsed = elapsedDays;
    } else if (lastReview) {
      elapsed = daysBetween(lastReview, todayIso);
    } else {
      elapsed = Math.max(1, pyRound(stability));
    }
    elapsed = Math.max(0, elapsed);

    const retrievability = Math.pow(1.0 + elapsed / (9.0 * Math.max(stability, 0.1)), -1.0);
    const deltaDMap = { 1: 1.4, 2: 0.55, 3: -0.15, 4: -0.85 };
    const deltaD = deltaDMap[rating];
    newD = clamp(0.92 * (difficulty + deltaD) + 0.08 * 5.0, 1.0, 10.0);
    newReps = reps + 1;

    if (rating === 1) {
      newLapses = lapses + 1;
      newS = pyRound(clamp(0.45 * Math.pow(stability, 0.35), 1.0, 3.0), 2);
      interval = Math.max(1, Math.min(3, pyRound(newS)));
    } else {
      newLapses = lapses;
      const hardPenalty = rating === 2 ? 0.72 : 1.0;
      const easyBonus = rating === 4 ? 1.35 : 1.0;
      let growth =
        1.0 +
        0.38 *
          (11.0 - newD) *
          Math.pow(Math.max(stability, 0.5), -0.18) *
          (Math.exp(0.85 * (1.0 - retrievability)) - 0.15) *
          hardPenalty *
          easyBonus;
      growth = Math.max(rating >= 3 ? 1.12 : 1.02, growth);
      newS = pyRound(clamp(stability * growth, 1.0, 180.0), 2);
      interval = Math.max(1, Math.min(180, pyRound(newS)));
      if (rating === 2) {
        interval = Math.max(2, Math.min(interval, Math.max(3, pyRound(stability * 1.25))));
      } else if (rating === 3) {
        interval = Math.max(3, interval);
      } else if (rating === 4) {
        interval = Math.max(5, interval);
      }
    }
  }

  const nextReviewIso = addDays(todayIso, interval);

  const result = {
    rating,
    rating_label: RATING_LABELS[rating],
    status,
    stability: pyRound(newS, 2),
    difficulty: pyRound(newD, 2),
    reps: Math.trunc(newReps),
    lapses: Math.trunc(newLapses),
    interval_days: Math.trunc(interval),
    last_review: todayIso,
    next_review: nextReviewIso,
  };

  if (score !== null && Number.isFinite(score)) {
    result.score = formatScoreValue(score);
    result.max_score = formatScoreValue(maxScore);
    result.score_rate = pyRound(ratio * 100.0, 1);
  }

  return result;
}
