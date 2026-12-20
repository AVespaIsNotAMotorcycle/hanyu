// The pages the links in emails open. They work signed in or out, so App
// checks for them before anything else.

export type EmailLink =
  | { page: 'verify-email'; token: string }
  | { page: 'reset-password'; token: string };

/** The email link page for a location, or null for any other address. */
export function parseEmailLink(
  pathname: string,
  search: string,
): EmailLink | null {
  const page = pathname.replace(/\/+$/, '').slice(1);
  if (page !== 'verify-email' && page !== 'reset-password') return null;
  // A link without its token still shows the page, which says it's invalid.
  return { page, token: new URLSearchParams(search).get('token') ?? '' };
}
