import { Profiler, type ReactNode } from "react";
import { isDevPerfEnabled, recordReactCommit } from "./devPerf";

export function PerfProfiler({ id, children }: { id: string; children: ReactNode }) {
  if (!isDevPerfEnabled()) return children;
  return (
    <Profiler id={id} onRender={recordReactCommit}>
      {children}
    </Profiler>
  );
}
