import * as THREE from 'three';
import type { Input } from '../core/input';

// Bottom-of-screen conversation / shop panel. Number keys (or clicks) pick an option.
export interface DialogOpt { label: string; act: () => void; disabled?: boolean }

const $ = (id: string) => document.getElementById(id)!;

export class Dialog {
  open = false;
  private opts: DialogOpt[] = [];
  private anchor: THREE.Vector3 | null = null;
  private openedT = 0;
  constructor() {
    $('dialog').addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest('li[data-i]') as HTMLElement | null;
      if (li) this.pick(+li.dataset.i!);
    });
  }
  show(who: string, text: string, opts: DialogOpt[], anchor?: THREE.Vector3) {
    this.open = true; this.opts = opts; this.anchor = anchor?.clone() ?? null; this.openedT = performance.now();
    $('dialog').classList.remove('hidden');
    $('dlgWho').innerHTML = who;
    $('dlgText').innerHTML = text;
    $('dlgOpts').innerHTML = opts.map((o, i) => `<li data-i="${i}" class="${o.disabled ? 'off' : ''}"><kbd>${i + 1}</kbd> ${o.label}</li>`).join('');
  }
  /** one line, no choices; closes on its own */
  say(who: string, text: string, anchor?: THREE.Vector3) { this.show(who, text, [{ label: 'OK', act: () => {} }], anchor); }
  close() { this.open = false; $('dialog').classList.add('hidden'); this.opts = []; }
  private pick(i: number) {
    const o = this.opts[i]; if (!o || o.disabled) return;
    this.close();
    o.act();
  }
  update(input: Input, player: THREE.Vector3) {
    if (!this.open) return;
    for (let i = 0; i < Math.min(9, this.opts.length); i++) {
      const k = 'Digit' + (i + 1);
      if (input.pressed.has(k)) { input.pressed.delete(k); this.pick(i); return; }
    }
    if (input.was('Escape', 'PadB')) { input.pressed.delete('Escape'); this.close(); return; }
    if (this.anchor && player.distanceTo(this.anchor) > 5) this.close();
    if (performance.now() - this.openedT > 400 && input.was('KeyE') && this.opts.length === 1) { input.pressed.delete('KeyE'); this.pick(0); }
  }
}
