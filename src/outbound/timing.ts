export type Sleep = (ms: number) => Promise<void>;

export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export type MonotonicNow = () => number;

export const performanceNow: MonotonicNow = () => performance.now();
