import { expect, test, type Page } from '@playwright/test';

// The embeds as visitors meet them: signed out, in a frame on another site.
// The host page (server.ts) is at 127.0.0.1, which the server lets frame the
// embeds; the app is at localhost, a different origin.

const port = Number(process.env.E2E_PORT ?? 5100);

async function openEmbed(page: Page, embed: string, host = '127.0.0.1') {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  await page.goto(
    `http://${host}:${port}/__e2e/host?embed=${encodeURIComponent(embed)}`,
  );
  return { frame: page.frameLocator('iframe'), violations };
}

test('draws a character the host page names', async ({ page }) => {
  const { frame, violations } = await openEmbed(page, 'draw/八?theme=dark');

  await expect(frame.getByRole('img', { name: /Drawing area/ })).toBeVisible();
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
  await frame.getByRole('button', { name: 'Show answer' }).click();
  await expect(frame.getByText('Now try it yourself.')).toBeVisible();
  // On to the starters.
  await frame.getByRole('button', { name: 'Next character' }).click();
  await expect(frame.getByRole('button', { name: 'Hint' })).toBeVisible();
  expect(violations).toEqual([]);
});

test('grades a translation written in pinyin', async ({ page }) => {
  const { frame, violations } = await openEmbed(page, 'translate');

  await frame.getByLabel('Your Chinese translation').pressSequentially('nihao');
  await frame.getByRole('button', { name: /你好/ }).click();
  await expect(frame.getByLabel('Your Chinese translation')).toHaveValue(
    '你好',
  );
  await frame.getByRole('button', { name: 'Grade' }).click();
  await expect(frame.getByText('A stub’s verdict.')).toBeVisible();
  await frame.getByRole('button', { name: 'Next exercise' }).click();
  await expect(frame.getByText('4 of 5 gradings left today.')).toBeVisible();
  expect(violations).toEqual([]);
});

test('holds a conversation', async ({ page }) => {
  const { frame, violations } = await openEmbed(page, 'converse/c1-0001');

  const box = frame.getByLabel(/Your message/);
  for (const [i, message] of ['我想喝茶。', '你呢？'].entries()) {
    await box.fill(message);
    await box.press('Enter');
    await expect(frame.locator('.chat-message.partner')).toHaveCount(i + 2);
    await expect(frame.locator('.chat-message.pending')).toHaveCount(0);
  }
  await expect(frame.getByText('8 of 10 messages left today.')).toBeVisible();
  // Tapping a word looks it up.
  await frame.getByRole('button', { name: '茶', exact: true }).first().click();
  await expect(frame.getByText('chá')).toBeVisible();
  expect(violations).toEqual([]);
});

test('refuses to load on a site that isn’t listed', async ({ page }) => {
  const { frame, violations } = await openEmbed(page, 'draw', 'localhost');

  await expect.poll(() => violations.length).toBeGreaterThan(0);
  await expect(frame.getByRole('img', { name: /Drawing area/ })).toHaveCount(0);
});
