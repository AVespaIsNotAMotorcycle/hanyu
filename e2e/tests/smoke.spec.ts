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
