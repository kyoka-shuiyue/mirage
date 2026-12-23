"""Score evidence and compare work under the same conditions. Uses the Python standard library."""
import argparse
import json
import sys
from fractions import Fraction
from pathlib import Path


WEIGHTS = {
    "anticipation": 15,
    "correctness": 25,
    "judgment": 15,
    "verification": 15,
    "handoff": 10,
    "change": 10,
    "efficiency": 10,
}
_LEGACY_NAMES = {
    "\u9884\u5224": "anticipation",
    "\u6b63\u786e": "correctness",
    "\u5224\u65ad": "judgment",
    "\u9a8c\u8bc1": "verification",
    "\u4ea4\u63a5": "handoff",
    "\u53d8\u5316": "change",
    "\u6548\u7387": "efficiency",
}
_LEGACY_WEIGHTS = {old: WEIGHTS[new] for old, new in _LEGACY_NAMES.items()}
_LEGACY_CORE = "\u6b63\u786e"
BASE = (0, 40, 60, 75, 85)
ACTIONS = ("A", "B")
_PAIR_LEFT_LEADS = "Left leads on this measure"
_PAIR_RIGHT_LEADS = "Right leads on this measure"
_PAIR_EQUIVALENT = "Equivalent within the agreed tolerance"
_PAIR_INSUFFICIENT = "Insufficient evidence"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def grade_value(level):
    require(type(level) is int and level >= 0, "A level must be a nonnegative integer.")
    if level < len(BASE):
        return Fraction(BASE[level])
    return 100 - Fraction(15, 2 ** (level - 4))


def show(number):
    """Format exact values without rounding finite evidence up to 100."""
    number = Fraction(number)
    if number.denominator == 1:
        return str(number.numerator)
    whole, rest = divmod(abs(number.numerator), number.denominator)
    digits = []
    while rest and len(digits) < 8:
        digit, rest = divmod(rest * 10, number.denominator)
        digits.append(str(digit))
    if not rest:
        sign = "-" if number < 0 else ""
        return sign + str(whole) + "." + "".join(digits)
    return f"{number.numerator}/{number.denominator}"


def has_text(value):
    return isinstance(value, str) and bool(value.strip())


def wording(value):
    return " ".join(value.split())


def readable(number):
    exact = show(number)
    if "/" not in exact:
        return exact
    scale = 10 ** 8
    truncated = int(number * scale)
    if not truncated:
        return "absolute value below 0.00000001"
    return "approximately " + show(Fraction(truncated, scale))


def read_fine_plan(card, factors):
    plans = card.get("fine_plan", {})
    require(isinstance(plans, dict) and set(plans) <= set(factors), "fine_plan keys must match scored dimensions.")
    for name, plan in plans.items():
        label = name + " fine scoring"
        require(isinstance(plan, dict) and set(plan) == {"from_level", "challenge", "source", "A", "B", "cases"},
                label + " requires from_level, challenge, source, A, B, and cases.")
        start = plan["from_level"]
        require(type(start) is int and start >= 1, label + " must start at a whole level of at least 1.")
        require(all(has_text(plan[key]) for key in ("challenge", "source", *ACTIONS)),
                label + " requires a new challenge, who selected the cases and from which material, and two observable actions.")
        require(wording(plan["A"]) != wording(plan["B"]), label + " requires two distinct actions for A and B.")
        cases = plan["cases"]
        require(isinstance(cases, dict) and len(cases) in (2, 4),
                label + " requires two prespecified cases, or four when the use calls for them.")
        require(all(has_text(key) and not any(char.isspace() for char in key) and has_text(value)
                    for key, value in cases.items()), label + " requires a short identifier without spaces and a description for each case.")
        require(len({wording(value) for value in cases.values()}) == len(cases),
                label + " requires distinct case descriptions.")
    return plans


