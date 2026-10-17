export interface EcosystemHswmProjectionPair {
  readonly native: unknown
  readonly python: unknown
}

/** Runs only local pure HSWM projectors and removes its temporary request. */
export declare const projectHswmLocally: (hswmRoot: string, request: unknown) => Promise<EcosystemHswmProjectionPair>
