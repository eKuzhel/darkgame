<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { refusalText, useGameStore } from '@/stores/game';
import { usePlayerStore } from '@/stores/player';
import { getItem, setItem } from '@/utils/storage';
import useBackButton from './backButton';
import { hasWebGL, loadAudio, loadSession } from './engine';
import { pluralize } from './format';
import { forgetFights, hasSavedResults, noteInterrupted, noteSurrender } from './savedFights';
import GButton from './components/GButton.vue';
import GFight from './components/GFight.vue';
import GLadder from './components/GLadder.vue';
import GLanding from './components/GLanding.vue';
import GLives from './components/GLives.vue';
import GName from './components/GName.vue';
import GNotice from './components/GNotice.vue';
import GResult from './components/GResult.vue';
import GSelect from './components/GSelect.vue';
import GTopbar from './components/GTopbar.vue';

const MUTE_KEY = 'darkgame-muted';
const FIGHTER_KEY = 'game-legends:fighter';

const store = useGameStore();
const playerStore = usePlayerStore();
const { season, run, hasRun, livesCount } = storeToRefs(store);
const { player, isLost } = storeToRefs(playerStore);

// landing → name → select → ladder → fight → result; notice закрывает любой экран, кроме боя
const root = ref(null);
const screen = ref('landing');
const notice = ref('');
const errorText = ref('');
const nameError = ref('');
// первые данные главного экрана уже запрошены
const pending = ref(true);
const returnable = ref(false);

const matchup = ref(null);
const fight = ref(null);
const fightKey = ref(0);
const fightView = ref(null);

const bout = ref(null);
const submit = ref({ status: 'sending', score: null, error: '' });
let outcome = null;

const audio = shallowRef(null);
const muted = ref(getItem(MUTE_KEY) === '1');
const lastFighter = ref(getItem(FIGHTER_KEY) || '');

const isArena = computed(() => ['fight', 'result'].includes(screen.value) && !notice.value);
const isLanding = computed(() => screen.value === 'landing' && !notice.value);
// здесь тихо, и кнопки звука нет
const isQuiet = computed(() => ['landing', 'name'].includes(screen.value));

// ---------- звук ----------

// музыку боя включает сама сессия
const syncScene = () => audio.value?.setScene?.(isQuiet.value ? 'off' : 'menu');

async function ensureAudio() {
  if (audio.value) return audio.value;
  try {
    const { createAudio } = await loadAudio();
    if (!audio.value) audio.value = createAudio();
    syncScene();
  } catch (error) {
    // без звука играть можно
    console.log(error);
  }

  return audio.value;
}

async function toggleSound() {
  await ensureAudio();
  audio.value?.toggleMute();
  muted.value = audio.value ? audio.value.isMuted() : !muted.value;
}

// ---------- переходы ----------

function go(next) {
  notice.value = '';
  screen.value = next;
  window.scrollTo({ top: 0, behavior: 'instant' });
  syncScene();
  if (next === 'select' || next === 'ladder') ensureAudio();
  if (next === 'ladder') {
    returnable.value = Boolean(store.returnableFight());
    // драться не на что: сразу показываем, сколько ждать
    if (!returnable.value && hasRun.value && livesCount.value < 1) notice.value = 'lives';
  }
}

// ответ на старт мог прийти, когда игрок уже вернулся на карту
watch(
  () => store.activeFight,
  () => {
    if (screen.value === 'ladder') returnable.value = Boolean(store.returnableFight());
  },
);

// фокус переезжает на новый экран: клавиатура и скринридер не остаются на пропавшей кнопке
watch([screen, notice], async () => {
  await nextTick();
  const field = root.value?.querySelector('input');
  if (field) {
    field.focus();
    return;
  }
  const title = root.value?.querySelector('h1');
  if (!title) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
});

function askName() {
  nameError.value = '';
  go('name');
}

const NOTICES = {
  no_lives: 'lives',
  season_closed: 'closed',
  config_outdated: 'update',
  result_refused: 'refused',
};

/** Показывает ошибку API нужным экраном. */
function fail(error) {
  const code = error?.message;

  if (code === 'unauthorized') {
    isLost.value = true;
    askName();
    return;
  }

  if (code === 'no_lives') store.loadState();
  errorText.value = error?.text || 'Что-то пошло не так.';
  notice.value = NOTICES[code] || 'error';
}

