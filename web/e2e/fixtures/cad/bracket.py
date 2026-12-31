"""A plate with a hole and a pin beside it: the script of ``journey-cad-build.spec.ts``."""

import cadquery as cq

LENGTH = 60.0  # mm, 40 to 120, length of the plate
WALL = 2.0  # mm, 1 to 10, thickness of the plate
HOLE = 12.0  # mm, 4 to 24, diameter of the hole
ROUND = 3.0  # mm, radius of the corners

plate = cq.Workplane("XY").box(LENGTH, 40, WALL, centered=(True, True, False))
plate = plate.edges("|Z").fillet(ROUND)
plate = plate.faces(">Z").workplane().hole(HOLE)
pin = cq.Workplane("XY").center(LENGTH / 2 - 8, 0).circle(4).extrude(20)

result = (
    cq.Assembly(name="Bracket")
    .add(plate, name="Plate", color=cq.Color(0.2, 0.45, 0.7))
    .add(pin, name="Pin", color=cq.Color(0.85, 0.5, 0.15))
)
