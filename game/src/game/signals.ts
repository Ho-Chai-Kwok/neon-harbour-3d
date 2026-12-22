import type { Crossing, V2 } from '../core/data';

// Traffic signal controller built from the LandsD signalised crossings.
// Crossings within 35 m form a junction; each junction alternates two phases.
export interface SigCrossing {
  a: V2; b: V2; mid: V2; dir: V2; len: number; cls: 0 | 1; junction: Junction; kind: Crossing['k'];
}
export interface Junction { id: number; center: V2; axis: number; phase: number; t: number; offset: number; crossings: SigCrossing[]; single: boolean }

const GREEN = 22, AMBER = 3, ALLRED = 2;
export const CYCLE = 2 * (GREEN + AMBER + ALLRED);

export class Signals {
  junctions: Junction[] = [];
  crossings: SigCrossing[] = [];
  constructor(list: Crossing[]) {
    const sig = list.filter(c => c.k === 'signal');
    const used = new Set<number>();
    sig.forEach((c, i) => {
      if (used.has(i)) return;
      const mid: V2 = [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2];
      const group = [i];
      used.add(i);
      sig.forEach((d, k) => {
        if (used.has(k)) return;
        const m2: V2 = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
        if (Math.hypot(m2[0] - mid[0], m2[1] - mid[1]) < 35) { group.push(k); used.add(k); }
      });
      const axis = Math.atan2(c.b[1] - c.a[1], c.b[0] - c.a[0]);
      const J: Junction = { id: this.junctions.length, center: mid, axis, phase: 0, t: 0, offset: (this.junctions.length * 17) % CYCLE, crossings: [], single: group.length === 1 };
      let cx = 0, cz = 0;
      for (const k of group) {
        const d = sig[k];
        const dx = d.b[0] - d.a[0], dz = d.b[1] - d.a[1], L = Math.hypot(dx, dz) || 1;
        let ang = Math.atan2(dz, dx) - axis;
        ang = Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang)));
        const cls: 0 | 1 = ang < Math.PI / 4 || ang > (3 * Math.PI) / 4 ? 0 : 1;
        const sc: SigCrossing = { a: d.a, b: d.b, mid: [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2], dir: [dx / L, dz / L], len: L, cls, junction: J, kind: d.k };
        J.crossings.push(sc); this.crossings.push(sc);
        cx += sc.mid[0]; cz += sc.mid[1];
      }
      J.center = [cx / group.length, cz / group.length];
      this.junctions.push(J);
    });
  }
  update(time: number) {
    for (const J of this.junctions) J.t = (time + J.offset) % CYCLE;
  }
  private state(c: SigCrossing) {
    const J = c.junction, half = GREEN + AMBER + ALLRED, first = J.t < half, tt = J.t % half;
    const pedActive = J.single ? !first : (first ? 0 : 1) === c.cls;
    return { pedActive, tt };
  }
  // pedestrian state for a crossing: 'go' | 'flash' | 'stop'
  ped(c: SigCrossing): 'go' | 'flash' | 'stop' {
    const { pedActive, tt } = this.state(c);
    if (!pedActive) return 'stop';
    if (tt < GREEN - 6) return 'go';
    if (tt < GREEN) return 'flash';
    return 'stop';
  }
  // state for traffic driving across this crossing
  vehicle(c: SigCrossing): 'green' | 'amber' | 'red' {
    const { pedActive, tt } = this.state(c);
    if (pedActive) return 'red';
    if (tt < GREEN) return 'green';
    if (tt < GREEN + AMBER) return 'amber';
    return 'red';
  }
}
