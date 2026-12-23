import { defineStore } from 'pinia';
import { createPlayer, fetchPlayer, renamePlayer } from '@/api/game';
import { getPlayer, getToken, setPlayer, setToken } from '@/utils/identity';

export const usePlayerStore = defineStore('player', {
  state: () => ({
    // { id, name }
    player: getPlayer(),
    // сервер не узнал токен. Сам токен остаётся до нового ника: вдруг отказ временный
    isLost: false,
  }),

  actions: {
    apply(player) {
      setPlayer(player);
      this.player = player;
      this.isLost = false;
    },

    /** Есть ли на устройстве игрок. Ник могли выбрать и в соседней вкладке. */
    async restore() {
      this.player = getPlayer();
      if (!getToken()) return false;
      if (!this.player) {
        const { data } = await fetchPlayer();
        if (data) this.apply(data.player);
      }

      return true;
    },

    async signUp(name) {
      const res = await createPlayer({ name });
      if (res.data) {
        setToken(res.data.token);
        this.apply(res.data.player);
      }

      return res;
    },

    async rename(name) {
      const res = await renamePlayer({ name });
      if (res.data) this.apply(res.data.player);

      return res;
    },
  },
});

export default usePlayerStore;
