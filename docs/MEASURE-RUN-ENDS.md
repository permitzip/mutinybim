# Measure between run ends in 3D

Select one native run segment in the 3D model. In **Properties**, under
**Measure between run ends in 3D**, choose **Start** or **End** and select
**Pin first end**. Select the other run segment, choose its end, and select
**Pin second end**. You can also choose the opposite end of the same segment.

The result shows the straight 3D distance, its length in plan, and the
elevation difference. Each end uses its own level to find its elevation in
the model. The number follows the model's metric or imperial display units.
It is a centreline measurement, not surface clearance or length along a run.

Pins are temporary and belong to one saved model revision. Pending edits,
missing ends, missing levels, another branch, and a newer revision don't
produce a distance. Pin the ends again once the new revision is available.
This does not add a dimension, write to the model, or use linked or mesh picks.
