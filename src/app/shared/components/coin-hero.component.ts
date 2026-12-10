import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, input, viewChild } from '@angular/core';

interface Dot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  a: number;
  life: number;
  burst: boolean;
}

/**
 * Moeda do Gastei: entra girando, flutua com brilho verde e partículas;
 * em `state = 'win'` dá um giro rápido e solta uma explosão de partículas.
 */
@Component({
  selector: 'mf-coin-hero',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #cv aria-hidden="true"></canvas>
    <div class="glow" aria-hidden="true"></div>
    <div class="float">
      <div class="coin" [class.win]="state() === 'win'" [style.--size.px]="size()">
        <img src="coin.svg" alt="" draggable="false">
        <span class="shine" aria-hidden="true"></span>
      </div>
    </div>
  `,
  styles: `
    :host { position: relative; display: grid; place-items: center; height: var(--h, 190px); perspective: 700px; overflow: visible; }
    canvas { position: absolute; inset: -20px -18px; width: calc(100% + 36px); height: calc(100% + 40px); pointer-events: none; }
    .glow {
      position: absolute; width: 260px; height: 260px; border-radius: 50%; pointer-events: none;
      background: radial-gradient(circle, rgba(52, 211, 153, 0.42) 0%, rgba(52, 211, 153, 0.14) 38%, rgba(52, 211, 153, 0) 68%);
      animation: pulse 3.2s ease-in-out infinite;
    }
    .float { animation: float 3.4s ease-in-out 0.9s infinite; transform-style: preserve-3d; }
    .coin {
      --size: 150px; position: relative; width: var(--size); height: var(--size); border-radius: 50%;
      transform-style: preserve-3d; animation: coin-in 0.95s cubic-bezier(0.2, 0.8, 0.25, 1.05) both;
      filter: drop-shadow(0 14px 22px rgba(0, 0, 0, 0.55)) drop-shadow(0 0 18px rgba(52, 211, 153, 0.35));
    }
    .coin.win { animation: coin-win 0.9s cubic-bezier(0.2, 0.7, 0.2, 1) both; }
    img { width: 100%; height: 100%; display: block; user-select: none; -webkit-user-drag: none; }
    .shine {
      position: absolute; inset: 0; border-radius: 50%; overflow: hidden; pointer-events: none; mix-blend-mode: soft-light;
      background: linear-gradient(115deg, transparent 35%, rgba(255, 255, 255, 0.95) 48%, transparent 60%) no-repeat;
      background-size: 250% 100%; animation: shine 3.6s ease-in-out 1s infinite;
    }
    @keyframes coin-in {
      0% { transform: translateY(-70px) scale(0.35) rotateY(0deg); opacity: 0; }
      55% { opacity: 1; }
      75% { transform: translateY(8px) scale(1.06) rotateY(680deg); }
      100% { transform: translateY(0) scale(1) rotateY(720deg); opacity: 1; }
    }
    @keyframes coin-win {
      0% { transform: scale(1) rotateY(0deg); }
      40% { transform: scale(1.14) rotateY(540deg); }
      100% { transform: scale(1) rotateY(1080deg); }
    }
    @keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
    @keyframes pulse { 0%, 100% { opacity: 0.85; transform: scale(1); } 50% { opacity: 1; transform: scale(1.06); } }
    @keyframes shine { 0%, 55% { background-position: 130% 0; } 85%, 100% { background-position: -40% 0; } }
    @media (prefers-reduced-motion: reduce) {
      .coin, .coin.win, .float, .glow, .shine { animation: none; }
    }
  `,
})
export class CoinHeroComponent implements AfterViewInit, OnDestroy {
  readonly state = input<'idle' | 'win'>('idle');
  readonly size = input(150);
  private readonly cv = viewChild.required<ElementRef<HTMLCanvasElement>>('cv');
  private dots: Dot[] = [];
  private raf = 0;
  private ctx: CanvasRenderingContext2D | null = null;
  private w = 0;
  private h = 0;
  private readonly still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  private readonly ro = new ResizeObserver(() => this.resize());

  constructor() {
    effect(() => {
      if (this.state() === 'win') this.burst();
    });
  }

  ngAfterViewInit(): void {
    const c = this.cv().nativeElement;
    this.ctx = c.getContext('2d');
    this.ro.observe(c);
    this.resize();
    for (let i = 0; i < 34; i++) this.dots.push(this.ambient(true));
    if (this.still) this.draw();
    else this.loop();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
  }

  private resize(): void {
    const c = this.cv().nativeElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = c.clientWidth;
    this.h = c.clientHeight;
    c.width = Math.round(this.w * dpr);
    c.height = Math.round(this.h * dpr);
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** poeira que sobe devagar em volta da moeda */
  private ambient(anywhere = false): Dot {
    return {
      x: Math.random() * this.w,
      y: anywhere ? Math.random() * this.h : this.h + 6,
      vx: (Math.random() - 0.5) * 0.15,
      vy: -(0.12 + Math.random() * 0.3),
      r: 0.6 + Math.random() * 1.5,
      a: 0.25 + Math.random() * 0.55,
      life: Infinity,
      burst: false,
    };
  }

  private burst(): void {
    const cx = this.w / 2;
    const cy = this.h / 2;
    for (let i = 0; i < 46; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 1.6 + Math.random() * 3.4;
      this.dots.push({ x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 1, r: 1 + Math.random() * 2.2, a: 1, life: 60 + Math.random() * 40, burst: true });
    }
    if (this.still) this.draw();
  }

  private loop = (): void => {
    for (const d of this.dots) {
      d.x += d.vx;
      d.y += d.vy;
      if (d.burst) {
        d.vy += 0.05;
        d.vx *= 0.985;
        d.life--;
        d.a = Math.max(0, d.life / 80);
      }
    }
    this.dots = this.dots.filter((d) => (d.burst ? d.life > 0 : d.y > -6));
    while (this.dots.filter((d) => !d.burst).length < 34) this.dots.push(this.ambient());
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.w, this.h);
    const t = performance.now() / 700;
    for (const d of this.dots) {
      const tw = d.burst ? 1 : 0.65 + 0.35 * Math.sin(t + d.x);
      ctx.globalAlpha = d.a * tw;
      ctx.fillStyle = d.burst ? (d.r > 2 ? '#fde68a' : '#6ee7b7') : '#d1fae5';
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
