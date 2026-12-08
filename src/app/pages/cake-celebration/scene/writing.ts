import { CanvasTexture, CircleGeometry, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { CAKE } from './textures';
import { SLICE_ANGLE } from './cake-model';

/** The site's handwriting font, so the piping looks written by hand. */
const FONT_FAMILY = '"Edu NSW ACT Cursive", cursive';
/** Height of the ganache top above the bottom of the cake, plus a hair so it never flickers into it. */
const TOP = CAKE.height + 0.019;
/** The disc the writing is drawn on: inside the ring of gold pearls. */
const DISC = 0.56;
/** Where the letters stand: a smile-shaped arc in front of the candles. */
const ARC_RADIUS = 0.47;
/** Letters at most this tall, and the arc at most this wide (radians). */
const MAX_LETTER = 0.12;
const MAX_SPAN = 2.5;
const PIXELS = 1024;

/**
 * Words piped onto the top of the cake in cream, curving round the front of the candles. Drawn on
 * one disc so the script stays joined, then split along the knife's cut lines into the slice's
 * part and the rest's, so the writing comes apart with the cake when it's cut.
 */
export class TopWriting {
  private readonly canvas = document.createElement('canvas');
  private readonly texture = new CanvasTexture(this.canvas);
  private readonly material: MeshStandardMaterial;
  private readonly meshes: Mesh[] = [];
  private text = '';

  constructor(slice: Group, rest: Group) {
    this.canvas.width = this.canvas.height = PIXELS;
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.material = new MeshStandardMaterial({
      map: this.texture,
      transparent: true,
      alphaTest: 0.3,
      roughness: 0.45,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    // The cake measures angles from the front (+z) toward +x; a lying disc's theta starts at +x
    // and turns toward -z, so cake angle a is theta a - 90°.
    const parts: [Group, number, number][] = [
      [slice, 0, SLICE_ANGLE],
      [rest, SLICE_ANGLE, Math.PI * 2 - SLICE_ANGLE],
    ];
    for (const [part, from, length] of parts) {
      const mesh = new Mesh(new CircleGeometry(DISC, Math.max(8, Math.round(length * 20)), from - Math.PI / 2, length), this.material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = TOP;
      mesh.receiveShadow = true;
      mesh.visible = false;
      part.add(mesh);
      this.meshes.push(mesh);
    }
  }

  /** Pipes these words (or wipes the top clean for an empty string). */
  write(text: string): void {
    this.text = text.trim();
    this.draw();
    // The handwriting font may still be on its way: draw again once it's here.
    if (this.text && document.fonts) {
      void document.fonts.load(`700 100px ${FONT_FAMILY}`, this.text).then(() => this.draw(), () => undefined);
    }
  }

  private draw(): void {
    const context = this.canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, PIXELS, PIXELS);
    for (const mesh of this.meshes) mesh.visible = this.text.length > 0;
    if (!this.text) return;

    const perUnit = PIXELS / (2 * DISC);
    const radius = ARC_RADIUS * perUnit;
    // As big as fits: no taller than MAX_LETTER, no wider than MAX_SPAN around the arc.
    let size = MAX_LETTER * perUnit * 1.25;
    context.font = `700 ${size}px ${FONT_FAMILY}`;
    const natural = context.measureText(this.text).width;
    if (natural / radius > MAX_SPAN) {
      size *= (MAX_SPAN * radius) / natural;
      context.font = `700 ${size}px ${FONT_FAMILY}`;
    }
    const letters = [...this.text];
    const widths = letters.map((letter) => context.measureText(letter).width);
    const span = widths.reduce((sum, width) => sum + width, 0) / radius;

    // The bottom of the canvas is the front of the cake. Walk the arc left to right along the
    // bottom, each letter standing up toward the middle of the cake.
    const centre = PIXELS / 2;
    let angle = Math.PI / 2 + span / 2;
    const passes: [string, number, number, number][] = [
      // A soft dark edge underneath, the piped cream, then a light catch on top: raised icing.
      ['rgba(40, 18, 10, 0.55)', 0, size * 0.035, size * 0.06],
      ['#f6ead6', 0, 0, 0],
      ['rgba(255, 255, 255, 0.55)', 0, -size * 0.018, 0],
    ];
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    letters.forEach((letter, index) => {
      const middle = angle - widths[index] / radius / 2;
      angle -= widths[index] / radius;
      context.save();
      context.translate(centre + Math.cos(middle) * radius, centre + Math.sin(middle) * radius);
      context.rotate(middle - Math.PI / 2);
      for (const [color, dx, dy, blur] of passes) {
        context.fillStyle = color;
        context.filter = blur ? `blur(${blur}px)` : 'none';
        context.globalAlpha = color.startsWith('rgba(255') ? 0.8 : 1;
        if (color.startsWith('rgba(255')) {
          // The highlight only on the upper edge of each stroke.
          context.globalCompositeOperation = 'source-atop';
        }
        context.fillText(letter, dx, dy);
        context.globalCompositeOperation = 'source-over';
      }
      context.restore();
    });
    context.filter = 'none';
    context.globalAlpha = 1;
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
    this.material.dispose();
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      mesh.removeFromParent();
    }
  }
}
