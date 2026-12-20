import test from "node:test";
import assert from "node:assert/strict";

import {
  computeFsrs,
  scoreToRatingAndStatus,
  todayStr,
  addDays,
  daysBetween,
} from "../app/src/main/assets/www/js/fsrs.js";

// Golden FSRS-4.5 reference vectors across initial & subsequent reviews
const GOLDEN_CASES = [
  {
    input: { score: 4, maxScore: 15, today: "2026-12-08" },
    expected: {
      score: 4,
      max_score: 15,
      score_rate: 26.7,
      rating: 1,
      rating_label: "Again",
      status: "🔴 红灯",
      stability: 1.0,
      difficulty: 7.8,
      reps: 1,
      lapses: 1,
      interval_days: 1,
      last_review: "2026-12-08",
      next_review: "2026-12-09",
    },
  },
  {
    input: { score: 9, maxScore: 15, today: "2026-12-08" },
    expected: {
      score: 9,
      max_score: 15,
      score_rate: 60.0,
      rating: 2,
      rating_label: "Hard",
      status: "🟡 黄灯",
      stability: 2.5,
      difficulty: 6.5,
      reps: 1,
      lapses: 0,
      interval_days: 2,
      last_review: "2026-12-08",
      next_review: "2026-12-10",
    },
  },
  {
    input: { score: 11.5, maxScore: 15, today: "2026-12-08" },
    expected: {
      score: 11.5,
      max_score: 15,
      score_rate: 76.7,
      rating: 3,
      rating_label: "Good",
      status: "🟡 黄灯",
      stability: 5.0,
      difficulty: 5.0,
      reps: 1,
      lapses: 0,
      interval_days: 5,
      last_review: "2026-12-08",
      next_review: "2026-12-13",
    },
  },
  {
    input: { score: 14, maxScore: 15, today: "2026-12-08" },
    expected: {
      score: 14,
      max_score: 15,
      score_rate: 93.3,
      rating: 4,
      rating_label: "Easy",
      status: "🟢 绿灯",
      stability: 9.0,
      difficulty: 3.5,
      reps: 1,
      lapses: 0,
      interval_days: 9,
      last_review: "2026-12-08",
      next_review: "2026-12-17",
    },
  },
  {
    input: { score: 0, maxScore: 15, today: "2026-12-08" },
    expected: {
      score: 0,
      max_score: 15,
      score_rate: 0.0,
      rating: 1,
      rating_label: "Again",
      status: "🔴 红灯",
      stability: 1.0,
      difficulty: 7.8,
      reps: 1,
      lapses: 1,
      interval_days: 1,
      last_review: "2026-12-08",
      next_review: "2026-12-09",
    },
  },
  {
    input: { score: 15, maxScore: 15, today: "2026-12-08" },
    expected: {
      score: 15,
      max_score: 15,
      score_rate: 100.0,
      rating: 4,
      rating_label: "Easy",
      status: "🟢 绿灯",
      stability: 9.0,
      difficulty: 3.5,
      reps: 1,
      lapses: 0,
      interval_days: 9,
      last_review: "2026-12-08",
      next_review: "2026-12-17",
    },
  },
  {
    input: { score: 18, maxScore: 20, today: "2026-12-08" },
    expected: {
      score: 18,
      max_score: 20,
      score_rate: 90.0,
      rating: 4,
      rating_label: "Easy",
      status: "🟢 绿灯",
      stability: 9.0,
      difficulty: 3.5,
      reps: 1,
      lapses: 0,
      interval_days: 9,
      last_review: "2026-12-08",
      next_review: "2026-12-17",
    },
  },
  {
    input: { score: 5, maxScore: 15, stability: 5.0, difficulty: 5.0, reps: 2, lapses: 0, today: "2026-12-08" },
    expected: {
      score: 5,
      max_score: 15,
      score_rate: 33.3,
      rating: 1,
      rating_label: "Again",
      status: "🔴 红灯",
      stability: 1.0,
      difficulty: 6.29,
      reps: 3,
      lapses: 1,
      interval_days: 1,
      last_review: "2026-12-08",
      next_review: "2026-12-09",
    },
  },
  {
    input: { score: 10, maxScore: 15, stability: 5.0, difficulty: 6.2, reps: 2, lapses: 1, today: "2026-12-08" },
    expected: {
      score: 10,
      max_score: 15,
      score_rate: 66.7,
      rating: 2,
      rating_label: "Hard",
      status: "🟡 黄灯",
      stability: 9.22,
      difficulty: 6.61,
      reps: 3,
      lapses: 1,
      interval_days: 6,
      last_review: "2026-12-08",
      next_review: "2026-12-14",
    },
  },
  {
    input: { score: 12, maxScore: 15, stability: 5.0, difficulty: 5.0, reps: 1, lapses: 0, today: "2026-12-08" },
    expected: {
      score: 12,
      max_score: 15,
      score_rate: 80.0,
      rating: 3,
      rating_label: "Good",
      status: "🟡 黄灯",
      stability: 13.19,
      difficulty: 4.86,
      reps: 2,
      lapses: 0,
      interval_days: 13,
      last_review: "2026-12-08",
      next_review: "2026-12-21",
    },
  },
  {
    input: { score: 14.5, maxScore: 15, stability: 12.4, difficulty: 4.1, reps: 3, lapses: 0, today: "2026-12-08" },
    expected: {
      score: 14.5,
      max_score: 15,
      score_rate: 96.7,
      rating: 4,
      rating_label: "Easy",
      status: "🟢 绿灯",
      stability: 41.2,
      difficulty: 3.39,
      reps: 4,
      lapses: 0,
      interval_days: 41,
      last_review: "2026-12-08",
      next_review: "2027-01-18",
    },
  },
  {
    input: { score: 15, maxScore: 15, stability: 90.0, difficulty: 2.5, reps: 6, lapses: 0, today: "2026-12-08" },
    expected: {
      score: 15,
      max_score: 15,
      score_rate: 100.0,
      rating: 4,
      rating_label: "Easy",
      status: "🟢 绿灯",
      stability: 180.0,
      difficulty: 1.92,
      reps: 7,
      lapses: 0,
      interval_days: 180,
      last_review: "2026-12-08",
      next_review: "2027-06-06",
    },
  },
];

