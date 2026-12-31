"""Write ``run.h5`` and ``raw.h5`` of ``journey-hdf5.spec.ts``: ``python make_run.py [folder]``.

Small, with one of each thing the viewer shows: groups, attributes, a 1-D and a 2-D dataset, a
3-D stack read by slice, a table of a compound type, a text, and links to a file beside it and to one elsewhere.
"""

import sys
from pathlib import Path

import h5py
import numpy as np


def main(folder: Path) -> None:
    """Write both files into ``folder``."""

    with h5py.File(folder / "raw.h5", "w", track_order=False) as raw:
        raw["dark"] = np.arange(12, dtype="i4").reshape(3, 4)
    with h5py.File(folder / "run.h5", "w", track_order=False) as run:
        run.attrs["facility"] = "Beamline 7"
        detector = run.create_group("detector")
        detector.attrs["NX_class"] = "NXdetector"
        energy = detector.create_dataset("energy", data=np.linspace(100.0, 163.0, 64))
        energy.attrs["units"] = "eV"
        rows, columns = np.mgrid[0:24, 0:32]
        image = detector.create_dataset("image", data=(rows * 32 + columns).astype("f4"))
        image.attrs["units"] = "counts"
        # Every value says where it is: slice, row, column.
        slices = np.arange(6)[:, None, None]
        stack = (slices * 10_000 + rows * 100 + columns).astype("i4")
        detector.create_dataset("stack", data=stack, chunks=(1, 24, 32), compression="gzip")
        event = np.dtype([("id", "i4"), ("energy", "f8"), ("kind", "S8")])
        run["events"] = np.array(
            [(1, 120.5, b"hit"), (2, 131.25, b"noise"), (3, 144.0, b"hit")], dtype=event
        )
        run["note"] = "Second run of the night"
        detector["linked"] = h5py.ExternalLink("raw.h5", "/dark")
        detector["shared"] = h5py.ExternalLink("../shared/raw.h5", "/dark")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent)
