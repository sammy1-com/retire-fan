// retire-fan: Monte Carlo savings projection, all in the browser.
const PATHS = 2000;
let seed = 20240607;
let balances = null; // nominal balance per path at each year end: balances[year][path]
let params = null;
let view = null;     // percentile rows for the chart, in the units being shown
let cursorYear = 0;
let cursorEls = null;

const $ = id => document.getElementById(id);

// Seeded generator so "same seed, same paths" holds.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Box-Muller. 1 - rand() keeps the log away from zero.
function normal(rand) {
  return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}

// Monthly steps: grow by a lognormal return, then add the contribution at month end.
// The -sigma^2/2 term makes the average yearly growth equal the expected return.
function simulate(p, seedValue) {
  const rand = mulberry32(seedValue);
  const months = p.years * 12;
  const mu = (Math.log(1 + p.ret) - (p.vol * p.vol) / 2) / 12;
  const sd = p.vol / Math.sqrt(12);
  const out = [];
  for (let y = 0; y <= p.years; y++) out.push(new Float64Array(PATHS));
  const cur = new Float64Array(PATHS).fill(p.savings);
  out[0].set(cur);
  for (let m = 1; m <= months; m++) {
    for (let i = 0; i < PATHS; i++) cur[i] = cur[i] * Math.exp(mu + sd * normal(rand)) + p.monthly;
    if (m % 12 === 0) out[m / 12].set(cur);
  }
  return out;
}

// Same monthly growth rate with no randomness, used to check the simulation when volatility is 0.
function closedForm(p) {
  const g = Math.pow(1 + p.ret, 1 / 12);
  const n = p.years * 12;
  const gn = Math.pow(g, n);
  const annuity = g === 1 ? n : (gn - 1) / (g - 1);
  return p.savings * gn + p.monthly * annuity;
}

