// Input: keyboard (arrows / WASD, Z = undo) and swipe on the board. No on-screen D-pad.
// Every source calls onMove(dir, { repeat }) / onUndo(). Listeners are attached once.

const KEY_DIRS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
};
const SWIPE_MIN = 22; // px

export function bindInput({ arena, onMove, onUndo, isActive }) {
  // ----- keyboard -----
  window.addEventListener('keydown', (e) => {
    if (!isActive()) return;
    const dir = KEY_DIRS[e.code];
    if (dir) {
      e.preventDefault(); // no page scrolling while playing
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      onMove(dir, { repeat: e.repeat });
      return;
    }
    if (e.code === 'KeyZ' && !e.altKey) {
      e.preventDefault();
      onUndo({ repeat: e.repeat });
    }
  });

  // ----- swipe (one swipe = exactly one move, fired as soon as the threshold is crossed) -----
  let sw = null;
  arena.addEventListener('pointerdown', (e) => {
    if (!isActive() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    sw = { id: e.pointerId, x: e.clientX, y: e.clientY, fired: false };
    try { arena.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  arena.addEventListener('pointermove', (e) => {
    if (!sw || sw.id !== e.pointerId || sw.fired) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN) return;
    sw.fired = true; // ignore the rest of this gesture, however long it is
    onMove(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'), { repeat: false });
  });
  const endSwipe = (e) => { if (sw && sw.id === e.pointerId) sw = null; };
  arena.addEventListener('pointerup', endSwipe);
  arena.addEventListener('pointercancel', endSwipe);

}
