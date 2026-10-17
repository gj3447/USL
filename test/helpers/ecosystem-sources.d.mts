export function collectOwnerSources(roots: {
  hohRoot: string; greatFlowRoot: string; omcRoot: string;
}, now: number): Promise<{ hoh: string; great_flow: string; omc: string }>;
