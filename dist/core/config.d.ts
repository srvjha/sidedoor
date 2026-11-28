export interface XLogin {
    enabled: boolean;
    accepted_at: string;
    auth_token: string;
    ct0: string;
}
export interface Config {
    version: 1;
    logins: {
        x?: XLogin;
    };
}
export declare const LOGIN_SOURCES: readonly ["x"];
export type LoginSource = (typeof LOGIN_SOURCES)[number];
export declare function configPath(): string;
export declare function loadConfig(): Config;
export declare function saveConfig(c: Config): void;
/** Returns the X login only when the user explicitly enabled it with `sidedoor login x`. */
export declare function xLogin(): XLogin | null;
export declare function configModeWarning(): string | null;
