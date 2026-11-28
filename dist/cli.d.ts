import { type Flags } from './core/context.js';
export declare function parseArgs(argv: string[]): {
    positional: string[];
    flags: Flags;
};
export declare function run(argv: string[]): Promise<{
    text: string;
    code: number;
}>;
export declare function main(argv: string[]): Promise<number>;