function openStart() {
  if (hasRun.value) {
    go('ladder');
    return;
  }
  go('select');
}

/** Отправляет результаты прошлых боёв, если они остались на устройстве. true — игрок увидел отказ. */
async function sendSaved() {
  if (!player.value || isLost.value) return false;
  const { sent, refused } = await store.sendSavedResults();
  if (sent) store.loadLeaderboard();
  if (!refused || isArena.value) return false;
  fail({ message: 'result_refused', text: refusalText(refused) });

  return true;
}

async function play() {
  pending.value = true;
  const isKnown = await playerStore.restore();
  // сначала старые бои: от них зависят и забег, и жизни
  const isRefused = isKnown && (await sendSaved());
  const { error } = await (isKnown ? store.loadState() : store.loadSeason());
  pending.value = false;
  if (isRefused) return;

  if (error) {
    fail(error);
    return;
  }
  if (!season.value?.isRunning) {
    notice.value = 'closed';
    return;
  }
  if (isKnown) openStart();
  else askName();
}

async function saveName(name) {
  const isRename = Boolean(player.value) && !isLost.value;
  pending.value = true;
  const { error } = await (isRename ? playerStore.rename(name) : playerStore.signUp(name));
  pending.value = false;

  if (error?.message === 'unauthorized') {
    fail(error);
    return;
  }
  if (error) {
    nameError.value = error.text;
    return;
  }

  if (!isRename) {
    forgetFights();
    store.forgetPlayer();
  }
  store.loadLeaderboard();
  // пока ответ шёл, игрок мог вернуться на главный
  if (screen.value !== 'name') return;
  if (isRename) go('landing');
  else await play();
}

/** Данные главного экрана. С чужим токеном он работает как для нового игрока. */
async function load() {
  const isKnown = await playerStore.restore();
  let { error } = await (isKnown ? store.loadState() : store.loadSeason());
  if (error?.message === 'unauthorized') ({ error } = await store.loadSeason());
  if (error) fail(error);

  return !error;
}

async function reload() {
  if (screen.value !== 'landing') {
    await play();
    return;
  }
  pending.value = true;
  const isLoaded = await load();
  pending.value = false;
  store.loadLeaderboard();
  if (isLoaded) notice.value = '';
}

// ---------- забег и бой ----------

async function chooseFighter(slug) {
  lastFighter.value = slug;
  setItem(FIGHTER_KEY, slug);
  audio.value?.ui?.('confirm');
  pending.value = true;
  const { error } = await store.startRun(slug, hasRun.value);
  pending.value = false;

  if (error?.message === 'run_active') {
    await play();
    return;
  }
  if (error) {
    fail(error);
    return;
  }
  go('ladder');
}

async function startFight() {
  if (!hasWebGL()) {
    notice.value = 'webgl';
    return;
  }

  audio.value?.ui?.('confirm');
  fight.value = null;
  matchup.value = {
    player: run.value.fighter,
    opponent: run.value.nextOpponent,
    level: run.value.level,
  };
  fightKey.value += 1;
  go('fight');

  // пока бой готовится, с него можно вернуться на карту: тогда ответы уже никого не ждут
  const key = fightKey.value;
  const isLeft = () => key !== fightKey.value || screen.value !== 'fight';

  try {
    // сначала движок, потом старт: если он не загрузится, жизнь не спишется
    await loadSession();
  } catch (error) {
    console.log(error);
    if (isLeft()) return;
    go('ladder');
    notice.value = 'engine';
    return;
  }
  if (isLeft()) return;

  const { data, error } = await store.startFight();
  if (isLeft()) return;
  if (error) {
    go('ladder');
    if (error.message === 'run_completed' || error.message === 'run_not_found') {
      await play();
      return;
    }
    fail(error);
    return;
  }

  matchup.value = data.fight;
  fight.value = data.fight;
}

async function sendOutcome() {
  submit.value = { status: 'sending', score: null, error: '' };
  const { data, error } = await store.finishFight(fight.value, outcome);
  isLost.value = error?.message === 'unauthorized';

  if (data) {
    submit.value = { status: 'done', score: data.fight, error: '' };
    store.loadLeaderboard();
    return;
  }

  const status = { network: 'saved', unauthorized: 'unauthorized' }[error.message] || 'rejected';
  submit.value = { status, score: null, error: refusalText(error) };
}

