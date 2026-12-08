import {
  AdditiveBlending,
  Camera,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Texture,
  Vector3,
} from 'three';
import { clamp, damp } from './math';
import { smokeTexture, softSpotTexture } from './textures';

const FLAME_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** A candle flame: blue base, white-hot core, orange body, flickering and leaning in the wind. */
const FLAME_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uLean;
  uniform float uAlive;
  uniform float uSeed;
  varying vec2 vUv;

  float wave(float x) {
    return sin(x) * 0.5 + sin(x * 2.31 + 1.7) * 0.3 + sin(x * 5.13 + 0.3) * 0.2;
  }

  void main() {
    float t = uTime + uSeed * 17.0;
    float stretch = 1.0 + 0.06 * wave(t * 9.0) + abs(uLean) * 0.25;
    float y = vUv.y * stretch;
    float sway = (0.035 * wave(t * 6.5) * (1.0 + abs(uLean) * 3.0) + uLean * 0.32) * y * y;
    float x = vUv.x - 0.5 - sway;

    float width = 0.2 * pow(clamp(y / 0.24, 0.0, 1.0), 0.5) * (1.0 - 0.94 * smoothstep(0.24, 0.96, y));
    float d = abs(x) / max(width, 0.001);
    float body = (1.0 - smoothstep(0.55, 1.0, d)) * smoothstep(0.0, 0.05, y) * (1.0 - smoothstep(0.82, 0.97, y));

    float core = (1.0 - smoothstep(0.0, 0.62, d)) * smoothstep(0.07, 0.2, y) * (1.0 - smoothstep(0.3, 0.68, y));
    vec3 color = mix(vec3(1.0, 0.42, 0.1), vec3(1.0, 0.76, 0.36), 1.0 - smoothstep(0.15, 0.95, d));
    color = mix(color, vec3(1.0, 0.97, 0.88), core);
    float blue = (1.0 - smoothstep(0.02, 0.15, y)) * (1.0 - smoothstep(0.25, 1.0, d));
    color = mix(color, vec3(0.3, 0.45, 1.0), blue * 0.75);

    float alpha = body * uAlive;
    gl_FragColor = vec4(color * alpha * (1.25 + core * 0.6), alpha);
  }
