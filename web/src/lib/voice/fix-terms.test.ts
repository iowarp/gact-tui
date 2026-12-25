import { describe, expect, it } from 'vitest';
import { fixTerms, termKey, type Term } from './fix-terms';

const PLAN_TERMS: readonly Term[] = [
  // Found in conversation (mine: false)
  { term: 'XCompact3D', sounds: [], mine: false },
  { term: 'HDF5', sounds: [], mine: false },
  { term: 'NetCDF', sounds: [], mine: false },
  { term: 'OpenFOAM', sounds: [], mine: false },
  { term: 'IO500', sounds: [], mine: false },
  { term: 'DeltaAI', sounds: [], mine: false },
  { term: 'wing-sweep', sounds: [], mine: false },
  { term: 'test_results', sounds: [], mine: false },
  { term: 'run2', sounds: [], mine: false },
  { term: 'README', sounds: [], mine: false },
  { term: 'Delta', sounds: [], mine: false },
  // User's own (mine: true) — takes precedence over conversation's XCompact3D
  { term: 'Xcompact3d', sounds: [], mine: true },
  { term: 'clio-core', sounds: [], mine: true },
  { term: 'mpi4py', sounds: ['MPI four pi'], mine: true },
  { term: 'GROMACS', sounds: ['gro max'], mine: true },
  { term: 'ParaView', sounds: ['pair a view'], mine: true },
];

describe('fixTerms contract', () => {
  it('computes sound-neutral keys for numbers and punctuation', () => {
    expect(termKey('HDF five')).toBe(termKey('HDF5'));
    expect(termKey('x compact three D')).toBe(termKey('XCompact3D'));
    expect(termKey('IO five hundred')).toBe(termKey('IO500'));
  });

  it.each([
    [
      'Launch X Compact Three D on Aurora and connect pair A view to it.',
      'Launch Xcompact3d on Aurora and connect ParaView to it.',
    ],
    [
      'Convert the net CDF file to HDF five, then run open foam.',
      'Convert the NetCDF file to HDF5, then run OpenFOAM.',
    ],
    [
      'Start the IO five hundred run on Delta AI with sixteen nodes',
      'Start the IO500 run on DeltaAI with sixteen nodes',
    ],
    [
      'Run the MPI four pi script with clio core and gro max.',
      'Run the mpi4py script with clio-core and GROMACS.',
    ],
    [
      'The wing sweep is not in the test results, run two more and read me the delta.',
      'The wing sweep is not in the test results, run two more and read me the delta.',
    ],
    [
      'Keep five files. Open the foam core board.',
      'Keep five files. Open the foam core board.',
    ],
    [
      'It ends with HDF. Five files are left.',
      'It ends with HDF. Five files are left.',
    ],
  ])('transforms %s -> %s', (heard, written) => {
    expect(fixTerms(heard, PLAN_TERMS)).toBe(written);
  });

  it('restores accented and symbol terms safely when provided by the user', () => {
    const terms: Term[] = [
      { term: 'Keçeli', sounds: ['keceli'], mine: true },
      { term: 'α-synuclein', sounds: ['alpha synuclein'], mine: true },
      { term: 'ParaView', sounds: [], mine: true },
    ];
    expect(fixTerms('Ask keceli about alpha synuclein in para view.', terms)).toBe(
      'Ask Keçeli about α-synuclein in ParaView.',
    );
  });
});
