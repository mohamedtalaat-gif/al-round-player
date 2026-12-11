# al-round-player

A web component that replays an active-learning loop round by round. For each round it draws the candidates as the model saw them (predicted value against an uncertainty or expected-improvement score), marks the compounds the round proposed and the reason for each, and, once the bench has answered, joins every measured value to its prediction and says whether it fell inside the interval the model gave. Under the picture it follows the error, the bias, the coverage of the stated interval and the hit rate from one round to the next. I wrote it to see what the rounds of a loop did to the model, from the numbers the loop wrote down, without a second model standing between the reader and the file.

```html
<al-round-player src="rounds.json"></al-round-player>

<script type="module" src="https://cdn.jsdelivr.net/gh/mohamedtalaat-gif/al-round-player@1.0.0/src/al-round-player.js"></script>
```

The demo in `demo/` replays a synthetic loop (see Data and credits). It must be served over HTTP, because modules and `fetch` do not work from `file://`:

```bash
python3 -m http.server 8000   # then open http://localhost:8000/demo/
```

## What is shown

Nothing is fitted or predicted by the page. It takes the numbers of a file, checks them, and computes summaries of them.

- **Model before the round.** Every candidate of the round, predicted value on the horizontal axis and a score on the vertical one (uncertainty, expected improvement, the combined score, or the width of the interval).
- **Proposed.** The compounds the round proposed stand out from the rest of the pool, one shape and colour for each reason, with a line for the interval of each.
- **Measured.** Each measured value is joined to its prediction. A hollow circle means the value fell inside the interval, a cross means it fell outside. A compound that was proposed and has no measurement yet is counted as waiting and not drawn as measured.
- **Predicted against measured.** One round at a time on the line of equality, with the earlier rounds faint behind it.
- **How the rounds compare.** One quantity per round (error, bias, correlation, coverage, hit rate, the mean uncertainty of the pool, the largest expected improvement in the pool), with the current round marked. A click on the chart moves to the nearest round.

For the proposed compounds with a measured value, the error is measured minus predicted. The page gives:

| Value | Definition |
|---|---|
| bias | mean of the error |
| MAE | mean of the absolute error |
| RMSE | square root of the mean of the squared error |
| Pearson r | predicted against measured, from three pairs, and only when both vary; otherwise n/a |
| inside the interval | share of the measured values between the two ends of their interval, ends included, over the pairs that have an interval |
| hit rate | share of the measured values at or above `high_threshold`; no rate is shown when the file gives no threshold |
| mean uncertainty | mean uncertainty score of the pool of the round, or n/a if no candidate has one |
| largest EI, mean of the top 30 | the largest and the mean of the 30 largest expected-improvement scores of the pool |

The numbers describe the proposed compounds only, because only those were sent to the bench. A round with few measured compounds gives noisy values, so the readout gives the number of compounds measured, and the number behind the coverage and the hit rate, next to the values. The page does not test any of these differences between rounds.

## Attributes

| Attribute | Meaning | Default |
|---|---|---|
| `src` | URL of a JSON document of rounds (see below) | none |
| `round` | The round number to show | the first |
| `phase` | `before`, `proposed` or `measured` | `proposed` |
| `y` | Vertical axis of the scatter: `uncertainty`, `ei`, `combined` or `width` | the first score the round has |
| `metric` | The quantity of the lower chart: `rmse`, `mae`, `bias`, `r`, `coverage`, `hit_rate`, `mean_uncertainty` or `max_ei` | `rmse` |
| `theme` | `light` for a light card; dark is the default | dark |

An attribute that is not valid (a `phase` that is none of the three, a `round` that is not in the file) is reported above the chart together with what is shown instead. Nothing is substituted silently.

Colours, font and background come from custom properties: `--al-bg`, `--al-text`, `--al-muted`, `--al-rule`, `--al-accent`, `--al-r0` to `--al-r3` (the four reason colours), `--al-inside`, `--al-outside`, `--al-pool`, `--al-font`. The scatter takes the arrow keys, Home and End when it has focus (they step through the proposed compounds in order of predicted value) and the pointer; the lower chart takes the arrow keys to change the round. Everything has a text equivalent: the picture carries a sentence that says what it shows, and the proposed compounds are listed in a table under it. The play button steps through the phases of each round, one every one and a half seconds, with nothing animated between steps; playback stops when the element leaves the page.

## The document of rounds

```json
{
  "title": "My loop",
  "unit": "log BB",
  "high_threshold": -1.0,
  "rounds": [
    {
      "round": 1,
      "candidates": [
        { "id": "C0001", "predicted": -1.9, "ci_width": 1.4, "uncertainty": 0.35, "ei": 0.02 },
        { "id": "C0042", "predicted": -0.8, "interval": [-1.5, -0.2], "uncertainty": 0.31, "ei": 0.11,
          "proposed": true, "reason": "expected_improvement", "measured": -0.6 }
      ]
    }
  ]
}
```