def read_fine_cells(name, plan, cells):
    require(isinstance(cells, dict) and set(cells) == set(plan["cases"]),
            name + " requires fine results for every prespecified case.")
    for case, checks in cells.items():
        label = f"{name} · {case}"
        require(isinstance(checks, dict) and set(checks) == set(ACTIONS), label + " requires a separate entry for A and B.")
        for action, check in checks.items():
            require(isinstance(check, dict) and set(check) == {"passed", "evidence"}
                    and (type(check["passed"]) is bool or check["passed"] is None)
                    and has_text(check["evidence"]),
                    f"{label} · {action} requires true, false, or null and evidence of the result or the reason it remains untested.")
    return cells


def report_fine(name, plan, row):
    cells = read_fine_cells(name, plan, row["fine"]) if "fine" in row else {}
    states = [checks[action]["passed"] for checks in cells.values() for action in ACTIONS]
    total = len(plan["cases"]) * len(ACTIONS)
    return {
        "plan": plan,
        "starting_level": row.get("level"),
        "starting_level_evidence": row.get("at", {}),
        "previous_extensions": row.get("extensions", []),
        "cell_results": cells,
        "passed_count": states.count(True),
        "failed_count": states.count(False),
        "untested_count": total - len(states) + states.count(None),
        "total_cells": total,
    }


def fine_value(level, details):
    base = grade_value(level)
    step = grade_value(level + 1) - base
    passed, unknown, total = details["passed_count"], details["untested_count"], details["total_cells"]
    low = base + step * passed / total
    high = base + step * (passed + unknown) / total
    if unknown:
        return level, base, (low, high)
    return level + int(passed == total), low, (low, high)


def show_range(bounds):
    return [show(value) for value in bounds]


def _normalize_default_dimensions(card):
    """Read built-in dimension names from pre-English V13 scorecards."""
    weights = card.get("weights")
    factors = card.get("dimensions")
    if "weights" not in card:
        legacy = isinstance(factors, dict) and factors.keys() == _LEGACY_WEIGHTS.keys()
    else:
        legacy = (isinstance(weights, dict) and weights == _LEGACY_WEIGHTS
                  and all(type(value) is int for value in weights.values()))
    if not legacy:
        return card
    weights = card.get("weights", _LEGACY_WEIGHTS)
    require(isinstance(factors, dict) and factors.keys() == weights.keys(),
            "Enter every scored dimension. Use null for an unproven level.")
    normalized = {
        **card,
        "weights": {_LEGACY_NAMES[name]: value for name, value in weights.items()},
        "dimensions": {_LEGACY_NAMES[name]: row for name, row in factors.items()},
    }
    if "core" in card and isinstance(card["core"], str):
        normalized["core"] = _LEGACY_NAMES.get(card["core"], card["core"])
    if "fine_plan" in card:
        plans = card["fine_plan"]
        require(isinstance(plans, dict) and plans.keys() <= factors.keys(),
                "fine_plan keys must match scored dimensions.")
        normalized["fine_plan"] = {_LEGACY_NAMES[name]: plan for name, plan in plans.items()}
    return normalized


def _core_dimension(card, weights):
    default = "correctness"
    if isinstance(weights, dict) and default not in weights and _LEGACY_CORE in weights:
        default = _LEGACY_CORE
    return card.get("core", default)


