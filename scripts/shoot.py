#!/usr/bin/env python3
"""Open the built game in headless Chrome, capture 5 fixed eye-level cameras by day and night,
log console errors and renderer stats. Usage: python3 scripts/shoot.py [outdir] [quality]"""
import asyncio, json, os, sys, subprocess, time, functools, http.server, threading
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots'
Q = sys.argv[2] if len(sys.argv) > 2 else 'medium'
os.makedirs(OUT, exist_ok=True)
CAMS = {
  'nathan_north':   ([17, 1.7, 60], [-6, 6, -80]),
  'argyle_west':    ([-30, 1.7, 7], [-150, 6, 31]),
  'saiyeungchoi':   ([47, 1.7, -60], [36, 6, -160]),
  'shanghai_st':    ([-146, 1.7, -80], [-128, 6, 20]),
  'nathan_aerial':  ([60, 40, 120], [0, 0, 0]),
}
# optional override for ad-hoc checks: CAMS='{"name": [[x,y,z],[lx,ly,lz]]}'  TODS='night'
if os.environ.get('CAMS'): CAMS = json.loads(os.environ['CAMS'])
class Q_(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def serve():
    h = functools.partial(Q_, directory=ROOT)
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s
async def main():
    srv = serve()
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width': 1280, 'height': 720})
        errs = []
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.on('console', lambda m: (errs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None, print(m.text[:120], flush=True) if '[load]' in m.text else None))
        t0 = time.time()
        await pg.goto(f'http://127.0.0.1:8765/play/?noloop&q={Q}&perf')
        for _ in range(200):
            await pg.wait_for_timeout(2000)
            if await pg.evaluate('typeof window.__step') == 'function': break
        load = time.time() - t0
        await pg.evaluate("document.getElementById('menu').classList.add('hidden'); document.getElementById('hud').classList.remove('hidden'); __nh.paused=false;")
        stats = {}
        for tod, label in [t for t in ((22.5, 'night'), (13.0, 'day')) if t[1] in os.environ.get('TODS', 'night,day')]:
            for name, (pos, look) in CAMS.items():
                await pg.evaluate(f"""(()=>{{const g=__nh; g.c.sky.tod={tod}; g.c.sky.timeScale=0;
                  g.fixedCam={{pos:new g.THREE.Vector3({pos[0]},{pos[1]},{pos[2]}), look:new g.THREE.Vector3({look[0]},{look[1]},{look[2]})}};
                  g.c.player.teleport(new g.THREE.Vector3({pos[0]}+(({pos[0]})-({look[0]}))*0.3,0.3,{pos[2]}+(({pos[2]})-({look[2]}))*0.3));}})()""")
                await pg.evaluate('__step(6)')
                await pg.wait_for_timeout(300)
                await pg.evaluate('__step(2)')
                s = await pg.evaluate("(()=>{const i=__nh.c.R.renderer.info; return {calls:i.render.calls, tris:i.render.triangles, geos:i.memory.geometries, tex:i.memory.textures}})()")
                stats[f'{label}_{name}'] = s
                await pg.screenshot(path=f'{OUT}/{label}_{name}.jpg', type='jpeg', quality=82)
        mem = await pg.evaluate("performance.memory ? Math.round(performance.memory.usedJSHeapSize/1048576) : null")
        print(json.dumps({'load_s': round(load, 1), 'js_heap_mb': mem, 'stats': stats, 'errors': errs[:20]}, indent=1))
        await b.close()
    srv.shutdown()
asyncio.run(main())
