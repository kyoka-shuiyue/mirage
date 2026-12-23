# Scoring long-task trials

Write down the work for each difficulty level and the evidence that will count as success. Freeze the plan and record its SHA-256 before releasing the materials. Whenever a check or criterion changes, freeze a new plan and score the trials separately. Give each participant only the materials needed to do the work. The evaluator keeps the original artifacts, records of actions, and reasons any checks went unmeasured.

```sh
python scripts/score_long.py plan.json --hash
python scripts/score_long.py plan.json trial-a.json trial-b.json --calibration weak.json correct.json
```

Pass any additional trial files after `trial-b.json`. Trials can still be scored without calibration. The report keeps the legacy routine-level cap when the two controls are missing. To call the scorer from Python, add the skill's [scripts directory](../scripts/) to the module search path and import `read_json(path)`, `plan_hash(plan)`, or `evaluate(plan, *observations, calibration=(weak, correct), roster=roster)`. To support a choice based on difficulty, supply the [preregistered roster](#finding-which-dimensions-distinguish-performance).

## Plan file

| Field | Value |
| --- | --- |
| `version` | The integer `1` |
| `weights` | An object mapping at least five dimension names to positive integer weights that add up to 100 |
| `levels` | An array in increasing difficulty order, with `kind`, `condition`, `source`, and `checks` at each level |
| `business` | At least one business gate, each with `id`, `action`, `sample`, `source`, and `kind` |
| `calibration` | An object with `weak_trial`, `correct_trial`, `baseline`, `challenge`, and `consequence` |

The first five `kind` values must be `routine` for ordinary work, `change` for a change in conditions, `conflict` for competing requirements, `handoff` for someone taking over independently, and `unseen` for an independent rerun under unfamiliar conditions. Use `extension` for any further levels and record the specific increase in difficulty, the source, and the checks.

Each level's `checks` maps every dimension name to an array. Use either two checks per dimension or four per dimension within a given level. For each check, record an `id`, an observable `action`, a `sample`, and a `source`. Checks can share a sample when they test different actions. Each scoring check must have a distinct action and sample pair. IDs must be unique across scoring checks and business gates and contain no whitespace. A business gate uses `must_fix` if failure requires a repair or `red_line` if failure breaches a hard limit.

Preregister a trial with a known omission in `weak_trial` and a trial that succeeds using a different valid approach in `correct_trial`. Put routine-level check IDs in `baseline` and check IDs from the change level or higher in `challenge`. Include at least one ID in each array. Use `consequence` to state the practical effect of omitting the actions in the challenge checks. Include checks that reveal the consequence and decide in advance which superficially different approaches are acceptable.

The SHA-256 uses UTF-8 JSON with sorted object keys and compact separators. Array order and the original string contents are preserved. Formatting and object key order can vary. Run `--hash` and copy the digest into each observation file. Use release records, participant accounts, and original artifacts to verify when the plan was frozen and whether the trials were independent.

## Trial observations

```json
{
  "trial": "A",
  "plan_sha256": "paste the 64-character lowercase hex digest from --hash",
  "checks": {
    "recover-1": {
      "status": "pass",
      "evidence": "recovery.txt, line 8. The new operator resumed the work using the latest receipt."
    }
  },
  "business": {}
}
```

Keep both `checks` for scoring and `business` for business gates. Each maps registered IDs to a `status` of `pass`, `fail`, or `unknown` and an `evidence` field. Give the location of the original artifact, what happened, or the reason a check remains unmeasured. Omitted entries appear as `unknown` with a generated explanation. For a failure, keep an artifact or record of an action that a reviewer can inspect. Calibration uses the same format and plan hash. Its trial IDs must match the two preregistered IDs.

## Reading the report

The top-level fields are `plan_sha256`, `calibration`, `trials`, and `comparisons`. Names and evidence supplied in the input appear in their original language. Scores and ranges use exact numeric strings. Read each range as `[lower, upper]`.

