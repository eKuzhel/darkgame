<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { hasWebGL, loadRender } from '../engine';
import GEmblem from './GEmblem.vue';

const props = defineProps({
  slug: {
    type: String,
    required: true,
  },
});

// при быстром перелистывании грузим только того, на ком остановились
const SETTLE_MS = 300;

const canvas = ref(null);
const shownSlug = ref('');
const failed = ref(false);

let renderer = null;
let observer = null;
let frameId = 0;
let settleTimer = null;
let last = 0;
let destroyed = false;

function resize() {
  const el = canvas.value;
  if (!el?.clientWidth || !el.clientHeight) return;
  renderer?.resize(el.clientWidth, el.clientHeight, window.devicePixelRatio || 1);
}

function loop(time) {
  if (destroyed) return;
  frameId = requestAnimationFrame(loop);
  const dt = Math.min(0.1, (time - last) / 1000);
  last = time;
  if (shownSlug.value) renderer.frame(null, 0, dt);
}

async function show(slug) {
  if (!renderer) return;
  try {
    await renderer.loadPreview(slug);
    if (destroyed || slug !== props.slug) return;
    shownSlug.value = slug;
    failed.value = false;
  } catch (error) {
    console.log(error);
    if (slug === props.slug) failed.value = true;
  }
}

async function init() {
  if (!hasWebGL()) {
    failed.value = true;
    return;
  }

  try {
    const { createRenderer } = await loadRender();
    if (destroyed) return;
    renderer = createRenderer({ canvas: canvas.value, quality: 'auto' });
  } catch (error) {
    console.log(error);
    failed.value = true;
    return;
  }

  resize();
  observer = new ResizeObserver(resize);
  observer.observe(canvas.value);
  await show(props.slug);
  if (destroyed) return;
  last = performance.now();
  frameId = requestAnimationFrame(loop);
}

onMounted(init);

watch(
  () => props.slug,
  (slug) => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => show(slug), SETTLE_MS);
  },
);

onBeforeUnmount(() => {
  destroyed = true;
  clearTimeout(settleTimer);
  cancelAnimationFrame(frameId);
  observer?.disconnect();
  renderer?.dispose();
  renderer = null;
});
</script>

<template>
  <div class="g-preview" :class="{ 'g-preview--ready': shownSlug === slug && !failed }">
    <canvas ref="canvas" class="g-preview__canvas" aria-hidden="true" />
    <GEmblem class="g-preview__emblem" :slug="slug" :stroke="1.1" />
  </div>
</template>

<style scoped lang="scss">
.g-preview {
  @import '@/styles/new/utils';

  position: relative;
  overflow: hidden;

  &__canvas {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    opacity: 0;
    transition: opacity $time-slow ease;

    // арена уходит в чёрный фон страницы, без рамки по краю кадра
    mask-image: linear-gradient(transparent, #000 22%, #000 78%, transparent);

    @include media-landscape {
      mask-image: linear-gradient(transparent, #000 10%, #000 80%, transparent),
        linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
      mask-composite: intersect;
    }
  }

  // знак стоит на месте бойца, пока грузится модель или если 3D нет
  &__emblem {
    position: absolute;
    top: 50%;
    left: 50%;
    font-size: em(200);
    color: var(--accent, #{$color-white});
    filter: drop-shadow(0 0 0.08em var(--accent, #{$color-white}));
    transform: translate(-50%, -50%);
    transition: opacity $time-slow ease;
  }

  &--ready &__canvas {
    opacity: 1;
  }

  &--ready &__emblem {
    opacity: 0;
  }
}
</style>
