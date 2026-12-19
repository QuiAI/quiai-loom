export function resourceCli(args: string[]): Promise<number>;

export interface ResourceStatus {
  id: string;
  target: string;
  version?: string;
  previous?: string;
  available?: string;
  bytes?: number;
  tag?: string;
  update: boolean;
}

export type ResourceProgress =
  | { stage: 'download'; part?: number; parts?: number; received: number; total: number; percent: number }
  | { stage: 'verify' | 'extract' | 'dependencies' | 'probe' };

type ResourceRequest = (url: string, signal: AbortSignal, range?: string) => Promise<Response>;
export function downloadParts(request: ResourceRequest, url: string, signal: AbortSignal,
  bytes: number, partSize?: number): AsyncGenerator<Uint8Array>;

export function resourceManager(options?: {
  base?: string;
  target?: string;
  key?: Buffer;
  request?: ResourceRequest;
  bundled?: string | URL;
}): {
  run(action: 'status' | 'check'): Promise<ResourceStatus[]>;
  run(action: 'install' | 'rollback' | 'cancel', id: string,
    progress?: (event: ResourceProgress) => void): Promise<ResourceStatus[]>;
};

export function extractBundle(file: string, destination: string, cancel?: () => void): void;
export function verifyCatalog(document: unknown, key?: Buffer): {
  format: 1;
  tag: string;
  assets: Array<{ id: string; version: string; target: string; file: string; sha256: string; bytes: number; unpacked: number }>;
};
