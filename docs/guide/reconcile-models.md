# Reconcile independent models

Open **Main** in the model whose history you want to keep. Choose **Model menu → Reconcile another model**. You need edit access here. The source picker lists other models you own. A shared editing invitation alone does not grant permission to retain a copy.

1. Choose the source and enter a Main revision, or leave it blank for the latest saved revision. **Compare** pins the result. This comparison assumes the models use the same coordinate frame.
2. Filter by kind, object ID or status. Expand a row to check fields, dependencies and affected objects. Confirm the suggested target, resolve an ambiguous match, or choose **New object**. A geometric match is a suggestion.
3. Choose **Keep local** to record a correspondence while retaining your design, **Adopt** to use the incoming record, or **Defer** to leave the decision open. Verify the authority of concept sheets and superseded drawings separately.
4. **Include dependencies** keeps matched dependencies and adopts new ones where possible. Check these choices. **Preview selection** lists unresolved references and flags work on up to twelve accessible open branches. Proximity in plan is a prompt to check routing and clearances. Recheck calculations and drawing references before accepting changes.

![A slab update selected while a conflicting wall edit stays deferred](images/reconciliation-light.png)

5. Choose **Compare in model** to inspect the before and after geometry. **Back to choices** returns to your selection. Give the branch a name and choose **Create review branch**. Stage at most 2,000 selected records per branch.
6. Open a [model pull request](review-a-pull-request.md) to review and merge into Main. The source stays independent. Other branches keep their existing bases.

![Comparing the proposed slab with the local design](images/reconciliation-dark.png)

After merging, repeat with the same source model. A change on both sides appears as a conflict. You can defer it and adopt another update. Replaying an unchanged source leaves local edits intact. A missing source object is reported for review and stays in the destination.
