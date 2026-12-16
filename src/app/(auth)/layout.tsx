import { Logo } from "@/components/layout/logo";
import { SceneBackdrop } from "@/components/scene/scene-backdrop";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-12">
      <SceneBackdrop preset="night" petals={10} seed={21} />
      <div className="relative z-10 w-full max-w-md animate-fade-up">
        <div className="mb-8 flex justify-center">
          <Logo className="[&_span]:text-white" />
        </div>
        {children}
      </div>
    </main>
  );
}
