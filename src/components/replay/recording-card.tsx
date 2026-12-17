import { Clock, Film, Users } from "lucide-react";
import { StartStoryButton } from "@/components/play/start-story-button";
import { AssetImage } from "@/components/ui/asset-image";
import { ButtonLink } from "@/components/ui/button";
import { Badge, Panel } from "@/components/ui/panel";
import { recordingEndingSchema, recordingHeaderSchema, replayPositionSchema, type RecordingSummary } from "@/lib/replay/format";
import { ENDING_LABEL, ENDING_TONE } from "@/lib/story/types";
import { DeleteRecordingButton, RestartReplayButton } from "./recording-actions";

/** One saved playthrough in the Completed Playthroughs library. */
export function RecordingCard({ rec, canStartNew }: { rec: RecordingSummary; canStartNew: boolean }) {
  const header = recordingHeaderSchema.safeParse(rec.header);
  const ending = rec.ending ? recordingEndingSchema.safeParse(rec.ending) : null;
  const position = rec.position ? replayPositionSchema.safeParse(rec.position) : null;
  const resumable = position?.success && !position.data.finished ? position.data : null;
  const h = header.success ? header.data : null;
  const playable = !!h && rec.turnCount > 0;
  return (
    <Panel className="flex flex-col overflow-hidden p-0" data-testid="recording-card" data-kind={rec.kind}>
      <div className="relative aspect-[16/7] bg-gradient-to-br from-violet/40 to-accent/30">
        {h?.cover && <AssetImage src={h.cover} alt="" className="absolute inset-0 h-full w-full object-cover" fallback={<span />} />}
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {ending?.success ? (
            <Badge tone={ENDING_TONE[ending.data.kind]} data-testid="recording-ending">
              {ENDING_LABEL[ending.data.kind]}
            </Badge>
          ) : (
            <Badge tone="gold">Saved at scene {rec.turnCount}</Badge>
          )}
          <Badge tone={playable ? "success" : "danger"} data-testid="replay-availability">
            {playable ? "Replay ready · no AI" : "Can't be replayed"}
          </Badge>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-5">
        <p className="font-display text-lg font-semibold text-ink">{h?.scenarioTitle || rec.title}</p>
        {ending?.success && <p className="text-sm italic text-ink-muted">&ldquo;{ending.data.title}&rdquo;</p>}
        {rec.title !== h?.scenarioTitle && <p className="text-xs text-ink-faint">{rec.title}</p>}
        {h && h.cast.length > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-ink-muted">
            <Users className="h-3.5 w-3.5 shrink-0" aria-hidden /> {h.cast.map((c) => c.name).join(", ")}
          </p>
        )}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
          {rec.completedAt && <span>{rec.kind === "snapshot" ? "Saved" : "Completed"} {formatDate(rec.completedAt)}</span>}
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" aria-hidden /> {rec.durationSeconds ? formatDuration(rec.durationSeconds) : "time not recorded"}
          </span>
          <span>{rec.turnCount} scenes</span>
          {resumable && <span className="text-accent">Paused at scene {resumable.turn}</span>}
        </p>
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
          {playable && (
            <>
              <ButtonLink href={`/replay/${rec.id}?from=start`} size="sm" icon={<Film className="h-4 w-4" />}>
                Replay
              </ButtonLink>
              {resumable && (
                <ButtonLink href={`/replay/${rec.id}`} size="sm" variant="secondary">
                  Continue
                </ButtonLink>
              )}
              <RestartReplayButton recordingId={rec.id} />
            </>
          )}
          {canStartNew && rec.scenarioId && <StartStoryButton scenarioId={rec.scenarioId} label="New AI playthrough" size="sm" variant="secondary" />}
          <span className="ml-auto">
            <DeleteRecordingButton recordingId={rec.id} title={rec.title} />
          </span>
        </div>
        {!canStartNew && <p className="text-xs text-ink-faint">The original scenario was deleted or isn&rsquo;t ready, so a new AI playthrough can&rsquo;t start. This replay still works.</p>}
      </div>
    </Panel>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDuration(seconds: number) {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}
