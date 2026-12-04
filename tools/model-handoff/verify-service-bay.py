# SPDX-License-Identifier: Apache-2.0
"""Independent fixture check. Not needed to replay a packaged model."""

import hashlib
import json
import math
import pathlib
import sys

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.unit
import ifcopenshell.validate


def one(model, class_name):
    rows = model.by_type(class_name)
    assert len(rows) == 1, (class_name, len(rows))
    return rows[0]


def extent(entity):
    options = ifcopenshell.geom.settings()
    options.set("use-world-coords", True)
    shape = ifcopenshell.geom.create_shape(options, entity)
    points = tuple(shape.geometry.verts)
    axes = [points[index::3] for index in range(3)]
    return [max(axis) - min(axis) for axis in axes]


def close_to(actual, target):
    assert len(actual) == len(target) and all(math.isclose(a, b, abs_tol=0.001) for a, b in zip(actual, target)), (actual, target)


def main(folder):
    receipt = json.loads((folder / "receipt.json").read_text(encoding="utf-8"))
    for output in receipt["outputs"]:
        data = (folder / output["file"]).read_bytes()
        assert output["sha256"] == "sha256:" + hashlib.sha256(data).hexdigest()
        assert output["bytes"] == len(data)
    model = ifcopenshell.open(str(folder / "service-bay.ifc"))
    assert model.schema_identifier == "IFC4X3_ADD2"
    result = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(model, result, express_rules=True)
    assert not result.statements, result.statements
    wall, slab, door, opening = (one(model, entity) for entity in ("IfcWall", "IfcSlab", "IfcDoor", "IfcOpeningElement"))
    void = one(model, "IfcRelVoidsElement")
    fill = one(model, "IfcRelFillsElement")
    assert void.RelatingBuildingElement == wall and void.RelatedOpeningElement == opening
    assert fill.RelatingOpeningElement == opening and fill.RelatedBuildingElement == door
    close_to(extent(wall), [6.0, 0.18, 2.75])
    close_to(extent(slab), [6.0, 3.5, 0.15])
    scale = ifcopenshell.util.unit.calculate_unit_scale(model)
    raised = [level for level in model.by_type("IfcBuildingStorey") if level.Name == "Service platform"]
    assert len(raised) == 1 and math.isclose(raised[0].Elevation * scale, 0.25, abs_tol=0.001)
    print("Both receipt hashes, IFC4X3 EXPRESS, 6 x 3.5 m pad, 6 m wall, 250 mm storey, and exact door host/void/fill verified.")


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]))
