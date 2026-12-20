/**
 * Zero-eval Safe Mathematical Expression Evaluator, Numerical Calculus/Matrix Tools,
 * and Responsive Inline SVG 2D Function Plotter.
 *
 * Pure ES module — zero eval(), zero Function(), zero DOM dependencies.
 */

const MAX_EXPR_LEN = 512;
const MAX_AST_DEPTH = 48;

const CONSTANTS = Object.freeze({
  pi: Math.PI,
  "π": Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  inf: Infinity,
  infinity: Infinity,
});

function factorial(n) {
  if (!Number.isFinite(n) || n < 0 || Math.abs(n - Math.round(n)) > 1e-12) {
    return NaN;
  }
  const k = Math.round(n);
  if (k > 170) return Infinity;
  let acc = 1;
  for (let i = 2; i <= k; i++) acc *= i;
  return acc;
}

const FUNCTIONS = Object.freeze({
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  cot: (x) => 1 / Math.tan(x),
  sec: (x) => 1 / Math.cos(x),
  csc: (x) => 1 / Math.sin(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  atan2: (y, x) => Math.atan2(y, x),
  sinh: (x) => Math.sinh(x),
  cosh: (x) => Math.cosh(x),
  tanh: (x) => Math.tanh(x),
  exp: (x) => Math.exp(x),
  ln: (x) => Math.log(x),
  log: (x, base) => (base !== undefined ? Math.log(x) / Math.log(base) : Math.log(x)),
  log10: (x) => Math.log10(x),
  log2: (x) => Math.log2(x),
  sqrt: (x) => Math.sqrt(x),
  cbrt: (x) => Math.cbrt(x),
  abs: (x) => Math.abs(x),
  sign: (x) => Math.sign(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  pow: (a, b) => Math.pow(a, b),
  min: (...xs) => Math.min(...xs),
  max: (...xs) => Math.max(...xs),
  fact: (x) => factorial(x),
  hypot: (...xs) => Math.hypot(...xs),
});

function tokenize(raw) {
  const src = String(raw || "").trim();
  if (!src) throw new Error("数学表达式不能为空");
  if (src.length > MAX_EXPR_LEN) throw new Error(`表达式过长（最多 ${MAX_EXPR_LEN} 字符）`);

  // Normalize common Unicode math symbols
  const s = src
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−|–/g, "-")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/，/g, ",")
    .replace(/\*\*/g, "^");

  const tokens = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Number (int, decimal, scientific)
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let sawDot = false;
      while (j < s.length && (/[0-9]/.test(s[j]) || (s[j] === "." && !sawDot))) {
        if (s[j] === ".") sawDot = true;
        j++;
      }
      if (j < s.length && (s[j] === "e" || s[j] === "E")) {
        let k = j + 1;
        if (k < s.length && (s[k] === "+" || s[k] === "-")) k++;
        const digitsStart = k;
        while (k < s.length && /[0-9]/.test(s[k])) k++;
        if (k > digitsStart) j = k;
      }
      const numStr = s.slice(i, j);
      const val = Number(numStr);
      if (!Number.isFinite(val)) throw new Error(`非法数字字面量: ${numStr}`);
      tokens.push({ type: "num", value: val });
      i = j;
      continue;
    }

    // Identifier (function, constant, or variable)
    if (/[a-zA-Z_π]/.test(ch)) {
      let j = i + 1;
      while (j < s.length && /[a-zA-Z0-9_π]/.test(s[j])) j++;
      tokens.push({ type: "ident", value: s.slice(i, j) });
      i = j;
      continue;
    }

    // Operators & punctuation
    if ("+-*/^!(),".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }

    throw new Error(`不支持的字符: "${ch}"`);
  }

  // Insert implicit multiplication tokens (e.g., 2x, 3sin(x), (x+1)(x-1), 2pi, x(x+1))
  const out = [];
  for (let k = 0; k < tokens.length; k++) {
    const cur = tokens[k];
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const prevEndsValue =
        prev.type === "num" ||
        prev.type === "ident" ||
        (prev.type === "op" && (prev.value === ")" || prev.value === "!"));
      const curStartsValue =
        cur.type === "num" ||
        cur.type === "ident" ||
        (cur.type === "op" && cur.value === "(");

      const isFunctionCall =
        prev.type === "ident" &&
        cur.type === "op" &&
        cur.value === "(" &&
        Object.prototype.hasOwnProperty.call(FUNCTIONS, prev.value.toLowerCase());

      if (prevEndsValue && curStartsValue && !isFunctionCall) {
        out.push({ type: "op", value: "*" });
      }
    }
    out.push(cur);
  }
  return out;
}

