import { useEffect } from 'react';

const STORAGE_KEY = 'hci_transform_toolbar_position';
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

const readPosition = () => {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
    if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) return value;
  } catch (error) {
    return null;
  }
  return null;
};

export const DraggableTransformToolbar = () => {
  useEffect(() => {
    let boundHandle = null;
    let boundToolbar = null;
    let drag = null;
    let observer = null;
    let retryFrame = 0;

    const finishDrag = () => {
      if (!drag) return;
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ x: drag.x, y: drag.y }));
      } catch (error) {
        drag = null;
      }
      if (boundHandle) {
        boundHandle.style.cursor = 'grab';
        boundHandle.removeAttribute('data-hci-dragging');
      }
      drag = null;
    };

    const onPointerMove = (event) => {
      if (!drag || (drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
      const rect = boundToolbar?.getBoundingClientRect();
      if (!rect) return;
      const minX = 8 - (rect.left - drag.x);
      const maxX = window.innerWidth - 8 - (rect.right - drag.x);
      const minY = 8 - (rect.top - drag.y);
      const maxY = window.innerHeight - 8 - (rect.bottom - drag.y);
      drag.x = clamp(drag.originX + event.clientX - drag.startX, minX, maxX);
      drag.y = clamp(drag.originY + event.clientY - drag.startY, minY, maxY);
      boundToolbar.style.transform = `translate3d(${drag.x}px, ${drag.y}px, 0)`;
    };

    const onPointerUp = (event) => {
      if (!drag || (drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
      finishDrag();
    };

    const bindToolbar = () => {
      const toolbar = document.querySelector('[class*="bottom-[108px]"][class*="z-[120]"]');
      const handle = toolbar?.querySelector('[class*="max-w-[330px]"]');
      if (!toolbar || !handle || (toolbar === boundToolbar && handle === boundHandle)) return;
      if (boundHandle) boundHandle.removeEventListener('pointerdown', onPointerDown);
      boundHandle = handle;
      boundToolbar = toolbar;
      const saved = readPosition();
      if (saved) toolbar.style.transform = `translate3d(${saved.x}px, ${saved.y}px, 0)`;
      else toolbar.style.transform = '';
      handle.classList.add('hci-transform-toolbar-drag-handle');
      handle.style.cursor = 'grab';
      handle.setAttribute('title', 'Drag to reposition the editing toolbar');
      handle.addEventListener('pointerdown', onPointerDown);
    };

    const onPointerDown = (event) => {
      if (event.button !== 0 || event.target.closest('button, input, select, textarea, a')) return;
      const rect = boundToolbar?.getBoundingClientRect();
      if (!rect) return;
      const saved = readPosition() || { x: 0, y: 0 };
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: saved.x,
        originY: saved.y,
        x: saved.x,
        y: saved.y,
      };
      boundHandle?.setPointerCapture?.(event.pointerId);
      if (boundHandle) {
        boundHandle.style.cursor = 'grabbing';
        boundHandle.setAttribute('data-hci-dragging', 'true');
      }
      event.preventDefault();
      event.stopPropagation();
    };

    bindToolbar();
    observer = new MutationObserver(() => {
      if (retryFrame) cancelAnimationFrame(retryFrame);
      retryFrame = requestAnimationFrame(() => {
        retryFrame = 0;
        if (boundToolbar && !boundToolbar.isConnected) {
          boundHandle = null;
          boundToolbar = null;
        }
        bindToolbar();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('resize', bindToolbar);

    return () => {
      observer?.disconnect();
      if (retryFrame) cancelAnimationFrame(retryFrame);
      if (boundHandle) boundHandle.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('resize', bindToolbar);
    };
  }, []);

  return null;
};
