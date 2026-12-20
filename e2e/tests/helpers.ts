import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const PASSWORD = 'hunter2hunter2';

/** An address no other test (or earlier run) used. */
export const uniqueEmail = (label: string) =>
  `${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

/** Creates an account through the sign-up form, and waits for the app. */
export async function signUp(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('button', { name: /create an account/i }).click();
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', PASSWORD);
  await page.getByRole('button', { name: /^sign up$/i }).click();
  await expect(
    page.getByRole('button', { name: 'Start practice' }),
  ).toBeVisible();
}

interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** The link to `page` in the newest email to `email`; waits for it to arrive. */
export async function emailedLink(
  request: APIRequestContext,
  email: string,
  page: 'verify-email' | 'reset-password',
) {
  let link: string | undefined;
  await expect
    .poll(async () => {
      const mails: Mail[] = await (await request.get('/__e2e/mails')).json();
      const mine = mails.filter(
        (m) => m.to === email && m.text.includes(`/${page}?token=`),
      );
      link = mine
        .at(-1)
        ?.text.match(new RegExp(`\\S+/${page}\\?token=\\S+`))?.[0];
      return link;
    })
    .toBeTruthy();
  return link!;
}
