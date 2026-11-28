/** Config lives at ~/.config/sidedoor on every OS (XDG_CONFIG_HOME respected). */
export declare function configDir(): string;
/** Cache and runtime state (cooldowns) live at ~/.cache/sidedoor (XDG_CACHE_HOME, LOCALAPPDATA on Windows). */
export declare function cacheDir(): string;
