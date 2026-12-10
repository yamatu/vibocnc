import PublicLayout from '@/components/layout/PublicLayout';

export default function Loading() {
  return (
    <PublicLayout>
      <div className="site-container py-10 animate-pulse">
        <div className="mb-8 space-y-3">
          <div className="h-8 w-64 rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full rounded bg-slate-200/80" />
        </div>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
              <div className="aspect-[16/9] w-full bg-slate-100" />
              <div className="p-5 space-y-3">
                <div className="h-3.5 w-24 rounded bg-slate-200/80" />
                <div className="h-5 w-5/6 rounded bg-slate-200" />
                <div className="h-4 w-full rounded bg-slate-100" />
                <div className="h-4 w-2/3 rounded bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </PublicLayout>
  );
}
