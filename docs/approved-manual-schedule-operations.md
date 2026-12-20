# Approved Custodial schedule operations

## Ordinary week and dated work

Use the [current seven-person week](static-schedule-publishing-pipeline.md).
Repeat it until a deliberate replacement is accepted. Preserve earlier
revisions and the identity of the person who actually did each job.
Apply dated exceptions only on the affected dates. Preserve departures as
vacancies until a real employee and their assignments have been approved.

One or two absences produce a service-date-specific adjustment. With a third
absence, retain the two-absence adjustment and let the manager supply an
existing source-bound CoverAll capacity position and confirmed actual hours.
Replace the third person's duties, including inherited areas and their relief
appointments, without optimizing the other normal owners again. This code
does not book a contractor or establish an authenticated manager confirmation.

## Constraints before scoring

Use the approved shifts and lunches as the starting point. Keep each
one-hour lunch intact. Each time interval needs a single eligible person
or an explicit UNCOVERED entry. Never extend a shift or move a start earlier
to fill a hole. Show missing relief with its area, date and exact times.
Handing off calls and issues does not create a new mandatory cleaning route.

On Thursday keep Derrick’s 11:00 to 12:00 lunch for manual handling when
Kathy and Alijah are away. Keep Kathy’s 10:00 to 11:00 lunch for manual
handling when Derrick and Alijah are away. If Kathy and Derrick are both
away, regular Herpetarium ownership is uncovered with the ordinary roster.
Alijah’s regular eligibility there is Monday only. Approved temporary
lunch relief and inherited calls are distinct from regular ownership.

During an absence adjustment Tammy keeps Teton, Northwest Passage and East End
while on shift, with full-hour relief for her lunch. China Theater with its
restrooms is her only possible extra, minimized before scoring; assign relief
to other available staff first. Redistribute her areas if she is absent. Keep
Karen at Zambezi/Primate Pavilion and Kathy at East/West Admin when feasible.
Other normal assignments may move. Preserve qualifications, hard restrictions
and the existing normal-only versus inherited-alert classification for Alijah.

The existing bounded engine first solves and independently validates hard
feasibility. It then minimizes Tammy's China-extra duration, Tammy's relief
appointments, and time away from Karen/Kathy's preferred core areas in that
order. It validates each result. Only then does it construct the weighted
objective. The weighted solve fixes the validated full-hour helper appointments
and optimizes area owners. It makes no claim of a global optimum across every
alternative helper arrangement.

## Owner-approved calculation

The precise calculation was approved in response to
`call_97aaa12c08a84a0e8afed222696e481c`. The approval and parameters are recorded
in `config/schedules/manual-approved-20261030/absence-objective-proposal.json`;
the historical filename does not mean approval is still pending.

For area `g` and available employee `i`, take the minimum GPS Haversine distance
to one of that employee's original approved normal base groups. Multiply each
candidate distance by 0.80 for an explicit saved walking connection, 0.90 for a
shared saved neighborhood, or 1 otherwise. Use just one factor; overlaps do not
stack or merge transitively. Transferred areas never become new anchors.
These are preference penalties, not surveyed walking distances or times.

For each exact shift/lunch time slice:

* Proximity `P = 100 * sum_g adjustedDistance(g, owner(g)) / (23 * D)`, with
  fixed `D = 807.6262463035904` meters from the unchanged 23-group GPS reference.
* Workload `L = 100 * sum_i abs(points_i - 136/n) / (272 * (1 - 1/n))`.
  Count each approved combined group rating once; total 136. `n` is the actual
  available staff count, excluding people on their own lunches. For `n = 1`,
  workload imbalance is zero.
* Both penalties range from 0 to 100, lower is better. The combined penalty is
  `0.75 * P + 0.25 * L`. The day result is the mean weighted by each slice's
  covered minutes. There is no priority weight.

Example: loads 40/36/32/28 give `L = 7.8431372549`. With `P = 20`, the combined
penalty is `16.9607843137`. A two-hour slice counts twice as much as a one-hour
slice. This calculation applies only to dated absence adjustments.
