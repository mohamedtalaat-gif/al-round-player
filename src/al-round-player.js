/*!
 * al-round-player: replays an active-learning loop round by round. For each round it shows the candidates as the model saw
 * them (predicted value against a score), the compounds the round proposed and why, what the bench measured, and how the error,
 * the coverage of the stated interval and the hit rate moved from round to round. Every number on the page is computed from
 * the file it is given; nothing is fitted or predicted here. The calculation is in core.js, the drawing in draw.js.
 * No dependencies. MIT licence.
 */
import { validateRounds, trajectory, extents, availableAxes, describeRound, provenance, METRICS, Y_AXES } from './core.js';
import { W, H, esc, num, reasonIndex, shapePath, scatterSvg, pairsSvg, trendSvg } from './draw.js';

const PHASES = { before: 'Model before the round', proposed: 'Proposed', measured: 'Measured' };
const ROWS_SHOWN = 200; // rows of the table of proposed compounds; the rest are in getState()
const STEP_MS = 1500;

const CSS = `
[hidden] { display: none !important; }
:host { display: block; font-family: var(--al-font, system-ui, sans-serif); color: var(--al-text, #e1e8f2); --_r0: var(--al-r0, #6c97ff); --_r1: var(--al-r1, #e5773d); --_r2: var(--al-r2, #e8cf5a); --_r3: var(--al-r3, #c78bff); --_in: var(--al-inside, #4cc38a); --_out: var(--al-outside, #ff7070); --_pool: var(--al-pool, #7388a6); --_ac: var(--al-accent, #e8cf5a); }
:host([theme='light']) { color: var(--al-text, #0e1726); --_r0: var(--al-r0, #2c54c9); --_r1: var(--al-r1, #b8531c); --_r2: var(--al-r2, #8f7a10); --_r3: var(--al-r3, #7b3fb5); --_in: var(--al-inside, #1a8a55); --_out: var(--al-outside, #c0392b); --_pool: var(--al-pool, #8a9ab2); --_ac: var(--al-accent, #8f7a10); }
.card { border: 1px solid var(--al-rule, #2b3d57); border-radius: 8px; background: var(--al-bg, #162234); padding: 1rem 1.1rem 0.9rem; }
:host([theme='light']) .card { border-color: var(--al-rule, #cdd6e3); background: var(--al-bg, #ffffff); }
header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2rem 1rem; margin-bottom: 0.5rem; }
h3 { margin: 0; font-size: 1.1rem; font-weight: 600; } h4 { margin: 0.9rem 0 0.2rem; font-size: 0.95rem; font-weight: 600; }
.sub, .note, .hint { color: var(--al-muted, #93a3ba); font-size: 0.85rem; }
:host([theme='light']) .sub, :host([theme='light']) .note, :host([theme='light']) .hint { color: var(--al-muted, #51627b); }
select, button, input { font: inherit; color: inherit; }
select { background: transparent; border: 1px solid var(--al-rule, #2b3d57); border-radius: 5px; padding: 0.2rem 0.4rem; max-width: 100%; min-width: 0; }
select option { color: #0e1726; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.8rem; margin: 0.2rem 0 0.5rem; font-size: 0.9rem; }
.bar input[type=range] { flex: 1 1 10rem; min-width: 8rem; accent-color: var(--_ac); }
.btn { background: transparent; border: 1px solid var(--al-rule, #2b3d57); border-radius: 5px; padding: 0.15rem 0.7rem; cursor: pointer; }
.btn[aria-pressed='true'] { border-color: var(--_ac); } .btn:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--_ac); outline-offset: 2px; }
.btn:disabled { opacity: 0.45; cursor: default; }
.chart { overflow-x: auto; } .chart:focus-visible { outline: 2px solid var(--_ac); outline-offset: 2px; }
svg { display: block; width: 100%; min-width: 460px; height: auto; touch-action: pan-y; cursor: crosshair; }
svg text { font-family: inherit; font-size: 11.5px; fill: var(--al-muted, #93a3ba); }
:host([theme='light']) svg text { fill: var(--al-muted, #51627b); }
svg text.big { font-size: 12px; fill: var(--al-text, #e1e8f2); }
:host([theme='light']) svg text.big { fill: var(--al-text, #0e1726); }
.grid { stroke: var(--al-rule, #2b3d57); stroke-opacity: 0.55; } .axis { stroke: var(--al-muted, #93a3ba); }
.pool { fill: none; stroke: var(--_pool); stroke-width: 3; stroke-linecap: round; stroke-opacity: 0.55; }
.whisk { fill: none; stroke: var(--al-muted, #93a3ba); stroke-width: 1.2; stroke-opacity: 0.7; }
.conn { fill: none; stroke: var(--al-muted, #93a3ba); stroke-width: 1; stroke-dasharray: 3 3; }
.r0 { fill: var(--_r0); } .r1 { fill: var(--_r1); } .r2 { fill: var(--_r2); } .r3 { fill: var(--_r3); }
.in { fill: none; stroke: var(--_in); stroke-width: 2; } .out { fill: none; stroke: var(--_out); stroke-width: 2; stroke-linecap: round; } .plain { fill: var(--al-muted, #93a3ba); stroke: none; }
.sel { fill: none; stroke: var(--al-text, #e1e8f2); stroke-width: 1.6; } :host([theme='light']) .sel { stroke: var(--al-text, #0e1726); }
.id { fill: none; stroke: var(--al-muted, #93a3ba); stroke-dasharray: 5 4; stroke-opacity: 0.8; }
.line { fill: none; stroke: var(--_ac); stroke-width: 2; stroke-linejoin: round; } .dots { fill: none; stroke: var(--_ac); stroke-width: 6; stroke-linecap: round; }
.mk { stroke: var(--al-muted, #93a3ba); stroke-opacity: 0.6; stroke-dasharray: 2 4; }
.legend { display: flex; flex-wrap: wrap; gap: 0.2rem 1rem; font-size: 0.85rem; margin: 0.2rem 0 0.3rem; align-items: center; }
.legend span { display: inline-flex; align-items: center; gap: 0.3rem; } .legend svg { width: 1.1rem; min-width: 0; height: 1.1rem; cursor: default; }
.legend .r0 { fill: var(--_r0); } .legend .in, .legend .out { stroke-width: 2.2; }
.at { font-size: 0.88rem; font-variant-numeric: tabular-nums; min-height: 1.4em; margin: 0.2rem 0; }
.readout { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 0.4rem 1rem; margin: 0.6rem 0 0.3rem; }
.readout div { font-size: 0.85rem; color: var(--al-muted, #93a3ba); }
:host([theme='light']) .readout div { color: var(--al-muted, #51627b); }
.readout strong { display: block; font-size: 1.1rem; font-weight: 600; color: var(--al-text, #e1e8f2); font-variant-numeric: tabular-nums; }
:host([theme='light']) .readout strong { color: var(--al-text, #0e1726); }
.verdict { margin: 0.5rem 0; font-size: 0.92rem; }
details { margin-top: 0.6rem; font-size: 0.85rem; } summary { cursor: pointer; color: var(--al-muted, #93a3ba); }
table { border-collapse: collapse; margin-top: 0.4rem; font-variant-numeric: tabular-nums; }
th, td { padding: 0.15rem 0.9rem 0.15rem 0; text-align: right; } th:first-child, td:first-child, th:nth-child(2), td:nth-child(2) { text-align: left; }
.tbl { overflow-x: auto; max-height: 20rem; overflow-y: auto; }
.note { margin: 0.7rem 0 0; } .err { color: var(--_out); font-size: 0.9rem; } .warn { color: var(--al-muted, #93a3ba); font-size: 0.85rem; }
pre.rec { margin: 0.4rem 0 0; font-size: 0.78rem; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--al-muted, #93a3ba); }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

const pct = (v) => (v === null ? 'n/a' : `${Number((v * 100).toPrecision(3))}%`);
const signed = (v) => (v === null ? 'n/a' : `${v > 0 ? '+' : ''}${num(v)}`);

class AlRoundPlayer extends HTMLElement {
  static get observedAttributes() { return ['src', 'round', 'phase', 'y', 'metric']; }

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.doc = null;
    this.rows = [];
    this.index = 0;
    this.phase = 'proposed';
    this.axis = null;
    this.wantedAxis = null;
    this.metric = 'rmse';
    this.showEarlier = true;
    this.selId = null;
    this.error = '';
    this.warnings = [];
    this.attrErrors = [];
    this.timer = null;
    this.built = false;
    this.view = null;
    this._prov = null;
  }

  connectedCallback() {
    this.attrErrors = [];
    const ph = this.getAttribute('phase');
    if (ph !== null) { if (Object.hasOwn(PHASES, ph)) this.phase = ph; else this.attrErrors.push(`phase="${ph}" is not one of ${Object.keys(PHASES).join(', ')}; "${this.phase}" is shown.`); }
    const y = this.getAttribute('y');
    if (y !== null) { if (Object.hasOwn(Y_AXES, y)) this.wantedAxis = y; else this.attrErrors.push(`y="${y}" is not one of ${Object.keys(Y_AXES).join(', ')}.`); }
    const m = this.getAttribute('metric');
    if (m !== null) { if (Object.hasOwn(METRICS, m)) this.metric = m; else this.attrErrors.push(`metric="${m}" is not one of ${Object.keys(METRICS).join(', ')}; "${this.metric}" is shown.`); }
    this.build();
    this.update();
    if (this.getAttribute('src')) this.loadSrc(this.getAttribute('src'));
  }

  disconnectedCallback() { this.pause(); }

  attributeChangedCallback(name, _old, value) {
    if (!this.built || value === null) return;
    if (name === 'src') return this.loadSrc(value);
    this.attrErrors = this.attrErrors.filter((m) => !m.startsWith(`${name}=`));
    try { this.set({ [name]: name === 'round' ? Number(value) : value }); } catch (e) {
      this.attrErrors.push(`${name}="${value}": ${e.message}`);
      this.update();
    }
  }

  async loadSrc(src) {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`${src} answered ${res.status}`);
      this.setRounds(await res.json());
    } catch (e) {
      this.error = `The rounds could not be loaded: ${e.message}`;
      this.update();
    }
  }

  /** Give the component a document of rounds (see validateRounds in core.js for the format). A document with problems is refused whole. */
  setRounds(doc) {
    this.pause();
    const v = validateRounds(doc);
    this.warnings = v.warnings;
    this._prov = null;
    this.selId = null;
    if (!v.ok) {
      this.doc = null;
      this.rows = [];
      this.error = `The file has problems and was not drawn: ${v.errors.slice(0, 3).join('; ')}${v.errors.length > 3 ? `; and ${v.errors.length - 3} more` : ''}`;
    } else {
      this.error = '';
      this.doc = v.doc;
      this.rows = trajectory(v.doc);
      this.ext = extents(v.doc);
      this.reasons = reasonIndex(v.doc);
      const want = Number(this.getAttribute('round'));
      const at = this.doc.rounds.findIndex((r) => r.round === want);
      this.index = at >= 0 ? at : 0;
      if (this.getAttribute('round') !== null && at < 0) this.attrErrors.push(`round="${this.getAttribute('round')}" is not a round of the file; round ${this.doc.rounds[0].round} is shown.`);
    }
    this.build();
    this.update();
  }

  /** Change what is shown from script: { round, phase, y, metric, earlier }. Everything is checked first; one invalid value refuses the whole call with a RangeError and changes nothing. */
  set(values = {}) {
    if (values === null || typeof values !== 'object' || Array.isArray(values)) throw new RangeError('set() takes an object');
    const next = {};
    for (const [k, v] of Object.entries(values)) {
      if (k === 'round') {
        const at = this.doc ? this.doc.rounds.findIndex((r) => r.round === v) : -1;
        if (at < 0) throw new RangeError(`round ${JSON.stringify(v)} is not a round of the file`);
        next.index = at;
      } else if (k === 'phase') {
        if (!Object.hasOwn(PHASES, v)) throw new RangeError(`phase must be one of ${Object.keys(PHASES).join(', ')}`);
        next.phase = v;
      } else if (k === 'y') {
        if (!Object.hasOwn(Y_AXES, v)) throw new RangeError(`y must be one of ${Object.keys(Y_AXES).join(', ')}`);
        next.wantedAxis = v;
      } else if (k === 'metric') {
        if (!Object.hasOwn(METRICS, v)) throw new RangeError(`metric must be one of ${Object.keys(METRICS).join(', ')}`);
        next.metric = v;
      } else if (k === 'earlier') {
        if (typeof v !== 'boolean') throw new RangeError('earlier must be true or false');
        next.showEarlier = v;
      } else throw new RangeError(`unknown setting "${k}"`);
    }
    Object.assign(this, next);
    this.selId = null;
    this.update();
  }

  record() {
    if (!this.doc) return null;
    if (!this._prov) this._prov = provenance(this.doc);
    return this._prov;
  }

  getState() {
    const row = this.rows[this.index] || null;
    return {
      round: row ? row.round : null, phase: this.phase, y: this.axis, metric: this.metric, selected: this.selId,
      summary: row, trajectory: this.rows, warnings: this.warnings, provenance: this.record(),
    };
  }

  // ---- playback --------------------------------------------------------------------------------------------------

  sequence() {
    const out = [];
    this.rows.forEach((r, i) => { out.push([i, 'before'], [i, 'proposed']); if (r.n_measured > 0) out.push([i, 'measured']); });
    return out;
  }

  play() {
    if (!this.doc || this.timer) return;
    const seq = this.sequence();
    if (this.index === seq[seq.length - 1][0] && this.phase === seq[seq.length - 1][1]) { this.index = 0; this.phase = 'before'; this.update(); }
    this.timer = setInterval(() => this.step(), STEP_MS);
    this.updatePlay();
  }

  pause() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.built) this.updatePlay();
  }

  step() {
    const seq = this.sequence();
    const at = seq.findIndex(([i, p]) => i === this.index && p === this.phase);
    if (at < 0 || at === seq.length - 1) return this.pause();
    [this.index, this.phase] = seq[at + 1];
    this.selId = null;
    this.update();
  }

  // ---- building and drawing --------------------------------------------------------------------------------------

  build() {
    this.built = true;
    const title = this.doc && this.doc.title ? this.doc.title : 'Active-learning rounds';
    this.root.innerHTML = `<style>${CSS}</style>
      <div class="card">
        <header><h3>${esc(title)}</h3><span class="sub" data-sub></span></header>
        <div class="err" role="alert" data-err></div>
        <div class="warn" data-warn></div>
        <div class="bar">
          <button type="button" class="btn" data-prev aria-label="Previous round">&lt;</button>
          <input type="range" data-round min="0" max="${Math.max(0, this.rows.length - 1)}" step="1" value="0" aria-label="Round">
          <button type="button" class="btn" data-next aria-label="Next round">&gt;</button>
          <output data-roundout aria-live="polite"></output>
          <button type="button" class="btn" data-play aria-label="Play the rounds in turn">Play</button>
        </div>
        <div class="bar" role="group" aria-label="What the picture shows">
          ${Object.entries(PHASES).map(([k, label]) => `<button type="button" class="btn" data-phase="${k}" aria-pressed="false">${label}</button>`).join('')}
          <label>Vertical axis <select data-axis aria-label="Vertical axis of the scatter"></select></label>
        </div>
        <div class="legend" data-legend></div>
        <div class="chart" data-c="a" tabindex="0" aria-label="Predicted value against a score for the candidates of the round. Left and right arrow keys step through the compounds."><svg viewBox="0 0 ${W} ${H}" role="img"></svg></div>
        <div class="at" aria-live="polite" data-at></div>
        <div class="readout" data-readout></div>
        <p class="verdict" aria-live="polite" data-verdict></p>
        <h4>Predicted against measured</h4>
        <label class="hint"><input type="checkbox" data-earlier checked> show the earlier rounds faintly</label>
        <div class="chart" data-c="b"><svg viewBox="0 0 ${W} ${H}" role="img"></svg></div>
        <h4>How the rounds compare</h4>
        <div class="bar"><label>Quantity <select data-metric aria-label="Quantity drawn across the rounds">${Object.entries(METRICS).map(([k, m]) => `<option value="${k}">${esc(m.label)}</option>`).join('')}</select></label></div>
        <div class="chart" data-c="c" tabindex="0" aria-label="One quantity across the rounds. Left and right arrow keys change the round."><svg viewBox="0 0 ${W} ${H}" role="img"></svg></div>
        <details><summary>The proposed compounds of this round</summary><div class="tbl" data-tbl></div></details>
        <details data-recd><summary>Record of what is shown</summary><pre class="rec" data-rec></pre></details>
        <p class="note">The page draws the numbers of the file and computes summaries of them. It does not fit a model, check that the intervals are calibrated, or know the level of the interval.</p>
      </div>`;
    const $ = (q) => this.root.querySelector(q);
    this.svgA = $('[data-c=a] svg'); this.svgB = $('[data-c=b] svg'); this.svgC = $('[data-c=c] svg');
    $('[data-prev]').addEventListener('click', () => this.go(this.index - 1));
    $('[data-next]').addEventListener('click', () => this.go(this.index + 1));
    $('[data-round]').addEventListener('input', (e) => this.go(Number(e.target.value)));
    $('[data-play]').addEventListener('click', () => (this.timer ? this.pause() : this.play()));
    this.root.querySelectorAll('[data-phase]').forEach((b) => b.addEventListener('click', () => { this.phase = b.dataset.phase; this.selId = null; this.update(); }));
    $('[data-axis]').addEventListener('change', (e) => { this.wantedAxis = e.target.value; this.selId = null; this.update(); });
    $('[data-metric]').addEventListener('change', (e) => { this.metric = e.target.value; this.update(); });
    $('[data-earlier]').addEventListener('change', (e) => { this.showEarlier = e.target.checked; this.update(); });
    $('[data-recd]').addEventListener('toggle', () => this.drawRecord());
    const a = $('[data-c=a]');
    const toUnits = (svg, e) => { const r = svg.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]; };
    a.addEventListener('pointerdown', (e) => this.pick(...toUnits(this.svgA, e)));
    a.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.pick(...toUnits(this.svgA, e)); });
    a.addEventListener('keydown', (e) => {
      const keys = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };
      if (!(e.key in keys)) return;
      e.preventDefault();
      this.walk(keys[e.key]);
    });
    const c = $('[data-c=c]');
    c.addEventListener('pointerdown', (e) => {
      if (!this.trend || !this.trend.points.length) return;
      const [x] = toUnits(this.svgC, e);
      const nearest = this.trend.points.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b));
      this.go(nearest.i);
    });
    c.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') this.go(this.index - 1); else if (e.key === 'ArrowRight') this.go(this.index + 1); else if (e.key === 'Home') this.go(0); else if (e.key === 'End') this.go(this.rows.length - 1); else return;
      e.preventDefault();
    });
  }

  go(i) {
    if (!this.rows.length) return;
    this.index = Math.max(0, Math.min(this.rows.length - 1, Math.round(i)));
    this.selId = null;
    this.update();
  }

  /** The candidate nearest to a point of the scatter, within a few pixels. */
  pick(x, y) {
    if (!this.view) return;
    let best = null, bd = 18 * 18;
    for (const d of this.view.drawn) {
      const dd = (d.x - x) ** 2 + (d.y - y) ** 2;
      if (dd < bd || (dd === bd && best && d.c.proposed && !best.c.proposed)) { bd = dd; best = d; }
    }
    if (best && best.c.id !== this.selId) { this.selId = best.c.id; this.drawScatter(); this.drawAt(); }
  }

  /** Step through the compounds on the picture, by predicted value (proposed ones when they are shown). */
  walk(dir) {
    if (!this.view) return;
    let list = this.view.drawn;
    if (this.phase !== 'before' && list.some((d) => d.c.proposed)) list = list.filter((d) => d.c.proposed);
    list = [...list].sort((p, q) => p.c.predicted - q.c.predicted || (p.c.id < q.c.id ? -1 : 1));
    if (!list.length) return;
    const at = list.findIndex((d) => d.c.id === this.selId);
    const next = dir === -Infinity ? 0 : dir === Infinity ? list.length - 1 : Math.max(0, Math.min(list.length - 1, at < 0 ? (dir > 0 ? 0 : list.length - 1) : at + dir));
    this.selId = list[next].c.id;
    this.drawScatter();
    this.drawAt();
  }

  update() {
    const $ = (q) => this.root.querySelector(q);
    if (!this.built) return;
    const errs = [this.error, ...this.attrErrors].filter(Boolean);
    $('[data-err]').innerHTML = errs.map(esc).join('<br>');
    $('[data-warn]').textContent = this.warnings.join(' ');
    const has = !!this.doc;
    for (const el of this.root.querySelectorAll('.bar, .legend, .chart, .readout, details, label.hint, h4')) el.hidden = !has;
    $('[data-sub]').textContent = has ? `${this.rows.length} round${this.rows.length === 1 ? '' : 's'}${this.doc.unit ? `, values in ${this.doc.unit}` : ''}` : '';
    if (!has) { $('[data-verdict]').textContent = ''; $('[data-at]').textContent = ''; return; }
    const row = this.rows[this.index], round = this.doc.rounds[this.index];
    const slider = $('[data-round]');
    slider.max = String(this.rows.length - 1);
    slider.value = String(this.index);
    $('[data-roundout]').textContent = `Round ${row.round} (${this.index + 1} of ${this.rows.length})`;
    $('[data-prev]').disabled = this.index === 0;
    $('[data-next]').disabled = this.index === this.rows.length - 1;
    this.root.querySelectorAll('[data-phase]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.phase === this.phase)));
    $('[data-metric]').value = this.metric;
    $('[data-earlier]').checked = this.showEarlier;
    const axes = availableAxes(round);
    this.axis = axes.includes(this.wantedAxis) ? this.wantedAxis : axes[0] || null;
    const sel = $('[data-axis]');
    sel.innerHTML = axes.map((a) => `<option value="${a}">${esc(Y_AXES[a])}</option>`).join('');
    sel.value = this.axis || '';
    sel.disabled = axes.length < 2;
    this.updatePlay();
    this.drawLegend(round);
    this.drawScatter();
    this.drawAt();
    this.drawReadout(row);
    const pairs = pairsSvg({ doc: this.doc, ext: this.ext, index: this.index, showEarlier: this.showEarlier });
    this.svgB.innerHTML = pairs.svg;
    this.svgB.setAttribute('aria-label', pairs.n ? `Predicted against measured for the ${pairs.n} measured compounds of round ${row.round}` : `Round ${row.round} has no measured values`);
    this.trend = trendSvg({ doc: this.doc, rows: this.rows, metric: this.metric, index: this.index });
    this.svgC.innerHTML = this.trend.svg;
    this.svgC.setAttribute('aria-label', `${METRICS[this.metric].label} for each round; round ${row.round} is marked`);
    this.drawTable(round);
    this.drawRecord();
    this.dispatchEvent(new CustomEvent('al-round-player-change', { detail: { round: row.round, phase: this.phase, y: this.axis, metric: this.metric, selected: this.selId } }));
  }

  updatePlay() {
    const b = this.root.querySelector('[data-play]');
    if (!b) return;
    b.textContent = this.timer ? 'Pause' : 'Play';
    b.setAttribute('aria-label', this.timer ? 'Pause the replay' : 'Play the rounds in turn');
    b.disabled = !this.doc;
  }

  drawLegend(round) {
    const dot = (cls, shape) => `<svg viewBox="0 0 18 18" aria-hidden="true"><path class="${cls}" d="${shape}"/></svg>`;
    const names = [...new Set(round.candidates.filter((c) => c.proposed).map((c) => c.reason ?? 'not stated'))].sort();
    let s = `<span><svg viewBox="0 0 18 18" aria-hidden="true"><path class="pool" d="M9 9h0"/></svg>${this.phase === 'before' ? 'candidate' : 'not proposed'}</span>`;
    if (this.phase !== 'before') s += names.map((n) => { const k = this.reasons.get(n) ?? 0; return `<span>${dot(`r${k % 4}`, shapePath(k, 9, 9))}${esc(n)}</span>`; }).join('');
    if (this.phase === 'measured') s += `<span>${dot('in', 'M5.5 9a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0z')}measured, inside the interval</span><span>${dot('out', 'M5 5l8 8M5 13l8 -8')}measured, outside it</span>`;
    this.root.querySelector('[data-legend]').innerHTML = s;
  }

  drawScatter() {
    const round = this.doc.rounds[this.index];
    if (!this.axis) {
      this.view = { drawn: [], missing: round.candidates.length };
      this.svgA.innerHTML = `<text class="big" x="${W / 2}" y="${H / 2}" text-anchor="middle">this round has no score or interval to put on the vertical axis</text>`;
      return;
    }
    const first = scatterSvg({ doc: this.doc, ext: this.ext, round, phase: this.phase, axis: this.axis, reasons: this.reasons });
    const sel = first.drawn.find((d) => d.c.id === this.selId) || null;
    this.view = sel ? scatterSvg({ doc: this.doc, ext: this.ext, round, phase: this.phase, axis: this.axis, reasons: this.reasons, sel }) : first;
    this.svgA.innerHTML = this.view.svg;
    this.svgA.setAttribute('aria-label', describeRound(this.rows[this.index], this.phase, this.doc.unit));
  }

  drawAt() {
    const el = this.root.querySelector('[data-at]');
    const d = this.view && this.view.drawn.find((x) => x.c.id === this.selId);
    const miss = this.view && this.view.missing ? `${this.view.missing} candidate${this.view.missing === 1 ? ' has' : 's have'} no value for this axis and ${this.view.missing === 1 ? 'is' : 'are'} not drawn. ` : '';
    if (!d) { el.textContent = `${miss}Point at a compound, or press the arrow keys with the picture selected.`; return; }
    const c = d.c;
    const parts = [`${c.id}${c.label ? ` (${c.label})` : ''}`, `predicted ${num(c.predicted)}`];
    if (c.interval) parts.push(`interval ${num(c.interval[0])} to ${num(c.interval[1])}`);
    for (const [k, name] of [['uncertainty', 'uncertainty'], ['ei', 'expected improvement'], ['combined', 'combined']]) if (c[k] !== null) parts.push(`${name} ${num(c[k])}`);
    if (c.proposed) parts.push(`proposed${c.reason ? ` for ${c.reason}` : ''}`);
    if (c.measured !== null) {
      const inside = c.interval ? (c.measured >= c.interval[0] && c.measured <= c.interval[1] ? ', inside the interval' : ', outside the interval') : '';
      parts.push(`measured ${num(c.measured)}, error ${signed(c.measured - c.predicted)}${inside}`);
    } else if (c.proposed) parts.push('not measured');
    el.textContent = `${miss}${parts.join('; ')}`;
  }

  drawReadout(row) {
    const e = row.errors;
    const card = (label, v) => `<div>${esc(label)}<strong>${esc(v)}</strong></div>`;
    const u = this.doc.unit ? ` ${this.doc.unit}` : '';
    this.root.querySelector('[data-readout]').innerHTML = [
      card('candidates', String(row.n_candidates)), card('proposed', String(row.n_proposed)),
      card('measured', `${row.n_measured}${row.n_pending ? ` (${row.n_pending} waiting)` : ''}`), card('measured so far', String(row.n_assayed_after)),
      card('RMSE', e.rmse === null ? 'n/a' : `${num(e.rmse)}${u}`), card('bias', e.bias === null ? 'n/a' : `${signed(e.bias)}${u}`),
      card('Pearson r', e.r === null ? 'n/a' : num(e.r)), card('inside the interval', e.coverage === null ? 'n/a' : `${pct(e.coverage)} of ${e.n_interval}`),
      card('hit rate', row.hits ? `${row.hits.n_high} of ${row.hits.n_measured}` : 'n/a'),
    ].join('');
    this.root.querySelector('[data-verdict]').textContent = describeRound(row, this.phase, this.doc.unit)
      + (this.doc.high_threshold === null ? '' : ` A hit is a measured value of ${num(this.doc.high_threshold)} or more.`);
  }

  drawTable(round) {
    const rows = round.candidates.filter((c) => c.proposed);
    const shown = rows.slice(0, ROWS_SHOWN);
    const cell = (v) => `<td>${esc(num(v))}</td>`;
    this.root.querySelector('[data-tbl]').innerHTML = rows.length
      ? `<table><thead><tr><th>id</th><th>reason</th><th>predicted</th><th>interval</th><th>measured</th><th>error</th></tr></thead><tbody>${shown.map((c) => `<tr${c.id === this.selId ? ' class="cur"' : ''}><td>${esc(c.id)}</td><td>${esc(c.reason ?? 'not stated')}</td>${cell(c.predicted)}<td>${c.interval ? `${esc(num(c.interval[0]))} to ${esc(num(c.interval[1]))}` : 'n/a'}</td>${c.measured === null ? '<td>n/a</td><td>n/a</td>' : `${cell(c.measured)}<td>${esc(signed(c.measured - c.predicted))}</td>`}</tr>`).join('')}</tbody></table>${rows.length > shown.length ? `<p class="hint">The first ${shown.length} of ${rows.length} proposed compounds; getState() has the summary of all of them.</p>` : ''}`
      : '<p class="hint">This round proposed no compounds.</p>';
  }

  drawRecord() {
    const d = this.root.querySelector('[data-recd]');
    if (!d || !d.open) return;
    const r = this.record();
    this.root.querySelector('[data-rec]').textContent = r ? JSON.stringify(r, null, 1) : '';
  }
}

if (!customElements.get('al-round-player')) customElements.define('al-round-player', AlRoundPlayer);
export { AlRoundPlayer };