function quantile(sorted, q) {
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

// Percentiles per year, optionally deflated to today's money.
function summarise(bal, p, real) {
  const rows = [];
  let reached = 0;
  for (let y = 0; y < bal.length; y++) {
    const f = real ? Math.pow(1 + p.infl, -y) : 1;
    const s = Float64Array.from(bal[y]).sort();
    rows.push({ p10: quantile(s, 0.1) * f, p25: quantile(s, 0.25) * f, p50: quantile(s, 0.5) * f, p75: quantile(s, 0.75) * f, p90: quantile(s, 0.9) * f });
    if (y === bal.length - 1) for (let i = 0; i < s.length; i++) if (s[i] * f >= p.target) reached++;
  }
  return { rows, chance: reached / PATHS };
}

function totalPut(p, real) {
  if (!real) return p.savings + p.monthly * p.years * 12;
  let sum = p.savings;
  for (let m = 1; m <= p.years * 12; m++) sum += p.monthly * Math.pow(1 + p.infl, -m / 12);
  return sum;
}

// ---------- formatting ----------

const money = n => Math.round(n).toLocaleString("en-US");
function short(n) {
  if (n >= 1e6) return +(n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return +(n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + "k";
  return String(Math.round(n));
}
function niceStep(raw) {
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag;
}

// ---------- inputs ----------

function readInputs() {
  const num = id => parseFloat($(id).value);
  const v = {
    savings: num("savings"), monthly: num("monthly"), years: num("years"),
    ret: num("ret") / 100, vol: num("vol") / 100, infl: num("infl") / 100, target: num("target"),
  };
  if (Object.values(v).some(x => isNaN(x))) return { error: "Fill in every field with a number." };
  if (!Number.isInteger(v.years) || v.years < 1 || v.years > 50) return { error: "Years must be a whole number from 1 to 50." };
  if (v.savings < 0 || v.monthly < 0 || v.target < 0) return { error: "Savings, contribution and target cannot be negative." };
  if (v.vol < 0 || v.infl < 0) return { error: "Volatility and inflation cannot be negative." };
  if (v.ret <= -1) return { error: "Return must be above -100%." };
  return { values: v };
}

// ---------- chart ----------

const W = 760, H = 420, M = { l: 62, r: 18, t: 14, b: 38 };

function drawChart() {
  const p = params, rows = view.rows, years = p.years;
  const topData = Math.max(...rows.map(r => r.p90));
  // A far-away target would flatten the fan, so only stretch the axis up to 3x the data.
  const targetShown = p.target <= topData * 3;
  const ymax0 = Math.max(topData, targetShown ? p.target : 0) * 1.05 || 1;
  const step = niceStep(ymax0 / 5);
  const ymax = Math.ceil(ymax0 / step) * step;
  const x = y => M.l + (y / years) * (W - M.l - M.r);
  const yy = v => H - M.b - (v / ymax) * (H - M.t - M.b);

  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="Fan chart of projected balance by year. Use left and right arrow keys to read each year.">`;
  s += '<g class="axis">';
  for (let v = 0; v <= ymax + 1e-9; v += step) {
    s += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${yy(v)}" y2="${yy(v)}"/><text x="${M.l - 8}" y="${yy(v) + 4}" text-anchor="end">${short(v)}</text>`;
  }
  const xs = [1, 2, 5, 10].find(k => years / k <= 10);
  for (let y = 0; y <= years; y += xs) s += `<text x="${x(y)}" y="${H - M.b + 20}" text-anchor="middle">${y}</text>`;
  s += `<text x="${(M.l + W - M.r) / 2}" y="${H - 4}" text-anchor="middle">Years from now</text></g>`;

  const band = (lo, hi, cls) => {
    let d = "";
    rows.forEach((r, y) => { d += (y ? "L" : "M") + x(y).toFixed(1) + " " + yy(r[hi]).toFixed(1); });
    for (let y = years; y >= 0; y--) d += "L" + x(y).toFixed(1) + " " + yy(rows[y][lo]).toFixed(1);
    return `<path class="${cls}" d="${d}Z"/>`;
  };
  s += band("p10", "p90", "band1") + band("p25", "p75", "band2");
  s += '<path class="median" d="' + rows.map((r, y) => (y ? "L" : "M") + x(y).toFixed(1) + " " + yy(r.p50).toFixed(1)).join("") + '"/>';

  if (targetShown) {
    s += `<line class="target" x1="${M.l}" x2="${W - M.r}" y1="${yy(p.target)}" y2="${yy(p.target)}"/>`;
    s += `<text class="target-label" x="${M.l + 6}" y="${yy(p.target) - 7}">Target ${short(p.target)}</text>`;
  } else {
    s += `<text class="target-label" x="${M.l + 6}" y="${M.t + 14}">Target ${short(p.target)} is above this chart</text>`;
  }

  s += `<g class="cursor"><line y1="${M.t}" y2="${H - M.b}"/><circle r="4.5"/><circle r="4.5"/><circle r="4.5"/></g>`;
  s += `<rect id="hit" x="${M.l}" y="${M.t}" width="${W - M.l - M.r}" height="${H - M.t - M.b}" fill="transparent"/></svg>`;
  $("chart-wrap").innerHTML = s;

  const svg = $("chart-wrap").firstChild;
  const g = svg.querySelector(".cursor");
  cursorEls = { line: g.querySelector("line"), dots: g.querySelectorAll("circle"), x, yy };
  const fromEvent = e => {
    const r = svg.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    setCursor(Math.max(0, Math.min(years, Math.round(((vx - M.l) / (W - M.l - M.r)) * years))));
  };
  svg.addEventListener("pointermove", fromEvent);
  svg.addEventListener("pointerdown", fromEvent);
  svg.addEventListener("keydown", e => {
    if (e.key === "ArrowLeft") { setCursor(Math.max(0, cursorYear - 1)); e.preventDefault(); }
    if (e.key === "ArrowRight") { setCursor(Math.min(years, cursorYear + 1)); e.preventDefault(); }
  });
  setCursor(Math.min(cursorYear, years));
}

function setCursor(y) {
  cursorYear = y;
  const r = view.rows[y], c = cursorEls;
  c.line.setAttribute("x1", c.x(y)); c.line.setAttribute("x2", c.x(y));
  [r.p10, r.p50, r.p90].forEach((v, i) => { c.dots[i].setAttribute("cx", c.x(y)); c.dots[i].setAttribute("cy", c.yy(v)); });
  $("readout").innerHTML =
    `<span class="yr">${y === 0 ? "Today" : "Year " + y}</span>` +
    `<span>Median <b>${money(r.p50)}</b></span>` +
    `<span>25th to 75th <b>${money(r.p25)}</b> to <b>${money(r.p75)}</b></span>` +
    `<span>10th to 90th <b>${money(r.p10)}</b> to <b>${money(r.p90)}</b></span>`;
}

// ---------- wiring ----------

function update(rerun) {
  const got = readInputs();
  $("problem").textContent = got.error || "";
  if (got.error) return;
  params = got.values;
  if (rerun) balances = simulate(params, seed);
  const real = $("real").checked;
  const sum = summarise(balances, params, real);
  view = { rows: sum.rows };
  const last = sum.rows[sum.rows.length - 1];

  $("seed").textContent = seed;
  $("chart-title").textContent = "Projected balance over " + params.years + (params.years === 1 ? " year" : " years");
  $("chart-sub").textContent = real ? "In today's money, deflated at " + (params.infl * 100).toFixed(1) + "% a year" : "Nominal money, not adjusted for inflation";
  $("t-median").textContent = money(last.p50);
  $("t-p10").textContent = money(last.p10);
  $("t-p90").textContent = money(last.p90);
  $("t-put").textContent = money(totalPut(params, real));
  $("t-chance").textContent = (sum.chance * 100).toFixed(1) + "%";
  cursorYear = params.years;
  drawChart();
}

// Changing an input re-simulates with the same seed, so only the assumption moves the result.
$("inputs").addEventListener("input", e => update(e.target.id !== "real"));
$("inputs").addEventListener("submit", e => e.preventDefault());
$("again").addEventListener("click", () => {
  seed = Math.floor(Math.random() * 1e9);
  update(true);
});
update(true);
