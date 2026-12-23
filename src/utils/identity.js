/** Игрок этого устройства. Пароля нет: у кого токен, тот и игрок. */
import { getItem, getJson, setItem, setJson } from './storage';

const TOKEN_KEY = 'darkgame-token';
const PLAYER_KEY = 'darkgame-player';

export const getToken = () => getItem(TOKEN_KEY) || '';
export const setToken = (token) => setItem(TOKEN_KEY, token);

/** { id, name } или null */
export const getPlayer = () => getJson(PLAYER_KEY);
export const setPlayer = ({ id, name }) => setJson(PLAYER_KEY, { id, name });