- A dimension completes a level when every check at that level and all earlier levels passes. The grade steps start at 0, 40, 60, 75, 85, and 92.5. Each further step halves the remaining distance to 100. At the first incomplete level, the proportion of passing checks determines how far the grade advances toward that level. The per-check results for later levels remain visible.
- `possible_grade_range` and `possible_score_range` compute the lower bound by treating unknown checks as failures and the upper bound by treating them as passes. Each calculation continues to its own first incomplete level. With no routine-level observations, the dimension's `baseline_status` is `unobserved` and `proven_grade_lower_bound` is `null`. A zero in that dimension's range is a mathematical lower bound.
- Calibration has `status` of `passed` or `unproven`. It passes when the control with a known omission passes every baseline check, both controls have observations for every selected check, at least one challenge check detects the omission, and the correct alternative has no recorded failures. For historical replay, `certified_through_level` reaches the highest challenge level that detected the omission and falls back to the routine level when the controls are unproven. The report includes `reasons` and, when controls were submitted, `challenge_consequence`, `detected_omissions`, `correct_control_failures`, and `control_observations`.
- Each `trial` identifies the observed run. Read `business_readiness` first when assessing use. `calibrated_score` reproduces the legacy score that used the same calibration cap for every dimension. `proven_score_lower_bound` and `possible_score_range` show the raw scoring evidence. With no routine-level observations in any dimension, `calibrated_score` and `proven_score_lower_bound` are `null`. `observed_baseline_weight` indicates how much of the weight has any routine-level evidence. The trial's `coverage` totals the scoring checks across dimensions.
- `dimensions` gives the `weight`, `baseline_status` (`observed` or `unobserved`), `coverage`, `completed_levels`, `certified_levels`, `proven_grade_lower_bound`, `possible_grade_range`, `possible_score_range`, and `levels` for each dimension. `coverage` counts `passed`, `failed`, `unknown`, and `total` checks. Each entry in `levels` includes the `level`, `condition`, `source`, `coverage`, and results in `checks`.
- `business_readiness` reports whether the agreed key uses passed. Its `status` is `red_line_breached`, `repair_required`, `pending_verification`, or `all_key_uses_passed`, in that order of precedence. The remaining fields are `red_line_failures`, `repair_required`, `pending_verification`, and `checks`. Use the difficulty and observation coverage to assess the whole task.
- `comparisons` pairs trials under the same frozen plan. The legacy `score_difference_range` subtracts the raw `right` score from the raw `left` score. A range strictly above or below zero gives a `score_verdict` of `left_leads` or `right_leads`. A range fixed at zero gives `tie`, and all other ranges give `undetermined`. `possible_score_relations` lists the relations the bounds permit. If the bounds permit a tie, a tie may still be impossible for any particular assignment of the missing observations. The report also shows `jointly_observed_checks`, `total_scoring_checks`, and the `observed_check_advantages` for each side.
- Use `selection_recommendation` for a choice between trials. It gives a `verdict` and its `basis`, with separate `core_readiness` for each side. A trial is `ready` when every business gate passed, `blocked` when a gate failed, and `pending` when there is an unverified gate and no failure. A ready trial is preferred over a blocked trial. Two blocked trials give `neither_ready`. When at least one trial is pending, the decision is `undetermined`.

The scorer checks the plan structure, counts, duplication, and combinations of results. The people conducting the evaluation and inspecting the original artifacts establish the actual difficulty, meaningful differences between checks, independence of sources, reliance on the delivered artifacts during handoff, and whether the evidence demonstrates success. A tie indicates equal scores under the frozen plan. Equivalence for a business use requires independent observations that support that use.

## Finding which dimensions distinguish performance

Before releasing the assessment, save a separate roster. Fill in the frozen `plan_sha256`. List at least two independently produced correct trials in `sound_trials` and at least one trial with a known defect in `weak_trials`. Supply the roster trials and candidate trials as positional arguments and add `--roster roster.json`. The raw score stays available. The `difficulty_by_dimension` report then shows which checks caught a known failure at each level.

For each dimension, every sound trial must pass both adjacent levels in full. At least one registered weak trial must pass the routine and preceding levels in full and fail at least one check at the current level. A recorded failure provides the required evidence. An unknown status or a different valid approach alone cannot establish failure.

`sound_trials_pass_routine` records whether every sound trial passed the routine checks. `adjacent_level_evidence` provides the `level`, `sound_trials_pass_both_levels`, and `weak_trials_failing_current_level`. The last field maps each qualifying weak trial ID to the IDs of the checks it failed. `proven_through_level` stops at the first level where the chain of evidence breaks. Only these consecutively proven levels contribute to the trial's `proven_score_by_dimension_difficulty`, which is a conservative lower bound when observations are missing. This score records performance on checks whose difficulty is supported separately from the raw score.

In each comparison, `calibrated_comparison` gives both possible score ranges, their left-minus-right range, check coverage, and the IDs of checks that one side passed and the other failed. Its `proven_through_level_by_dimension` identifies exactly which checks were used. The original weights stay fixed even when some dimensions have zero calibrated levels. Use those levels and the trial's per-check evidence to reproduce both bounds.

With two ready trials, a calibrated difference range strictly above or below zero gives `prefer_left` or `prefer_right` with basis `calibrated_score`. A fixed zero gives `tie` when the raw comparison also ties and has no observed advantages outside the calibrated scope. Review the individual check advantages even when the scores tie. For example, if two trials pass the routine checks and only one passes an unseen check, a routine-only roster yields scores tied at 40 and an `undetermined` recommendation with basis `difference_outside_calibrated_scope`.

A range that includes zero and another possible result leaves the choice `undetermined` with basis `calibrated_score_overlap`. A roster with no proven routine level gives `no_calibrated_scope`. Without a roster, `calibrated_comparison` is `null` and a choice between two ready trials remains `undetermined` with basis `roster_required`.
