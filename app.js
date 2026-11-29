// Browser-side second-order character Markov explorer.
// Model layout is documented in tools/build_model.py.

const START = 0;
const END = 1;
const $ = (id) => document.getElementById(id);

const ui = {
  prefix: $("prefix"),
  seed: $("seed"),
  maxlen: $("maxlen"),
  maxlenOut: $("maxlen-out"),
  speed: $("speed"),
  speedOut: $("speed-out"),
  temperature: $("temperature"),
  temperatureOut: $("temperature-out"),
  unique: $("unique"),
  refreshSeed: $("refresh-seed"),
  generate: $("generate"),
  step: $("step"),
  reset: $("reset"),
  sort: $("sort"),
  status: $("status"),
  sequence: $("sequence"),
  distribution: $("distribution"),
  timeline: $("timeline"),
  matrix: $("matrix-host"),
  readStep: $("read-step"),
  readState: $("read-state"),
  readProb: $("read-prob"),
  readSamples: $("read-samples"),
  statWords: $("stat-words"),
  statStates: $("stat-states"),
  statAlphabet: $("stat-alphabet"),
};

const today = new Date();
const DATE_SEED =
  today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();

let model;
let run = null;
let rng = null;
let timer = null;
let selected = null;
let sortMode = "probability";
let wordSet = null;
let wordSetPromise = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(text, kind = "") {
  ui.status.textContent = text;
  ui.status.className = kind ? `status is-${kind}` : "status";
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function resetRng() {
  const raw = ui.seed.value.trim();
  let seed = ui.refreshSeed.checked
    ? Math.floor(Math.random() * 0x100000000)
    : raw === "" ? DATE_SEED : Number(raw);
  if (!Number.isFinite(seed)) seed = DATE_SEED;
  seed >>>= 0;
  ui.seed.value = String(seed);
  rng = mulberry32(seed);
  return seed;
}

function sanitizePrefix() {
  const clean = [...ui.prefix.value.toLowerCase()]
    .filter((ch) => model.alphabet.includes(ch))
    .join("");
  if (clean !== ui.prefix.value) ui.prefix.value = clean;
}

function symbolLabel(symbol) {
  return symbol === END ? "<END>" : model.alphabet[symbol - 2];
}

function stateLabel(compactSymbol) {
  return compactSymbol === START ? "S" : model.alphabet[compactSymbol - 1];
}

function formatState(state) {
  return `(${stateLabel(state[0])},${stateLabel(state[1])})`;
}

function stateFromPrefix(prefix) {
  const symbols = [...prefix].map((ch) => model.alphabet.indexOf(ch) + 2);
  if (symbols.length >= 2) {
    return [symbols[symbols.length - 2] - 1, symbols[symbols.length - 1] - 1];
  }
  if (symbols.length === 1) return [START, symbols[0] - 1];
  return [START, START];
}

function distribution(state) {
  const row = (state[0] * model.state_symbols + state[1]) * model.symbols;
  const items = [];
  let total = 0;
  for (let symbol = 1; symbol < model.symbols; symbol += 1) {
    const count = model.counts[row + symbol];
    total += count;
    items.push({ symbol, label: symbolLabel(symbol), count, rawProb: 0, prob: 0 });
  }

  const exponent = 1 / Number(ui.temperature.value);
  const weights = items.map((item) => (item.count === 0 ? 0 : item.count ** exponent));
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  items.forEach((item, index) => {
    item.rawProb = total ? item.count / total : item.symbol === END ? 1 : 0;
    item.prob = weightTotal ? weights[index] / weightTotal : item.rawProb;
  });
  return { items, total, observed: total > 0 };
}

function sample(dist) {
  if (!dist.observed) return END;
  let threshold = rng();
  for (const item of dist.items) {
    threshold -= item.prob;
    if (threshold < 0) return item.symbol;
  }
  return END;
}

function createRun(attempts = 1) {
  sanitizePrefix();
  run = {
    prefix: ui.prefix.value,
    text: ui.prefix.value,
    steps: [],
    state: stateFromPrefix(ui.prefix.value),
    done: false,
    reason: null,
    attempts,
  };
  selected = null;
  render();
}

function stepOnce(forced = null) {
  if (!run || run.done) return;
  const state = run.state;
  const dist = distribution(state);
  const forcedItem = forced === null ? null : dist.items[forced - 1];
  const chosen = forcedItem && forcedItem.count > 0 ? forced : sample(dist);
  const step = {
    index: run.steps.length,
    state: [...state],
    nextState: null,
    dist,
    chosen,
    prob: dist.items[chosen - 1].prob,
    observed: dist.observed,
  };

  if (chosen === END) {
    run.done = true;
    run.reason = "END";
  } else {
    step.nextState = [state[1], chosen - 1];
    run.state = step.nextState;
    run.text += symbolLabel(chosen);
    if (run.text.length - run.prefix.length >= Number(ui.maxlen.value)) {
      run.done = true;
      run.reason = "LIMIT";
    }
  }

  run.steps.push(step);
  selected = step.index;
  render();
}

function currentStep() {
  if (!run || !run.steps.length) return null;
  return run.steps[selected] ?? run.steps[run.steps.length - 1];
}

function renderSequence() {
  const frag = document.createDocumentFragment();
  for (const ch of run.prefix) frag.append(el("span", "char char--prefix", ch));
  for (const step of run.steps) {
    if (step.chosen !== END) frag.append(el("span", "char", symbolLabel(step.chosen)));
  }
  if (run.done && run.reason === "END") {
    frag.append(el("span", "char char--end", "<END>"));
  }
  if (!run.done) frag.append(el("span", "caret"));
  ui.sequence.replaceChildren(frag);
}

function renderReadout() {
  const step = currentStep();
  if (!step) {
    for (const node of [ui.readStep, ui.readState, ui.readProb, ui.readSamples]) {
      node.textContent = "—";
    }
    return;
  }
  ui.readStep.textContent = `${String(step.index + 1).padStart(2, "0")} / ${String(run.steps.length).padStart(2, "0")}`;
  ui.readState.textContent = formatState(step.state);
  ui.readProb.textContent = `${(step.prob * 100).toFixed(1)}%`;
  ui.readSamples.textContent = step.dist.total.toLocaleString("en-US");
}

function renderDistribution() {
  const step = currentStep();
  if (!step) {
    ui.distribution.replaceChildren(el("p", "empty", "—"));
    return;
  }

  const frag = document.createDocumentFragment();
  if (!step.observed) {
    frag.append(
      el(
        "p",
        "dist-note",
        "该状态在语料中没有观测样本，按原模型规则直接结束（强制 <END>）。"
      )
    );
  }

  const items = [...step.dist.items];
  if (sortMode === "probability") {
    items.sort((a, b) => b.prob - a.prob || a.symbol - b.symbol);
  }

  for (const item of items) {
    const row = el(
      "button",
      `dist-row${item.count === 0 ? " is-zero" : ""}${item.symbol === step.chosen ? " is-chosen" : ""}`
    );
    row.type = "button";
    row.disabled = item.count === 0;
    row.title = `${item.label} · P=${(item.prob * 100).toFixed(2)}% · 原始=${(item.rawProb * 100).toFixed(2)}% · ${item.count.toLocaleString("en-US")} 次`;

    const track = el("span", "dist-row__track");
    const fill = el("span", "dist-row__fill");
    fill.style.width = `${(item.prob * 100).toFixed(3)}%`;
    track.append(fill);

    row.append(
      el("span", "dist-row__char", item.label),
      track,
      el("span", "dist-row__prob", `${(item.prob * 100).toFixed(1)}%`),
      el("span", "dist-row__count", item.count.toLocaleString("en-US"))
    );
    row.addEventListener("click", () => forceSymbol(step.index, item.symbol));
    frag.append(row);
  }
  ui.distribution.replaceChildren(frag);
}

function renderTimeline() {
  const frag = document.createDocumentFragment();
  for (const step of run.steps) {
    const button = el(
      "button",
      `step${step.chosen === END ? " is-end" : ""}${step.index === selected ? " is-selected" : ""}`
    );
    button.type = "button";
    button.title = `STEP ${step.index + 1} · ${formatState(step.state)}`;
    button.append(
      el("span", "step__index", String(step.index + 1).padStart(2, "0")),
      el("span", "step__char", symbolLabel(step.chosen)),
      el("span", "step__prob", `${(step.prob * 100).toFixed(1)}%`)
    );
    button.addEventListener("click", () => {
      selected = step.index;
      render();
    });
    frag.append(button);
  }
  if (!run.steps.length) frag.append(el("p", "empty", "—"));
  ui.timeline.replaceChildren(frag);
}

function renderMatrix() {
  const order = [END, ...Array.from({ length: model.symbols - 2 }, (_, i) => i + 2)];
  const grid = el("div", "matrix");
  grid.style.setProperty("--cols", String(order.length));
  grid.append(el("span", "matrix__corner", "#"));
  for (const symbol of order) {
    grid.append(el("span", `matrix__head${symbol === END ? " is-end" : ""}`, symbolLabel(symbol)));
  }

  for (const step of run.steps) {
    grid.append(el("span", "matrix__rowhead", String(step.index + 1).padStart(2, "0")));
    for (const symbol of order) {
      const item = step.dist.items[symbol - 1];
      const cell = el(
        "span",
        `matrix__cell${symbol === END ? " is-end" : ""}${symbol === step.chosen ? " is-chosen" : ""}`
      );
      cell.style.setProperty("--alpha", Math.min(1, item.prob).toFixed(3));
      cell.title = `STEP ${step.index + 1} · ${item.label} · ${(item.prob * 100).toFixed(1)}% · ${item.count.toLocaleString("en-US")}`;
      grid.append(cell);
    }
  }
  ui.matrix.replaceChildren(grid);
}

function render() {
  renderSequence();
  renderReadout();
  renderDistribution();
  renderTimeline();
  renderMatrix();
}

function applyTemperature() {
  ui.temperatureOut.textContent = Number(ui.temperature.value).toFixed(2);
  if (!run) return;
  for (const step of run.steps) {
    step.dist = distribution(step.state);
    step.prob = step.dist.items[step.chosen - 1].prob;
  }
  render();
}

function stopTimer() {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function forceSymbol(stepIndex, symbol) {
  const step = run?.steps[stepIndex];
  const item = step?.dist.items[symbol - 1];
  if (!item || item.count === 0) return;

  stopTimer();
  run.steps.length = stepIndex;
  run.text =
    run.prefix +
    run.steps
      .filter((s) => s.chosen !== END)
      .map((s) => symbolLabel(s.chosen))
      .join("");
  run.state =
    stepIndex === 0 ? stateFromPrefix(run.prefix) : [...run.steps[stepIndex - 1].nextState];
  run.done = false;
  run.reason = null;
  selected = stepIndex;
  stepOnce(symbol);
  setStatus(
    `FORCED ${symbolLabel(symbol)} AT STEP ${stepIndex + 1} · ${run.done ? "ENDED" : "CONTINUED"}`,
    "active"
  );
}

async function ensureWordSet() {
  if (wordSet) return;
  if (!wordSetPromise) {
    wordSetPromise = fetch("./datas.txt")
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      })
      .then((text) => {
        wordSet = new Set(text.split(/\r?\n/).filter(Boolean));
      })
      .catch((error) => {
        wordSetPromise = null;
        throw error;
      });
  }
  return wordSetPromise;
}

