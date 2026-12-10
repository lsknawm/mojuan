import { ref } from 'vue';

const activeSrc = ref<string | null>(null);
const activeAlt = ref<string>('');

export function useLightbox() {
  function openImage(src: string, alt = '图片预览') {
    activeSrc.value = src;
    activeAlt.value = alt;
  }

  function closeImage() {
    activeSrc.value = null;
    activeAlt.value = '';
  }

  return {
    activeSrc,
    activeAlt,
    openImage,
    closeImage,
  };
}
