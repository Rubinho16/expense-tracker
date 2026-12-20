import { useEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';

/**
 * Seleção por gesto, como nas Fotos do iPhone: manter premido numa linha seleciona-a e
 * arrastar o dedo (para baixo ou para cima) seleciona o intervalo. Perto das margens do ecrã
 * a lista desliza sozinha. As linhas têm de ter o atributo data-txid.
 */
const LONG_PRESS_MS = 400;
const MOVE_TOLERANCE = 10;
const EDGE_TOP = 110;
const EDGE_ZONE = 70; // distância à margem (ou à barra de ações) a partir da qual a lista desliza
const MAX_SPEED = 18;

export interface DragSelectOptions {
  container: RefObject<HTMLElement | null>;
  /** Ids das linhas visíveis, pela ordem do ecrã. */
  getOrderedIds: () => string[];
  getSelected: () => Set<string>;
  /** Chamado quando o toque longo é reconhecido (entra no modo de seleção e seleciona esta linha). */
  onStart: (id: string) => void;
  onChange: (selected: Set<string>) => void;
  /** Chamado quando o dedo é levantado depois de um gesto. */
  onEnd?: () => void;
}

export function useDragSelect(options: DragSelectOptions): { wasGesture: () => boolean } {
  const opts = useRef(options);
  opts.current = options;
  const suppressUntil = useRef(0);

  useEffect(() => {
    const el = opts.current.container.current;
    if (!el) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let touching = false;
    let active = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let anchor = -1;
    let base = new Set<string>();
    let raf = 0;

    // elementsFromPoint atravessa a barra de ações fixa: as linhas por baixo dela também contam.
    const idAt = (x: number, y: number): string | null => {
      for (const node of document.elementsFromPoint(x, y)) {
        const id = (node as HTMLElement).closest<HTMLElement>('[data-txid]')?.dataset.txid;
        if (id) return id;
      }
      return null;
    };

    const apply = () => {
      const id = idAt(lastX, lastY);
      if (!id || anchor < 0) return;
      const ids = opts.current.getOrderedIds();
      const i = ids.indexOf(id);
      if (i < 0) return;
      const [a, b] = i < anchor ? [i, anchor] : [anchor, i];
      const next = new Set(base);
      for (let k = a; k <= b; k++) next.add(ids[k]);
      opts.current.onChange(next);
    };

    const loop = () => {
      if (!active) return;
      const bar = document.querySelector('.selbar');
      const limit = bar ? bar.getBoundingClientRect().top : window.innerHeight;
      let dy = 0;
      if (lastY > limit - EDGE_ZONE) dy = MAX_SPEED * Math.min(1, (lastY - (limit - EDGE_ZONE)) / EDGE_ZONE);
      else if (lastY < EDGE_TOP) dy = (-MAX_SPEED * (EDGE_TOP - lastY)) / EDGE_TOP;
      if (dy) {
        window.scrollBy(0, dy);
        apply(); // o conteúdo mexeu-se por baixo do dedo
      }
      raf = requestAnimationFrame(loop);
    };

    const stop = () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      const wasActive = active;
      if (wasActive) suppressUntil.current = Date.now() + 350; // evita o "clique" que o iOS gera ao levantar o dedo
      active = false;
      touching = false;
      if (wasActive) opts.current.onEnd?.();
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return stop();
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-txid]');
      if (!row) return;
      const t = e.touches[0];
      touching = true;
      startX = lastX = t.clientX;
      startY = lastY = t.clientY;
      const id = row.dataset.txid!;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!touching) return;
        const ids = opts.current.getOrderedIds();
        anchor = ids.indexOf(id);
        if (anchor < 0) return;
        active = true;
        base = new Set(opts.current.getSelected());
        base.add(id);
        opts.current.onStart(id);
        navigator.vibrate?.(15);
        raf = requestAnimationFrame(loop);
      }, LONG_PRESS_MS);
    };

    const onMove = (e: TouchEvent) => {
      if (!touching) return;
      const t = e.touches[0];
      lastX = t.clientX;
      lastY = t.clientY;
      if (!active) {
        // Mexeu antes do toque longo: é um scroll normal.
        if (Math.hypot(lastX - startX, lastY - startY) > MOVE_TOLERANCE) {
          clearTimeout(timer);
          touching = false;
        }
        return;
      }
      if (e.cancelable) e.preventDefault(); // não deixa a página fazer scroll enquanto se arrasta
      apply();
    };

    const onEnd = (e: TouchEvent) => {
      if (active && e.cancelable) e.preventDefault();
      stop();
    };

    const onContext = (e: Event) => {
      if (touching || active) e.preventDefault(); // evita o menu de contexto do Android no toque longo
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd, { passive: false });
    el.addEventListener('touchcancel', onEnd, { passive: false });
    el.addEventListener('contextmenu', onContext);
    return () => {
      stop();
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('contextmenu', onContext);
    };
  }, []);

  return { wasGesture: () => Date.now() < suppressUntil.current };
}