def score_card(card):
    require(isinstance(card, dict), "A scorecard must be a JSON object.")
    card = _normalize_default_dimensions(card)
    weights = card.get("weights", WEIGHTS)
    require(isinstance(weights, dict) and len(weights) >= 5, "A scorecard needs at least five dimensions.")
    require(all(has_text(k) and type(v) is int and v > 0 for k,v in weights.items()) and sum(weights.values()) == 100, "Weights must be positive integers that sum to 100.")
    core = _core_dimension(card, weights)
    require(core in weights, "Set core to the dimension that measures correctness.")
    factors = card.get("dimensions", {})
    require(isinstance(factors, dict) and set(factors) == set(weights), "Enter every scored dimension. Use null for an unproven level.")
    plans = read_fine_plan(card, factors)
    blockers = card.get("blockers", [])
    require(isinstance(blockers, list) and all(has_text(v) for v in blockers), "Give the evidence for each blocker.")
    blockers = list(blockers)
    core_checks = card.get("core_checks", {})
    require(isinstance(core_checks, dict), "Record each core use with its outcome and evidence.")
    for use, check in core_checks.items():
        require(has_text(use) and isinstance(check, dict) and "passed" in check
                and (type(check["passed"]) is bool or check["passed"] is None)
                and has_text(check.get("evidence")), "Give each core use an actual outcome, or mark it untested and give the reason.")
        if check["passed"] is False:
            blockers.append(use + " · " + check["evidence"])
    all_core_passed = bool(core_checks) and all(check["passed"] is True for check in core_checks.values())
    values, outcomes, pending = {}, {}, []
    ranges, fine_pending = {}, []
    for name, weight in weights.items():
        row = factors[name]
        require(isinstance(row, dict) and has_text(row.get("evidence")), name+" requires an evidence location or the reason it remains untested.")
        level = row.get("level")
        progress = row.get("next", {})
        missed = row.get("unmet", {})
        require(isinstance(progress, dict) and set(progress) <= {"A","B"} and all(has_text(v) for v in progress.values()), name+" requires the next-level action (A or B) and its evidence.")
        require(isinstance(missed,dict) and set(missed)<={"A","B"} and all(has_text(v) for v in missed.values()) and not set(progress)&set(missed), name+" requires separate evidence for failed and passed actions.")
        require(len(progress) <= 1, name+" has passed both actions. Advance the whole level and record both pieces of evidence in at.")
        require(level is None or (type(level) is int and level >= 0), name+" requires a nonnegative integer level.")
        plan = plans.get(name)
        require(plan is not None or "fine" not in row, name + " requires a fine_plan entry before you enter fine results.")
        fine = None
        within_plan = False
        if plan is not None:
            start = plan["from_level"]
            require(level is None or level <= start, name + " must start at the level in fine_plan or at a lower level supported by evidence.")
            within_plan = level == start
            if within_plan:
                require("fine" in row, name + " requires fine results for every prespecified case.")
                require(not progress and not missed, name + " must use either fine or next/unmet at this level.")
        if "fatal" in row:
            require(has_text(row["fatal"]) and type(level) is int and level == 0 and not progress, "Use level 0 for a blocker that invalidates the starting use and cite the original evidence.")
            blockers.append(name+" · "+row["fatal"])
        if level is None:
            require(not missed and not row.get("at") and not row.get("extensions"), name+" is untested. Clear at, unmet, and extensions, or use level 0 if testing disproved the starting use.")
            pending.append(name)
            if progress or plan is not None:
                outcomes[name] = {"level": None, "next_passed": sorted(progress),
                                  "next_failed": [], "next_untested": sorted({"A", "B"} - set(progress)),
                                  "scale_value": None, "proven_score": None, "observed_evidence": progress}
                if plan is not None:
                    fine = report_fine(name, plan, row)
                    outcomes[name]["fine"] = fine
                    if fine["untested_count"]:
                        fine_pending.append(name)
            continue
        at=row.get("at",{})
        if level:
            require(isinstance(at,dict) and set(at)=={"A","B"} and all(has_text(x) for x in at.values()) and at['A'].strip()!=at['B'].strip(),name+" requires distinct evidence for A and B at the current level.")
        elif not row.get("fatal"):
            require(bool(missed),name+" requires evidence that the starting level failed before you give it level 0. Use null without such evidence.")
        extensions=row.get("extensions",[])
        needed=max(0,level-5)+(1 if level>=5 and (progress or missed) else 0)
        require(isinstance(extensions,list) and len(extensions)==needed,name+" requires a materially different challenge for each advanced level opened.")
        for ext in extensions:
            require(isinstance(ext,dict) and all(has_text(ext.get(k)) for k in ("condition","source","A","B")),name+" requires an independent source and paired results for each advanced challenge.")
        require(len({x['condition'].strip() for x in extensions})==len(extensions),name+" must use a different challenge to advance each time.")
        if plan is not None:
            require(wording(plan["challenge"]) not in {wording(ext["condition"]) for ext in extensions},
                    name + " requires a fine-scoring challenge distinct from previous extensions.")
            fine = report_fine(name, plan, row)
            if fine["untested_count"]:
                fine_pending.append(name)
        value = grade_value(level)
        if progress and missed:
            value = (value + grade_value(level+1)) / 2
        if within_plan:
            level, value, possible = fine_value(level, fine)
            fine["possible_scale_range"] = show_range(possible)
            ranges[name] = tuple(bound * weight / 100 for bound in possible)
            fine["possible_score_range"] = show_range(ranges[name])
        values[name] = value * weight / 100
        outcomes[name] = {"level": level}
        if not within_plan:
            outcomes[name].update({"next_passed":sorted(progress), "next_failed":sorted(missed),
                                   "next_untested":sorted({"A","B"}-set(progress)-set(missed))})
        outcomes[name].update({"scale_value": show(value), "proven_score": show(values[name])})
        if fine is not None:
            outcomes[name].update({"fine": fine, "readable_scale_value": readable(value)})
    maximum = sum(weights[k] for k in values)
    points = sum(values.values(), Fraction())
    ready = all_core_passed and not pending and not blockers and outcomes[core]["level"] >= 4 and points >= 85
    result = {
        "dimensions": outcomes,
        "proven_score": show(points),
        "observed_weight": maximum,
        "pending_dimensions": pending,
        "core_checks": core_checks,
        "blockers": blockers,
        "meets_adoption_threshold": ready,
    }
    if plans:
        result.update({"pending_fine_dimensions": fine_pending, "readable_proven_score": readable(points),
                       "observed_score_range": show_range(total_range(values, ranges, values))})
    return result, values, ranges


