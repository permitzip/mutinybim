# Cross-discipline collaboration

This is a discovery index for proposed workflows that span several existing
MutinyBIM capabilities. It is not a separate governance process, a commitment
by any named contributor, or a release schedule.

See [the collaboration tracking issue (#4253)](https://github.com/permitzip/mutinybim/issues/4253)
for current proposals, linked issues and PRs, potential overlaps and offers to
collaborate. Existing issues, claims, discipline ownership and maintainer
decisions remain authoritative.

## Candidate workflows

| Workflow | Starting threads | Shared demonstration |
| --- | --- | --- |
| Motion → Power → Heat | [#891](https://github.com/permitzip/mutinybim/issues/891), [#4243](https://github.com/permitzip/mutinybim/pull/4243) | One translating stand: witnessed motion, declared shaft duty, electrical input, explicit heat and stored-energy accounting. |
| Room design study | [#884](https://github.com/permitzip/mutinybim/issues/884), [#888](https://github.com/permitzip/mutinybim/issues/888), [#889](https://github.com/permitzip/mutinybim/issues/889) | One native room, two layouts, bounded solver evidence and a reviewed change. |
| Site logistics rehearsal | [#1541](https://github.com/permitzip/mutinybim/issues/1541), [#3561](https://github.com/permitzip/mutinybim/pull/3561), [#4148](https://github.com/permitzip/mutinybim/pull/4148) | A timed yard delivery with an exclusion zone and declared support transfer. |
| Capture → repair → issue | [#2272](https://github.com/permitzip/mutinybim/issues/2272), [#2260](https://github.com/permitzip/mutinybim/issues/2260), [#2339](https://github.com/permitzip/mutinybim/issues/2339) | One existing bay with source evidence, a reviewed repair and a revised sheet. |
| Install → inspect → commission | [#2293](https://github.com/permitzip/mutinybim/issues/2293), [#2286](https://github.com/permitzip/mutinybim/issues/2286), [#2287](https://github.com/permitzip/mutinybim/issues/2287) | One equipment bay with install steps, recorded observations and revision-bound handover. |
| Water from roof to outfall | [#311](https://github.com/permitzip/mutinybim/issues/311), [#3592](https://github.com/permitzip/mutinybim/issues/3592) | One synthetic drainage chain with explicit water ownership, volume balance and boundary evidence. |
| Design → furnish → walk | [#2304](https://github.com/permitzip/mutinybim/issues/2304), [#2319](https://github.com/permitzip/mutinybim/issues/2319), [#3749](https://github.com/permitzip/mutinybim/issues/3749) | One room brief, furniture arrangement, bounded delivery path, walkthrough and reviewed export. |
| Future energy options | [#4250](https://github.com/permitzip/mutinybim/issues/4250), [#190](https://github.com/permitzip/mutinybim/issues/190), [#2262](https://github.com/permitzip/mutinybim/issues/2262) | Two options on one hourly basis with a deterministic energy balance. |
| Evidence and issue lifecycle | [#820](https://github.com/permitzip/mutinybim/issues/820), [#220](https://github.com/permitzip/mutinybim/issues/220), [#3449](https://github.com/permitzip/mutinybim/issues/3449), [#2294](https://github.com/permitzip/mutinybim/issues/2294) | A held-out native edit, selective review, stale-result refusal and issued-sheet evidence. |

## Take one step

1. Check current main, open work and the issue's owner. A closed PR may
   have landed through a replacement. Test the remaining gap before
   starting over. If someone has claimed it, discuss joining them there.
2. Reuse the issue for a matching gap. If a demonstration needs several
   independent changes, use a parent issue and link each change as a
   sub-issue. Follow the [claim rules](../CONTRIBUTING.md#claiming-an-issue)
   on the specific change. Keep progress and decisions in that thread.
3. Agree on one synthetic case. Record the input and units, what changes,
   what should stay fixed across callers, and a control that should fail
   or remain unknown. Preserve independent methods and existing APIs.
4. Follow the [contribution rules](../CONTRIBUTING.md) and
   [governance](../GOVERNANCE.md). Link the parent for context and close
   only the issue the PR resolves. Report the tested revision, command,
   expected and observed results, and limits. Verify the combined study
   on main before closing the parent. Cite any release separately.

The [fire pump study](https://github.com/permitzip/mutinybim/issues/5074)
uses two different supply inputs. Pick the one in the issue you claim.

- [Rated discharge (#5075)](https://github.com/permitzip/mutinybim/issues/5075).
  Use a 750 gpm pump with 100 psi rated boost. Supply is 55 psi static
  and 40 psi at 1,000 gpm. Change demand from 750 to 900 gpm at 110 psi.
  The script and reopened sheet should both show 146.2 psi at rated flow
  in both runs. With only a suction reading at a different flow and no
  supply curve, the rated discharge is unknown.
- [Pump curve (#5076)](https://github.com/permitzip/mutinybim/issues/5076).
  Here the 40 psi suction reading applies directly at 750 gpm. With
  120, 100 and 65 psi of boost at churn, rated flow and 150% of rated
  flow, expect 140 psi discharge at 750 gpm and 65 psi **boost** at
  1,125 gpm. Changing those boosts to 80, 100 and 85 psi must flag
  the conflict and preserve the supplied values on reopen.

Unknown evidence is not a pass. Do not publish private project data or
claim field, design or operational approval.

Use the tracking issue to suggest a shared fixture, offer to collaborate or
link a public reusable branch. An entry here does not assign work or
authorize changes to the kernel, protocol or another contributor's branch.