// здоровье и время сервер считает сам, проигрывая запись
const toOutcome = ({ win, from, log }) => ({ result: win ? 'win' : 'loss', from, log });

function onFightEnd(result) {
  outcome = toOutcome(result);
  bout.value = { ...fight.value, win: Boolean(result.win) };
  screen.value = 'result';
  sendOutcome();
}

function onFightFailed() {
  // бой на сервере открыт: с карты в него можно вернуться без новой жизни
  go('ladder');
  fail({
    message: 'network',
    text: 'Не получилось загрузить бойцов. Жизнь за этот бой уже списана, вернись в него с карты.',
  });
}

async function onSurrender(result) {
  const { value: lost } = fight;
  noteSurrender(lost.id);
  go('ladder');
  if (!result) return;

  pending.value = true;
  // нет сети — поражение останется на устройстве и уйдёт перед следующим боем
  const { error } = await store.finishFight(lost, toOutcome(result));
  pending.value = false;
  if (error?.message === 'unauthorized') fail(error);
}

/** Пауза затянулась: 20 минут на бой вышли, сервер его уже не примет. */
async function onFightExpired() {
  go('ladder');
  fail({ message: 'result_refused', text: refusalText({ message: 'fight_expired' }) });
  await store.loadState();
}

/** Сервер отказался вести бой дальше. Итога нет, что с забегом — знает только он. */
async function onFightRefused(error) {
  const { id } = fight.value;
  go('ladder');
  if (error.message === 'unauthorized') {
    noteInterrupted(id);
    fail(error);
    return;
  }

  // бой в другой вкладке продолжается, остальные отказы его закрыли
  const message = error.message === 'step_conflict' ? 'step_conflict' : 'result_refused';
  fail({ message, text: refusalText(error) });
  await store.loadState();
}

async function resend() {
  pending.value = true;
  await sendOutcome();
  pending.value = false;
}

const livesText = computed(() => {
  const every = pluralize(season.value?.lifeRegenMin || 30, ['минуту', 'минуты', 'минут']);

  return `Победа возвращает потраченную жизнь, а раз в ${every} прибавляется ещё одна.`;
});

const reloadPage = () => window.location.reload();

function finishTournament() {
  go('landing');
  store.loadLeaderboard();
}

const BACK = {
  name: ['На главный', () => go('landing')],
  select: ['На главный', () => go(hasRun.value ? 'ladder' : 'landing')],
  ladder: ['На главный', () => go('landing')],
};
const backText = computed(() => (notice.value ? '' : BACK[screen.value]?.[0] || ''));
const goBack = () => BACK[screen.value]?.[1]();

function closeNotice() {
  if (screen.value !== 'landing') screen.value = hasRun.value ? 'ladder' : 'landing';
  notice.value = '';
}

function leaveResult() {
  if (hasRun.value) go('ladder');
  else finishTournament();
}

/** «Назад» браузера: в бою — пауза, на остальных экранах — шаг назад внутри игры. */
function stepBack() {
  if (notice.value) {
    closeNotice();
  } else if (screen.value === 'fight') {
    if (fightView.value?.isLoading()) go('ladder');
    else fightView.value?.pause();
  } else if (screen.value === 'result') {
    // неотправленный результат лежит на устройстве и уйдёт перед следующим боем
    if (['saved', 'unauthorized'].includes(submit.value.status)) go('landing');
    else if (submit.value.status !== 'sending') leaveResult();
  } else {
    goBack();
  }
}

useBackButton(
  computed(() => !isLanding.value),
  stepBack,
);

async function onOnline() {
  if (submit.value.status === 'saved' && screen.value === 'result') await resend();
  else await sendSaved();
}

onMounted(async () => {
  window.addEventListener('online', onOnline);
  store.loadLeaderboard();
  await load();
  pending.value = false;
  await sendSaved();
});

onBeforeUnmount(() => window.removeEventListener('online', onOnline));
</script>