Each candidate needs an `id` (text, unique within its round) and a `predicted` value. Everything else is optional: `label`, `uncertainty`, `ei`, `combined` (scores, not negative for the first two), an interval as `interval: [low, high]` or as `ci_width`, `proposed` (true or false), `reason` (why it was proposed) and `measured`, which is only allowed on a compound that was proposed. `ci_width` is the full width of an interval centred on the prediction. An `interval` must contain the prediction, and only one of the two may be given. Round numbers are whole numbers from 1 and must rise; a gap is allowed. `unit` is the unit of `predicted` and `measured`, which have to be in the same unit for the error to mean anything. A round with a compound that was measured in an earlier round and is offered again gets a warning and is otherwise accepted.

The file is checked when it loads and the first three problems are printed above the chart, with the round, the candidate and the reason. A document with a problem is refused whole: the chart is not drawn from a part of it. Nothing is repaired. Text given where a number belongs, an infinite number, a value larger than 1e9 in size, an id with spaces at its ends, a field the format does not know, an interval that excludes its prediction and a measured value on a compound that was not proposed are each refused. The limits are 100 rounds, 20,000 candidates in a round, 2,000 proposed in a round, 200,000 in all and 200 characters in any text; a file over a limit is refused, not cut. The list of problems stops at the first 100 and says so.

### From the engine's tables

`src/core.js` can read the proposal table of the BBB Engine, by its column names, so that a round does not have to be written out by hand:

| Column | Becomes |
|---|---|
| `compound_id` | `id` |
| `predicted_kpuu` | `predicted` |
| `predicted_ci_width` | `ci_width` |
| `uncertainty_score` | `uncertainty` |
| `ei_score` | `ei` |
| `combined_score` | `combined` |
| `selection_reason` | `reason` |

Every row of such a table is a proposed compound; the other columns (the structure, for one) are not read. Measured values come back from the bench as a second table with the columns `id` and `measured`:

```js
import { roundFromCsv, attachMeasured, validateRounds } from 'al-round-player/core';

let round = roundFromCsv(proposalsCsvText, 5);       // the table of proposals, as round 5
round = attachMeasured(round, assayCsvText);          // compounds not in the second table stay unmeasured
const checked = validateRounds({ unit: 'log kp,uu', rounds: [round] });
```

A column that is missing, a column named twice, a quote that is never closed, a row of the wrong length, a value that is not a number, a compound that is not in the round or one given twice in the second table is a `RangeError` that names the line.

## Script access

```js
const el = document.querySelector('al-round-player');
el.addEventListener('al-round-player-change', (e) => console.log(e.detail));   // { round, phase, y, metric, selected }
el.setRounds(doc);                                   // a document of rounds; refused whole if it has problems
el.set({ round: 3, phase: 'measured', y: 'ei', metric: 'coverage', earlier: false });
el.play(); el.pause();                               // step through before, proposed and measured of each round
el.getState();                                       // round, phase, y, metric, selected, summary, trajectory, warnings, provenance
```

`set()` checks every value before it changes anything: a round that is not in the file, a phase, axis or metric that is not one of the names above, or a setting it does not know raises a `RangeError` and leaves the view as it was.

`src/core.js` holds the calculation without any DOM, so it runs in Node (`npm install github:mohamedtalaat-gif/al-round-player#1.0.0`):

```js
import { validateRounds, trajectory } from 'al-round-player/core';

const { ok, errors, doc } = validateRounds(JSON.parse(text));
if (ok) console.table(trajectory(doc).map((r) => ({ round: r.round, n: r.n_measured, rmse: r.errors.rmse, coverage: r.errors.coverage })));
```

## The record of what is shown

`getState().provenance`, `provenance(doc)` in `core.js` and the panel "Record of what is shown" under the charts give the same record: the version, the SHA-256 of the checked document as canonical text (keys sorted, numbers as JavaScript writes them), the counts of rounds, candidates, proposed and measured, and the SHA-256 of the rules the summaries follow (the definitions in the table above, the top-30 size and the limits). The record has no date and no machine in it on purpose: the same file and version give the same two hashes in Node and in the browser, and a change to a definition changes the second one. The record is computed when it is asked for, not when the file loads. The SHA-256 is written out in `src/sha256.js` so that it is synchronous in both places; tests compare it with the standard vectors and with `node:crypto`.

## Tests

`npm test` runs `scripts/check-test-count.mjs`, which does four things in one command:

