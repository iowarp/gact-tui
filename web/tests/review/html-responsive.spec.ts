import { expect, test } from '@playwright/test';

test('inline SVG adapts in place, retains fullscreen and downloads its original bytes', async ({
  page,
}) => {
  await page.goto('/tests/review/html-responsive.html');
  const image = page.locator('#inline-svg img');
  await expect(image).toBeVisible();
  const lightUrl = await image.getAttribute('src');
  await page.getByRole('button', { name: 'Toggle theme', exact: true }).click();
  await expect(image).not.toHaveAttribute('src', lightUrl!);
  await page.getByRole('button', { name: 'Enlarge waves.svg', exact: true }).click();
  const fullscreen = page.getByRole('dialog');
  await expect(fullscreen.getByRole('img', { name: 'Inline wave diagram' })).toBeVisible();
  const darkUrl = await fullscreen.locator('img').getAttribute('src');
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await expect(fullscreen.locator('img')).not.toHaveAttribute('src', darkUrl!);
  await expect(fullscreen).toBeVisible();
  await page.getByRole('button', { name: 'Exit full screen', exact: true }).click();
  await image.hover();
  await page.locator('#inline-svg').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: /Download/ }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Original image', exact: true }).click();
  const file = await download;
  await file.saveAs(test.info().outputPath('original-waves.svg'));
  const { readFile } = await import('node:fs/promises');
  const original = await readFile(test.info().outputPath('original-waves.svg'), 'utf8');
  expect(original).toContain('fill="var(--background)"');
  expect(original).not.toContain('<style');
  await page.screenshot({
    path: test.info().outputPath('inline-svg-theme-light.png'),
    fullPage: true,
  });
});