def total_range(values, ranges, names):
    low, high = Fraction(), Fraction()
    for name in names:
        start, end = ranges.get(name, (values[name], values[name]))
        low += start
        high += end
    return low, high


def inspect(card):
    result, values, _ = score_card(card)
    return result, values


def number(value):
    require(type(value) in (int, float, str), "Each raw measurement must be numeric.")
    try:
        return Fraction(str(value))
    except (ValueError, ZeroDivisionError) as exc:
        raise ValueError("Each raw measurement must be finite.") from exc


def paired_observation(test):
    require(isinstance(test, dict), "Each paired observation must be a JSON object.")
    for key in ("measure","scope","unit","evidence"):
        require(has_text(test.get(key)), f"Paired observation is missing {key}.")
    require(test.get("prefer") in ("lower","higher"), "Set prefer to lower or higher.")
    tolerance, error = number(test["tolerance"]), number(test["error"])
    require(tolerance >= 0 and error >= 0, "Tolerance and measurement error must be nonnegative.")
    left, right = test.get("left"), test.get("right")
    require(isinstance(left,list) and isinstance(right,list) and type(test.get("deterministic")) is bool, "Provide paired measurements and set deterministic to true or false.")
    result = {"measure":test["measure"],"scope":test["scope"],"unit":test["unit"],"left":left,"right":right}
    if len(left) != len(right) or not left or any(x is None for x in [*left,*right]) or (not test["deterministic"] and len(left)<2):
        return {**result, "verdict": _PAIR_INSUFFICIENT}
    sign = 1 if test["prefer"]=="higher" else -1
    delta = [sign*(number(a)-number(b)) for a,b in zip(left,right)]
    low, high = min(delta)-error, max(delta)+error
    if low > tolerance:
        verdict = _PAIR_LEFT_LEADS
    elif high < -tolerance:
        verdict = _PAIR_RIGHT_LEADS
    elif -tolerance <= low and high <= tolerance:
        verdict = _PAIR_EQUIVALENT
    else:
        verdict = _PAIR_INSUFFICIENT
    return {**result, "left_advantage_range":[show(low),show(high)], "verdict":verdict}


