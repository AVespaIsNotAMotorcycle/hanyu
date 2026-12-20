import { useEffect, useState } from 'react';
import type { AiAllowance, AuthUser } from '@hanyu/shared';
import { getJson } from './api';

const DATE = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  day: 'numeric',
});

/** Your plan and how much of its AI allowance is left (Settings). */
export function AllowancePanel({ user }: { user: AuthUser }) {
  const [allowance, setAllowance] = useState<AiAllowance | null>(null);

  useEffect(() => {
    getJson<AiAllowance>('/allowance').then(setAllowance, () => {});
  }, []);

  // Plans aren't limited on this server (yet), or it can't be reached.
  if (!allowance || allowance.period === 'unlimited') return null;

  const { allowanceUsd, remainingUsd } = allowance;
  const share = allowanceUsd > 0 ? remainingUsd / allowanceUsd : 0;
  const trial = allowance.period === 'trial';
  return (
    <fieldset>
      <legend>AI allowance</legend>
      <p className="hint">
        {user.plan.paid
          ? 'Plus'
          : 'Free plan: flashcards at every level, exercises up to HSK 2, and a one-time AI trial.'}
      </p>
      <meter
        min={0}
        max={1}
        value={share}
        low={0.15}
        aria-label="AI allowance left"
      />
      <p className="hint">
        {allowance.blocked ??
          `About ${allowance.messagesLeft} conversation messages left${
            trial
              ? ' in your free trial.'
              : allowance.renewsAt
                ? `, renewing ${DATE.format(new Date(allowance.renewsAt))}.`
                : '.'
          }`}
      </p>
      <p className="hint">
        The allowance counts what each conversation message, correction, lesson
        report, and translation grading actually costs to run.
      </p>
    </fieldset>
  );
}
