import { Images, PencilLine, Play, Sparkles, Users } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { DialogueBox } from "@/components/scene/dialogue-box";
import { SceneBackdrop } from "@/components/scene/scene-backdrop";
import { ButtonLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/panel";
import { getSession } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/config/env";

const FEATURES = [
  { icon: Users, title: "Your cast", body: "Create characters, upload your own art and give each of them expressions, a personality and a past." },
  { icon: PencilLine, title: "Your script", body: "Write dialogue and narration in simple blocks, as easily as writing a document. Every word is yours." },
  { icon: Images, title: "Your scenes", body: "Choose the background, who is on screen and the exact expression for every line." },
  { icon: Play, title: "A playable visual novel", body: "Press play and click through your story, with your sprites, music and voices." },
];

export default async function Landing() {
  const session = await getSession();
  const demo = isDemoMode();

  return (
    <main className="relative min-h-dvh overflow-hidden text-white">
      <SceneBackdrop preset="twilight" petals={18} />

      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Logo />
        <nav className="flex items-center gap-2">
          {session ? (
            <ButtonLink href="/home" size="sm">
              Open dashboard
            </ButtonLink>
          ) : (
            <>
              <ButtonLink href="/login" variant="ghost" size="sm" className="text-white/80 hover:text-white">
                Sign in
              </ButtonLink>
              {!demo && (
                <ButtonLink href="/signup" size="sm">
                  Create account
                </ButtonLink>
              )}
            </>
          )}
        </nav>
      </header>

      <section className="relative z-10 mx-auto flex max-w-6xl flex-col px-6 pb-16 pt-10 sm:pt-20">
        <div className="max-w-2xl animate-fade-up">
          <Badge tone="gold" className="mb-5 bg-black/30 backdrop-blur">
            <Sparkles className="h-3 w-3" /> Anime visual novel maker
          </Badge>
          <h1 className="text-balance font-display text-4xl font-bold leading-tight drop-shadow-[0_4px_20px_rgb(0_0_0/0.5)] sm:text-6xl">
            Write your own anime series.
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-white/85 sm:text-lg">
            Create your own characters, write your own scenarios and dialogue, and turn your scripts into playable
            anime-style visual novels.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink href={session ? "/home" : "/login"} size="lg">
              {session ? "Continue" : "Begin your story"}
            </ButtonLink>
            {demo && !session && (
              <span className="self-center text-sm text-white/70">No account needed in demo mode.</span>
            )}
          </div>
        </div>

        <DialogueBox speaker="Narrator" className="mt-16 max-w-3xl animate-fade-up [animation-delay:200ms]">
          The bell of the old academy rings twice. Somewhere above the courtyard, a girl you have never met is already
          deciding whether to trust you.
        </DialogueBox>
      </section>

      <section className="relative z-10 border-t border-white/10 bg-[#0b0a1a]/80 backdrop-blur-md">
        <div className="mx-auto grid max-w-6xl gap-6 px-6 py-14 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map(({ icon: Icon, title, body }) => (
            <div key={title}>
              <Icon className="mb-3 h-6 w-6 text-[#ff7eb6]" />
              <h3 className="font-display text-lg font-semibold">{title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-white/70">{body}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