<template>
  <div ref="root" class="game">
    <div class="game__grain" />

    <template v-if="!isArena">
      <GTopbar
        :back="backText"
        :muted="muted"
        :name="isLanding && !isLost ? player?.name : ''"
        :sound="!isQuiet"
        @back="goBack"
        @rename="askName"
        @toggle-sound="toggleSound" />

      <GNotice v-if="notice === 'lives'" title="Жизни закончились" :text="livesText">
        <GLives big />
        <template #actions>
          <GButton wide :disabled="livesCount < 1" @click="startFight">В бой</GButton>
          <GButton variant="outline" wide @click="closeNotice">К карте турнира</GButton>
        </template>
      </GNotice>

      <GNotice
        v-else-if="notice === 'closed'"
        title="Турнир закрыт"
        text="Боёв сейчас нет. Загляни чуть позже.">
        <template #actions>
          <GButton wide @click="go('landing')">Посмотреть рейтинг</GButton>
        </template>
      </GNotice>

      <GNotice
        v-else-if="notice === 'webgl'"
        title="Браузер не тянет 3D"
        text="Для боёв нужен WebGL 2. Обнови браузер или открой игру в Chrome, Safari или Яндекс Браузере. Жизнь не потрачена.">
        <template #actions>
          <GButton wide @click="startFight">Проверить ещё раз</GButton>
          <GButton variant="outline" wide @click="closeNotice">Назад</GButton>
        </template>
      </GNotice>

      <GNotice
        v-else-if="notice === 'update'"
        title="Вышла новая версия"
        text="Обнови страницу, чтобы играть дальше. Начатый бой сохранится, жизнь второй раз не спишется.">
        <template #actions>
          <GButton wide @click="reloadPage">Обновить страницу</GButton>
        </template>
      </GNotice>

      <GNotice
        v-else-if="notice === 'engine'"
        title="Игра не загрузилась"
        text="Пропал интернет или вышла новая версия. Обнови страницу, забег и жизни на месте.">
        <template #actions>
          <GButton wide @click="reloadPage">Обновить страницу</GButton>
          <GButton variant="outline" wide @click="closeNotice">К карте турнира</GButton>
        </template>
      </GNotice>

      <GNotice v-else-if="notice === 'refused'" title="Бой не засчитан" :text="errorText">
        <template #actions>
          <GButton wide :loading="pending" @click="play">К карте турнира</GButton>
          <GButton variant="outline" wide @click="go('landing')">На главный</GButton>
        </template>
      </GNotice>

      <GNotice v-else-if="notice === 'error'" title="Не получилось" :text="errorText">
        <template #actions>
          <GButton wide :loading="pending" @click="reload">Попробовать ещё раз</GButton>
          <GButton variant="outline" wide @click="go('landing')">На главный</GButton>
        </template>
      </GNotice>

      <GName
        v-else-if="screen === 'name'"
        :current="player?.name"
        :error="nameError"
        :lost="isLost"
        :pending="pending"
        :unsent="hasSavedResults()"
        @edit="nameError = ''"
        @save="saveName" />

      <GSelect
        v-else-if="screen === 'select'"
        :initial="lastFighter"
        :pending="pending"
        @choose="chooseFighter"
        @pick="audio?.ui?.('select')" />

      <GLadder
        v-else-if="screen === 'ladder' && run"
        :pending="pending"
        :returnable="returnable"
        @fight="startFight"
        @restart="go('select')" />

      <GLanding v-else :pending="pending" @play="play" />
    </template>

    <template v-else>
      <GFight
        :key="fightKey"
        ref="fightView"
        :audio="audio"
        :fight="fight"
        :finished="screen === 'result'"
        :matchup="matchup"
        :muted="muted"
        @end="onFightEnd"
        @expired="onFightExpired"
        @failed="onFightFailed"
        @leave="go('ladder')"
        @refused="onFightRefused"
        @surrender="onSurrender"
        @toggle-sound="toggleSound" />
      <GResult
        v-if="screen === 'result'"
        :bout="bout"
        :error="submit.error"
        :pending="pending"
        :score="submit.score"
        :status="submit.status"
        @ladder="leaveResult"
        @new-player="askName"
        @new-run="go('select')"
        @next="startFight"
        @resend="resend" />
    </template>
  </div>
</template>

<style scoped lang="scss">
.game {
  @import '@/styles/new/utils';

  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  overflow-x: clip;

  :deep(h1:focus) {
    outline: none;
  }

  // зерно, как на печатном плакате
  &__grain {
    position: fixed;
    inset: 0;
    z-index: 1;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .55 -.12'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)'/%3E%3C/svg%3E");
    opacity: 0.16;
    pointer-events: none;
  }

  @media (prefers-reduced-motion: reduce) {
    :deep(*),
    :deep(*::before),
    :deep(*::after) {
      animation: none !important;
      transition-duration: 0.01ms !important;
    }
  }
}
</style>
