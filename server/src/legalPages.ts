// Draft privacy policy and terms. The bracketed placeholders ([NAME],
// [CONTACT EMAIL], [JURISDICTION], [DATE]) are for the operator to fill in
// before launch; have a lawyer read both. The privacy policy describes what
// the code actually does: when data handling changes (a new collection, a new
// service, billing), change this page in the same commit.

export const PRIVACY = `
<h1>Privacy policy</h1>
<p class="muted">Effective [DATE]. Hanyu (汉语) is operated by [NAME] ("we", "us"). Questions: <a href="mailto:[CONTACT EMAIL]">[CONTACT EMAIL]</a>.</p>
<p>Hanyu helps you learn to read Chinese. This page says what we collect, why, who else sees it, and how to get rid of it. We don't show ads, don't sell your data, and don't use trackers or analytics.</p>

<h2>What we collect</h2>
<ul>
<li><strong>Your account:</strong> your email address, a display name if you give one, your password (stored only as a salted scrypt hash, never in readable form), and your settings (levels, daily new-card limit, handwriting options, words you added).</li>
<li><strong>Your study history:</strong> every card you review (which card, how you rated or were graded, when, how long it took, and what you typed or drew), a random ID for each device you use, and whether you answered each reading or listening question correctly and how (never the answer itself).</li>
<li><strong>Your writing:</strong> translations you submit for grading, with the feedback you got, and your conversation messages with the AI partner, its replies, our corrections of your messages, and the lesson reports. Conversations are kept until you delete them.</li>
<li><strong>Reminders:</strong> if you turn on daily reminders, your device's push address and keys, the reminder time, and your time zone.</li>
<li><strong>Email links:</strong> the one-time links we email you are stored only as hashes, and expire after an hour (password reset) or a day (confirming your address).</li>
<li><strong>Sessions:</strong> when you sign in we store a hashed session token that expires 30 days after you last use it. Your browser keeps the matching token in one cookie that is necessary for signing in. We use no other cookies.</li>
<li><strong>Usage records:</strong> for each AI call, the time, which feature it was, how many tokens it used, what it cost, and whether it worked. We use them to enforce daily limits and monthly budgets. They contain no message text.</li>
<li><strong>Technical logs:</strong> our host keeps ordinary server logs (such as your IP address and the pages requested) for a short time, and we use your IP address in memory to limit repeated failed sign-ins.</li>
<li><strong>On your device:</strong> the app stores your reviews, word lists, and audio in your browser's storage so it works offline. Signing out deletes the local copy.</li>
</ul>

<h2>Exercises on other sites</h2>
<p>Some other sites show Hanyu exercises (drawing a character, translating, or chatting) inside their own pages. These need no account, set no cookies, and are not linked to one if you have it. A translation you submit there is sent to Anthropic for grading and we don't keep it. Conversation messages are sent to Anthropic too, and are stored without anything that identifies you so the partner can follow the chat, then deleted a day after the last message. We count uses per IP address, in memory only, to limit them, and keep usage records (described above) that are not tied to anyone.</p>

<h2>How we use it</h2>
<p>To run the app: to schedule your reviews, build your sessions, grade your translations, hold conversations, send the reminders you asked for, keep the service secure, and keep AI costs within limits. We don't use your data for advertising and we don't sell it.</p>

<h2>Who else handles it</h2>
<ul>
<li><strong>Anthropic</strong> provides the AI models. To grade a translation, we send them the text and your translation. To run a conversation, we send them your messages and the conversation so far, along with details about your learning, such as which words you've started and the mistakes you recently made, so replies fit your level. We do not send your email address or display name. Anthropic processes this to produce a response, under its terms for commercial customers. See <a href="https://www.anthropic.com/privacy">Anthropic's privacy policy</a>.</li>
<li><strong>Our hosting and database providers</strong> store and serve everything above: Heroku (application hosting) and MongoDB Atlas (database).</li>
<li><strong>Resend</strong> sends our emails (to confirm your address and to reset your password). It receives your email address and the message.</li>
<li><strong>Sentry</strong> receives error reports when the server fails. We configure it to leave out request contents, cookies, headers, and account details.</li>
<li><strong>Browser push services</strong> (run by Google, Apple, Mozilla, or Microsoft, depending on your browser) deliver reminders if you enable them. They see that a reminder was sent to your device, not your study data.</li>
<li><strong>Payment providers</strong> will handle payment if and when paid plans are offered; this page will be updated then.</li>
<li>We may disclose information if the law requires it.</li>
</ul>

<h2>How long we keep it</h2>
<p>Until you delete your account. Under Settings, "Delete account" permanently erases your account, reviews, answers, translations, conversations, and devices. We keep the usage records described above, which contain no text and no email or name, so the spending limits stay accurate; the text of any translation gradings is blanked. Copies may remain for a limited time in backups kept by our database host.</p>

<h2>Your rights</h2>
<p>You can change your settings and delete your account and conversations in the app. To get a copy of your data, or to correct it, write to <a href="mailto:[CONTACT EMAIL]">[CONTACT EMAIL]</a> and we will reply within a reasonable time. Depending on where you live, you may also have the right to object to or restrict our processing, and to complain to your data protection authority.</p>

<h2>Security</h2>
<p>Connections are encrypted, passwords are hashed, and session tokens are stored only as hashes. No system is perfectly secure, so please use a password you don't use elsewhere.</p>

<h2>Children</h2>
<p>Hanyu is not directed at children under 13 (or under the age of digital consent where you live, if higher). If you believe a child has given us information, write to us and we will delete it.</p>

<h2>Changes</h2>
<p>If we change this policy in a way that matters, we will say so in the app before it takes effect.</p>
`;

