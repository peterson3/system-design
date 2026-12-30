// Gera um script Python (Manim Community) que recria e anima o diagrama.
import { COMP_DEFS } from '../components/index.js';
import { state } from '../state.js';
import { bounds, flatBox, shownEdges, visibleNodes } from '../ui/canvas.js';
import { $, compIcon, download, formatMs, formatNum } from '../ui/dom.js';

let lastManimCode = '';

export function manimGenerate() {
  const status = $('manim-status');
  const wrap   = $('manim-code-wrap');
  const pre    = $('manim-code-pre');

  if (state.components.length === 0) {
    status.textContent = '✗ Adicione componentes ao canvas primeiro!';
    status.className = 'export-status err';
    return;
  }

  const quality    = $('manim-quality').value;
  const theme      = $('manim-theme').value;
  const inclReqs   = $('manim-requests').value === 'yes';
  const inclBurst  = $('manim-burst').value === 'yes';
  const inclMetrics = $('manim-metrics').value === 'yes';

  const dark = theme === 'dark';
  const bg   = dark ? '#0a0c10' : '#f8fafc';
  const fg   = dark ? '#e2e8f0' : '#1e293b';
  const dim  = dark ? '#64748b' : '#94a3b8';
  const grid = dark ? '#1e2330' : '#e2e8f0';
  const accent  = '#00d4ff';
  const accent3 = '#10b981';
  const warn    = '#f59e0b';
  const danger  = '#ef4444';

  // Posições normalizadas para o Manim: origem no centro, eixo Y para cima
  const area = bounds(10, flatBox);
  const scaleF = Math.min(13 / area.w, 5.2 / area.h);
  const toMX = px => ((px - area.x - area.w / 2) * scaleF).toFixed(2);
  const toMY = py => (-(py - area.y - area.h / 2) * scaleF - 0.3).toFixed(2);
  const py = JSON.stringify; // string JSON é um literal Python válido

  const sorted = [...visibleNodes()].sort((p, q) => p.x - q.x);
  const compData = sorted.map((c, i) => {
    const r = flatBox(c), def = COMP_DEFS[c.type];
    return {
      id: c.id, varName: `comp_${i}`, name: c.name, icon: compIcon(c),
      mx: toMX(r.x + r.w / 2), my: toMY(r.y + r.h / 2),
      w: (r.w * scaleF).toFixed(2), h: (r.h * scaleF).toFixed(2),
      color: def.border, bg: def.color,
      sub: state.running ? `${formatNum(c.metrics.rps)} rps · ${formatMs(c.metrics.latency)}` : c.el.querySelector('.pc-sub').textContent,
      load: state.running ? c.metrics.load : 0,
    };
  });
  const entry = flatBox(state.entry), entryCX = entry.x + entry.w / 2, entryCY = entry.y + entry.h / 2;
  const varOf = id => (id === 0 ? 'entry' : compData.find(c => c.id === id).varName);
  const links = shownEdges().map(e => [varOf(e.from), varOf(e.to)]);

  const qualityFlag = {l:'-ql', m:'-qm', h:'-qh', k:'-qk'}[quality] || '-qm';

  // Build the Python code
  let code = `"""\nSysDesign Simulator — Manim Export\nGerado automaticamente em ${new Date().toLocaleString('pt-BR')}\n\nPré-requisitos:\n  pip install manim\n\nRodar:\n  manim ${qualityFlag} sysdesign_scene.py SysDesignScene\n"""\nfrom manim import *\nimport numpy as np\n\n\n`;

  // Color constants
  code += `# ── Cores ──\n`;
  code += `BG       = "${bg}"\n`;
  code += `FG       = "${fg}"\n`;
  code += `DIM      = "${dim}"\n`;
  code += `GRID_C   = "${grid}"\n`;
  code += `ACCENT   = "${accent}"\n`;
  code += `GREEN    = "${accent3}"\n`;
  code += `WARN     = "${warn}"\n`;
  code += `DANGER   = "${danger}"\n`;
  code += `PURPLE   = "#7c3aed"\n\n`;

  // Helper function for component cards
  code += `def make_card(label, sublabel, width, height, border_color, bg_color, icon_text=None):\n`;
  code += `    """Cria um card de componente com visual similar ao simulador."""\n`;
  code += `    card = RoundedRectangle(\n`;
  code += `        corner_radius=0.15, width=width, height=height,\n`;
  code += `        fill_color=bg_color, fill_opacity=0.95,\n`;
  code += `        stroke_color=border_color, stroke_width=2,\n`;
  code += `    )\n`;
  code += `    title = Text(label, font_size=16, color=FG, font="Monospace")\n`;
  code += `    if title.width > width * 0.62:\n        title.scale_to_fit_width(width * 0.62)\n`;
  code += `    title.move_to(card.get_center() + UP * 0.12)\n`;
  code += `    sub = Text(sublabel, font_size=10, color=DIM, font="Monospace")\n`;
  code += `    if sub.width > width * 0.62:\n        sub.scale_to_fit_width(width * 0.62)\n`;
  code += `    sub.next_to(title, DOWN, buff=0.08)\n`;
  code += `    group = VGroup(card, title, sub)\n`;
  code += `    if icon_text:\n`;
  code += `        icon = Text(icon_text, font_size=20)\n`;
  code += `        icon.move_to(card.get_left() + RIGHT * 0.35 + UP * 0.05)\n`;
  code += `        title.shift(RIGHT * 0.25)\n`;
  code += `        sub.shift(RIGHT * 0.25)\n`;
  code += `        group.add(icon)\n`;
  code += `    return group\n\n\n`;

  // Helper for load bar
  code += `def make_load_bar(width, load_pct, parent):\n`;
  code += `    """Cria barra de carga na parte inferior do card."""\n`;
  code += `    bar_bg = RoundedRectangle(\n`;
  code += `        corner_radius=0.02, width=width * 0.85, height=0.04,\n`;
  code += `        fill_color="#1e2330", fill_opacity=1, stroke_width=0,\n`;
  code += `    )\n`;
  code += `    bar_bg.move_to(parent.get_bottom() + UP * 0.12)\n`;
  code += `    fill_w = max(0.01, width * 0.85 * min(load_pct / 100, 1))\n`;
  code += `    fill_c = GREEN if load_pct < 60 else (WARN if load_pct < 85 else DANGER)\n`;
  code += `    bar_fill = RoundedRectangle(\n`;
  code += `        corner_radius=0.02, width=fill_w, height=0.04,\n`;
  code += `        fill_color=fill_c, fill_opacity=1, stroke_width=0,\n`;
  code += `    )\n`;
  code += `    bar_fill.align_to(bar_bg, LEFT)\n`;
  code += `    return VGroup(bar_bg, bar_fill)\n\n\n`;

  // Scene class
  code += `class SysDesignScene(Scene):\n`;
  code += `    def construct(self):\n`;
  code += `        self.camera.background_color = BG\n\n`;

  // ── Title animation
  code += `        # ── Título ──\n`;
  code += `        title = Text("SysDesign.sim", font_size=36, color=ACCENT, font="Monospace", weight=BOLD)\n`;
  code += `        dot = Dot(radius=0.08, color=ACCENT).next_to(title, LEFT, buff=0.15)\n`;
  code += `        dot.add_updater(lambda m, dt: m.set_opacity(0.5 + 0.5 * np.sin(self.time * 3)))\n`;
  code += `        header = VGroup(dot, title).to_edge(UP, buff=0.4)\n`;
  code += `        self.play(FadeIn(header, shift=DOWN * 0.3), run_time=0.8)\n`;
  code += `        self.wait(0.3)\n\n`;

  // ── Config subtitle
  code += `        config_txt = Text(\n`;
  code += `            "${state.load.rps} rps · ${state.load.users.toLocaleString()} users · burst ${state.load.burst}×",\n`;
  code += `            font_size=14, color=DIM, font="Monospace",\n`;
  code += `        ).next_to(header, DOWN, buff=0.15)\n`;
  code += `        self.play(FadeIn(config_txt), run_time=0.4)\n`;
  code += `        self.wait(0.3)\n\n`;

  // ── Entry point
  code += `        # ── Entry Point ──\n`;
  code += `        entry = make_card("Internet", "${state.load.rps} rps", ${(entry.w * scaleF).toFixed(2)}, ${(entry.h * scaleF).toFixed(2)}, "#1e3a5f", "#0a1020", "🌍")\n`;
  code += `        entry.move_to(np.array([${toMX(entryCX)}, ${toMY(entryCY)}, 0]))\n`;
  code += `        self.play(FadeIn(entry, scale=0.7), run_time=0.5)\n\n`;

  // ── Components
  code += `        # ── Componentes ──\n`;
  compData.forEach((c, i) => {
    code += `        ${c.varName} = make_card(${py(c.name)}, ${py(c.sub)}, ${c.w}, ${c.h}, "${c.color}", "${c.bg}", ${py(c.icon)})\n`;
    code += `        ${c.varName}.move_to(np.array([${c.mx}, ${c.my}, 0]))\n`;
  });

  // Animate components appearing
  if (compData.length <= 4) {
    compData.forEach((c) => {
      code += `        self.play(FadeIn(${c.varName}, scale=0.7), run_time=0.4)\n`;
    });
  } else {
    const names = compData.map(c => c.varName).join(', ');
    code += `        self.play(*[FadeIn(c, scale=0.7) for c in [${names}]], run_time=0.8)\n`;
  }
  code += `\n`;

  // ── Load bars
  if (inclMetrics && state.running) {
    code += `        # ── Barras de carga ──\n`;
    compData.forEach((c) => {
      code += `        bar_${c.varName} = make_load_bar(${c.w}, ${c.load.toFixed(1)}, ${c.varName}[0])\n`;
    });
    const barNames = compData.map(c => `bar_${c.varName}`).join(', ');
    code += `        self.play(*[FadeIn(b) for b in [${barNames}]], run_time=0.5)\n`;
    code += `\n`;
  }

  // ── Arrows
  code += `        # ── Conexões (setas) ──\n`;
  code += `        arrows = VGroup()\n`;
  links.forEach(([from, to], i) => {
    code += `        arr_${i} = CurvedArrow(\n`;
    code += `            ${from}[0].get_right(),\n`;
    code += `            ${to}[0].get_left(),\n`;
    code += `            angle=-0.3, color=ACCENT, stroke_width=2, stroke_opacity=0.4,\n`;
    code += `            tip_length=0.15,\n`;
    code += `        )\n`;
    code += `        arrows.add(arr_${i})\n`;
  });
  code += `        ${links.length ? 'self.play(Create(arrows), run_time=0.8)' : 'pass'}\n`;
  code += `        self.wait(0.5)\n\n`;

  // ── Metrics overlay
  if (inclMetrics && state.running) {
    const p99 = $('live-p99')?.textContent || '—';
    const errRate = $('live-err')?.textContent || '0%';
    const tput = $('live-tput')?.textContent || '—';

    code += `        # ── Métricas globais ──\n`;
    code += `        metrics_box = RoundedRectangle(\n`;
    code += `            corner_radius=0.12, width=4.5, height=0.7,\n`;
    code += `            fill_color="#111318", fill_opacity=0.9,\n`;
    code += `            stroke_color="#252d3d", stroke_width=1,\n`;
    code += `        ).to_edge(DOWN, buff=0.4)\n`;
    code += `        m1 = Text("P99: ${p99}", font_size=13, color=ACCENT, font="Monospace")\n`;
    code += `        m2 = Text("Erro: ${errRate}", font_size=13, color=GREEN, font="Monospace")\n`;
    code += `        m3 = Text("Throughput: ${tput}", font_size=13, color=GREEN, font="Monospace")\n`;
    code += `        metrics_row = VGroup(m1, m2, m3).arrange(RIGHT, buff=0.6)\n`;
    code += `        metrics_row.move_to(metrics_box.get_center())\n`;
    code += `        metrics_group = VGroup(metrics_box, metrics_row)\n`;
    code += `        self.play(FadeIn(metrics_group, shift=UP * 0.2), run_time=0.5)\n`;
    code += `        self.wait(0.5)\n\n`;
  }

  // ── Request animation
  if (inclReqs && links.length) {
    const ballColors = ['ACCENT', 'PURPLE', 'GREEN', 'WARN'];
    code += `        # ── Animação de requests ──\n`;
    code += `        def animate_request(start_mob, end_mob, color, run_time=0.6):\n`;
    code += `            ball = Dot(radius=0.06, color=color)\n`;
    code += `            ball.add(Dot(radius=0.06, color=color).set_opacity(0.3).scale(2))  # glow\n`;
    code += `            ball.move_to(start_mob[0].get_right())\n`;
    code += `            path = CubicBezier(\n`;
    code += `                start_mob[0].get_right(),\n`;
    code += `                start_mob[0].get_right() + RIGHT * 0.5,\n`;
    code += `                end_mob[0].get_left() + LEFT * 0.5,\n`;
    code += `                end_mob[0].get_left(),\n`;
    code += `            )\n`;
    code += `            return ball, MoveAlongPath(ball, path, run_time=run_time, rate_func=smooth)\n`;
    code += `\n`;

    // Wave of requests across the pipeline
    const waves = Math.min(3, Math.max(1, Math.ceil(state.load.rps / 200)));
    code += `        # ${waves} ondas de requests fluindo pela arquitetura\n`;
    code += `        for wave in range(${waves}):\n`;
    code += `            balls = []\n`;
    code += `            anims = []\n`;
    code += `            colors = [${ballColors.join(', ')}]\n`;

    if (links.length) {
      code += `            links = [${links.map(l => `(${l.join(', ')})`).join(', ')}]\n`;
      code += `            # ${Math.min(5, state.load.rps > 500 ? 5 : 3)} requests em paralelo por onda\n`;
      const reqsPerWave = Math.min(5, state.load.rps > 500 ? 5 : 3);
      code += `            for r in range(${reqsPerWave}):\n`;
      code += `                for seg, (src, dst) in enumerate(links):\n`;
      code += `                    b, a = animate_request(\n`;
      code += `                        src, dst,\n`;
      code += `                        colors[(r + seg) % len(colors)],\n`;
      code += `                        run_time=0.4,\n`;
      code += `                    )\n`;
      code += `                    balls.append(b)\n`;
      code += `                    anims.append(a)\n`;
      code += `\n`;
      code += `            self.play(\n`;
      code += `                *[FadeIn(b, scale=0.3) for b in balls],\n`;
      code += `                run_time=0.15,\n`;
      code += `            )\n`;
      code += `            self.play(*anims, run_time=0.5)\n`;
      code += `            self.play(*[FadeOut(b, scale=0.3) for b in balls], run_time=0.15)\n`;
    }
    code += `\n`;
  }

  // ── Burst animation
  if (inclBurst) {
    code += `        # ── Rajada (Burst ${state.load.burst}×) ──\n`;
    code += `        burst_label = Text(\n`;
    code += `            "⚡ RAJADA ${state.load.burst}×",\n`;
    code += `            font_size=28, color=DANGER, font="Monospace", weight=BOLD,\n`;
    code += `        ).to_edge(UP, buff=0.3)\n`;
    code += `        burst_bg = RoundedRectangle(\n`;
    code += `            corner_radius=0.15, width=burst_label.width + 0.6, height=0.55,\n`;
    code += `            fill_color="#1a0505", fill_opacity=0.9,\n`;
    code += `            stroke_color=DANGER, stroke_width=2,\n`;
    code += `        ).move_to(burst_label.get_center())\n`;
    code += `        burst_group = VGroup(burst_bg, burst_label)\n`;
    code += `        burst_group.set_z_index(100)\n`;
    code += `\n`;
    code += `        # Flash vermelho nos cards\n`;
    const allCardVars = compData.map(c => c.varName);
    code += `        self.play(\n`;
    code += `            FadeIn(burst_group, scale=1.3),\n`;
    allCardVars.forEach(v => {
      code += `            ${v}[0].animate.set_stroke(color=DANGER, width=3),\n`;
    });
    code += `            run_time=0.4,\n`;
    code += `        )\n`;
    code += `\n`;

    // Burst requests — many more balls
    if (inclReqs && links.length) {
      code += `        # Muitos requests simultâneos durante burst\n`;
      code += `        burst_balls = []\n`;
      code += `        burst_anims = []\n`;
      code += `        links = [${links.map(l => `(${l.join(', ')})`).join(', ')}]\n`;
      code += `        burst_colors = [DANGER, WARN, ACCENT, PURPLE, GREEN]\n`;
      code += `        for r in range(8):\n`;
      code += `            for seg, (src, dst) in enumerate(links):\n`;
      code += `                b, a = animate_request(\n`;
      code += `                    src, dst,\n`;
      code += `                    burst_colors[r % len(burst_colors)],\n`;
      code += `                    run_time=0.3,\n`;
      code += `                )\n`;
      code += `                burst_balls.append(b)\n`;
      code += `                burst_anims.append(a)\n`;
      code += `\n`;
      code += `        self.play(*[FadeIn(b, scale=0.3) for b in burst_balls], run_time=0.1)\n`;
      code += `        self.play(*burst_anims, run_time=0.4)\n`;
      code += `        self.play(*[FadeOut(b, scale=0.5) for b in burst_balls], run_time=0.2)\n`;
    }

    code += `\n`;
    // Restore normal
    code += `        # Volta ao normal\n`;
    code += `        self.play(\n`;
    code += `            FadeOut(burst_group),\n`;
    allCardVars.forEach(v => {
      const c = compData.find(x => x.varName === v);
      code += `            ${v}[0].animate.set_stroke(color="${c?.color || '#252d3d'}", width=2),\n`;
    });
    code += `            run_time=0.5,\n`;
    code += `        )\n`;
    code += `\n`;
  }

  // ── Ending
  code += `        # ── Encerramento ──\n`;
  code += `        self.wait(1)\n`;
  code += `        watermark = Text(\n`;
  code += `            "SysDesign.sim", font_size=11, color="${dim}", font="Monospace",\n`;
  code += `        ).to_corner(DR, buff=0.3)\n`;
  code += `        self.play(FadeIn(watermark), run_time=0.3)\n`;
  code += `        self.wait(1.5)\n`;

  // Save and display
  lastManimCode = code;
  pre.textContent = code;
  wrap.style.display = 'block';
  status.textContent = `✓ Código Manim gerado — ${compData.length} componentes · ${code.split('\n').length} linhas`;
  status.className = 'export-status ok';
}

export function manimCopy() {
  if (!lastManimCode) return;
  navigator.clipboard.writeText(lastManimCode).then(() => {
    const btn = document.querySelector('.manim-code-wrap .copy-float');
    btn.textContent = '✓ Copiado!';
    setTimeout(() => btn.textContent = '📋 Copiar', 2000);
  });
}

export function manimDownload() {
  if (!lastManimCode) {
    manimGenerate();
    if (!lastManimCode) return;
  }
  download('sysdesign_scene.py', lastManimCode, 'text/x-python');
  $('manim-status').textContent = '✓ Arquivo sysdesign_scene.py baixado!';
  $('manim-status').className = 'export-status ok';
}
