// Keyboard + mouse + gamepad, merged into one abstract control state.
export class Input {
  keys = new Set<string>();
  pressed = new Set<string>();
  mouseDX = 0; mouseDY = 0; wheel = 0;
  mouseDown = false; mouseClicked = false; aimDown = false;
  locked = false;
  pad: Gamepad | null = null;
  private padPrev: boolean[] = [];
  constructor(private el: HTMLElement) {
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const k = e.code;
      if (!this.keys.has(k)) this.pressed.add(k);
      this.keys.add(k);
      if (['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(k)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouseDown = false; this.aimDown = false; });
    addEventListener('mousemove', (e) => { if (this.locked) { this.mouseDX += e.movementX; this.mouseDY += e.movementY; } });
    el.addEventListener('mousedown', (e) => {
      if (!this.locked) { el.requestPointerLock?.(); return; }
      if (e.button === 0) { this.mouseDown = true; this.mouseClicked = true; }
      if (e.button === 2) this.aimDown = true;
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouseDown = false; if (e.button === 2) this.aimDown = false; });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => (this.wheel += e.deltaY), { passive: true });
    document.addEventListener('pointerlockchange', () => (this.locked = document.pointerLockElement === el));
  }
  poll() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    this.pad = null;
    for (const p of pads) if (p && p.connected) { this.pad = p; break; }
    if (this.pad) {
      const b = this.pad.buttons.map(x => x.pressed);
      const map: Record<number, string> = { 0: 'PadA', 1: 'PadB', 2: 'PadX', 3: 'PadY', 9: 'PadStart', 4: 'PadLB', 5: 'PadRB', 12: 'PadUp', 13: 'PadDown' };
      for (const i in map) if (b[+i] && !this.padPrev[+i]) this.pressed.add(map[+i]);
      this.padPrev = b;
    }
  }
  axis(neg: string[], pos: string[]) {
    let v = 0;
    if (neg.some(k => this.keys.has(k))) v -= 1;
    if (pos.some(k => this.keys.has(k))) v += 1;
    return v;
  }
  get moveX() { const g = this.pad ? dz(this.pad.axes[0]) : 0; return clamp(this.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) + g); }
  get moveY() { const g = this.pad ? -dz(this.pad.axes[1]) : 0; return clamp(this.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) + g); }
  get lookX() { return this.pad ? dz(this.pad.axes[2]) * 14 : 0; }
  get lookY() { return this.pad ? dz(this.pad.axes[3]) * 10 : 0; }
  get throttle() { return Math.max(this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0, this.pad?.buttons[7]?.value ?? 0); }
  get brake() { return Math.max(this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0, this.pad?.buttons[6]?.value ?? 0); }
  get steer() { return clamp(this.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) + (this.pad ? dz(this.pad.axes[0]) : 0)); }
  get sprint() { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || !!this.pad?.buttons[10]?.pressed || !!this.pad?.buttons[1]?.pressed; }
  /** aim: right mouse, Ctrl, or left trigger on a pad when on foot */
  get aim() { return this.aimDown || this.keys.has('ControlLeft') || (this.pad?.buttons[6]?.value ?? 0) > 0.5; }
  get fire() { return this.mouseDown || (this.pad?.buttons[7]?.value ?? 0) > 0.5; }
  get handbrake() { return this.keys.has('Space') || !!this.pad?.buttons[2]?.pressed; }
  was(...codes: string[]) { return codes.some(c => this.pressed.has(c)); }
  endFrame() { this.pressed.clear(); this.mouseDX = 0; this.mouseDY = 0; this.wheel = 0; this.mouseClicked = false; }
}
const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);
const clamp = (v: number) => Math.max(-1, Math.min(1, v));
