import { homedir } from 'node:os';
import { join } from 'node:path';
/** Config lives at ~/.config/sidedoor on every OS (XDG_CONFIG_HOME respected). */
export function configDir() {
    if (process.env.SIDEDOOR_CONFIG_DIR)
        return process.env.SIDEDOOR_CONFIG_DIR;
    const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
    return join(base, 'sidedoor');
}
/** Cache and runtime state (cooldowns) live at ~/.cache/sidedoor (XDG_CACHE_HOME, LOCALAPPDATA on Windows). */
export function cacheDir() {
    if (process.env.SIDEDOOR_CACHE_DIR)
        return process.env.SIDEDOOR_CACHE_DIR;
    if (process.env.XDG_CACHE_HOME)
        return join(process.env.XDG_CACHE_HOME, 'sidedoor');
    if (process.platform === 'win32' && process.env.LOCALAPPDATA)
        return join(process.env.LOCALAPPDATA, 'sidedoor', 'cache');
    return join(homedir(), '.cache', 'sidedoor');
}