def fine_differences(plans, first, second):
    differences = []
    for name, plan in plans.items():
        left = first["dimensions"][name]["fine"]["cell_results"]
        right = second["dimensions"][name]["fine"]["cell_results"]
        for case in plan["cases"]:
            if case not in left or case not in right:
                continue
            for action in ACTIONS:
                a, b = left[case][action]["passed"], right[case][action]["passed"]
                if a is not None and b is not None and a != b:
                    differences.append({"dimension": name, "case": case, "action": action, "passing_side": "left" if a else "right"})
    return differences


def difference_range(left, right):
    return left[0] - right[1], left[1] - right[0]


def selection_recommendation(core, verdict, basis):
    left, right = core["left"], core["right"]
    if left == right == "blocked":
        verdict, basis = "neither_ready", "core_readiness"
    elif (left, right) == ("ready", "blocked"):
        verdict, basis = "prefer_left", "core_readiness"
    elif (left, right) == ("blocked", "ready"):
        verdict, basis = "prefer_right", "core_readiness"
    elif (left, right) != ("ready", "ready"):
        verdict, basis = "undetermined", "core_readiness"
    return {"verdict": verdict, "basis": basis, "core_readiness": core}


def core_readiness(card, side, paired):
    reported = [check["passed"] for check in card["core_checks"].values()]
    if side in paired:
        reported.append(paired[side])
    if card["blockers"] or False in reported:
        return "blocked"
    if not reported or None in reported:
        return "pending"
    return "ready"


