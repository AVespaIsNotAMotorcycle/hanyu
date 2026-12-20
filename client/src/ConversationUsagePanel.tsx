import { useEffect, useState } from 'react';
import type { ConversationUsage, UsageRow } from '@hanyu/shared';
import { getJson } from './api';

const ROLE_LABELS: Record<UsageRow['role'], string> = {
  partner: 'Partner replies',
  corrector: 'Corrections',
  analyst: 'Lesson reports',
};

const usd = (n: number) => (n < 0.01 && n > 0 ? '<$0.01' : `$${n.toFixed(2)}`);
const seconds = (ms: number | null) =>
  ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`;
/** Share of input tokens read from the prompt cache. */
const cached = (row: UsageRow) =>
  row.inputTokens + row.cacheReadTokens > 0
    ? `${Math.round((row.cacheReadTokens / (row.inputTokens + row.cacheReadTokens)) * 100)}%`
    : '–';

/**
 * What the learner's conversations have used: messages and reports in the
 * last 24 hours, this month's calls by kind and model with what they cost,
 * and the month's spending (across all users) against the cap.
 */
export function ConversationUsagePanel() {
  const [usage, setUsage] = useState<ConversationUsage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getJson<ConversationUsage>('/conversations/usage')
      .then((body) => !cancelled && setUsage(body))
      .catch((err: unknown) => !cancelled && setError(String(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <fieldset>
        <legend>Conversation usage</legend>
        <p className="hint">Couldn’t load usage: {error}</p>
      </fieldset>
    );
  }
  if (!usage) return null;
  const { limits, spend, month } = usage;
  const left = Math.max(0, limits.dailyLimit - limits.used);
  const share = spend.budgetUsd > 0 ? spend.monthUsd / spend.budgetUsd : 0;
  const yours = month.reduce((sum, row) => sum + row.costUsd, 0);
  return (
    <fieldset className="usage">
      <legend>Conversation usage</legend>
      <p>
        {left} of {limits.dailyLimit} messages left in the last 24 hours
        {usage.reportsLast24h > 0 &&
          `; ${usage.reportsLast24h} ${usage.reportsLast24h === 1 ? 'report' : 'reports'} written`}
        .
      </p>
      <p>
        <progress
          value={Math.min(1, share)}
          max={1}
          aria-label="Share of this month’s conversation budget spent"
        />{' '}
        {usd(spend.monthUsd)} of {usd(spend.budgetUsd)} spent this month by
        everyone
        {month.length > 0 && `, ${usd(yours)} of it by you`}.
      </p>
      {month.length > 0 ? (
        <div className="usage-table">
          <table>
            <thead>
              <tr>
                <th scope="col">This month</th>
                <th scope="col">Calls</th>
                <th scope="col">Cost</th>
                <th scope="col">Time</th>
                <th scope="col">Cached</th>
              </tr>
            </thead>
            <tbody>
              {month.map((row) => (
                <tr key={`${row.role}:${row.model}`}>
                  <th scope="row">
                    {ROLE_LABELS[row.role]}
                    <span className="hint"> {row.model}</span>
                  </th>
                  <td>
                    {row.calls}
                    {row.failed > 0 && (
                      <span className="hint"> ({row.failed} failed)</span>
                    )}
                  </td>
                  <td>{usd(row.costUsd)}</td>
                  <td>{seconds(row.avgLatencyMs)}</td>
                  <td>{cached(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="hint">No conversation calls yet this month.</p>
      )}
    </fieldset>
  );
}
