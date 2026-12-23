type Name = 'keyShell' | 'keyBox' | 'scroll' | 'flood' | 'start' | 'memory' | 'size';
export function judge(name: Name, value: number, system?: string): { ok: boolean; line: string };
export function report(measured: Partial<Record<Name, number>>): boolean;
export function median(values: number[]): number;
export function at(values: number[], share: number): number;
