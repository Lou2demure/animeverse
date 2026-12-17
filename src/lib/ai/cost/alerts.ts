import type { SpendAlert } from "./guard";

/**
 * Spending alerts. Each threshold fires once per day or month (the database
 * remembers which fired). They are logged, and posted to AI_ALERT_WEBHOOK_URL
 * when set: a Slack or Discord incoming-webhook URL works as is.
 */
export async function notifyAlerts(alerts: SpendAlert[], webhookUrl?: string, fetchImpl: typeof fetch = fetch) {
  for (const a of alerts) {
    const text = alertText(a);
    console.warn("[ai] spending alert:", text);
    if (!webhookUrl) continue;
    try {
      await fetchImpl(webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // `text` for Slack, `content` for Discord.
        body: JSON.stringify({ text, content: text }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      console.error("[ai] alert webhook failed", err instanceof Error ? err.message : err);
    }
  }
}

export function alertText(a: SpendAlert) {
  const period = a.period === "day" ? "today's" : "this month's";
  const verb = a.threshold >= 100 ? "has reached" : "has passed";
  return `Animeverse hosted AI ${verb} ${a.threshold}% of ${period} budget: $${a.spentUsd.toFixed(2)} of $${a.budgetUsd.toFixed(2)}.${
    a.threshold >= 100 ? " New hosted AI requests are refused until the budget resets." : ""
  }`;
}
