import * as THREE from 'three';
import { shared } from '../render/shared';

// Day/night cycle, humid night default: orange light-polluted sky, haze, rain, wet streets.
export class Sky {
  /** player is inside a shop */
  indoor = false;
  dome: THREE.Mesh;
  sun = new THREE.DirectionalLight(0xffffff, 2.5);
  hemi = new THREE.HemisphereLight(0x9fb5d0, 0x3a3530, 0.6);
  fog: THREE.FogExp2;
  rain: THREE.LineSegments;
  envDay!: THREE.Texture; envNight!: THREE.Texture;
  tod = 22.5; // hours, default late evening
  timeScale = 0; // 0 = frozen; settings can turn the cycle on
  raining = true;
  private uniforms = { uNight: shared.uNight, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uTime: shared.uTime };
  constructor(public scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: this.uniforms,
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position.z = gl_Position.w; }`,
      fragmentShader: `uniform float uNight; uniform vec3 uSunDir; uniform float uTime; varying vec3 vD;
        float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){
          float y = max(vD.y, -0.1);
          vec3 day = mix(vec3(0.78,0.82,0.86), vec3(0.32,0.52,0.82), pow(max(y,0.0),0.5));
          float sd = max(dot(normalize(vD), normalize(uSunDir)), 0.0);
          day += vec3(1.0,0.85,0.6)*pow(sd, 600.0)*20.0 + vec3(1.0,0.8,0.6)*pow(sd,8.0)*0.25;
          // humid HK night: sodium/LED glow reflected by low cloud
          vec3 night = mix(vec3(0.20,0.11,0.08), vec3(0.03,0.035,0.06), pow(max(y,0.0),0.45));
          vec2 cp = vD.xz/(max(vD.y,0.05)) * 0.6 + vec2(uTime*0.004, uTime*0.002);
          float cl = n2(cp*2.0)*0.6 + n2(cp*5.0)*0.4;
          night += vec3(0.16,0.08,0.05)*smoothstep(0.35,0.85,cl)*smoothstep(0.0,0.3,y);
          day = mix(day, vec3(0.82), smoothstep(0.45,0.9,cl)*0.5*smoothstep(0.0,0.2,y));
          vec3 c = mix(day, night, uNight);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    scene.add(this.dome);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera;
    c.left = -90; c.right = 90; c.top = 90; c.bottom = -90; c.near = 1; c.far = 600;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target, this.hemi);
    this.fog = new THREE.FogExp2(0x2a1f1c, 0.0035);
    scene.fog = this.fog;
    this.rain = this.makeRain();
    scene.add(this.rain);
    this.makeEnvMaps(renderer);
  }
  private makeEnvMaps(renderer: THREE.WebGLRenderer) {
    const pm = new THREE.PMREMGenerator(renderer);
    const build = (night: boolean) => {
      const s = new THREE.Scene();
      const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 16, 8), new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: night ? 0x1a1210 : 0xb8c8dc }));
      s.add(sky);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: night ? 0x050505 : 0x404040 }));
      ground.rotation.x = -Math.PI / 2; ground.position.y = -2; s.add(ground);
      // city walls around the horizon: neon at night, pale concrete by day
      const cols = [0xff2a6d, 0x05d9e8, 0xffd319, 0xff7b00, 0x39ff14, 0xffffff, 0xff3b3b];
      for (let i = 0; i < 90; i++) {
        const a = (i / 90) * Math.PI * 2 + Math.random() * 0.05;
        const w = 1 + Math.random() * 3, hgt = 1 + Math.random() * (night ? 3 : 14);
        const col = night ? new THREE.Color(cols[i % cols.length]).multiplyScalar(2 + Math.random() * 4) : new THREE.Color(0.6 + Math.random() * 0.2, 0.6, 0.58);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, hgt), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
        m.position.set(Math.cos(a) * 30, (night ? 1 + Math.random() * 10 : hgt / 2 - 2), Math.sin(a) * 30);
        m.lookAt(0, m.position.y, 0);
        s.add(m);
      }
      if (!night) { const sunm = new THREE.Mesh(new THREE.SphereGeometry(3, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(30, 28, 24) })); sunm.position.set(20, 35, 10); s.add(sunm); }
      const t = pm.fromScene(s, 0.02).texture;
      return t;
    };
    this.envNight = build(true);
    this.envDay = build(false);
    pm.dispose();
  }
  private makeRain() {
    const N = 6000;
    const pos = new Float32Array(N * 6);
    const off = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const x = (Math.random() - 0.5) * 60, y = Math.random() * 30, z = (Math.random() - 0.5) * 60;
      // both ends share the same base point so the wrap never splits a streak
      pos.set([x, y, z, x, y, z], i * 6);
      off.set([0, 1], i * 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(off, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTime: shared.uTime, uCam: { value: new THREE.Vector3() }, uRain: shared.uRain, uNight: shared.uNight },
      vertexShader: `uniform float uTime; uniform vec3 uCam; attribute float aEnd; varying float vA;
        void main(){ vec3 p = position; float sp = 22.0;
          p.y = mod(p.y - uTime*sp, 30.0);
          p.x = mod(p.x - uCam.x + 30.0, 60.0) - 30.0 + uCam.x;
          p.z = mod(p.z - uCam.z + 30.0, 60.0) - 30.0 + uCam.z;
          p.y += uCam.y - 8.0;
          p += vec3(0.02, -0.45, 0.015) * aEnd;
          float d = distance(p, uCam); vA = smoothstep(1.5, 5.0, d) * (1.0 - smoothstep(22.0, 30.0, d));
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.0); }`,
      fragmentShader: `uniform float uRain; uniform float uNight; varying float vA; void main(){ gl_FragColor = vec4(mix(vec3(0.75,0.8,0.9), vec3(0.9,0.75,0.65), uNight), 0.2*uRain*vA); }`,
    });
    const r = new THREE.LineSegments(g, m);
    r.frustumCulled = false;
    return r;
  }
  update(dt: number, focus: THREE.Vector3, camPos: THREE.Vector3) {
    this.tod = (this.tod + dt * this.timeScale / 60) % 24;
    const t = this.tod;
    // sun path: rises ~6:30, sets ~18:00 (Hong Kong winter)
    const ang = ((t - 6.4) / 11.6) * Math.PI;
    const sunDir = new THREE.Vector3(Math.cos(ang) * 0.85, Math.sin(ang), 0.35).normalize();
    const day = THREE.MathUtils.smoothstep(sunDir.y, -0.12, 0.18);
    shared.uNight.value = 1 - day;
    this.uniforms.uSunDir.value.copy(sunDir);
    this.sun.position.copy(focus).addScaledVector(sunDir, 300);
    this.sun.target.position.copy(focus);
    this.sun.intensity = 3.0 * day;
    this.sun.color.setHSL(0.09, 0.5, 0.55 + 0.4 * Math.min(1, sunDir.y * 2));
    this.sun.castShadow = day > 0.05;
    this.hemi.intensity = 0.25 + 0.65 * day;
    this.hemi.color.setRGB(0.55 + 0.1 * day, 0.6 + 0.12 * day, 0.75);
    this.hemi.groundColor.setRGB(0.25 - 0.05 * day, 0.18, 0.15);
    const nightFog = new THREE.Color(0x2b1d18), dayFog = new THREE.Color(0xb9c3cc);
    this.fog.color.copy(dayFog).lerp(nightFog, 1 - day);
    this.fog.density = this.raining ? 0.0042 : 0.0026;
    this.scene.environment = day > 0.5 ? this.envDay : this.envNight;
    this.scene.environmentIntensity = 0.35 + 0.65 * day;
    if (this.indoor) {
      // shops and restaurants get the same light at noon and midnight
      this.sun.intensity = 0; this.sun.castShadow = false;
      this.hemi.intensity = 0.3; this.hemi.color.setRGB(0.6, 0.6, 0.62); this.hemi.groundColor.setRGB(0.2, 0.18, 0.16);
      this.scene.environment = this.envNight; this.scene.environmentIntensity = 0.35;
      this.fog.color.set(0x2b1d18);
    }
    shared.uRain.value = this.raining ? 0.8 : 0;
    shared.uWet.value = THREE.MathUtils.clamp(shared.uWet.value + (this.raining ? dt * 0.05 : -dt * 0.01), 0.15, 1);
    this.rain.visible = this.raining;
    (this.rain.material as THREE.ShaderMaterial).uniforms.uCam.value.copy(camPos);
    this.dome.position.copy(camPos);
  }
}