- It runs every file in `test/` and counts the `test(` calls it finds in them. The count has to equal the number the runner reports as run and as passed. `node --test` alone accepts a test that never registers, for instance one inside a condition that is false. A skipped or todo test fails the check, and so does a count below the floor in `package.json`, so a test cannot disappear unnoticed. Raise the floor when tests are added.
- The statistics are checked against values worked out by hand on small cases (`core.test.js`): bias, MAE, RMSE and r on three pairs, coverage with an end on the boundary, the hit rate with a measured value equal to the threshold, the top-30 mean, how many compounds have been measured before and after each round.
- The hostile input in `test/hostile.json` (63 documents: text where a number belongs, infinities, an interval that excludes its prediction, ids that repeat or carry control characters, keys such as `__proto__`, very long and very deep values, hostile CSV) must be refused with a message that names the problem, never with another kind of error and never with a number that is not finite.
- The seeded fuzz tests (`test/fuzz.test.js`) draw 2,400 valid documents and compare every summary with an independent reference written out from the definitions on the raw input, check that the summaries do not depend on the order of compounds or the names of ids and that shifting and scaling the values moves the statistics as it should, and push 15,000 hostile and mutated documents and 4,000 random CSV texts through the checker and the reader, each of which has to be refused with a message or accepted, with no other outcome. The generator has to reach both outcomes many times, so a generator that stops being hostile fails. The seeds are fixed in the file, so a failure repeats.

The drawing is plain functions from numbers to SVG text (`src/draw.js`), so Node runs it: for every round, phase and axis of the demo, and for 150 random and six degenerate documents (one candidate, equal values, all scores zero, values near 1e-9 and near 1e8), a test checks that the markup has no `NaN`, `undefined` or infinite number, that every marker is inside the plot area and that every candidate is either drawn or counted as having no value for the axis. Text that goes into the markup is escaped, and a test puts markup in a unit and checks that it comes out inert. The demo data are regenerated from the seed by a test and must equal the file byte for byte.

To see whether the tests would notice a mistake, I changed the code in fifteen ways by hand (a boundary of the interval, a boundary of the hit threshold, `ci_width` read as a half width, r from two pairs, the size of the top group, which compounds count as measured, the formula of the RMSE, the sign of the bias, outside drawn as inside, the column of a round on the trend chart, the start of the score axis, proposed compounds left in the pool, the order of the reasons, an angle bracket not escaped, a negative width accepted) and ran the tests on each copy. Each was caught.

The size and speed budgets are in `test/budget.test.js`: the code shipped to the page is about 67 KB (22 KB gzipped) and the test fails above 74 KB raw or 24.5 KB gzipped; the demo data are 115 KB (21 KB gzipped). On a file at the limits (10 rounds of 20,000 candidates) checking and summarising took 100 ms in Node, the record 1.2 s, and one redraw of the three charts 10 ms; in a desktop browser on one Mac the component loaded that file in 150 ms and changed round in about 6 ms of script, not counting the browser's own layout and painting. Nothing here is loaded from another origin, and a test checks that no import, fetch or script in the code or the demo points to one, and that the code uses no cookies and no web storage. I did not measure the load on a slow connection; the size is the figure to judge that by.

## Limits

- The page replays the numbers of a file. It does not know how the model that produced them was fitted, so it cannot say whether the uncertainty is calibrated. It shows how often the measured value fell inside the stated interval and leaves the conclusion to the reader.
- The level of an interval is not in the file and is not assumed. A file that gives `ci_width` as the full width of a 95% interval and one that gives a 68% interval look the same here; the coverage that is shown is only meaningful against the level the model claims.
- The hit threshold comes from the document. The page never chooses one.
- Every number describes the proposed compounds, which were picked because of their scores. They are not a random sample of the pool, so the errors measured on them say little about the error of the model on the pool as a whole.
- With 20 compounds in a round, one compound moves the coverage by 5 points and the hit rate by the same. The component prints the counts for that reason.
- Predicted and measured have to be in the same unit. The page checks that they are finite numbers, not that they mean the same thing.
- A compound that appears in two rounds is drawn in each. The warning is given; the page does not try to follow it from round to round.
- Four shapes and colours mark reasons. A fifth reason reuses the first, and the table under the picture still names every reason.

## Data and credits

The demo data are synthetic. `scripts/make-demo.mjs` builds 300 candidates with two descriptors each and a hidden property that is a fixed function of them, measures ten at random before the first round, and then runs five rounds: a Gaussian process with a squared-exponential kernel and fixed noise is refitted on what has been measured, twelve compounds are proposed for their uncertainty and eight for their expected improvement, and the bench value is the hidden function plus noise. The first four rounds are measured; the fifth holds proposals only. The seed is fixed in the file, so the same file comes out every time, and the error falling from 0.51 to 0.13 across the four measured rounds is what that model does on that function, not something typed in. No measurement from any laboratory is in this repository.

The column names of the table reader are those of the proposal tables of the BBB Engine (Gabr Lab, Columbia University); the engine itself is not part of this repository and nothing from it is used here.

## Licence

MIT. See `LICENSE`.
