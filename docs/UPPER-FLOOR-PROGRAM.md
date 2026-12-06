# A partial program on a reviewed upper floor

Use `building.upperFloorProgram` to propose up to eight rectangular native
spaces inside one existing, flat rectangular slab at a named upper level.
Name an existing lower level and the native records reviewed there.
Supply explicitly drawn rectangular core or stair-opening reference spaces on
either named level, and the existing vertical run segment and shaft
reference for each crossing that should be checked. The crossing test is
centerline position and vertical extent only. It does not size a shaft or
understand a stair's run, landing, direction or accessible route.

The proposal stays outside known rectangular slab openings, named core
footprints and the conservative plan bounds of other existing spaces.
The native command rechecks the exact model and saved revision on apply.
It refuses an incidental write to any old record or connection. The working
example is read-only without a fresh review digest. With that digest it
stages only the usual preview and approval.

Only this partial plan is checked. It does not model stairs, structural
loads, slab supports, head clearances, or engineering or code compliance.
Bring the target model's own saved areas into the example rather than
assuming any project from another floor or another asset.
