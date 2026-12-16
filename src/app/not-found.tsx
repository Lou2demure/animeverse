import { SceneBackdrop } from "@/components/scene/scene-backdrop";
import { DialogueBox } from "@/components/scene/dialogue-box";
import { ButtonLink } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4">
      <SceneBackdrop preset="night" petals={6} seed={404} />
      <div className="relative z-10 w-full max-w-2xl">
        <DialogueBox speaker="Narrator" kind="dialogue" footer={<ButtonLink href="/home">Return home</ButtonLink>}>
          This path leads nowhere. Perhaps the page was moved, or perhaps it never existed at all.
        </DialogueBox>
      </div>
    </main>
  );
}
