"""Writes the files of ``journey-cad.spec.ts`` with CadQuery.

    uv run --python 3.13 --with 'cadquery>=2.8' python make_parts.py

``bracket.step`` is an assembly of two named, coloured solids: a plate of 60 x 40 x 8 mm with a
hole of 12 mm, and a pin of 10 mm standing in it, 30 mm high. ``plate.stl`` and ``plate.3mf`` are
the plate alone; an STL says no unit.
"""

from pathlib import Path

import cadquery as cq

HERE = Path(__file__).parent

plate = cq.Workplane("XY").box(60, 40, 8, centered=(True, True, False)).faces(">Z").hole(12)
pin = cq.Workplane("XY").circle(5).extrude(30)

(
    cq.Assembly(name="Bracket")
    .add(plate, name="Plate", color=cq.Color(0.2, 0.45, 0.7))
    .add(pin, name="Pin", color=cq.Color(0.85, 0.5, 0.15))
    .export(str(HERE / "bracket.step"))
)
cq.exporters.export(plate, str(HERE / "plate.stl"), tolerance=0.05)
cq.exporters.export(plate, str(HERE / "plate.3mf"), tolerance=0.05)
