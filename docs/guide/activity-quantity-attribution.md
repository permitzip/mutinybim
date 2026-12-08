# Attribute planned quantities without counting them twice

`documents.mapConstructionActivities` reads a saved schedule and mapping
through their supplied source pins. Payment, procurement and milestone entries
stay non-geometric, even when they cite measurements from a native construction
stage. Use `purpose: "context"` when an entry only needs a stage reference.

A `quantity_basis` link may declare one of two attributions:

- `primary` identifies the work activity to which the measured native quantity
  is attributed. Only work activities may declare primary use.
- `reference` cites the same measurement for another work activity, review,
  payment, procurement task, or milestone. It does not create another quantity.

The report includes a `quantityAttributions` index. Each `quantityRef` joins
to one amount in the named stage's `quantities`. Use the index to see who cites
the measurement and where the mapping was recorded. Do not sum those uses.
Two primary claims for the same quantity require review. So does a mixture of
declared and undeclared links to that quantity. Existing maps with no
attribution retain their original readings and report the uses as undeclared.

For example, installing partitions can be primary for the east and west
lengths. A handover milestone can cite both lengths as reference. A factory
confirmation may have only a context link. The map contains two measured
lengths, not four, and neither milestone implies installed work.

The map is planned evidence only. It does not approve an activity, allocate
cost, write a schedule, or infer actual completion. Without a complete model
snapshot, quantity amounts and their attribution index are withheld.