`;

interface Puff {
  sprite: Sprite;
  velocity: Vector3;
  age: number;
  life: number;
  size: number;
  spin: number;
}

/** Flames, their glow and light, the glowing wick after they go out, and the smoke. */
export class Flames {
  readonly group = new Group();
  private readonly flames: { mesh: Mesh<PlaneGeometry, ShaderMaterial>; glow: Sprite; light: PointLight; tip: Vector3 }[] = [];
  private readonly smokeGroup = new Group();
  private readonly puffs: Puff[] = [];
  private readonly smokeMap: Texture;
  private readonly glowMap: Texture;
  private alive = 0;
  private aliveTarget = 0;
  private lean = 0;
  private ember = 0;
  private smokeFor = 0;
  private readonly worldTip = new Vector3();
  private readonly cameraLocal = new Vector3();

  /**
   * @param parent the object the wicks belong to (the cake), so flames follow it when it spins
   * @param scene where smoke goes, so it rises straight up even while the cake turns
   */
  constructor(private readonly parent: Object3D, scene: Object3D, tips: Vector3[], private readonly wickMaterial: MeshStandardMaterial) {
    this.glowMap = softSpotTexture('rgba(255, 170, 90, 0.85)', 'rgba(255, 120, 40, 0)');
    this.smokeMap = smokeTexture();
    tips.forEach((tip, index) => {
      const geometry = new PlaneGeometry(0.2, 0.36);
      geometry.translate(0, 0.155, 0);
      const material = new ShaderMaterial({
        vertexShader: FLAME_VERTEX,
        fragmentShader: FLAME_FRAGMENT,
        uniforms: { uTime: { value: 0 }, uLean: { value: 0 }, uAlive: { value: 0 }, uSeed: { value: index * 0.37 } },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      });
      const mesh = new Mesh(geometry, material);
      mesh.position.copy(tip).y -= 0.012;
      mesh.renderOrder = 10;
      const glow = new Sprite(new SpriteMaterial({ map: this.glowMap, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      glow.position.copy(tip).y += 0.11;
      glow.scale.setScalar(0.9);
      const light = new PointLight('#ff9a48', 0, 4, 2);
      light.position.copy(tip).y += 0.1;
      this.group.add(mesh, glow, light);
      this.flames.push({ mesh, glow, light, tip: tip.clone() });
    });
    parent.add(this.group);
    scene.add(this.smokeGroup);
  }

  get lit(): boolean {
    return this.aliveTarget > 0;
  }

  ignite(): void {
    this.aliveTarget = 1;
  }

  /** 0..1 from the microphone: the flames bend and shiver before they go out. */
  setWind(level: number): void {
    this.lean = clamp(level, 0, 1);
  }

  blowOut(): void {
    if (!this.aliveTarget) return;
    this.aliveTarget = 0;
    this.lean = 1;
    this.ember = 1;
    this.smokeFor = 2.4;
  }

  hide(): void {
    this.group.visible = false;
  }

  update(time: number, dt: number, camera: Camera): void {
    this.alive = this.aliveTarget > this.alive ? damp(this.alive, 1, 2.5, dt) : damp(this.alive, 0, 14, dt);
    if (!this.aliveTarget) this.lean = damp(this.lean, 0, 3, dt);
    this.ember = damp(this.ember, 0, 1.1, dt);
    this.wickMaterial.emissiveIntensity = this.ember * 2.5;

    // Face the camera around the vertical axis only, so flames stay upright.
    this.cameraLocal.copy(camera.position);
    this.parent.worldToLocal(this.cameraLocal);
    for (const flame of this.flames) {
      const facing = Math.atan2(this.cameraLocal.x - flame.tip.x, this.cameraLocal.z - flame.tip.z);
      flame.mesh.rotation.y = facing;
      const uniforms = flame.mesh.material.uniforms;
      uniforms['uTime'].value = time;
      uniforms['uAlive'].value = this.alive;
      uniforms['uLean'].value = this.lean * (0.6 + 0.4 * Math.sin(time * 23 + flame.tip.x * 40));
      const flicker = 0.85 + 0.1 * Math.sin(time * 13.7 + flame.tip.x * 9) + 0.05 * Math.sin(time * 31.3);
      flame.light.intensity = this.alive * 1.6 * flicker * (1 - this.lean * 0.4);
      flame.glow.material.opacity = this.alive * 0.55 * flicker;
      flame.glow.scale.setScalar(0.85 + 0.1 * flicker);
    }

    this.updateSmoke(dt);
  }

  private updateSmoke(dt: number): void {
    if (this.smokeFor > 0) {
      this.smokeFor -= dt;
      const rate = 18 * clamp(this.smokeFor / 2.4, 0.15, 1);
      for (const flame of this.flames) {
        if (Math.random() < rate * dt) {
          this.parent.localToWorld(this.worldTip.copy(flame.tip));
          this.spawnPuff(this.worldTip);
        }
      }
    }
    for (const puff of this.puffs) {
      if (!puff.sprite.visible) continue;
      puff.age += dt;
      const t = puff.age / puff.life;
      if (t >= 1) {
        puff.sprite.visible = false;
        continue;
      }
      puff.velocity.x += Math.sin(puff.age * 3 + puff.spin * 10) * 0.12 * dt;
      puff.sprite.position.addScaledVector(puff.velocity, dt);
      puff.sprite.scale.setScalar(puff.size * (0.25 + t * 1.6));
      puff.sprite.material.rotation += puff.spin * dt;
      puff.sprite.material.opacity = Math.sin(Math.min(1, t * 3) * Math.PI * 0.5) * (1 - t) * 0.75;
    }
  }

  private spawnPuff(at: Vector3): void {
    let puff = this.puffs.find((p) => !p.sprite.visible);
    if (!puff) {
      if (this.puffs.length >= 70) return;
      const sprite = new Sprite(new SpriteMaterial({ map: this.smokeMap, transparent: true, depthWrite: false, opacity: 0 }));
      this.smokeGroup.add(sprite);
      puff = { sprite, velocity: new Vector3(), age: 0, life: 1, size: 1, spin: 0 };
      this.puffs.push(puff);
    }
    puff.sprite.visible = true;
    puff.sprite.position.copy(at);
    puff.velocity.set((Math.random() - 0.5) * 0.05, 0.32 + Math.random() * 0.18, (Math.random() - 0.5) * 0.05);
    puff.age = 0;
    puff.life = 2.2 + Math.random() * 1.2;
    puff.size = 0.22 + Math.random() * 0.14;
    puff.spin = (Math.random() - 0.5) * 1.2;
    puff.sprite.material.rotation = Math.random() * Math.PI * 2;
  }
}
