import type { Flags } from './core/context.js';
export interface LoginResult {
    message: string;
    enabled: boolean;
}
export declare function login(source: string | undefined, flags: Flags): Promise<LoginResult>;
export declare function logout(source: string | undefined): LoginResult;
export declare function status(): LoginResult;