/**
 * Parse mathematical expression into a safe AST (no eval).
 * Grammar:
 *   Expr   -> Add
 *   Add    -> Mul ( ('+' | '-') Mul )*
 *   Mul    -> Unary ( ('*' | '/') Unary )*
 *   Unary  -> ('+' | '-') Unary | Pow
 *   Pow    -> Postfix ( '^' Unary )?
 *   Postfix -> Primary ('!')*
 *   Primary -> num | ident '(' args ')' | ident | '(' Expr ')'
 */
export function parseMathExpression(expr) {
  const tokens = tokenize(expr);
  let pos = 0;

  function peek() {
    return tokens[pos] || null;
  }

  function consume() {
    return tokens[pos++];
  }

  function expectOp(ch) {
    const t = peek();
    if (!t || t.type !== "op" || t.value !== ch) {
      throw new Error(`期望 "${ch}"，但遇到 ${t ? `"${t.value}"` : "表达式结尾"}`);
    }
    return consume();
  }

  function parseAdd(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error("表达式嵌套层级过深");
    let left = parseMul(depth + 1);
    while (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value;
      const right = parseMul(depth + 1);
      left = { type: "bin", op, left, right };
    }
    return left;
  }

  function parseMul(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error("表达式嵌套层级过深");
    let left = parseUnary(depth + 1);
    while (peek() && peek().type === "op" && (peek().value === "*" || peek().value === "/")) {
      const op = consume().value;
      const right = parseUnary(depth + 1);
      left = { type: "bin", op, left, right };
    }
    return left;
  }

  function parseUnary(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error("表达式嵌套层级过深");
    const t = peek();
    if (t && t.type === "op" && (t.value === "+" || t.value === "-")) {
      const op = consume().value;
      const arg = parseUnary(depth + 1);
      return op === "+" ? arg : { type: "neg", arg };
    }
    return parsePow(depth + 1);
  }

  function parsePow(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error("表达式嵌套层级过深");
    const base = parsePostfix(depth + 1);
    if (peek() && peek().type === "op" && peek().value === "^") {
      consume();
      // Right-associative; allows x^-2 and 2^3^2 = 512
      const exp = parseUnary(depth + 1);
      return { type: "bin", op: "^", left: base, right: exp };
    }
    return base;
  }

  function parsePostfix(depth) {
    let node = parsePrimary(depth + 1);
    while (peek() && peek().type === "op" && peek().value === "!") {
      consume();
      node = { type: "call", name: "fact", args: [node] };
    }
    return node;
  }

  function parsePrimary(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error("表达式嵌套层级过深");
    const t = peek();
    if (!t) throw new Error("表达式不完整");

    if (t.type === "num") {
      consume();
      return { type: "num", value: t.value };
    }

    if (t.type === "ident") {
      consume();
      const lower = t.value.toLowerCase();
      if (peek() && peek().type === "op" && peek().value === "(") {
        if (!Object.prototype.hasOwnProperty.call(FUNCTIONS, lower)) {
          throw new Error(`未知函数: ${t.value}`);
        }
        consume(); // '('
        const args = [];
        if (!(peek() && peek().type === "op" && peek().value === ")")) {
          args.push(parseAdd(depth + 1));
          while (peek() && peek().type === "op" && peek().value === ",") {
            consume();
            args.push(parseAdd(depth + 1));
          }
        }
        expectOp(")");
        if (args.length === 0) throw new Error(`函数 ${t.value}() 缺少参数`);
        return { type: "call", name: lower, args };
      }
      return { type: "var", name: t.value, lower };
    }

    if (t.type === "op" && t.value === "(") {
      consume();
      const inner = parseAdd(depth + 1);
      expectOp(")");
      return inner;
    }

    throw new Error(`无法解析的符号: "${t.value}"`);
  }

  const ast = parseAdd(0);
  if (pos < tokens.length) {
    throw new Error(`表达式存在多余内容: "${tokens[pos].value}"`);
  }
  return ast;
}

