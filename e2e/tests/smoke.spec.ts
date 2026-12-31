import { expect, test } from '@playwright/test';
import { emailedLink, PASSWORD, signUp, uniqueEmail } from './helpers.js';

// The paths a new learner takes first, through the real client and server
// (see server.ts): the AI partner is a stub, so no key or cost is involved.

test('signs up, studies a card, and the review reaches the server', async ({
  page,
}) => {
  await signUp(page, uniqueEmail('study'));

  await page.getByRole('button', { name: 'Start practice' }).click();
  // A new word's card: answer it wrongly on purpose, since which word comes
  // first isn't the test's business.
  await page.getByLabel('Pinyin').fill('zzz');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByText(/Wrong syllable/)).toBeVisible();
  await expect(page.getByText(/Again/)).toBeVisible();
  // The answered card can show what its characters are made of.
  await page.getByText(/^Characters? (and )?parts$/).click();
  await expect(page.locator('.breakdown section').first()).toBeVisible();
  await expect(page.locator('.breakdown .error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText(/1 done/)).toBeVisible();

  // Reviews are saved on the device first and then synced: the server has it.
  await expect
    .poll(async () => {
      const body = await (await page.request.get('/api/reviews')).json();
      return body.reviews.length;
    })
    .toBe(1);
});

test('colors a drawn character by its parts', async ({ page }) => {
  await signUp(page, uniqueEmail('parts'));
  // Starting words makes their characters available to write next session.
  await page.getByRole('button', { name: 'Start practice' }).click();
  for (let i = 0; i < 4; i++) {
    await page.getByLabel('Pinyin').fill('zzz');
    await page.getByRole('button', { name: 'Check' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
  }
  await page.getByRole('button', { name: '← Practice' }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();

  // The first characters may not divide into parts; draw until one does.
  const canvas = page.getByRole('img', { name: /Drawing area/ });
  const pinyin = page.getByLabel('Pinyin');
  const colored = page.locator('.part-strokes path[style*="--part-2"]');
  await expect(async () => {
    await expect(canvas.or(pinyin)).toBeVisible();
    if (await pinyin.isVisible()) {
      await pinyin.fill('zzz');
      await page.getByRole('button', { name: 'Check' }).click();
    } else {
      await page.getByRole('button', { name: 'Show answer' }).click();
      // The parts open by themselves once the answer has been drawn.
      await expect(page.locator('.breakdown section')).toBeVisible({
        timeout: 15_000,
      });
      if ((await colored.count()) > 0) return;
    }
    await page.getByRole('button', { name: 'Continue' }).click();
    throw new Error('Not this card');
  }).toPass({ timeout: 60_000, intervals: [0] });

  // Closing the section gives the plain character back.
  await page.getByText('Character parts').click();
  await expect(page.locator('.part-strokes')).toHaveCount(0);
});

test('practices a component from the library', async ({ page }) => {
  await signUp(page, uniqueEmail('components'));
  const library = page.getByRole('button', { name: 'Character components' });
  await library.click();
  await expect(page.getByText(/Nothing here yet/)).toBeVisible();
  await page.getByRole('button', { name: '← Practice' }).click();

  await page.getByRole('button', { name: 'Start practice' }).click();
  for (let i = 0; i < 6; i++) {
    await page.getByLabel('Pinyin').fill('zzz');
    await page.getByRole('button', { name: 'Check' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
  }
  await page.getByRole('button', { name: '← Practice' }).click();
  await library.click();

  await expect(page.locator('.component-grid').first()).toBeVisible();
  // Fewest strokes first.
  const headings = await page
    .getByRole('heading', { name: /^\d+ strokes?$/ })
    .allTextContents();
  const counts = headings.map((text) => parseInt(text, 10));
  expect(counts.length).toBeGreaterThan(1);
  expect(counts).toEqual([...counts].sort((a, b) => a - b));

  await page.locator('.component-grid button').first().click();
  const found = page.getByText('Found in');
  await expect(found).toBeHidden();
  await page.getByRole('button', { name: 'Show answer' }).click();
  await expect(found).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(found).toBeHidden();
  await expect(page.getByRole('button', { name: 'Hint' })).toBeVisible();
  // Next replaces the view, so this goes back to the list.
  await page.getByRole('button', { name: '← Components' }).click();
  await expect(page.locator('.component-grid').first()).toBeVisible();
});

test('talks with the conversation partner', async ({ page }) => {
  await signUp(page, uniqueEmail('chat'));

  await page
    .getByRole('button', { name: /Converse/ })
    .first()
    .click();
  await page.getByRole('button', { name: /Ordering a drink/ }).click();
  await page.getByLabel(/Your message/).fill('我想喝茶。');
  await page.getByRole('button', { name: 'Send' }).click();

  // The stub's reply streams in word by word (each word is tappable).
  await expect(page.locator('main')).toContainText('你今天想喝茶吗');
  await expect(page.locator('main')).toContainText('我想喝茶');
});

test('confirms an email address, resets a password, and deletes the account', async ({
  page,
  request,
}) => {
  const email = uniqueEmail('account');
  await signUp(page, email);

  // The link in the sign-up email confirms the address.
  await page.goto(await emailedLink(request, email, 'verify-email'));
  await expect(
    page.getByRole('heading', { name: 'Email confirmed' }),
  ).toBeVisible();

  // Forgot the password: the emailed link sets a new one.
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: /forgot your password/i }).click();
  await page.fill('input[name=email]', email);
  await page.getByRole('button', { name: /send reset link/i }).click();
  await expect(
    page.getByRole('heading', { name: 'Check your email' }),
  ).toBeVisible();
  await page.goto(await emailedLink(request, email, 'reset-password'));
  const newPassword = 'a different passphrase';
  await page.fill('input[name=password]', newPassword);
  await page.getByRole('button', { name: /change password/i }).click();
  await expect(
    page.getByRole('heading', { name: 'Password changed' }),
  ).toBeVisible();

  // The old password no longer works, the new one does.
  await page.goto('/');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page.getByText('Incorrect email or password')).toBeVisible();
  await page.fill('input[name=password]', newPassword);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(
    page.getByRole('button', { name: 'Start practice' }),
  ).toBeVisible();

  // Delete it, which needs the password.
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: /Delete account/ }).click();
  await page.fill('.delete-account input[name=password]', newPassword);
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', newPassword);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page.getByText('Incorrect email or password')).toBeVisible();
});

test.describe('public pages', () => {
  for (const path of ['/credits', '/privacy', '/terms']) {
    test(`${path} loads without signing in`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    });
  }

  test('follow the theme chosen in the app, not just the system', async ({
    browser,
  }) => {
    // The system is dark, but the learner chose light in the app.
    const context = await browser.newContext({ colorScheme: 'dark' });
    const page = await context.newPage();
    await page.goto('/credits');
    await page.evaluate(() => localStorage.setItem('hanyu.theme', 'light'));
    await page.reload();

    const background = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );

    expect(background).toBe('rgb(253, 253, 252)');
    await context.close();
  });
});
