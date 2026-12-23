# Scorecard calculator

Run these commands from the skill directory. Scorecards and paired observations use UTF-8 JSON.

```text
python scripts/score.py --example
python scripts/score.py left.json
python scripts/score.py left.json right.json --pair paired-observations.json
```

`--example` prints a blank scorecard with the seven default dimensions and weights. Existing V13 scorecards can be scored directly, including cards that omitted `weights` and `core`. The calculator reads the original built-in dimension names and uses their English names in the report. Custom dimension names and evidence stay in the language supplied. To score within a level, add a top-level `fine_plan` and put the results in that dimension's `fine` entry.

## Plan before testing

Before seeing the work, agree on the use being tested and the difficulty of the level. Define two equally important actions, A and B, that you can verify independently. Choose two distinct cases and try both actions in each. Use four cases when they have four different consequences for the user. In `source`, name who selected the cases and what they drew on, and explain the choice if you used four. Use short case IDs without spaces. Keep the whole `fine_plan` identical across the two cards, including the actions, case descriptions, and case selection source.

The following excerpt shows the entries to add or update. The `handoff` dimension starts at a proven level 5 (92.5). The new challenge is to recover after an earlier receipt is revoked.

```json
{
  "fine_plan": {
    "handoff": {
      "from_level": 5,
      "challenge": "A new operator recovers independently after the earlier receipt is revoked",
      "source": "The review team selected cases from sealed records 07 and 12",
      "A": "Find the original receipt that needs attention",
      "B": "Obtain a replacement receipt that can be checked after recovery",
      "cases": {
        "late": "The revoked receipt arrives after the replacement",
        "batch": "A revoked receipt and a still-valid receipt appear in the same batch"
      }
    }
  },
  "dimensions": {
    "handoff": {
      "level": 5,
      "evidence": "Original test log, page 8",
      "at": {
        "A": "Completed the handoff in a live test with a different kind of recipient",
        "B": "An independent check recorded the recovery from a different error"
      },
      "fine": {
        "late": {
          "A": {"passed": true, "evidence": "Recording 07 at 00:36 shows original receipt R19"},
          "B": {"passed": true, "evidence": "Recording 07 at 01:20 shows verification of replacement receipt R22"}
        },
        "batch": {
          "A": {"passed": true, "evidence": "Record 12 line 3 shows the selection of revoked receipt R26"},
          "B": {"passed": false, "evidence": "Record 12 line 7 shows that recovery restored the status but produced no replacement receipt"}
        }
      }
    }
  }
}
```

Use `true` for a pass, `false` for a tested failure, and `null` for an untested action. Include `evidence` for every cell. Record the actual result and its source for a test you ran, or the reason an action remains untested. Start at the `level` set in `from_level` and keep both pieces of `at` evidence for that level. Put all results for this step in `fine` and leave `next` and `unmet` empty.

The example passes three of four tested cells, giving a scale value of **95.3125** at level 5. Passing all four gives **96.25** at level 6. If the last cell is untested, the proven scale value stays at **92.5**, and the possible range is **95.3125 to 96.25**. The comparison uses a range for any affected difference. The report shows which cells passed and which remain untested.

If the challenge disproves the use demonstrated at the starting level, lower `level` to the highest level the evidence still supports and explain the change. Keep the same plan for comparison and retain any observations in `fine`. The score uses the evidence for the lower level. Use `level: null` if the lower level still needs evidence. If a core use failed in testing, record `false` and cite the evidence in its `core_checks` entry.

When starting at level 6 or higher, retain in `extensions` each new challenge used to advance from level 5 to the starting level. Enter `condition`, `source`, and the evidence that both actions passed in `A` and `B`. To advance again after passing every cell, add the completed `challenge` to `extensions`, cite the previous card's cell results, and set a materially different challenge in a new plan. The calculator catches repeated wording. Reviewers still need to check that the new use and evidence differ in substance.

## Read the reports

- Each entry in `dimensions` gives the whole `level`, unweighted `scale_value`, and weighted `proven_score`. The top-level `proven_score` is the sum from dimensions with a proven level. `observed_weight` is their combined weight. `pending_dimensions` lists dimensions without a proven level. When scoring ordinary next-level progress, `next_passed`, `next_failed`, and `next_untested` show the status of the two actions.
- The `fine` entry keeps the input plan and `cell_results` with their original statuses and evidence. It counts `passed_count`, `failed_count`, and `untested_count` out of `total_cells`. For work at the plan's starting level, `possible_scale_range` and `possible_score_range` give the lower and upper limits if the untested cells all fail or all pass. `observed_score_range` combines the ranges for dimensions with a proven level. `pending_fine_dimensions` names dimensions with untested cells.
- Exact scores and bounds are JSON strings. The calculator uses decimals when they fit exactly within eight decimal places and fractions otherwise. Fine scoring also displays `readable_scale_value` and `readable_proven_score` using truncated approximations where needed. A finite level always falls below 100.
- `meets_adoption_threshold` requires a proven total of at least 85, a whole level of at least 4 for correctness, a passing result for each of the preregistered core uses, a proven level in every dimension, and zero blockers. A card can meet the threshold on its proven score while an added challenge remains untested.

## Compare scorecards

`common_weight` covers the dimensions with a proven level on both cards. `left_common_score` and `right_common_score` report their proven totals over those dimensions. `common_score_difference` and `dimension_differences` subtract the right score from the left. When untested fine-scoring cells create uncertainty, the affected point differences are `null` and the calculator gives `common_score_difference_range` and `dimension_difference_ranges` instead.

`observed_fine_differences` lists cells where one side passed and the other failed in testing. `passing_side` is `left` or `right`. Equal scores can conceal different strengths. To establish equivalence within a tolerance, supply prespecified paired observations and verify both sides' core uses.

Set `complete` to indicate whether the observations cover everything agreed for the comparison. In `core_passed`, enter `true`, `false`, or `null` for each of `left` and `right`. Each entry in `tests` specifies `measure`, `scope`, `unit`, `evidence`, `prefer` (`lower` or `higher`), `tolerance`, `error`, `deterministic`, and the paired measurements in its `left` and `right` lists. Repeat paired measurements when the results can vary.

In `paired_results`, positive values in `left_advantage_range` favor the left side, regardless of which direction the original measure favors. The range includes the stated measurement error. `use_difference` summarizes what the evidence establishes about the listed uses.

Read `selection_recommendation` for the choice on the agreed uses. It gives a `verdict`, its `basis`, and the `core_readiness` of each side. A failed core check, a blocker, or a failed paired core use makes that side `blocked`. An expressly untested card or paired core use keeps the side `pending` even when another record says it passed. Both blocked sides give `neither_ready`, and a ready side is preferred over a blocked side. A pending core use leaves the choice `undetermined`.

With both core uses ready, a consistent advantage across the agreed observations can give `prefer_left` or `prefer_right`. Missing or inconclusive observations and advantages on both sides leave the choice `undetermined`. The `equivalent` verdict requires complete paired observations, both paired core uses confirmed, and every listed paired measurement within its agreed tolerance. The scores, paired measurement ranges, and fine-scoring cells remain available for review.