async function generate(animated = true) {
  stopTimer();
  const seed = resetRng();
  if (ui.unique.checked) {
    setStatus("LOADING DICTIONARY…", "active");
    try {
      await ensureWordSet();
    } catch (error) {
      setStatus(`DICTIONARY LOAD FAILED: ${error.message}`, "error");
      return;
    }
  }

  createRun();
  if (!animated) {
    while (!run.done) stepOnce();
    setStatus(`READY · ${run.steps.length} STEPS · SEED ${seed}`);
    return;
  }

  setStatus("GENERATING…", "active");
  const tick = () => {
    stepOnce();
    if (!run.done) return;
    stopTimer();
    if (ui.unique.checked && run.reason === "END" && wordSet?.has(run.text)) {
      if (run.attempts < 20) {
        const nextSeed = (seed + run.attempts) >>> 0;
        run.attempts += 1;
        rng = mulberry32(nextSeed);
        ui.seed.value = String(nextSeed);
        createRun(run.attempts);
        setStatus(`DUPLICATE · RETRY ${run.attempts - 1}`, "active");
        timer = window.setInterval(tick, Number(ui.speed.value));
      } else {
        setStatus("DUPLICATE LIMIT · 20 ATTEMPTS", "error");
      }
      return;
    }
    setStatus(`COMPLETE · ${run.steps.length} STEPS · SEED ${ui.seed.value}`);
  };
  timer = window.setInterval(tick, Number(ui.speed.value));
}