function evalAst(node, vars) {
  switch (node.type) {
    case "num":
      return node.value;
    case "neg":
      return -evalAst(node.arg, vars);
    case "var": {
      if (vars && Object.prototype.hasOwnProperty.call(vars, node.name)) {
        return Number(vars[node.name]);
      }
      if (vars && Object.prototype.hasOwnProperty.call(vars, node.lower)) {
        return Number(vars[node.lower]);
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, node.lower)) {
        return CONSTANTS[node.lower];
      }
      throw new Error(`未定义变量: ${node.name}`);
    }
    case "bin": {
      const a = evalAst(node.left, vars);
      const b = evalAst(node.right, vars);
      if (node.op === "+") return a + b;
      if (node.op === "-") return a - b;
      if (node.op === "*") return a * b;
      if (node.op === "/") return a / b;
      if (node.op === "^") return Math.pow(a, b);
      throw new Error(`未知运算符: ${node.op}`);
    }
    case "call": {
      const fn = FUNCTIONS[node.name];
      const args = node.args.map((a) => evalAst(a, vars));
      return fn(...args);
    }
    default:
      throw new Error("未知语法节点");
  }
}

export function compileMathExpression(expr) {
  const ast = parseMathExpression(expr);
  return (vars = {}) => evalAst(ast, vars);
}

export function evalMathExpression(expr, vars = {}) {
  const ast = parseMathExpression(expr);
  return evalAst(ast, vars);
}

// ── Numerical Calculus & Matrix Tools ──────────────────────────────────────

function cleanZero(v, eps = 1e-12) {
  if (!Number.isFinite(v)) return v;
  return Math.abs(v) < eps ? 0 : v;
}

export function numericalIntegrate(expr, a, b, variable = "x", n = 400) {
  const fn = compileMathExpression(expr);
  const lo = Number(a);
  const hi = Number(b);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    throw new Error("积分上下限必须为有限实数");
  }
  if (lo === hi) return { value: 0, errorEstimate: 0, method: "simpson" };

  const evalAt = (x) => fn({ [variable]: x });
  const steps = Math.max(20, Math.min(4000, Math.floor(Number(n) || 400) * 2));
  const simpson = (subSteps) => {
    const h = (hi - lo) / subSteps;
    const f0 = evalAt(lo);
    const fnEnd = evalAt(hi);
    // If endpoints are non-finite (improper/removable like sin(x)/x at 0), nudge slightly inward
    const eps = Math.abs(h) * 1e-6;
    const startVal = Number.isFinite(f0) ? f0 : evalAt(lo + (hi > lo ? eps : -eps));
    const endVal = Number.isFinite(fnEnd) ? fnEnd : evalAt(hi - (hi > lo ? eps : -eps));
    let sum = startVal + endVal;
    for (let i = 1; i < subSteps; i++) {
      let y = evalAt(lo + i * h);
      if (!Number.isFinite(y)) {
        const yL = evalAt(lo + i * h - eps);
        const yR = evalAt(lo + i * h + eps);
        y = Number.isFinite(yL) && Number.isFinite(yR) ? (yL + yR) / 2 : 0;
      }
      sum += (i % 2 === 0 ? 2 : 4) * y;
    }
    return (sum * h) / 3;
  };

  const s1 = simpson(steps);
  const s2 = simpson(steps * 2);
  const err = Math.abs(s2 - s1) / 15;
  return {
    value: cleanZero(s2),
    errorEstimate: Number(err.toExponential(3)),
    method: "composite_simpson",
  };
}

export function numericalDerivative(expr, x0, variable = "x") {
  const fn = compileMathExpression(expr);
  const x = Number(x0);
  if (!Number.isFinite(x)) throw new Error("求导点 x0 必须为有限实数");
  const f = (t) => fn({ [variable]: t });

  const h1 = Math.max(1e-5, Math.abs(x) * 1e-5);
  const h2 = h1 / 2;

  // Richardson-extrapolated central difference for 1st derivative
  const d1a = (f(x + h1) - f(x - h1)) / (2 * h1);
  const d1b = (f(x + h2) - f(x - h2)) / (2 * h2);
  const first = (4 * d1b - d1a) / 3;

  // Central difference for 2nd derivative
  const h2nd = Math.max(1e-4, Math.abs(x) * 1e-4);
  const d2a = (f(x + h2nd) - 2 * f(x) + f(x - h2nd)) / (h2nd * h2nd);
  const h2ndHalf = h2nd / 2;
  const d2b = (f(x + h2ndHalf) - 2 * f(x) + f(x - h2ndHalf)) / (h2ndHalf * h2ndHalf);
  const second = (4 * d2b - d2a) / 3;

  return {
    x0: x,
    value: cleanZero(f(x)),
    first: cleanZero(first, 1e-9),
    second: cleanZero(second, 1e-7),
  };
}