export const TERMS = `
<h1>Terms of service</h1>
<p class="muted">Effective [DATE]. Hanyu (汉语) is operated by [NAME] ("we", "us"). By creating an account or using the app you agree to these terms and to the <a href="/privacy">privacy policy</a>.</p>

<h2>Your account</h2>
<p>You must be at least 13 (or the age of digital consent where you live, if higher). Give a real email address, keep your password to yourself, and tell us if you think someone else has used your account. You are responsible for what happens under it.</p>

<h2>Using the app</h2>
<p>Use Hanyu to learn. Please don't: attack or overload it, probe for weaknesses, use automated tools to create accounts or send requests, resell access, try to extract the models' instructions or the answer keys, or use it for anything unlawful or abusive. The AI features have limits (such as daily message and grading allowances) that we may change. We may suspend or end accounts that break these terms.</p>

<h2>What you write</h2>
<p>You keep ownership of what you write. You allow us to store it and to process it, including by sending it to our AI provider, in order to run the app for you, as described in the privacy policy.</p>

<h2>AI-generated content</h2>
<p>Practice passages, exercises, conversation replies, corrections, lesson reports, and grading are produced or checked by AI models. They are checked automatically, but they can be wrong, and the grader's scores are an aid for your learning, not an assessment. Hanyu is an independent project and is not affiliated with or endorsed by the organisations that publish or administer the HSK. Exam-readiness figures are estimates and do not predict your exam result.</p>

<h2>Our content and open data</h2>
<p>The app's design and code belong to [NAME]. Its word, character, and stroke data come from open sources under their own licenses, listed on the <a href="/credits">credits page</a>; those licenses apply to that data. You may use the app for your own personal learning.</p>

<h2>Paid plans</h2>
<p>Hanyu has a free plan and a paid plan. The free plan includes flashcards at every level, reading, listening, and translation exercises up to HSK 2, and a one-time trial of the AI features. The paid plan adds the exercises above HSK 2 and a monthly AI allowance.</p>
<p>The AI allowance is measured in what the AI calls actually cost us to run (each conversation message, correction, lesson report, and translation grading), not in a fixed count, so about how many messages it covers can vary. Your allowance is shown in Settings.</p>
<p>[To be written before paid plans launch: prices, billing period and renewal, how to cancel, refunds, what happens to your data and access when a plan ends, and what "lifetime" means (for the life of the service).]</p>
<p>[If optional AI credits are offered: you may choose to buy prepaid credits to keep using the AI features after your allowance runs out. Credits are priced at the actual cost of the AI calls they cover plus the payment or app-store fee, with no profit margin, and the price per message is published. You are never charged automatically for going over your allowance: credits are off unless you turn them on.]</p>

<h2>Availability and changes</h2>
<p>Hanyu is provided as it is. We try to keep it running and your progress safe, but we don't promise it will always be available or free of errors, and we may change or retire features. If we make a change that matters to you, we will say so in the app.</p>

<h2>Disclaimer and liability</h2>
<p>To the extent the law allows, we provide Hanyu "as is" and "as available" without warranties of any kind, and we are not liable for indirect or consequential losses, or for loss of data or profits, arising from your use of it. Our total liability to you for any claim is limited to the amount you paid us in the 12 months before the claim (or [AMOUNT] if you paid nothing). Nothing here limits liability that cannot be limited by law, including any rights you have as a consumer.</p>

<h2>Ending your account</h2>
<p>You can delete your account at any time under Settings. We may end the service or your access, with notice where we can reasonably give it.</p>

<h2>Governing law</h2>
<p>These terms are governed by the laws of [JURISDICTION], without regard to conflict-of-law rules, and subject to any mandatory consumer protections where you live.</p>

<h2>Contact</h2>
<p><a href="mailto:[CONTACT EMAIL]">[CONTACT EMAIL]</a></p>
`;
