# How to score a deliverable

Use the four-check table below when two deliverables differ by as little as one action. If several deliverables already pass all four checks, or if you need to know whether the work will hold up across shifts, add a scenario with real consequences. See [Testing a long-running task](long-run.md).

Report what you can count directly. For a class schedule, first check for room and instructor conflicts. Then calculate the maximum number of people who can attend under those constraints. If several schedules serve the same number of people, count how many sessions the front desk would have to send new notices for. If the fewest possible changes is six and a schedule requires nine, report that it serves just as many people and requires three extra changes. Include any times promised the previous week. If both schedules achieve the best possible result, call it a tie.

Suppose two photo archiving tools have both earned **92.5 points**. To see whether either earns a higher score, pick two kinds of photos you have yet to test, such as group photos taken on phones and scans from old albums. For each kind, check two equally important actions. Can you retrieve the original image? Does the archive keep the date the photo was taken? With two kinds of photos and two actions per kind, you have four checks.

| Checks passed | Score for this dimension | How to describe the result |
| --- | ---: | --- |
| 0 of 4 | 92.50 | The tool still does what it did before. It failed all four new checks. |
| 1 of 4 | 93.44 | The tool passed one new check. Say which one. |
| 2 of 4 | 94.38 | The tool passed two of four checks. Two tools with this score may have succeeded at different things. |
| 3 of 4 | 95.31 | One check failed. Say which kind of photo is affected and what gets lost. |
| 4 of 4 | 96.25 | The tool retrieves the originals and preserves the dates for both kinds of photos. |

The table assumes you ran all four checks and confirmed that the tool still does what it did before. Display two decimal places and keep the exact values for calculation. This table gives the score for **one dimension**. Use the weighted sum of all dimensions for the overall score.

**If one check is untested**, record the base score and the evidence you have. With a base of 92.5, three passes and one missing record, write “Base score 92.5, three passed, one unverified.” The possible score is **95.31 to 96.25**. If the choice between two deliverables depends on that last check, run it before deciding. If a tool loses photos it could previously recover, return to the score the evidence still supports and investigate before putting it to use.

## What earns each score

| What you have seen the deliverable do | Score supported by the evidence |
| --- | ---: |
| Handle the given example correctly and include everything required. | 40 |
| Handle another ordinary input correctly and recognize a valid alternative wording. | 60 |
| Catch a plausible-looking error and accept the closely matched valid case. | 75 |
| Enable someone who took no part in making it to work from the deliverable alone, choose a fresh example, complete the task, and recover from a problem. | 85 |
| Succeed when an independent tester changes a condition that affects the approach and verifies the result against another source. | 92.5 |
| Pass a genuinely harder challenge, then another. | 96.25, then 98.125, with each further level approaching 100. |

A tested failure on the given task can earn 0. If an entire dimension is unobserved, mark it as unknown and report how much of the total weight it represents. Treat 100 as the limit. Any finite number of tests yields a score below 100. For close scores, show enough decimal places to distinguish the results and keep scores below 100 from rounding to 100.

## When to score more finely

Use **two scenarios × two actions** when the user requests more detail or when two strong deliverables are close. Pick two scenarios of comparable difficulty that cause different problems in actual use. Check the same two actions in each scenario and give them roughly equal importance. Record the actions and their sources before opening the candidates. Mark each check “passed,” “tested and failed,” or “untested,” and attach the actual evidence. Failure on a critical action blocks adoption.

Use the same method between other levels. Between 75 and 85, each pass adds 2.5 points once all four checks have been tested. **For a score above 97**, first establish 96.25, then test the next level. Between 96.25 and 98.125, three of four passes earn **97.66**. Two aliases for the same item or two runs of the same record count as one check. If four distinct, consequential scenarios genuinely matter and four checks are too few to separate the results, agree to eight checks before the comparison, with four scenarios and two actions per scenario. Add tests only when the result could affect a decision.

If all you have are the two observations from the earlier scoring table, use the original rule. Both checks must pass to reach the next full level. When both have been tested on the new challenge and exactly one passes, award the midpoint. If only one has been tested, retain the base score and record the result of that check. Compare old and new deliverables on the same set of tests. Identify any evidence missing from the comparison.

If an automated check flags a failure, get the original material the recipient would see and try to take the action yourself. For example, a checker may miss the registration phone number and deadline because they appear on separate lines. If someone with the printed sheet can tell which number to call and by when, quote the relevant text and award full credit for finding the rescheduling instructions on the sheet.

## How to report the results

Use seven dimensions by default. Before work starts, you can choose dimensions that better fit the purpose. Use at least five and make the weights add up to 100. Test each dimension at the same level of difficulty. See [What to check at each score level](levels.md).

| Dimension | Weight | What to report |
| --- | ---: | --- |
| Anticipation | 15 | What error did you anticipate before work started? What did you eventually test it on? |
| Correctness | 25 | Can the user use the deliverable to get the required work done? |
| Judgment | 15 | Did you try another approach? What would make you switch? |
| Verification | 15 | How did you find the problem, and what did you check after fixing it? |
| Handoff | 10 | Can someone new to the work recover from a problem and carry on independently? |
| Change | 10 | Did the update reach every affected part of the deliverable? Does the work that was already correct still serve its purpose? |
| Efficiency | 10 | For the same quality of result, who makes fewer trips or has less rework? |

For an immediate choice, first check that the deliverable passes everything the user must be able to do. To make the new version the long-term replacement, the default also calls for an overall score of at least 85 supported by evidence, Correctness at the 85-point level where a newcomer can take over, and a concrete account of what the new version accomplishes beyond the old one. For close scores, show each deliverable's successful actions side by side. Call the deliverables equivalent only for uses you actually tested and only when every important use in that comparison falls within the acceptable difference agreed in advance. If either side lacks evidence, report that the comparison is inconclusive. Retest variable measurements in pairs under matched conditions.

In the calculator reports, start with `selection_recommendation` for a choice between candidates. On a long task, verify the business gates, then use the difficulty supported in each dimension by the roster. Show any raw score difference and the specific actions behind it so the reader can see whether the advantage falls within that calibrated scope. On a short scorecard, reconcile the individual core-use results with the paired observations before calling the uses equivalent.

When all four checks have been tested, calculate `base score + (next full-level score − base score) × passes ÷ 4`. Multiply each dimension's score by its weight, divide by 100, and add the results. To recalculate a batch of scorecards, use the [calculator and worked example](calculator.md).
