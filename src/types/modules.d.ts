declare module 'opencc-js' {
  export function Converter(opts: { from: string; to: string }): (s: string) => string;
}
declare module 'fft.js' {
  export default class FFT {
    constructor(size: number);
    createComplexArray(): number[];
    transform(out: number[], data: number[]): void;
    realTransform(out: number[], data: number[]): void;
    inverseTransform(out: number[], data: number[]): void;
  }
}
