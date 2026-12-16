export default function PlayLoading() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-3 px-3 py-3 sm:px-6 sm:py-5" aria-busy="true">
      <div className="h-10 w-64 animate-pulse rounded-xl bg-surface" />
      <div className="aspect-video max-h-[62dvh] w-full animate-pulse rounded-2xl bg-surface" />
      <div className="h-28 w-full animate-pulse rounded-2xl bg-surface" />
      <p className="sr-only" role="status">
        Loading the story…
      </p>
    </main>
  );
}
