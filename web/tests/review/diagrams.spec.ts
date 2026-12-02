import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const workspace = process.env['CLIO_DIAGRAM_REVIEW_WORKSPACE'];
if (!workspace)
  throw new Error('Set CLIO_DIAGRAM_REVIEW_WORKSPACE to the isolated real workspace.');
const gallery = `/tests/review/diagrams.html?workspace=${workspace}`;

test('diagram exports standalone themed SVG and PNG with no external rendering service', async ({
  page,
}, info) => {
  await page.goto(`${gallery}&theme=dark`);
  const diagram = page.getByRole('region', { name: 'Railroad grammar', exact: true }).last();
  await expect(diagram.locator('div[role="img"] > svg.pele-railroad')).toHaveCount(1);
  const paths: Record<string, string> = {};
  for (const [label, extension] of [
    ['SVG image', 'svg'],
    ['PNG image', 'png'],
  ] as const) {
    await diagram.hover();
    await diagram.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Download', exact: true }).hover();
    const started = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: label, exact: true }).click();
    const download = await started;
    expect(await download.failure()).toBeNull();
    const path = info.outputPath(`railroad.${extension}`);
    await download.saveAs(path);
    paths[extension] = path;
  }
  const svg = await readFile(paths['svg']!, 'utf8');
  expect(svg).toContain('pele-railroad');
  expect(svg).toContain('--pele-fg:');
  expect(svg).not.toMatch(/<script|<foreignObject|href="https?:\/\//);
  const png = await readFile(paths['png']!);
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
});