async function stepButton() {
  stopTimer();
  if (!run || run.done) {
    if (ui.unique.checked) {
      try {
        await ensureWordSet();
      } catch (error) {
        setStatus(`DICTIONARY LOAD FAILED: ${error.message}`, "error");
        return;
      }
    }
    resetRng();
    createRun();
  }
  stepOnce();
  setStatus(`STEP ${run.steps.length} · ${symbolLabel(run.steps.at(-1).chosen)}`, "active");
}

function reset() {
  stopTimer();
  createRun();
  setStatus("RESET · READY");
}

function bindEvents() {
  ui.maxlen.addEventListener("input", () => {
    ui.maxlenOut.textContent = ui.maxlen.value;
  });
  ui.speed.addEventListener("input", () => {
    ui.speedOut.textContent = `${ui.speed.value} ms`;
  });
  ui.temperature.addEventListener("input", applyTemperature);
  ui.refreshSeed.addEventListener("change", () => {
    if (!ui.refreshSeed.checked) ui.seed.value = String(DATE_SEED);
  });
  ui.prefix.addEventListener("input", sanitizePrefix);
  for (const input of [ui.prefix, ui.seed]) {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") void generate(true);
    });
  }
  ui.generate.addEventListener("click", () => void generate(true));
  ui.step.addEventListener("click", () => void stepButton());
  ui.reset.addEventListener("click", reset);
  ui.sort.addEventListener("click", () => {
    sortMode = sortMode === "probability" ? "symbol" : "probability";
    ui.sort.textContent =
      sortMode === "probability" ? "SORT: PROBABILITY ↓" : "SORT: SYMBOL";
    renderDistribution();
  });
}

async function init() {
  try {
    const response = await fetch("./model.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    model = await response.json();
    ui.statWords.textContent = model.words.toLocaleString("en-US");
    ui.statStates.textContent = (model.state_symbols ** 2).toLocaleString("en-US");
    ui.statAlphabet.textContent = String(model.alphabet.length).padStart(2, "0");
    ui.seed.value = String(DATE_SEED);
    bindEvents();
    setStatus(`MODEL LOADED · ${model.words.toLocaleString("en-US")} WORDS · ${model.state_symbols ** 2} STATES`);
    generate(false);
  } catch (error) {
    setStatus(`MODEL LOAD FAILED: ${error.message}`, "error");
  }
}

void init();
