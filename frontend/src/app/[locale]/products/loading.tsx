import PublicLayout from '@/components/layout/PublicLayout';

export default function Loading() {
  return (
    <PublicLayout>
      <div className="site-container py-8 animate-pulse">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <div className="h-7 w-60 rounded-lg bg-slate-200" />
            <div className="h-4 w-80 max-w-full rounded bg-slate-200/80" />
          </div>
          <div className="h-9 w-44 rounded-lg bg-slate-200/80" />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <aside className="hidden lg:block lg:col-span-3 space-y-3">
            <div className="h-10 rounded-xl bg-white border border-slate-200/80" />
            <div className="rounded-xl bg-white border border-slate-200/80 p-4 space-y-3">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="h-4 rounded bg-slate-200/80" style={{ width: `${70 + (i % 3) * 10}%` }} />
              ))}
            </div>
          </aside>
          <div className="lg:col-span-9 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 9 }).map((_, i) => (
              <div key={i} className="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3">
                <div className="aspect-[4/3] w-full rounded-xl bg-slate-100" />
                <div className="h-4 w-24 rounded bg-slate-200/80" />
                <div className="h-5 w-4/5 rounded bg-slate-200" />
                <div className="flex items-center justify-between pt-2">
                  <div className="h-5 w-20 rounded bg-slate-200" />
                  <div className="h-8 w-24 rounded-lg bg-slate-200/80" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}
