import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#e6eadb] p-6 text-[#172018]">
      <section className="max-w-xl text-center">
        <h1 className="text-4xl font-semibold tracking-normal">Transport Tycoon MVP</h1>
        <p className="mt-4 text-base leading-7 text-[#3d473d]">
          Build roads, place two stops, create a route, buy a bus, and earn money from passengers.
        </p>
        <Link
          href="/game"
          className="mt-7 inline-flex h-11 items-center justify-center rounded-md bg-[#1f5f3c] px-5 text-sm font-medium text-white shadow-sm transition hover:bg-[#184b30]"
        >
          Play
        </Link>
      </section>
    </main>
  );
}