export function solveRoots(expr, a, b, variable = "x", tol = 1e-10) {
  const fn = compileMathExpression(expr);
  const lo = Math.min(Number(a), Number(b));
  const hi = Math.max(Number(a), Number(b));
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo === hi) {
    throw new Error("求根区间 [a, b] 必须为有效有限区间");
  }
  const f = (x) => fn({ [variable]: x });
  const scans = 240;
  const step = (hi - lo) / scans;
  const roots = [];

  const pushUnique = (r) => {
    const clean = cleanZero(r, 1e-10);
    if (!roots.some((existing) => Math.abs(existing - clean) < 1e-5)) {
      roots.push(clean);
    }
  };

  for (let i = 0; i < scans; i++) {
    const x1 = lo + i * step;
    const x2 = i === scans - 1 ? hi : lo + (i + 1) * step;
    const y1 = f(x1);
    const y2 = f(x2);
    if (!Number.isFinite(y1) || !Number.isFinite(y2)) continue;

    if (Math.abs(y1) < tol) {
      pushUnique(x1);
      continue;
    }
    if (i === scans - 1 && Math.abs(y2) < tol) {
      pushUnique(x2);
    }

    if (y1 * y2 < 0) {
      // Safeguarded bisection + Newton
      let left = x1;
      let right = x2;
      let fLeft = y1;
      let mid = (left + right) / 2;
      for (let iter = 0; iter < 80; iter++) {
        const fMid = f(mid);
        if (!Number.isFinite(fMid)) break;
        if (Math.abs(fMid) < tol || Math.abs(right - left) < tol) {
          pushUnique(mid);
          break;
        }
        if (fLeft * fMid < 0) {
          right = mid;
        } else {
          left = mid;
          fLeft = fMid;
        }
        // Try Newton step inside [left, right]
        const h = Math.max(1e-7, Math.abs(mid) * 1e-7);
        const df = (f(mid + h) - f(mid - h)) / (2 * h);
        const newton = Number.isFinite(df) && Math.abs(df) > 1e-12 ? mid - fMid / df : NaN;
        if (Number.isFinite(newton) && newton > left && newton < right) {
          mid = newton;
        } else {
          mid = (left + right) / 2;
        }
        if (iter === 79) pushUnique(mid);
      }
    }
  }

  roots.sort((u, v) => u - v);
  return {
    interval: [lo, hi],
    roots,
    primaryRoot: roots.length ? roots[0] : null,
  };
}

export function computeMatrixOps(rawMatrix) {
  if (!Array.isArray(rawMatrix) || rawMatrix.length === 0) {
    throw new Error("矩阵必须为非空二维数组");
  }
  const n = rawMatrix.length;
  if (n > 6) throw new Error("本地矩阵运算目前支持最高 6×6 矩阵");
  const m = rawMatrix.map((row) => {
    if (!Array.isArray(row) || row.length !== n) {
      throw new Error("仅支持方阵的行列式/逆/迹运算");
    }
    return row.map((v) => {
      const num = Number(v);
      if (!Number.isFinite(num)) throw new Error("矩阵元素必须为有限实数");
      return num;
    });
  });

  // Transpose
  const transpose = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => cleanZero(m[j][i]))
  );

  // Trace
  let trace = 0;
  for (let i = 0; i < n; i++) trace += m[i][i];
  trace = cleanZero(trace);

  // Determinant & Inverse via Gauss-Jordan with partial pivoting
  const aug = m.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);
  let det = 1;
  let singular = false;

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > maxAbs) {
        maxAbs = Math.abs(aug[r][col]);
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) {
      det = 0;
      singular = true;
      break;
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
      det = -det;
    }
    const pivot = aug[col][col];
    det *= pivot;
    for (let c = 0; c < 2 * n; c++) aug[col][c] /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = 0; c < 2 * n; c++) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  det = cleanZero(det, 1e-10);
  const inverse = singular
    ? null
    : aug.map((row) => row.slice(n).map((v) => cleanZero(Number(v.toFixed(10)), 1e-10)));

  let eigenvalues = null;
  if (n === 2) {
    const disc = trace * trace - 4 * det;
    if (disc >= -1e-12) {
      const s = Math.sqrt(Math.max(0, disc));
      eigenvalues = [
        cleanZero((trace + s) / 2, 1e-10),
        cleanZero((trace - s) / 2, 1e-10),
      ];
    } else {
      const re = cleanZero(trace / 2, 1e-10);
      const im = cleanZero(Math.sqrt(-disc) / 2, 1e-10);
      eigenvalues = [
        { re, im },
        { re, im: -im },
      ];
    }
  }

  return {
    size: `${n}x${n}`,
    determinant: Number(det.toFixed(10)),
    trace: Number(trace.toFixed(10)),
    singular,
    transpose,
    inverse,
    eigenvalues,
  };
}