def compare(left, right, paired=None):
    require(isinstance(left, dict) and isinstance(right, dict), "A scorecard must be a JSON object.")
    left, right = _normalize_default_dimensions(left), _normalize_default_dimensions(right)
    weights = left.get("weights", WEIGHTS)
    require(weights == right.get("weights", WEIGHTS)
            and _core_dimension(left, weights) == _core_dimension(right, weights),
            "Both scorecards must use the same weights and core dimension.")
    first, a, ranges_a = score_card(left)
    second, b, ranges_b = score_card(right)
    plans = left.get("fine_plan", {})
    require(plans == right.get("fine_plan", {}), "Both scorecards must use the same fine_plan.")
    common = [k for k in weights if k in a and k in b]
    differences = {k: show(a[k]-b[k]) for k in common}
    total_a, total_b = (sum((x[k] for k in common),Fraction()) for x in (a,b))
    result = {
        "left": first,
        "right": second,
        "common_weight": sum(weights[name] for name in common),
        "left_common_score": show(total_a),
        "right_common_score": show(total_b),
        "common_score_difference": show(total_a - total_b),
        "dimension_differences": differences,
    }
    fine_incomplete = False
    fine_leads = set()
    if plans:
        bounds = {}
        for name in common:
            left_bounds = ranges_a.get(name, (a[name], a[name]))
            right_bounds = ranges_b.get(name, (b[name], b[name]))
            low, high = difference_range(left_bounds, right_bounds)
            if low != high:
                differences[name] = None
                bounds[name] = show_range((low, high))
        if bounds:
            result["common_score_difference"] = None
            result["common_score_difference_range"] = show_range(difference_range(
                total_range(a, ranges_a, common), total_range(b, ranges_b, common)))
            result["dimension_difference_ranges"] = bounds
        observed = fine_differences(plans, first, second)
        result["observed_fine_differences"] = observed
        fine_leads = {item["passing_side"] for item in observed}
        fine_incomplete = bool(first["pending_fine_dimensions"] or second["pending_fine_dimensions"]
                               or first["pending_dimensions"] or second["pending_dimensions"])
    observations, core_evidence = [], {}
    if paired is not None:
        require(isinstance(paired, dict) and type(paired.get("complete")) is bool
                and isinstance(paired.get("tests"), list) and paired["tests"], "List the key paired observations and state whether coverage is complete.")
        observations = [paired_observation(t) for t in paired["tests"]]
        core_evidence = paired.get("core_passed", {})
        require(isinstance(core_evidence, dict) and set(core_evidence) <= {"left", "right"}
                and all(type(x) is bool or x is None for x in core_evidence.values()), "Set the core use outcome to true, false, or null for each side.")
        result.update({"paired_results": observations, "paired_core_passed": core_evidence})
    labels = {x["verdict"] for x in observations}
    left_wins = "left" in fine_leads or _PAIR_LEFT_LEADS in labels
    right_wins = "right" in fine_leads or _PAIR_RIGHT_LEADS in labels
    core = {"left": core_readiness(first, "left", core_evidence),
            "right": core_readiness(second, "right", core_evidence)}
    core_known = all(core_evidence.get(side) is True and core[side] == "ready" for side in core)
    pair_incomplete = paired is not None and (not paired["complete"] or _PAIR_INSUFFICIENT in labels)
    verdict, basis = "undetermined", "no_use_difference_established"
    if pair_incomplete or fine_incomplete:
        basis = "observation_gaps"
    elif left_wins and right_wins:
        basis = "observed_tradeoffs"
    elif left_wins or right_wins:
        verdict, basis = ("prefer_left" if left_wins else "prefer_right"), "observed_use"
    elif core_known and labels == {_PAIR_EQUIVALENT}:
        verdict, basis = "equivalent", "paired_equivalence"
    if "blocked" in core.values():
        judgment = "Resolve the blockers before assessing equivalence."
    elif paired is None and not plans:
        judgment = "Equivalence is unestablished. Equal scores still require separate paired observations."
    elif left_wins and right_wins:
        judgment = "Each side leads on some observed measures or actions."
    elif left_wins or right_wins:
        side = "Left" if left_wins else "Right"
        judgment = f"{side} has an observed advantage on the measures or actions tested."
        if pair_incomplete:
            judgment += " The remaining paired observations need evidence."
    elif verdict == "equivalent":
        judgment = "Equivalent for the listed, tested uses."
    else:
        judgment = "Insufficient evidence to distinguish the two."
    if fine_incomplete:
        judgment += " Some planned observations are still untested."
    return {
        **result,
        "use_difference": judgment,
        "selection_recommendation": selection_recommendation(core, verdict, basis),
    }


def example():
    return {
        "weights": WEIGHTS,
        "core": "correctness",
        "blockers": [],
        "core_checks": {
            "Enter a core use": {
                "passed": None,
                "evidence": "Untested. Enter the action and evidence, and add or remove uses as needed.",
            },
        },
        "dimensions": {
            name: {
                "level": None,
                "evidence": "Untested. Enter the source location and actual result.",
                "at": {},
                "next": {},
                "unmet": {},
            }
            for name in WEIGHTS
        },
    }


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("left", nargs="?", help="JSON scorecard to score, or left scorecard to compare")
    parser.add_argument("right", nargs="?", help="right JSON scorecard to compare")
    parser.add_argument("--pair", help="JSON file of prespecified paired observations for two scorecards")
    parser.add_argument("--example", action="store_true", help="print a blank scorecard")
    args = parser.parse_args()
    try:
        if args.example and not (args.left or args.right or args.pair):
            output = example()
        elif args.left and args.right and not args.example:
            output = compare(read(args.left), read(args.right), read(args.pair) if args.pair else None)
        elif args.left and not (args.pair or args.example):
            output = inspect(read(args.left))[0]
        else:
            parser.error("Provide one or two scorecards, or run --example on its own.")
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8")
        print(json.dumps(output, ensure_ascii=False, indent=2))
    except (ValueError, OSError, KeyError, TypeError) as exc:
        parser.exit(2, f"Invalid scoring input: {exc}\n")