test("date helpers: todayStr, addDays, daysBetween (including leap year)", () => {
  assert.match(todayStr(), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(addDays("2026-12-08", 5), "2026-12-13");
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addDays("2028-02-28", 2), "2028-03-01"); // leap year
  assert.equal(daysBetween("2026-12-01", "2026-12-08"), 7);
  assert.equal(daysBetween("2026-12-08", "2026-12-01"), -7);
});

test("scoreToRatingAndStatus matches traffic-light thresholds", () => {
  assert.equal(scoreToRatingAndStatus(8, 15).rating, 1);
  assert.equal(scoreToRatingAndStatus(8, 15).status, "🔴 红灯");

  assert.equal(scoreToRatingAndStatus(9, 15).rating, 2); // 60%
  assert.equal(scoreToRatingAndStatus(9, 15).status, "🟡 黄灯");

  assert.equal(scoreToRatingAndStatus(12, 15).rating, 3); // 80%
  assert.equal(scoreToRatingAndStatus(12, 15).status, "🟡 黄灯");

  assert.equal(scoreToRatingAndStatus(13.5, 15).rating, 4); // 90%
  assert.equal(scoreToRatingAndStatus(13.5, 15).status, "🟢 绿灯");

  assert.throws(() => scoreToRatingAndStatus(5, 0), /positive/);
});

test("computeFsrs matches all 12 golden FSRS-4.5 reference vectors", () => {
  for (const { input, expected } of GOLDEN_CASES) {
    const js = computeFsrs(input);
    assert.deepEqual(js, expected, `Mismatch for case ${JSON.stringify(input)}`);
  }
});

test("computeFsrs supports positional (stability, difficulty, reps, lapses, rating, elapsedDays)", () => {
  const res = computeFsrs(5.0, 5.0, 2, 0, 3, 5);
  assert.equal(res.reps, 3);
  assert.equal(res.lapses, 0);
  assert.equal(res.rating, 3);
  assert.ok(res.stability > 5.0);
  assert.ok(res.interval_days >= 3);

  const lapse = computeFsrs(10.0, 4.5, 3, 0, 1, 10);
  assert.equal(lapse.lapses, 1);
  assert.ok(lapse.interval_days >= 1 && lapse.interval_days <= 3);
});
