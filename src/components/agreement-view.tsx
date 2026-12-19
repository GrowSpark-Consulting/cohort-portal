import type { Block, DueLine, Run } from "@/lib/agreement/render";

function Runs({ runs }: { runs: Run[] }) {
  return (
    <>
      {runs.map((r, i) => (r.bold ? <strong key={i}>{r.text}</strong> : <span key={i}>{r.text}</span>))}
    </>
  );
}

/** The agreement as the client and approver read it on screen. */
export function AgreementView({ blocks, dueLines, duesTotal }: { blocks: Block[]; dueLines: DueLine[]; duesTotal: string }) {
  return (
    <article className="space-y-3 text-[15px] leading-relaxed text-stone-800">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "heading":
            if (b.level === 1)
              return (
                <h2 key={i} className="text-xl font-semibold tracking-tight text-brand-900">
                  <Runs runs={b.runs} />
                </h2>
              );
            return b.level === 2 ? (
              <h3 key={i} className="pt-3 text-base font-semibold text-stone-900">
                <Runs runs={b.runs} />
              </h3>
            ) : (
              <h4 key={i} className="pt-1 font-semibold text-stone-900">
                <Runs runs={b.runs} />
              </h4>
            );
          case "paragraph":
            return (
              <p key={i}>
                <Runs runs={b.runs} />
              </p>
            );
          case "bullets":
            return (
              <ul key={i} className="list-disc space-y-1 pl-5">
                {b.items.map((item, j) => (
                  <li key={j}>
                    <Runs runs={item} />
                  </li>
                ))}
              </ul>
            );
          case "dues_table":
            return (
              <div key={i} className="overflow-hidden rounded-xl border border-stone-200">
                <table className="w-full text-sm">
                  <thead className="bg-stone-50 text-left text-xs text-stone-500 uppercase">
                    <tr>
                      <th className="px-3 py-2 font-medium">No.</th>
                      <th className="px-3 py-2 font-medium">Due date</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {dueLines.map((d) => (
                      <tr key={d.number}>
                        <td className="px-3 py-2">{d.number}</td>
                        <td className="px-3 py-2">{d.dueDate}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{d.amount}</td>
                      </tr>
                    ))}
                    <tr className="bg-stone-50 font-semibold">
                      <td className="px-3 py-2" />
                      <td className="px-3 py-2">Total</td>
                      <td className="px-3 py-2 text-right tabular-nums">{duesTotal}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </article>
  );
}
