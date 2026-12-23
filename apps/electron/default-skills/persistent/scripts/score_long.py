"""Score a frozen long-task assessment using calibration samples and recorded trial results."""

import argparse
import hashlib
from itertools import combinations
import json
from pathlib import Path
import sys
import unicodedata

from score import grade_value, has_text, require, selection_recommendation, show


KINDS = ("routine", "change", "conflict", "handoff", "unseen")
STATUSES = ("pass", "fail", "unknown")
MISSING = {"status": "unknown", "evidence": "No observation was submitted for this check."}
CHECK_FIELDS = {"id", "action", "sample", "source"}


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def reject_constant(value):
    raise ValueError(f"JSON does not allow {value}")


def read_json(path):
    return json.loads(
        Path(path).read_text(encoding="utf-8-sig"),
        object_pairs_hook=unique_object,
        parse_constant=reject_constant,
    )


def object_fields(value, fields, label):
    require(isinstance(value, dict) and set(value) == fields,
            f"{label} must contain exactly these fields: {', '.join(sorted(fields))}")


def require_text(value, label):
    require(has_text(value), f"{label} must contain text")


def require_id(value, label):
    require(has_text(value) and not any(char.isspace() for char in value),
            f"{label} must be an ID without whitespace")


def normalized(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def register_check(check, ids, label, *, business=False):
    fields = CHECK_FIELDS | {"kind"} if business else CHECK_FIELDS
    object_fields(check, fields, label)
    require_id(check["id"], f"{label} ID")
    require(check["id"] not in ids, f"Duplicate check ID: {check['id']}")
    ids.add(check["id"])
    for field in ("action", "sample", "source"):
        require_text(check[field], f"{label} {field}")
    if business:
        require(check["kind"] in ("must_fix", "red_line"), f"{label} must have kind must_fix or red_line")


def validate_calibration(control, levels_by_id):
    object_fields(
        control,
        {"weak_trial", "correct_trial", "baseline", "challenge", "consequence"},
        "calibration plan",
    )
    for key in ("weak_trial", "correct_trial"):
        require_id(control[key], key)
    require(control["weak_trial"] != control["correct_trial"], "Calibration must name two different trials")
    require_text(control["consequence"], "the practical consequence of missing a challenge check")
    for key in ("baseline", "challenge"):
        ids = control[key]
        require(isinstance(ids, list) and bool(ids), f"Calibration {key} must list check IDs")
        for identifier in ids:
            require_id(identifier, f"calibration {key}")
            require(identifier in levels_by_id, f"Unregistered calibration check: {identifier}")
        require(len(ids) == len(set(ids)), f"Calibration {key} contains duplicate checks")
    require(all(levels_by_id[key] == 1 for key in control["baseline"]),
            "Calibration baseline checks must come from the routine level")
    require(all(levels_by_id[key] >= 2 for key in control["challenge"]),
            "Calibration challenge checks must come from the change level or higher")


def validate_plan(plan):
    object_fields(plan, {"version", "weights", "levels", "business", "calibration"}, "scoring plan")
    require(type(plan["version"]) is int and plan["version"] == 1, "Scoring plan version must be 1")
    weights = plan["weights"]
    require(isinstance(weights, dict) and len(weights) >= 5, "Register at least five scoring dimensions")
    for name, value in weights.items():
        require_text(name, "dimension name")
        require(type(value) is int and value > 0, f"The weight for {name} must be a positive integer")
    require(len({normalized(name) for name in weights}) == len(weights), "Duplicate dimension name")
    require(sum(weights.values()) == 100, "Weights must add up to 100")

    levels = plan["levels"]
    require(isinstance(levels, list) and len(levels) >= len(KINDS), "Register all five required trial conditions")
    ids, conditions, action_samples = set(), set(), set()
    levels_by_id = {}
    for number, level in enumerate(levels, 1):
        label = f"level {number}"
        object_fields(level, {"kind", "condition", "source", "checks"}, label)
        expected_kind = KINDS[number - 1] if number <= len(KINDS) else "extension"
        require(level["kind"] == expected_kind, f"{label} must have kind {expected_kind}")
        require_text(level["condition"], f"{label} condition")
        require_text(level["source"], f"{label} source")
        condition = normalized(level["condition"])
        require(condition not in conditions, f"{label} repeats a previously registered condition")
        conditions.add(condition)
        object_fields(level["checks"], set(weights), f"{label} checks")
        counts = set()
        for name, checks in level["checks"].items():
            require(isinstance(checks, list) and len(checks) in (2, 4),
                    f"{label}, dimension {name}, must contain 2 or 4 checks")
            counts.add(len(checks))
            for index, check in enumerate(checks, 1):
                register_check(check, ids, f"{label}, dimension {name}, check {index}")
                pair = normalized(check["action"]), normalized(check["sample"])
                require(pair not in action_samples, f"Duplicate action and sample pair: {check['id']}")
                action_samples.add(pair)
                levels_by_id[check["id"]] = number
        require(len(counts) == 1, f"{label} must have the same number of checks in every dimension")

    business = plan["business"]
    require(isinstance(business, list) and bool(business), "Register at least one business gate")
    for index, check in enumerate(business, 1):
        register_check(check, ids, f"business gate {index}", business=True)
    validate_calibration(plan["calibration"], levels_by_id)
    return levels_by_id


def canonical_hash(plan):
    encoded = json.dumps(
        plan, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False,
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def plan_hash(plan):
    validate_plan(plan)
    return canonical_hash(plan)


def read_results(value, known_ids, label):
    require(isinstance(value, dict), f"{label} must map check IDs to results")
    for identifier, check in value.items():
        require(identifier in known_ids, f"{label} contains an unregistered check: {identifier}")
        object_fields(check, {"status", "evidence"}, identifier)
        require(check["status"] in STATUSES, f"{identifier} must have status pass, fail, or unknown")
        require_text(check["evidence"], f"evidence for {identifier} or a reason it remains unmeasured")
    return value


def validate_observation(observation, digest, score_ids, business_ids):
    object_fields(observation, {"trial", "plan_sha256", "checks", "business"}, "trial observation")
    require_id(observation["trial"], "trial ID")
    require(observation["plan_sha256"] == digest, f"Plan SHA-256 mismatch for {observation['trial']}")
    read_results(observation["checks"], score_ids, f"scoring observations for {observation['trial']}")
    read_results(observation["business"], business_ids, f"business observations for {observation['trial']}")


def report_calibration(control, calibration, levels_by_id):
    if calibration is None:
        return {"status": "unproven", "reasons": ["The two calibration samples were not submitted."], "certified_through_level": 1}

    weak, correct = calibration
    require(weak["trial"] == control["weak_trial"] and correct["trial"] == control["correct_trial"],
            "Calibration trials must match the frozen plan in this order: the control with a known omission, then the correct alternative.")
    selected = control["baseline"] + control["challenge"]
    weak_results = {key: dict(weak["checks"].get(key, MISSING)) for key in selected}
    correct_results = {key: dict(correct["checks"].get(key, MISSING)) for key in selected}
    weak_failures = [key for key in control["challenge"] if weak_results[key]["status"] == "fail"]
    warnings = sorted(key for table in ("checks", "business") for key, result in correct[table].items()
                      if result["status"] == "fail")
    reasons = []
    if any(result["status"] == "unknown" for result in (*weak_results.values(), *correct_results.values())):
        reasons.append("Calibration observations are missing.")
    if any(weak_results[key]["status"] != "pass" for key in control["baseline"]):
        reasons.append("The control with a known omission has not been shown to pass the baseline checks.")
    if not weak_failures:
        reasons.append("The challenge checks have yet to detect the known omission.")
    if warnings:
        reasons.append("The correct alternative failed one or more checks.")
    certified = 1 if reasons else max(levels_by_id[key] for key in weak_failures)
    return {
        "status": "unproven" if reasons else "passed",
        "reasons": reasons,
        "certified_through_level": certified,
        "challenge_consequence": control["consequence"],
        "detected_omissions": weak_failures,
        "correct_control_failures": warnings,
        "control_observations": {weak["trial"]: weak_results, correct["trial"]: correct_results},
    }


def tally(states):
    return {
        "passed": states.count("pass"),
        "failed": states.count("fail"),
        "unknown": states.count("unknown"),
        "total": len(states),
    }


def bound(by_level, *, optimistic):
    value = grade_value(0)
    for number, states in enumerate(by_level, 1):
        eligible = states.count("pass")
        if optimistic:
            eligible += states.count("unknown")
        next_value = grade_value(number)
        value += (next_value - value) * eligible / len(states)
        if eligible < len(states):
            break
    return value


def dimension_report(levels, name, weight, results, certified_limit):
    by_level, details = [], []
    for number, level in enumerate(levels, 1):
        checks = [
            {**check, **results.get(check["id"], MISSING)}
            for check in level["checks"][name]
        ]
        states = [check["status"] for check in checks]
        by_level.append(states)
        details.append({
            "level": number,
            "condition": level["condition"],
            "source": level["source"],
            "coverage": tally(states),
            "checks": checks,
        })
    evidence = any(status != "unknown" for status in by_level[0])
    complete = next((index for index, states in enumerate(by_level) if set(states) != {"pass"}), len(by_level))
    low = bound(by_level, optimistic=False)
    high = bound(by_level, optimistic=True)
    weighted = low * weight / 100, high * weight / 100
    return {
        "weight": weight,
        "baseline_status": "observed" if evidence else "unobserved",
        "coverage": tally([state for states in by_level for state in states]),
        "completed_levels": complete if evidence else None,
        "certified_levels": min(complete, certified_limit) if evidence else None,
        "proven_grade_lower_bound": show(low) if evidence else None,
        "possible_grade_range": [show(low), show(high)],
        "possible_score_range": [show(value) for value in weighted],
        "levels": details,
    }, weighted


def report_business(plan, results):
    checks = [{**check, **results.get(check["id"], MISSING)} for check in plan]
    red_lines = [check["id"] for check in checks if check["kind"] == "red_line" and check["status"] == "fail"]
    repairs = [check["id"] for check in checks if check["kind"] == "must_fix" and check["status"] == "fail"]
    unknown = [check["id"] for check in checks if check["status"] == "unknown"]
    if red_lines:
        status = "red_line_breached"
    elif repairs:
        status = "repair_required"
    elif unknown:
        status = "pending_verification"
    else:
        status = "all_key_uses_passed"
    return {
        "status": status,
        "red_line_failures": red_lines,
        "repair_required": repairs,
        "pending_verification": unknown,
        "checks": checks,
    }


def score_trial(plan, observation, certified_limit):
    rows, bounds = {}, {}
    for name, weight in sorted(plan["weights"].items()):
        rows[name], bounds[name] = dimension_report(
            plan["levels"], name, weight, observation["checks"], certified_limit,
        )
    totals = tuple(sum(values) for values in zip(*bounds.values()))
    anchor_has_evidence = any(row["baseline_status"] == "observed" for row in rows.values())
    cover = {
        label: sum(row["coverage"][label] for row in rows.values())
        for label in ("passed", "failed", "unknown", "total")
    }
    # Preserve the original global calibration score for replay.
    certified_points = sum(min(low, grade_value(certified_limit) * plan["weights"][name] / 100)
                           for name, (low, _) in bounds.items())
    business = report_business(plan["business"], observation["business"])
    if business["red_line_failures"] or business["repair_required"]:
        conclusion = "Fix the failures that could lead to incorrect outcomes first."
    elif not anchor_has_evidence:
        conclusion = "Assessing long-task ability requires observations at the routine level."
    elif cover["failed"]:
        conclusion = (
            "Some checks failed and others still need verification."
            if business["pending_verification"] or cover["unknown"]
            else "Some checks passed and some failed. Use the results for the relevant dimensions and intended uses."
        )
    elif business["pending_verification"] or cover["unknown"]:
        conclusion = "Some uses or harder checks still need verification. Keep the score range."
    elif certified_limit < len(plan["levels"]):
        conclusion = "The higher levels still need evidence that their checks can distinguish performance."
    else:
        conclusion = "The trial passed every check on this calibrated assessment."
    return {
        "trial": observation["trial"],
        "conclusion": conclusion,
        "calibrated_score": show(certified_points) if anchor_has_evidence else None,
        "proven_score_lower_bound": show(totals[0]) if anchor_has_evidence else None,
        "possible_score_range": [show(value) for value in totals],
        "coverage": cover,
        "observed_baseline_weight": sum(row["weight"] for row in rows.values() if row["baseline_status"] == "observed"),
        "business_readiness": business,
        "dimensions": rows,
    }, totals


def compare_trials(left, right, left_bounds, right_bounds, score_ids):
    low = left_bounds[0] - right_bounds[1]
    high = left_bounds[1] - right_bounds[0]
    if low > 0:
        verdict = "left_leads"
    elif high < 0:
        verdict = "right_leads"
    elif low == high == 0:
        verdict = "tie"
    else:
        verdict = "undetermined"

    advantages = {"left": [], "right": []}
    jointly_measured = 0
    for identifier in score_ids:
        first = left["checks"].get(identifier, MISSING)["status"]
        second = right["checks"].get(identifier, MISSING)["status"]
        jointly_measured += "unknown" not in (first, second)
        if (first, second) == ("pass", "fail"):
            advantages["left"].append(identifier)
        elif (first, second) == ("fail", "pass"):
            advantages["right"].append(identifier)
    possible = []
    if high > 0:
        possible.append("left_leads")
    if low <= 0 <= high:
        possible.append("tie")
    if low < 0:
        possible.append("right_leads")
    return {
        "left": left["trial"],
        "right": right["trial"],
        "score_verdict": verdict,
        "score_difference_range": [show(low), show(high)],
        "possible_score_relations": possible,
        "jointly_observed_checks": jointly_measured,
        "total_scoring_checks": len(score_ids),
        "observed_check_advantages": advantages,
    }


def difficulty_by_dimension(plan, roster, observations, digest):
    object_fields(roster, {"plan_sha256", "weak_trials", "sound_trials"}, "difficulty roster")
    require(roster["plan_sha256"] == digest, "The difficulty roster does not match the frozen plan")
    bad, good = roster["weak_trials"], roster["sound_trials"]
    require(isinstance(bad, list) and bool(bad) and isinstance(good, list) and len(good) >= 2,
            "Register at least one trial with a known defect and two distinct correct trials")
    by_name = {item["trial"]: item for item in observations}
    for name in bad + good:
        require_id(name, "roster trial")
        require(name in by_name, f"Missing registered roster trial {name}")
    require(len(set(bad + good)) == len(bad + good), "Duplicate roster trial ID")

    def statuses(name, cells):
        return [by_name[name]["checks"].get(cell["id"], MISSING)["status"] for cell in cells]

    profile = {}
    for name in plan["weights"]:
        batches = [level["checks"][name] for level in plan["levels"]]
        routine = batches[0]
        base_proved = all(set(statuses(candidate, routine)) == {"pass"} for candidate in good)
        consecutive = int(base_proved)
        steps = []
        for rank, (earlier, later) in enumerate(zip(batches, batches[1:]), 2):
            sound = all(set(statuses(candidate, earlier + later)) == {"pass"} for candidate in good)
            why = {candidate: [cell["id"] for cell in later if statuses(candidate, [cell]) == ["fail"]]
                   for candidate in bad if set(statuses(candidate, routine + earlier)) == {"pass"}}
            witnesses = {candidate: identifiers for candidate, identifiers in why.items() if identifiers}
            if sound and witnesses and consecutive == rank - 1:
                consecutive = rank
            steps.append({
                "level": rank,
                "sound_trials_pass_both_levels": sound,
                "weak_trials_failing_current_level": witnesses,
            })
        profile[name] = {
            "sound_trials_pass_routine": base_proved,
            "proven_through_level": consecutive,
            "adjacent_level_evidence": steps,
        }
    return profile


def bounds_in_proved_steps(trial, scope):
    low, high = 0, 0
    for name, end in scope.items():
        row = trial["dimensions"][name]
        levels = [[check["status"] for check in step["checks"]] for step in row["levels"][:end]]
        low += bound(levels, optimistic=False) * row["weight"] / 100
        high += bound(levels, optimistic=True) * row["weight"] / 100
    return low, high


def business_core_readiness(trial):
    status = trial["business_readiness"]["status"]
    return {
        "all_key_uses_passed": "ready",
        "pending_verification": "pending",
        "repair_required": "blocked",
        "red_line_breached": "blocked",
    }[status]


def recommend_trial(comparison, scoped):
    if scoped is None:
        return "undetermined", "roster_required"
    if not scoped["total_scoring_checks"]:
        return "undetermined", "no_calibrated_scope"
    verdict = scoped["score_verdict"]
    if verdict == "left_leads":
        return "prefer_left", "calibrated_score"
    if verdict == "right_leads":
        return "prefer_right", "calibrated_score"
    if verdict == "undetermined":
        return "undetermined", "calibrated_score_overlap"
    if (comparison["score_verdict"] != "tie"
            or comparison["observed_check_advantages"] != scoped["observed_check_advantages"]):
        return "undetermined", "difference_outside_calibrated_scope"
    return "tie", "calibrated_score"


def evaluate(plan, *observations, calibration=None, roster=None):
    """Score, calibrate, and compare trials against the same plan."""
    require(bool(observations), "Submit at least one trial")
    levels_by_id = validate_plan(plan)
    digest = canonical_hash(plan)
    score_ids = sorted(levels_by_id)
    business_ids = {check["id"] for check in plan["business"]}
    for observation in observations:
        validate_observation(observation, digest, levels_by_id, business_ids)
    require(len({observation["trial"] for observation in observations}) == len(observations),
            "Duplicate trial ID among the observations")
    if calibration is not None:
        require(isinstance(calibration, (list, tuple)) and len(calibration) == 2,
                "Submit calibration observations in this order: the control with a known omission, then the correct alternative")
        for observation in calibration:
            validate_observation(observation, digest, levels_by_id, business_ids)
        for observed in observations:
            for control in calibration:
                if observed["trial"] == control["trial"]:
                    require(observed == control, f"Scoring and calibration observations differ for {observed['trial']}")
    calibration_report = report_calibration(plan["calibration"], calibration, levels_by_id)
    trials, bounds = zip(*(score_trial(plan, obs, calibration_report["certified_through_level"]) for obs in observations))
    report = {"plan_sha256": digest, "calibration": calibration_report, "trials": list(trials), "comparisons": []}
    if roster is not None:
        profile = difficulty_by_dimension(plan, roster, observations, digest)
        report["difficulty_by_dimension"] = profile
        scope = {name: row["proven_through_level"] for name, row in profile.items()}
        scoped_ids = sorted(
            cell["id"] for name, end in scope.items()
            for level in plan["levels"][:end] for cell in level["checks"][name]
        )
        scoped_bounds = [bounds_in_proved_steps(trial, scope) for trial in trials]
        for trial, (low, _) in zip(trials, scoped_bounds):
            observed = any(end and trial["dimensions"][name]["baseline_status"] == "observed"
                           for name, end in scope.items())
            trial["proven_score_by_dimension_difficulty"] = show(low) if observed else None
    for a, b in combinations(range(len(trials)), 2):
        comparison = compare_trials(observations[a], observations[b], bounds[a], bounds[b], score_ids)
        scoped = None
        if roster is not None:
            scoped = compare_trials(observations[a], observations[b], scoped_bounds[a], scoped_bounds[b], scoped_ids)
            scoped["proven_through_level_by_dimension"] = scope
            scoped["left_possible_score_range"] = [show(value) for value in scoped_bounds[a]]
            scoped["right_possible_score_range"] = [show(value) for value in scoped_bounds[b]]
        core = {"left": business_core_readiness(trials[a]), "right": business_core_readiness(trials[b])}
        verdict, basis = recommend_trial(comparison, scoped)
        comparison["calibrated_comparison"] = scoped
        comparison["selection_recommendation"] = selection_recommendation(core, verdict, basis)
        report["comparisons"].append(comparison)
    return report


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", help="frozen scoring plan JSON")
    parser.add_argument("observations", nargs="*", help="one or more trial observation JSON files")
    parser.add_argument(
        "--calibration", nargs=2, metavar=("WEAK", "CORRECT"),
        help="observations for the control with a known omission and the correct alternative",
    )
    parser.add_argument(
        "--roster",
        help="preregistered roster of correct and defective trials for checking adjacent levels in each dimension",
    )
    parser.add_argument("--hash", action="store_true", help="validate the plan and print its SHA-256 digest")
    args = parser.parse_args()
    if args.hash and (args.observations or args.calibration or args.roster):
        parser.error("--hash accepts only the plan file")
    try:
        plan = read_json(args.plan)
        if args.hash:
            print(plan_hash(plan))
            return
        observations = [read_json(path) for path in args.observations]
        calibration = [read_json(path) for path in args.calibration] if args.calibration else None
        roster = read_json(args.roster) if args.roster else None
        print(json.dumps(evaluate(plan, *observations, calibration=calibration, roster=roster), ensure_ascii=False, indent=2))
    except (ValueError, OSError, UnicodeError) as exc:
        parser.exit(2, f"Invalid scoring input: {exc}\n")


if __name__ == "__main__":
    main()