export function runEvalMath(params = {}) {
  const op = String(params.op || "evaluate").toLowerCase();
  switch (op) {
    case "evaluate": {
      const val = evalMathExpression(params.expr, params.vars || {});
      return {
        op: "evaluate",
        expr: params.expr,
        value: cleanZero(val),
        finite: Number.isFinite(val),
      };
    }
    case "integrate": {
      const res = numericalIntegrate(
        params.expr,
        params.a,
        params.b,
        params.variable || "x",
        params.n || 400
      );
      return { op: "integrate", expr: params.expr, a: params.a, b: params.b, ...res };
    }
    case "derivative": {
      const res = numericalDerivative(params.expr, params.x0, params.variable || "x");
      return { op: "derivative", expr: params.expr, ...res };
    }
    case "solve_root": {
      const res = solveRoots(params.expr, params.a, params.b, params.variable || "x");
      return { op: "solve_root", expr: params.expr, ...res };
    }
    case "matrix": {
      const res = computeMatrixOps(params.matrix);
      return { op: "matrix", ...res };
    }
    default:
      throw new Error(`不支持的数学运算 op: ${op}`);
  }
}

// ── Safe Responsive Inline SVG 2D Function Plotter ─────────────────────────

const DEFAULT_PLOT_COLORS = [
  "#0f7b6c", // emerald accent
  "#0284c7", // sky blue
  "#d97706", // warm amber
  "#dc2626", // crimson
  "#7c3aed", // violet
];

function clampVal(v, low, high) {
  return Math.max(low, Math.min(high, v));
}

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function niceStep(range, targetTicks = 6) {
  const rough = Math.abs(range) / Math.max(2, targetTicks);
  if (!Number.isFinite(rough) || rough <= 0) return 1;
  const exp = Math.floor(Math.log10(rough));
  const frac = rough / Math.pow(10, exp);
  let niceFrac;
  if (frac <= 1.5) niceFrac = 1;
  else if (frac <= 3) niceFrac = 2;
  else if (frac <= 7) niceFrac = 5;
  else niceFrac = 10;
  return niceFrac * Math.pow(10, exp);
}

function formatTick(v) {
  if (Math.abs(v) < 1e-10) return "0";
  if (Math.abs(v) >= 10000 || (Math.abs(v) < 0.001 && v !== 0)) {
    return v.toExponential(1);
  }
  return String(Number(v.toFixed(4)));
}

function sanitizeColor(c, fallback) {
  const s = String(c || "").trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  if (/^(?:rgb|hsl)a?\([0-9.,%\s/]+\)$/.test(s)) return s;
  if (/^[a-zA-Z]{3,20}$/.test(s)) return s;
  return fallback;
}

/**
 * Render a clean responsive inline `<svg>` 2D math function plot.
 * Handles discontinuities & asymptotes smoothly without giant vertical spike lines.
 */
