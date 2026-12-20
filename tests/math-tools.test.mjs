import test from "node:test";
import assert from "node:assert/strict";

import {
  evalMathExpression,
  numericalIntegrate,
  numericalDerivative,
  solveRoots,
  computeMatrixOps,
  runEvalMath,
  renderPlotSvg,
} from "../app/src/main/assets/www/js/math-tools.js";

test("evalMathExpression handles precedence, unary minus, right-assoc power, implicit mul & functions", () => {
  assert.equal(evalMathExpression("2 + 3 * 4"), 14);
  assert.equal(evalMathExpression("(2 + 3) * 4"), 20);
  assert.equal(evalMathExpression("-2^2"), -4);
  assert.equal(evalMathExpression("(-2)^2"), 4);
  assert.equal(evalMathExpression("2^3^2"), 512);
  assert.equal(evalMathExpression("5!"), 120);
  assert.ok(Math.abs(evalMathExpression("2pi") - Math.PI * 2) < 1e-12);
  assert.ok(Math.abs(evalMathExpression("3x^2 - 2x + 1", { x: 4 }) - 41) < 1e-12);
  assert.ok(Math.abs(evalMathExpression("(x+1)(x-1)", { x: 5 }) - 24) < 1e-12);
  assert.ok(Math.abs(evalMathExpression("sin(pi/6) + cos(pi/3) + ln(e^2)") - 3) < 1e-12);
  assert.equal(evalMathExpression("min(3, -1, 7) + max(2, 9)"), 8);
});

test("evalMathExpression blocks injection and invalid syntax safely without eval", () => {
  assert.throws(() => evalMathExpression("process.exit(1)"));
  assert.throws(() => evalMathExpression("constructor"));
  assert.throws(() => evalMathExpression("eval('1+1')"));
  assert.throws(() => evalMathExpression("1; alert(1)"));
  assert.throws(() => evalMathExpression("(".repeat(60) + "1" + ")".repeat(60)));
  assert.throws(() => evalMathExpression("1 + ".repeat(200) + "1"));
});

test("numericalIntegrate computes definite integrals accurately including removable singularity", () => {
  const sinInt = numericalIntegrate("sin(x)", 0, Math.PI);
  assert.ok(Math.abs(sinInt.value - 2) < 1e-8, `got ${sinInt.value}`);

  const polyInt = numericalIntegrate("x^2", 0, 1);
  assert.ok(Math.abs(polyInt.value - 1 / 3) < 1e-10);

  // Removable discontinuity at x = 0: ∫₀¹ sin(x)/x dx ≈ 0.9460830704
  const sincInt = numericalIntegrate("sin(x)/x", 0, 1);
  assert.ok(Math.abs(sincInt.value - 0.9460830704) < 1e-6, `got ${sincInt.value}`);
});

test("numericalDerivative computes accurate 1st and 2nd derivatives", () => {
  const dPoly = numericalDerivative("x^3", 2);
  assert.ok(Math.abs(dPoly.first - 12) < 1e-6);
  assert.ok(Math.abs(dPoly.second - 12) < 1e-4);

  const dTrig = numericalDerivative("sin(x)", Math.PI / 2);
  assert.ok(Math.abs(dTrig.first - 0) < 1e-6);
  assert.ok(Math.abs(dTrig.second - -1) < 1e-4);
});

test("solveRoots finds multiple roots accurately on [a, b]", () => {
  const r1 = solveRoots("x^2 - 2", 0, 3);
  assert.equal(r1.roots.length, 1);
  assert.ok(Math.abs(r1.primaryRoot - Math.SQRT2) < 1e-9);

  const r2 = solveRoots("cos(x) - x", 0, 1);
  assert.ok(Math.abs(r2.primaryRoot - 0.7390851332) < 1e-8);

  const r3 = solveRoots("x^2 - 1", -2, 2);
  assert.equal(r3.roots.length, 2);
  assert.ok(Math.abs(r3.roots[0] + 1) < 1e-8);
  assert.ok(Math.abs(r3.roots[1] - 1) < 1e-8);
});

test("computeMatrixOps computes det, trace, transpose, inverse and 2x2 eigenvalues", () => {
  const m2 = computeMatrixOps([
    [4, 2],
    [1, 3],
  ]);
  assert.equal(m2.determinant, 10);
  assert.equal(m2.trace, 7);
  assert.deepEqual(m2.transpose, [
    [4, 1],
    [2, 3],
  ]);
  assert.deepEqual(m2.eigenvalues, [5, 2]);
  assert.ok(Math.abs(m2.inverse[0][0] - 0.3) < 1e-9);
  assert.ok(Math.abs(m2.inverse[0][1] + 0.2) < 1e-9);

  // Complex eigenvalues for 90-deg rotation matrix
  const rot = computeMatrixOps([
    [0, -1],
    [1, 0],
  ]);
  assert.equal(rot.determinant, 1);
  assert.deepEqual(rot.eigenvalues, [
    { re: 0, im: 1 },
    { re: 0, im: -1 },
  ]);

  // 3x3 inverse verification
  const a3 = [
    [1, 2, 3],
    [0, 1, 4],
    [5, 6, 0],
  ];
  const m3 = computeMatrixOps(a3);
  assert.equal(m3.determinant, 1);
  assert.equal(m3.singular, false);
  assert.equal(m3.inverse[0][0], -24);

  // Singular matrix
  const sing = computeMatrixOps([
    [1, 2],
    [2, 4],
  ]);
  assert.equal(sing.singular, true);
  assert.equal(sing.inverse, null);

  // Dispatcher sanity
  const out = runEvalMath({ op: "evaluate", expr: "sqrt(16) + 3^2" });
  assert.equal(out.value, 13);
});

test("renderPlotSvg generates responsive XSS-safe SVG and breaks paths at asymptotes", () => {
  const svg = renderPlotSvg({
    title: "1/x 与 <script>alert(1)</script>",
    xMin: -5,
    xMax: 5,
    yMin: -6,
    yMax: 6,
    functions: [{ expr: "1/x", label: "y = 1/x" }],
    shade: { expr: "1/x", a: 1, b: 3 },
    points: [{ x: 1, y: 1, label: "(1, 1)", hollow: false }],
    asymptotes: [0],
  });

  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes('viewBox="0 0 640 380"'));
  assert.ok(!svg.includes("<script>"), "Must escape raw HTML/script in labels");
  assert.ok(svg.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(svg.includes("<polygon"), "Should render shaded area");
  assert.ok(svg.includes('stroke-dasharray="5 4"'), "Should render vertical asymptote");

  // Verify curve path splits across x = 0 pole (at least 2 'M' commands in path d)
  const pathMatch = svg.match(/<path d="([^"]+)"/);
  assert.ok(pathMatch, "Should contain curve path");
  const mCount = (pathMatch[1].match(/M/g) || []).length;
  assert.ok(mCount >= 2, `Expected >=2 disjoint subpaths for 1/x, got ${mCount}`);
});
