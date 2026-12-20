import type { Mail } from './mailer.js';

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function button(url: string, label: string) {
  return `<p><a href="${escape(url)}" style="display:inline-block;padding:10px 18px;background:#b3261e;color:#ffffff;text-decoration:none">${escape(label)}</a></p><p style="color:#6e6459">Or paste this link into your browser:<br>${escape(url)}</p>`;
}

export function verificationEmail(to: string, url: string): Mail {
  return {
    to,
    subject: 'Confirm your email for Hanyu',
    text: `Welcome to Hanyu (汉语).\n\nConfirm your email address by opening this link. It works for 24 hours:\n\n${url}\n\nIf you didn't create an account, you can ignore this email.`,
    html: `<p>Welcome to Hanyu (汉语).</p><p>Confirm your email address. The link works for 24 hours.</p>${button(url, 'Confirm email')}<p style="color:#6e6459">If you didn't create an account, you can ignore this email.</p>`,
  };
}

export function passwordResetEmail(to: string, url: string): Mail {
  return {
    to,
    subject: 'Reset your Hanyu password',
    text: `Someone asked to reset the password for this Hanyu account. Open this link to choose a new one. It works for 1 hour:\n\n${url}\n\nIf it wasn't you, ignore this email: your password stays as it is.`,
    html: `<p>Someone asked to reset the password for this Hanyu account. The link works for 1 hour.</p>${button(url, 'Choose a new password')}<p style="color:#6e6459">If it wasn't you, ignore this email: your password stays as it is.</p>`,
  };
}