export function renderPlotSvg(spec = {}) {
  const width = 640;
  const height = 380;
  const pad = { top: 44, right: 28, bottom: 44, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const title = String(spec.title || "函数图像").trim();
  const xMin = Number.isFinite(Number(spec.xMin)) ? Number(spec.xMin) : -6;
  const xMax = Number.isFinite(Number(spec.xMax)) ? Number(spec.xMax) : 6;
  if (xMax <= xMin) throw new Error("绘图区间要求 xMax > xMin");

  const fnSpecs = Array.isArray(spec.functions) && spec.functions.length
    ? spec.functions.slice(0, 6)
    : [];
  if (!fnSpecs.length) throw new Error("render_plot 至少需要一个函数表达式");

  const compiled = fnSpecs.map((item, idx) => {
    const expr = typeof item === "string" ? item : item.expr;
    return {
      expr,
      label: typeof item === "string" ? `y = ${item}` : (item.label || `y = ${expr}`),
      color: sanitizeColor(item.color, DEFAULT_PLOT_COLORS[idx % DEFAULT_PLOT_COLORS.length]),
      fn: compileMathExpression(expr),
    };
  });

  const sampleCount = 480;
  const xs = [];
  for (let i = 0; i <= sampleCount; i++) {
    xs.push(xMin + ((xMax - xMin) * i) / sampleCount);
  }

  const sampledSeries = compiled.map((c) => {
    const ys = xs.map((x) => {
      try {
        const y = c.fn({ x });
        return Number.isFinite(y) ? y : NaN;
      } catch {
        return NaN;
      }
    });
    return { ...c, ys };
  });

  // Determine yMin / yMax automatically if not explicitly provided
  let yMin = Number.isFinite(Number(spec.yMin)) ? Number(spec.yMin) : NaN;
  let yMax = Number.isFinite(Number(spec.yMax)) ? Number(spec.yMax) : NaN;

  if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax <= yMin) {
    const finiteYs = [];
    for (const s of sampledSeries) {
      for (const y of s.ys) {
        if (Number.isFinite(y) && Math.abs(y) < 1e4) finiteYs.push(y);
      }
    }
    if (Array.isArray(spec.points)) {
      for (const pt of spec.points) {
        if (Number.isFinite(Number(pt?.y))) finiteYs.push(Number(pt.y));
      }
    }
    if (!finiteYs.length) {
      yMin = -5;
      yMax = 5;
    } else {
      finiteYs.sort((a, b) => a - b);
      // Trim extreme 2% tails so poles like 1/x don't flatten the entire plot
      const pLow = finiteYs[Math.floor(finiteYs.length * 0.02)];
      const pHigh = finiteYs[Math.min(finiteYs.length - 1, Math.floor(finiteYs.length * 0.98))];
      const span = Math.max(1e-3, pHigh - pLow);
      yMin = Number.isFinite(yMin) ? yMin : pLow - span * 0.14;
      yMax = Number.isFinite(yMax) ? yMax : pHigh + span * 0.14;
      if (yMax <= yMin) {
        yMin -= 2;
        yMax += 2;
      }
    }
  }

  const ySpan = yMax - yMin;
  const mapX = (x) => pad.left + ((x - xMin) / (xMax - xMin)) * plotW;
  const mapY = (y) => pad.top + ((yMax - y) / ySpan) * plotH;

  const clipId = `plotClip_${Math.abs(title.length * 997 + Math.round(xMin * 31 + xMax * 17))}_${fnSpecs.length}`;

  // Grid & Ticks
  const xStep = niceStep(xMax - xMin, 7);
  const yStep = niceStep(ySpan, 5);
  const gridLines = [];
  const tickLabels = [];

  const firstX = Math.ceil(xMin / xStep) * xStep;
  for (let x = firstX; x <= xMax + xStep * 1e-6; x += xStep) {
    const px = mapX(x);
    if (px < pad.left - 1 || px > pad.left + plotW + 1) continue;
    gridLines.push(
      `<line x1="${px.toFixed(1)}" y1="${pad.top}" x2="${px.toFixed(1)}" y2="${pad.top + plotH}" stroke="var(--line, rgba(22,32,42,0.12))" stroke-width="1"/>`
    );
    tickLabels.push(
      `<text x="${px.toFixed(1)}" y="${(pad.top + plotH + 17).toFixed(1)}" text-anchor="middle" font-size="11" fill="var(--ink-3, #5a6875)">${escapeXml(formatTick(x))}</text>`
    );
  }

  const firstY = Math.ceil(yMin / yStep) * yStep;
  for (let y = firstY; y <= yMax + yStep * 1e-6; y += yStep) {
    const py = mapY(y);
    if (py < pad.top - 1 || py > pad.top + plotH + 1) continue;
    gridLines.push(
      `<line x1="${pad.left}" y1="${py.toFixed(1)}" x2="${pad.left + plotW}" y2="${py.toFixed(1)}" stroke="var(--line, rgba(22,32,42,0.12))" stroke-width="1"/>`
    );
    tickLabels.push(
      `<text x="${(pad.left - 8).toFixed(1)}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--ink-3, #5a6875)">${escapeXml(formatTick(y))}</text>`
    );
  }

  // Axes
  const axes = [];
  if (yMin <= 0 && yMax >= 0) {
    const y0 = mapY(0);
    axes.push(
      `<line x1="${pad.left}" y1="${y0.toFixed(1)}" x2="${pad.left + plotW}" y2="${y0.toFixed(1)}" stroke="var(--ink-2, #44525f)" stroke-width="1.5"/>`
    );
    axes.push(
      `<polygon points="${pad.left + plotW},${y0.toFixed(1)} ${pad.left + plotW - 7},${(y0 - 3.5).toFixed(1)} ${pad.left + plotW - 7},${(y0 + 3.5).toFixed(1)}" fill="var(--ink-2, #44525f)"/>`
    );
  }
  if (xMin <= 0 && xMax >= 0) {
    const x0 = mapX(0);
    axes.push(
      `<line x1="${x0.toFixed(1)}" y1="${pad.top + plotH}" x2="${x0.toFixed(1)}" y2="${pad.top}" stroke="var(--ink-2, #44525f)" stroke-width="1.5"/>`
    );
    axes.push(
      `<polygon points="${x0.toFixed(1)},${pad.top} ${(x0 - 3.5).toFixed(1)},${pad.top + 7} ${(x0 + 3.5).toFixed(1)},${pad.top + 7}" fill="var(--ink-2, #44525f)"/>`
    );
  }

  // Optional shaded definite integral region
  let shadeMarkup = "";
  if (spec.shade && spec.shade.expr !== undefined) {
    const shadeFn = compileMathExpression(spec.shade.expr);
    const sa = Math.max(xMin, Math.min(Number(spec.shade.a), Number(spec.shade.b)));
    const sb = Math.min(xMax, Math.max(Number(spec.shade.a), Number(spec.shade.b)));
    if (Number.isFinite(sa) && Number.isFinite(sb) && sb > sa) {
      const baseY = clampVal(mapY(0), pad.top, pad.top + plotH);
      const pts = [`${mapX(sa).toFixed(1)},${baseY.toFixed(1)}`];
      const shadeSteps = 120;
      for (let i = 0; i <= shadeSteps; i++) {
        const x = sa + ((sb - sa) * i) / shadeSteps;
        let y = NaN;
        try { y = shadeFn({ x }); } catch {}
        if (Number.isFinite(y)) {
          const py = clampVal(mapY(y), pad.top - 10, pad.top + plotH + 10);
          pts.push(`${mapX(x).toFixed(1)},${py.toFixed(1)}`);
        }
      }
      pts.push(`${mapX(sb).toFixed(1)},${baseY.toFixed(1)}`);
      const fillCol = sanitizeColor(spec.shade.color, sampledSeries[0].color);
      shadeMarkup = `<polygon points="${pts.join(" ")}" fill="${fillCol}" fill-opacity="0.18" stroke="none"/>`;
    }
  }

  // Optional vertical asymptotes
  const asymptoteMarkup = [];
  if (Array.isArray(spec.asymptotes)) {
    for (const ax of spec.asymptotes) {
      const xv = Number(ax);
      if (Number.isFinite(xv) && xv >= xMin && xv <= xMax) {
        const px = mapX(xv);
        asymptoteMarkup.push(
          `<line x1="${px.toFixed(1)}" y1="${pad.top}" x2="${px.toFixed(1)}" y2="${pad.top + plotH}" stroke="var(--danger, #bf342a)" stroke-width="1.3" stroke-dasharray="5 4" opacity="0.8"/>`
        );
      }
    }
  }

  // Curve paths with discontinuity & pole protection
  const yClampMin = yMin - ySpan * 1.5;
  const yClampMax = yMax + ySpan * 1.5;
  const curvePaths = sampledSeries.map((series) => {
    const segs = [];
    let drawing = false;
    let prevY = NaN;

    for (let i = 0; i < xs.length; i++) {
      const y = series.ys[i];
      const valid = Number.isFinite(y) && y >= yClampMin && y <= yClampMax;
      if (!valid) {
        drawing = false;
        prevY = NaN;
        continue;
      }

      // Detect sudden vertical jump (vertical asymptote / jump discontinuity)
      if (drawing && Number.isFinite(prevY)) {
        const dy = Math.abs(y - prevY);
        if (dy > ySpan * 0.65) {
          drawing = false;
        }
      }

      const px = mapX(xs[i]);
      const py = mapY(y);
      if (!drawing) {
        segs.push(`M${px.toFixed(2)} ${py.toFixed(2)}`);
        drawing = true;
      } else {
        segs.push(`L${px.toFixed(2)} ${py.toFixed(2)}`);
      }
      prevY = y;
    }

    return `<path d="${segs.join(" ")}" fill="none" stroke="${series.color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  });

  // Annotated points
  const pointsMarkup = [];
  if (Array.isArray(spec.points)) {
    for (const pt of spec.points.slice(0, 12)) {
      const pxVal = Number(pt?.x);
      const pyVal = Number(pt?.y);
      if (!Number.isFinite(pxVal) || !Number.isFinite(pyVal)) continue;
      if (pxVal < xMin || pxVal > xMax || pyVal < yMin || pyVal > yMax) continue;
      const cx = mapX(pxVal);
      const cy = mapY(pyVal);
      const col = sanitizeColor(pt.color, sampledSeries[0].color);
      const fill = pt.hollow ? "var(--wall-top, #ffffff)" : col;
      pointsMarkup.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="${fill}" stroke="${col}" stroke-width="2"/>`
      );
      if (pt.label) {
        const labelX = cx > pad.left + plotW - 90 ? cx - 8 : cx + 8;
        const anchor = cx > pad.left + plotW - 90 ? "end" : "start";
        const labelY = cy < pad.top + 22 ? cy + 16 : cy - 8;
        pointsMarkup.push(
          `<text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${anchor}" font-size="11.5" font-weight="600" fill="var(--ink, #16202a)">${escapeXml(pt.label)}</text>`
        );
      }
    }
  }

  // Compact Legend
  const legendItems = sampledSeries.map((s, idx) => {
    const lx = pad.left + 10;
    const ly = pad.top + 16 + idx * 18;
    return `<g>
      <line x1="${lx}" y1="${ly - 4}" x2="${lx + 16}" y2="${ly - 4}" stroke="${s.color}" stroke-width="2.6" stroke-linecap="round"/>
      <text x="${lx + 22}" y="${ly}" font-size="11.5" font-weight="500" fill="var(--ink, #16202a)">${escapeXml(s.label)}</text>
    </g>`;
  });

  const xAxisTitle = escapeXml(spec.xLabel || "x");
  const yAxisTitle = escapeXml(spec.yLabel || "y");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">
  <defs>
    <clipPath id="${clipId}">
      <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="6"/>
    </clipPath>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" rx="14" fill="transparent"/>
  <text x="${pad.left}" y="26" font-size="14.5" font-weight="600" fill="var(--ink, #16202a)">${escapeXml(title)}</text>
  <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="6" fill="var(--glass-clear, rgba(255,255,255,0.28))" stroke="var(--line, rgba(22,32,42,0.14))" stroke-width="1"/>
  ${gridLines.join("\n  ")}
  ${axes.join("\n  ")}
  <g clip-path="url(#${clipId})">
    ${shadeMarkup}
    ${asymptoteMarkup.join("\n    ")}
    ${curvePaths.join("\n    ")}
  </g>
  ${pointsMarkup.join("\n  ")}
  ${tickLabels.join("\n  ")}
  <text x="${pad.left + plotW + 6}" y="${(pad.top + plotH + 4).toFixed(1)}" font-size="12" font-style="italic" fill="var(--ink-2, #44525f)">${xAxisTitle}</text>
  <text x="${pad.left - 8}" y="${pad.top - 10}" text-anchor="end" font-size="12" font-style="italic" fill="var(--ink-2, #44525f)">${yAxisTitle}</text>
  ${legendItems.join("\n  ")}
</svg>`;
}
