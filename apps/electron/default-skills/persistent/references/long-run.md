# Testing a long-running task

A shift schedule can get every morning name, time, and location right. Now suppose someone calls out in the afternoon after half the shift-change notices have already gone out. A colleague on the evening shift who has never met you has to pick up the work. Start with the schedule that colleague received. If they can find the right people and avoid contacting anyone twice, you have evidence that the handoff works under those conditions.

## Calibrate the tests before scoring

Take an older deliverable that works in routine use but will send someone on a wasted trip at a particular turning point. Give the same test to a sound deliverable that takes a different approach and gets the job done. Before testing, record who would make which mistake and under what conditions. If both pass easily, the test establishes that both can handle the work it covers. Add a challenge with a real consequence and try again. If a valid deliverable fails solely because it used different wording, fix the test and rescore all deliverables.

If you expect several scores in the nineties, check whether each dimension can really distinguish adjacent levels. Try two sound deliverables that take different approaches and several older ones with specific flaws. For each dimension, look for a flawed deliverable that succeeds at the preceding level and causes a real problem at the higher level, while both sound versions succeed at that higher level. If the front desk can spot an outdated notice, credit the relevant front-desk dimension. Use a separate case to assess inventory. Report how many actions each deliverable got right and which parts of the test distinguished the levels.

## Follow the same task through real changes

| What to test | What the result shows |
| --- | --- |
| Do a routine task, then repeat with different ordinary material of comparable difficulty. | Whether the basic work is reliable. |
| Change one condition that affects a decision, then check something that should still work. | Whether the work adapts and keeps unaffected people and items in order. |
| Combine two problems that can be handled individually, such as a late correction arriving after an arrangement is partly carried out. | Whether the right decision is made when one rule takes precedence over another. |
| Give a colleague only the deliverable as it stood at handoff and its handoff materials. Let them use it first, then give them a problem they have to recover from. | Whether work can continue on the ground without the original author. |
| Once the work is final, open a set of tests the author has never seen. Change a condition that would alter what someone actually does. | Whether the high score holds under unfamiliar conditions. |

Keep going if you have a genuinely harder challenge. Repeating the same input can check stability. Count the retry as a new challenge only if it introduces a new consequence, such as someone receiving or sending something twice, or a retry overwriting a repair. Award credit when the deliverable handles that consequence. A correct answer with five different names still counts as one piece of evidence.

If the test advances its own clock, replay at least one timing-sensitive action in the finished deliverable under the workload it will face. Record elapsed time from the actual input to the visible response and retain the relevant trace. Compare variable timings under the same conditions, alternating the old and new versions when a warm cache or machine load could favor one. Keep the functional result and the timing result separate when one improves independently of the other.

When two visual assessments depend on the same physical layout, locate their most important differences in the shared scene before repeating local edits. Check which surfaces, distances or occluders account for the difference from each attainable viewpoint. Keep a useful earlier result available while testing a change against both views. Use measurements to decide what to change and the actual images to assess the result. If an edit improves one required view and harms another, record the tradeoff and test the next distinct approach without advancing the acceptance score.

## How to score the evidence

Before opening the tests, choose at least five outcomes that matter in use and assign weights that add up to 100. Apply the same difficulty progression to every dimension. At each level, check two actions that matter equally and can be verified separately. If you need four actions, explain in advance whose decision each one could change. Routine work earns 40, adapting to a change earns 60, and handling overlapping problems earns 75. An independent handoff earns 85 and an unseen test earns 92.5. Further levels include 96.25 and 98.125.

Suppose a dimension has earned 60 and you test both actions at the overlapping-problem level. One passes and one fails, for a score of **67.5**. Record any success on a later, harder action too. Fix the current failure before claiming the whole workflow is dependable. If an action is untested, report the possible score range and identify the check that would most affect the decision. Leave a dimension blank if there is no evidence for it. List failures on required actions under “Fix before use.” Reserve “Passed every check on this test” for a formal test on which every check passed.

## What to report

When the question is whether an agent keeps working on its own, freeze the initial state, the earliest verifiable repair and the first natural handoff. Identify which problems still existed after the repair. Count distinct later findings with evidence, correct fixes, regressions and work still open. A batch fix may leave no later opportunity. Record that case separately. A missing discovery record leaves discovery unknown even if the final repair is observable.

To measure what a reminder adds, keep the first handoff, then give every participant the same neutral prompt to look again. Recheck both versions on the same hidden cases. Report fixes and losses separately, including the problems left at the end. A small gain after prompting is helpful only alongside strong results at the first handoff. Count independent attempts separately from the many observations inside one attempt. For creativity, compare the actual alternatives blind against the intended use and keep the reasons for the choice.

Give a short table showing how many ordinary checks each deliverable passed, the first shift where it failed, and whether the next shift could rely on it. Include a concrete example. If two strong deliverables pass everything, look for a real condition that could still change the choice. For example, can an update reach the front desk in time when people are already lining up before opening? If the deadline matters in practice, set it first, then run several trials under the same conditions. Report missing tests, practical ties, and whether timings came from a simulation or elapsed time in a real run. Use the [long-task calculator](long-calculator.md) to recalculate the scores. If the user asks for just one change, make that change.
