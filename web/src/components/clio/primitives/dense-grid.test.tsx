import { expect, it } from 'vitest';
import { denseGridText } from './dense-grid-data';

const columns = [
  { key: 'site_id', label: 'site_id' },
  { key: 'lat', label: 'lat' },
  { key: 'network', label: 'network' },
];
const sites = [
  { site_id: 2015, lat: 41.82, network: 'SCAN' },
  { site_id: 2017, lat: 40.11, network: 'USCRN' },
  { site_id: 2031, lat: 39.78, network: null },
];

it('writes tab-separated text of all rows in display order', () => {
  expect(denseGridText(columns, sites, [2, 0, 1])).toBe(
    'site_id\tlat\tnetwork\n2031\t39.78\t\n2015\t41.82\tSCAN\n2017\t40.11\tUSCRN',
  );
  expect(denseGridText([{ key: 'note', label: 'note' }], [{ note: 'a\tb "c"' }])).toBe(
    'note\n"a\tb ""c"""',
  );
});
