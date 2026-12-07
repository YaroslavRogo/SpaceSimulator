"use strict";

(() => {
  const MU = 398600.4418; // Гравитационный параметр Земли, км³/с²
  const ANIMATION_DURATION = 10000;
  const EPSILON = 1e-9;

  const DEFAULTS = {
    r1: 7000,
    r2: 30000,
    rb: 80000
  };

  const elements = {
    canvas: document.getElementById("orbit-canvas"),
    r1Range: document.getElementById("r1-range"),
    r1Number: document.getElementById("r1-number"),
    r2Range: document.getElementById("r2-range"),
    r2Number: document.getElementById("r2-number"),
    rbRange: document.getElementById("rb-range"),
    rbNumber: document.getElementById("rb-number"),
    rbMinLabel: document.getElementById("rb-min-label"),
    start: document.getElementById("start-btn"),
    reset: document.getElementById("reset-btn"),
    message: document.getElementById("control-message"),
    status: document.getElementById("simulation-status"),
    caption: document.getElementById("canvas-caption"),
    progress: document.getElementById("progress-value"),
    progressBar: document.getElementById("progress-bar"),
    animationTime: document.getElementById("animation-time"),
    results: document.getElementById("results-panel")
  };

  const ctx = elements.canvas.getContext("2d");

  if (!ctx) {
    elements.message.textContent =
      "Не удалось создать Canvas. Попробуйте другой браузер.";
    elements.start.disabled = true;
    return;
  }

  let animationFrame = null;
  let animationStart = 0;
  let animationElapsed = 0;
  let simulation = null;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let pixelRatio = 1;
  let stars = [];

  const COLORS = {
    background: "#080f20",
    grid: "rgba(100, 132, 177, 0.08)",
    orbit: "#52647f",
    initial: "#54d8ff",
    target: "#61e6b0",
    hohmann: "#54d8ff",
    bielliptic: "#c08bff",
    earth: "#4286d5",
    earthLight: "#9de8ff",
    text: "#a8bad5"
  };

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function formatNumber(value, digits = 0) {
    return value.toLocaleString("ru-RU", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }

  function readNumber(input, fallback) {
    const value = Number(input.value);
    return Number.isFinite(value) && input.value.trim() !== ""
      ? value
      : fallback;
  }

  function getParameters() {
    return {
      r1: Number(elements.r1Number.value),
      r2: Number(elements.r2Number.value),
      rb: Number(elements.rbNumber.value)
    };
  }

  function getMinimumRb() {
    const { r1, r2 } = getParameters();
    return Math.ceil((Math.max(r1, r2) + 1) / 1000) * 1000;
  }

  function setParameter(name, value) {
    const range = elements[`${name}Range`];
    const number = elements[`${name}Number`];

    const min = Number(range.min);
    const max = Number(range.max);
    const step = Number(range.step) || 1;

    let next = clamp(value, min, max);

    // Приводим значения к допустимому шагу ползунка.
    next = min + Math.round((next - min) / step) * step;
    next = clamp(next, min, max);

    range.value = String(next);
    number.value = String(next);

    if (name === "r1" || name === "r2") {
      updateRbConstraint();
    }

    if (simulation || animationFrame !== null) {
      stopAnimation();
      simulation = null;
      elements.results.hidden = true;
      elements.start.disabled = false;
      elements.reset.disabled = false;
      elements.caption.textContent = "СХЕМА ОРБИТ";
      elements.message.textContent =
        "Параметры изменены. Запустите симуляцию повторно.";
      setStatus("ОЖИДАНИЕ", "");
    }

    elements.progress.textContent = "0%";
    elements.progressBar.style.width = "0%";
    elements.animationTime.textContent = "0,0 с";

    drawScene(0);
  }

  function updateRbConstraint() {
    const minRb = getMinimumRb();

    elements.rbRange.min = String(minRb);
    elements.rbNumber.min = String(minRb);
    elements.rbMinLabel.textContent = `${formatNumber(minRb)} км`;

    const currentRb = readNumber(elements.rbNumber, DEFAULTS.rb);

    if (currentRb < minRb) {
      const nextRb = Math.min(
        200000,
        Math.ceil(minRb / 1000) * 1000
      );

      elements.rbRange.value = String(nextRb);
      elements.rbNumber.value = String(nextRb);
    }
  }

  function bindParameter(name) {
    const range = elements[`${name}Range`];
    const number = elements[`${name}Number`];

    range.addEventListener("input", () => {
      setParameter(name, Number(range.value));
    });

    number.addEventListener("change", () => {
      const min = Number(number.min);
      const max = Number(number.max);
      const value = readNumber(number, Number(range.value));

      setParameter(name, clamp(value, min, max));
    });

    number.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        number.blur();
      }
    });
  }

  // Скорость на круговой орбите.
  function circularVelocity(radius) {
    return Math.sqrt(MU / radius);
  }

  // Скорость на эллиптической орбите по формуле vis-viva.
  function ellipticalVelocity(radius, semiMajorAxis) {
    return Math.sqrt(
      MU * (2 / radius - 1 / semiMajorAxis)
    );
  }

  // Время движения от одного апсида эллипса до другого.
  function halfPeriod(semiMajorAxis) {
    return Math.PI * Math.sqrt(
      Math.pow(semiMajorAxis, 3) / MU
    );
  }

  function calculateHohmann(r1, r2) {
    if (Math.abs(r1 - r2) < EPSILON) {
      return {
        dv: 0,
        time: 0,
        maxRadius: r1,
        semiMajorAxis: r1,
        dv1: 0,
        dv2: 0
      };
    }

    const a = (r1 + r2) / 2;

    const vCircular1 = circularVelocity(r1);
    const vCircular2 = circularVelocity(r2);

    const vTransfer1 = ellipticalVelocity(r1, a);
    const vTransfer2 = ellipticalVelocity(r2, a);

    const dv1 = Math.abs(vTransfer1 - vCircular1);
    const dv2 = Math.abs(vCircular2 - vTransfer2);

    return {
      dv: dv1 + dv2,
      time: halfPeriod(a),
      maxRadius: Math.max(r1, r2),
      semiMajorAxis: a,
      dv1,
      dv2
    };
  }

  function calculateBielliptic(r1, r2, rb) {
    // Первый эллипс: перицентр r1, апоцентр rb.
    const a1 = (r1 + rb) / 2;

    // Второй эллипс: перицентр r2, апоцентр rb.
    const a2 = (r2 + rb) / 2;

    const vCircular1 = circularVelocity(r1);
    const vCircular2 = circularVelocity(r2);

    const vPeri1 = ellipticalVelocity(r1, a1);
    const vApo1 = ellipticalVelocity(rb, a1);

    const vApo2 = ellipticalVelocity(rb, a2);
    const vPeri2 = ellipticalVelocity(r2, a2);

    // Первый импульс: переход с начальной круговой орбиты.
    const dv1 = Math.abs(vPeri1 - vCircular1);

    // Второй импульс: переход между двумя эллипсами при rb.
    const dv2 = Math.abs(vApo2 - vApo1);

    // Третий импульс: выход на конечную круговую орбиту.
    const dv3 = Math.abs(vCircular2 - vPeri2);

    const time1 = halfPeriod(a1);
    const time2 = halfPeriod(a2);

    return {
      dv: dv1 + dv2 + dv3,
      dv1,
      dv2,
      dv3,
      time1,
      time2,
      time: time1 + time2,
      maxRadius: rb,
      a1,
      a2
    };
  }

  function formatDuration(seconds) {
    if (seconds < EPSILON) {
      return "0 секунд";
    }

    const totalHours = Math.round(seconds / 3600);

    if (totalHours < 1) {
      const minutes = Math.max(1, Math.round(seconds / 60));
      return `${formatNumber(minutes)} мин`;
    }

    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;

    if (days > 0) {
      return hours > 0
        ? `${formatNumber(days)} дн ${hours} ч`
        : `${formatNumber(days)} дн`;
    }

    return `${formatNumber(totalHours)} ч`;
  }

  function formatTimeHours(seconds) {
    return `${formatNumber(seconds / 3600, 2)} ч`;
  }

  function formatDV(kmPerSecond) {
    return `${formatNumber(kmPerSecond, 3)} км/с`;
  }

  function formatRadius(km) {
    return `${formatNumber(km)} км`;
  }

  function calculateSimulation(parameters) {
    const { r1, r2, rb } = parameters;

    if (
      !Number.isFinite(r1) ||
      !Number.isFinite(r2) ||
      !Number.isFinite(rb) ||
      r1 <= 0 ||
      r2 <= 0 ||
      rb <= Math.max(r1, r2)
    ) {
      throw new Error(
        "Проверьте радиусы: все значения должны быть положительными, " +
        "а rb — больше r1 и r2."
      );
    }

    return {
      parameters,
      hohmann: calculateHohmann(r1, r2),
      bielliptic: calculateBielliptic(r1, r2, rb)
    };
  }

  // ---------------------------------------------------------
  // Canvas и визуализация
  // ---------------------------------------------------------

  function resizeCanvas() {
    const rect = elements.canvas.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvasWidth = rect.width;
    canvasHeight = rect.height;

    elements.canvas.width = Math.round(canvasWidth * pixelRatio);
    elements.canvas.height = Math.round(canvasHeight * pixelRatio);

    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    createStars();
    drawScene(currentProgress());
  }

  function createStars() {
    stars = [];

    let seed = Math.round(canvasWidth * 100 + canvasHeight);

    function random() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    }

    const count = Math.round(canvasWidth * canvasHeight / 2200);

    for (let i = 0; i < count; i++) {
      stars.push({
        x: random() * canvasWidth,
        y: random() * canvasHeight,
        radius: 0.4 + random() * 1.1,
        alpha: 0.2 + random() * 0.6
      });
    }
  }

  // 3D-камера: орбиты лежат в плоскости z = 0, вид можно вращать.
  const view = { yaw: -0.5, pitch: 1.0, spin: 0, dragging: false };
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function worldSettings() {
    const p = simulation ? simulation.parameters : getParameters();
    const maxR = Math.max(p.r1, p.r2, p.rb);
    const scale = Math.max(10, Math.min(canvasWidth / 2 - 34, (canvasHeight / 2 - 30) / 0.9)) / maxR;
    return { cx: canvasWidth / 2, cy: canvasHeight / 2 + 8, scale, fov: canvasWidth * 2.2, p };
  }

  // Точка (x, y, z в пикселях) -> экран с перспективой. d < 0 — ближе к камере.
  function project3(w, x, y, z) {
    const c = Math.cos(view.yaw), s = Math.sin(view.yaw);
    const X = x * c - y * s, Y = x * s + y * c;
    const sp = Math.sin(view.pitch), cp = Math.cos(view.pitch);
    const depth = -(Y * cp + z * sp);
    const k = w.fov / (w.fov + depth);
    return { x: w.cx + X * k, y: w.cy + (Y * sp - z * cp) * k, d: depth, k };
  }

  function project(w, radius, angle) {
    return project3(w, Math.cos(angle) * radius * w.scale, Math.sin(angle) * radius * w.scale, 0);
  }

  function ellipseRadius(periapsis, apoapsis, theta) {
    const e = (apoapsis - periapsis) /
      (apoapsis + periapsis);

    const semiLatusRectum =
      2 * periapsis * apoapsis /
      (periapsis + apoapsis);

    return semiLatusRectum / (1 + e * Math.cos(theta));
  }

  function drawLabelBadge(text, x, y, color, align = "left") {
    ctx.save();
    ctx.font = "600 10px system-ui, sans-serif";
    const metrics = ctx.measureText(text);
    const padX = 5;
    const boxW = metrics.width + padX * 2;
    const boxH = 15;

    let drawX = x;
    if (align === "center") {
      drawX = x - boxW / 2;
    } else if (align === "right") {
      drawX = x - boxW;
    }

    drawX = clamp(drawX, 8, canvasWidth - boxW - 8);
    const drawY = clamp(y - 11, 38, canvasHeight - boxH - 6);

    ctx.fillStyle = "rgba(8, 15, 32, 0.82)";
    ctx.beginPath();
    ctx.roundRect(drawX, drawY, boxW, boxH, 4);
    ctx.fill();

    ctx.fillStyle = color;
    ctx.textAlign = "left";
    ctx.fillText(text, drawX + padX, drawY + 11);
    ctx.restore();
  }

  function arcPoints(w, peri, apo, a0, a1) {
    const pts = [];
    for (let i = 0; i <= 90; i++) {
      const t = a0 + (a1 - a0) * i / 90;
      pts.push(project(w, ellipseRadius(peri, apo, t), t));
    }
    return pts;
  }

  function circlePoints(w, r) {
    const pts = [];
    for (let i = 0; i <= 120; i++) pts.push(project(w, r, i / 120 * Math.PI * 2));
    return pts;
  }

  // Рисуем только дальнюю ("back") или ближнюю ("front") половину линии,
  // чтобы Земля корректно перекрывала задние участки орбит.
  function strokePath(points, color, width, alpha, side) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.globalAlpha = alpha * (side === "back" ? 0.5 : 1);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (((a.d + b.d) / 2 > 0) !== (side === "back")) continue;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBackdrop() {
    const W = canvasWidth, H = canvasHeight;
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, W * 0.7);
    glow.addColorStop(0, "#14284f");
    glow.addColorStop(1, "rgba(8,15,32,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    for (const s of stars) {
      const x = (((s.x + view.yaw * 14 * s.radius) % W) + W) % W;
      ctx.beginPath();
      ctx.arc(x, s.y, s.radius, 0, 6.2832);
      ctx.fillStyle = `rgba(185, 211, 255, ${s.alpha})`;
      ctx.fill();
    }
  }

  function drawEarth(w) {
    const p = w.p;
    const R = Math.max(5, Math.min(28, w.scale * Math.min(p.r1, p.r2) * 0.7));
    const c = project3(w, 0, 0, 0);
    const rr = R * c.k;

    ctx.save();
    ctx.shadowColor = "#54d8ff";
    ctx.shadowBlur = 20;
    const g = ctx.createRadialGradient(c.x - rr * 0.4, c.y - rr * 0.45, rr * 0.1, c.x, c.y, rr);
    g.addColorStop(0, "#b7f1ff");
    g.addColorStop(0.35, "#438cdb");
    g.addColorStop(0.8, "#16447f");
    g.addColorStop(1, "#0b1a38");
    ctx.beginPath();
    ctx.arc(c.x, c.y, rr, 0, 6.2832);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();

    // Параллели и вращающиеся меридианы — видна только передняя полусфера.
    const lines = [];
    for (const lat of [-60, -30, 0, 30, 60]) {
      const f = lat * Math.PI / 180, pts = [];
      for (let i = 0; i <= 48; i++) {
        const t = i / 48 * 6.2832;
        pts.push(project3(w, Math.cos(t) * Math.cos(f) * R, Math.sin(t) * Math.cos(f) * R, Math.sin(f) * R));
      }
      lines.push(pts);
    }
    for (let m = 0; m < 6; m++) {
      const t = view.spin + m * Math.PI / 3, pts = [];
      for (let i = -12; i <= 12; i++) {
        const f = i / 12 * Math.PI / 2;
        pts.push(project3(w, Math.cos(t) * Math.cos(f) * R, Math.sin(t) * Math.cos(f) * R, Math.sin(f) * R));
      }
      lines.push(pts);
    }
    ctx.save();
    ctx.strokeStyle = "rgba(170, 230, 255, 0.3)";
    ctx.lineWidth = 1;
    for (const pts of lines) {
      for (let i = 1; i < pts.length; i++) {
        if ((pts[i].d + pts[i - 1].d) / 2 > c.d) continue;
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
    }
    ctx.restore();

    ctx.fillStyle = COLORS.text;
    ctx.font = "10px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("ЗЕМЛЯ", c.x, c.y + rr + 14);
  }

  function drawShip(pt, color, label) {
    const r = 5.5 * pt.k;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    const g = ctx.createRadialGradient(pt.x - r * 0.35, pt.y - r * 0.4, 1, pt.x, pt.y, r * 1.2);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.45, color);
    g.addColorStop(1, "#10172c");
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, 6.2832);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#edf3ff";
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(label, clamp(pt.x + 10, 8, canvasWidth - 18), clamp(pt.y - 8, 16, canvasHeight - 8));
  }

  function drawOrbitLabels(w) {
    const p = w.p;
    const a = project(w, p.r1, -Math.PI * 0.25);
    const b = project(w, p.r2, Math.PI * 0.25);
    const c = project(w, p.rb, -Math.PI / 2);
    drawLabelBadge(`r₁ ${formatNumber(p.r1)} км`, a.x + 6, a.y, COLORS.initial);
    drawLabelBadge(`r₂ ${formatNumber(p.r2)} км`, b.x + 6, b.y + 4, COLORS.target);
    drawLabelBadge(`rᵦ ${formatNumber(p.rb)} км`, c.x, c.y - 4, COLORS.bielliptic, "center");
  }

  function drawScene(progress = 0) {
    if (canvasWidth <= 0 || canvasHeight <= 0) return;

    const w = worldSettings(), p = w.p;
    const bi = simulation ? simulation.bielliptic : calculateBielliptic(p.r1, p.r2, p.rb);
    const same = Math.abs(p.r1 - p.r2) < EPSILON;
    const pr = clamp(progress, 0, 1);

    const lo = Math.min(p.r1, p.r2), hi = Math.max(p.r1, p.r2);
    const hs = p.r2 > p.r1 ? 0 : Math.PI;
    const ha = hs + Math.PI * pr;

    const f1 = bi.time1 / bi.time;
    const bAngle = pr <= f1
      ? Math.PI * (f1 > 0 ? pr / f1 : 1)
      : Math.PI + Math.PI * (pr - f1) / (1 - f1);
    const bRadius = bAngle <= Math.PI
      ? ellipseRadius(p.r1, p.rb, bAngle)
      : ellipseRadius(p.r2, p.rb, bAngle);

    const layers = [
      [circlePoints(w, p.rb), COLORS.bielliptic, 1.2, 0.35],
      [circlePoints(w, p.r1), COLORS.initial, 1.6, 0.75],
      [circlePoints(w, p.r2), COLORS.target, 1.6, 0.75],
      [arcPoints(w, p.r1, p.rb, 0, Math.PI), COLORS.bielliptic, 2, 0.3],
      [arcPoints(w, p.r2, p.rb, Math.PI, 2 * Math.PI), COLORS.bielliptic, 2, 0.3]
    ];
    if (!same) layers.push([arcPoints(w, lo, hi, hs, hs + Math.PI), COLORS.hohmann, 2, 0.3]);
    if (pr > 0) {
      if (!same) layers.push([arcPoints(w, lo, hi, hs, ha), COLORS.hohmann, 3.4, 1]);
      layers.push([arcPoints(w, p.r1, p.rb, 0, Math.min(bAngle, Math.PI)), COLORS.bielliptic, 3.4, 1]);
      if (bAngle > Math.PI) layers.push([arcPoints(w, p.r2, p.rb, Math.PI, bAngle), COLORS.bielliptic, 3.4, 1]);
    }

    const ships = [
      [same ? project(w, p.r1, 0) : project(w, ellipseRadius(lo, hi, ha), ha), COLORS.hohmann, "H"],
      [project(w, bRadius, bAngle), COLORS.bielliptic, "B"]
    ];

    drawBackdrop();
    layers.forEach(l => strokePath(...l, "back"));
    ships.filter(s => s[0].d > 0).forEach(s => drawShip(...s));
    drawEarth(w);
    layers.forEach(l => strokePath(...l, "front"));
    ships.filter(s => s[0].d <= 0).forEach(s => drawShip(...s));
    drawOrbitLabels(w);
  }

  // ---------------------------------------------------------
  // Анимация
  // ---------------------------------------------------------

  function currentProgress() {
    if (!simulation) {
      return 0;
    }

    return clamp(
      animationElapsed / ANIMATION_DURATION,
      0,
      1
    );
  }

  function stopAnimation() {
    if (animationFrame !== null) {
      cancelAnimationFrame(animationFrame);
      animationFrame = null;
    }
  }

  function setStatus(text, className) {
    elements.status.textContent = text;
    elements.status.className =
      "status-badge" + (className ? ` ${className}` : "");
  }

  function startSimulation() {
    stopAnimation();

    try {
      const parameters = getParameters();
      simulation = calculateSimulation(parameters);
    } catch (error) {
      elements.message.textContent = error.message;
      return;
    }

    animationElapsed = 0;
    animationStart = 0;

    elements.results.hidden = true;
    elements.progress.textContent = "0%";
    elements.progressBar.style.width = "0%";
    elements.animationTime.textContent = "0,0 с";
    elements.start.disabled = true;
    elements.reset.disabled = false;

    elements.message.textContent =
      "Аппараты движутся по рассчитанным траекториям.";

    elements.caption.textContent = "ПЕРЕЛЁТ В ПРОЦЕССЕ";
    setStatus("ПЕРЕЛЁТ", "running");

    const q = simulation.parameters;
    document.getElementById("param-summary").textContent =
      `r₁ ${formatNumber(q.r1)} · r₂ ${formatNumber(q.r2)} · rᵦ ${formatNumber(q.rb)} км`;
    showScreen("sim");
    drawScene(0);

    animationFrame = requestAnimationFrame(animate);
  }

  function animate(timestamp) {
    if (!simulation) {
      animationFrame = null;
      return;
    }

    if (animationStart === 0) {
      animationStart = timestamp;
    }

    animationElapsed = Math.min(
      timestamp - animationStart,
      ANIMATION_DURATION
    );

    const progress = currentProgress();

    elements.progress.textContent =
      `${Math.round(progress * 100)}%`;

    elements.progressBar.style.width =
      `${progress * 100}%`;

    elements.animationTime.textContent =
      `${formatNumber(animationElapsed / 1000, 1)} с`;

    drawScene(progress);

    if (progress < 1) {
      animationFrame = requestAnimationFrame(animate);
    } else {
      animationFrame = null;
      finishSimulation();
    }
  }

  // ---------------------------------------------------------
  // Результаты и критерии сравнения
  // ---------------------------------------------------------

  function fillStrategy(prefix, result) {
    document.getElementById(`${prefix}-dv`).textContent =
      formatDV(result.dv);

    document.getElementById(`${prefix}-dv-ms`).textContent =
      `${formatNumber(result.dv * 1000, 1)} м/с`;

    document.getElementById(`${prefix}-time`).textContent =
      formatDuration(result.time);

    document.getElementById(`${prefix}-time-hours`).textContent =
      formatTimeHours(result.time);

    document.getElementById(`${prefix}-max`).textContent =
      formatRadius(result.maxRadius);
  }

  function finishSimulation() {
    const { hohmann, bielliptic, parameters } = simulation;

    const reachedHohmann = true;
    const reachedBielliptic = true;

    fillStrategy("h", hohmann);
    fillStrategy("b", bielliptic);

    document.getElementById("h-success").textContent =
      reachedHohmann
        ? `✓ Целевая орбита r₂ = ${formatNumber(parameters.r2)} км достигнута`
        : "Целевая орбита не достигнута";

    document.getElementById("b-success").textContent =
      reachedBielliptic
        ? `✓ Целевая орбита r₂ = ${formatNumber(parameters.r2)} км достигнута`
        : "Целевая орбита не достигнута";

    const dvDifference = Math.abs(hohmann.dv - bielliptic.dv);
    const dvTolerance = Math.max(1e-7, Math.max(hohmann.dv, bielliptic.dv) * 1e-5);

    let dvVerdict;

    if (dvDifference <= dvTolerance) {
      dvVerdict =
        "По суммарному ΔV стратегии практически равноценны.";
    } else if (hohmann.dv < bielliptic.dv) {
      const saved = bielliptic.dv > 0
        ? (1 - hohmann.dv / bielliptic.dv) * 100
        : 0;

      dvVerdict =
        `По ΔV выгоднее переход Хомана: ${formatDV(hohmann.dv)} ` +
        `против ${formatDV(bielliptic.dv)} у биоэллиптики. ` +
        `Экономия относительно биоэллиптики — ${formatNumber(saved, 1)}%.`;
    } else {
      const saved = hohmann.dv > 0
        ? (1 - bielliptic.dv / hohmann.dv) * 100
        : 0;

      dvVerdict =
        `По ΔV выгоднее биоэллиптика: ${formatDV(bielliptic.dv)} ` +
        `против ${formatDV(hohmann.dv)} у перехода Хомана. ` +
        `Экономия относительно перехода Хомана — ${formatNumber(saved, 1)}%.`;
    }

    document.getElementById("dv-verdict").textContent = dvVerdict;

    let timeVerdict;

    if (Math.abs(hohmann.time - bielliptic.time) < EPSILON) {
      timeVerdict =
        "Время перелёта обеих стратегий одинаково.";
    } else if (hohmann.time < bielliptic.time) {
      timeVerdict =
        `По времени выгоднее переход Хомана: ${formatDuration(hohmann.time)} ` +
        `против ${formatDuration(bielliptic.time)} у биоэллиптики.`;
    } else {
      timeVerdict =
        `По времени выгоднее биоэллиптика: ${formatDuration(bielliptic.time)} ` +
        `против ${formatDuration(hohmann.time)} у перехода Хомана.`;
    }

    document.getElementById("time-verdict").textContent = timeVerdict;

    let overall;

    if (dvDifference <= dvTolerance) {
      overall =
        "Итог: по расходу характеристической скорости стратегии близки. " +
        "При выборе учитывай также длительность перелёта.";
    } else if (hohmann.dv < bielliptic.dv && hohmann.time < bielliptic.time) {
      overall =
        "Итог: переход Хомана выигрывает и по ΔV, и по времени для этих параметров.";
    } else if (bielliptic.dv < hohmann.dv && bielliptic.time < hohmann.time) {
      overall =
        "Итог: биоэллиптика выигрывает и по ΔV, и по времени для этих параметров.";
    } else if (hohmann.dv < bielliptic.dv) {
      overall =
        "Итог: Хоман экономит ΔV, но требует меньше времени. " +
        "Выбор зависит от того, что важнее для миссии.";
    } else {
      overall =
        "Итог: биоэллиптика экономит ΔV, но требует больше времени. " +
        "Выбор зависит от того, что важнее для миссии.";
    }

    document.getElementById("overall-verdict").textContent = overall;

    elements.results.hidden = false;

    elements.start.disabled = false;
    elements.reset.disabled = false;

    elements.caption.textContent = "ПЕРЕЛЁТ ЗАВЕРШЁН";
    elements.message.textContent =
      "Симуляция завершена. Измени параметры, чтобы сравнить другие условия.";

    elements.progress.textContent = "100%";
    elements.progressBar.style.width = "100%";
    elements.animationTime.textContent =
      `${formatNumber(ANIMATION_DURATION / 1000, 1)} с`;

    setStatus("ЗАВЕРШЕНО", "done");
    drawScene(1);
  }

  function resetSimulation() {
    stopAnimation();

    simulation = null;
    animationStart = 0;
    animationElapsed = 0;

    elements.r1Range.value = String(DEFAULTS.r1);
    elements.r1Number.value = String(DEFAULTS.r1);
    elements.r2Range.value = String(DEFAULTS.r2);
    elements.r2Number.value = String(DEFAULTS.r2);
    elements.rbRange.value = String(DEFAULTS.rb);
    elements.rbNumber.value = String(DEFAULTS.rb);

    updateRbConstraint();

    elements.results.hidden = true;
    elements.start.disabled = false;
    elements.reset.disabled = false;

    elements.progress.textContent = "0%";
    elements.progressBar.style.width = "0%";
    elements.animationTime.textContent = "0,0 с";

    elements.message.textContent =
      "Параметры восстановлены. Можно начать новый перелёт.";

    elements.caption.textContent = "СХЕМА ОРБИТ";
    setStatus("ОЖИДАНИЕ", "");

    drawScene(0);
  }

  // ---------------------------------------------------------
  // Инициализация
  // ---------------------------------------------------------

  bindParameter("r1");
  bindParameter("r2");
  bindParameter("rb");

  elements.start.addEventListener("click", startSimulation);
  elements.reset.addEventListener("click", resetSimulation);

  window.addEventListener("resize", resizeCanvas);

  if ("ResizeObserver" in window) {
    const observer = new ResizeObserver(() => {
      resizeCanvas();
    });

    observer.observe(elements.canvas);
  }

  // ---------------------------------------------------------
  // Две страницы: ввод данных -> результат
  // ---------------------------------------------------------

  const screens = {
    input: document.getElementById("screen-input"),
    sim: document.getElementById("screen-sim"),
    result: document.getElementById("screen-result")
  };
  const tabs = document.querySelectorAll(".tab");
  const modal = document.getElementById("formula-modal");

  function showScreen(name, push = true) {
    for (const key in screens) screens[key].hidden = key !== name;
    modal.hidden = true;
    tabs.forEach(t => {
      const on = t.dataset.screen === name;
      t.classList.toggle("active", on);
      if (on) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    });
    if (push && !(history.state && history.state.v === name)) {
      history.pushState({ v: name }, "", "#" + name);
    }
    if (name === "sim") resizeCanvas();
  }

  tabs.forEach(t => t.addEventListener("click", () => showScreen(t.dataset.screen)));
  document.getElementById("replay-btn").addEventListener("click", startSimulation);
  document.getElementById("to-result-btn").addEventListener("click", () => showScreen("result"));
  window.addEventListener("popstate", e =>
    showScreen(e.state && e.state.v ? e.state.v : "input", false)
  );
  document.getElementById("formula-open").addEventListener("click", () => {
    modal.hidden = false;
  });
  modal.querySelectorAll(".modal-backdrop, .modal-close, .modal-done").forEach(b =>
    b.addEventListener("click", () => { modal.hidden = true; })
  );
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") modal.hidden = true;
  });
  history.replaceState({ v: "input" }, "");
  showScreen("input", false);

  // ---------------------------------------------------------
  // 3D: вращение вида пальцем / мышью и медленное авто-вращение
  // ---------------------------------------------------------

  let dragX = 0, dragY = 0, lastTick = 0;
  const cv = elements.canvas;

  cv.addEventListener("pointerdown", e => {
    view.dragging = true;
    dragX = e.clientX;
    dragY = e.clientY;
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener("pointermove", e => {
    if (!view.dragging) return;
    view.yaw += (e.clientX - dragX) * 0.01;
    view.pitch = clamp(view.pitch + (e.clientY - dragY) * 0.008, 0.35, 1.45);
    dragX = e.clientX;
    dragY = e.clientY;
  });
  ["pointerup", "pointercancel"].forEach(t =>
    cv.addEventListener(t, () => { view.dragging = false; })
  );

  function tick(ts) {
    const dt = Math.min(ts - lastTick, 50);
    lastTick = ts;
    if (!screens.sim.hidden) {
      if (!view.dragging && !reduceMotion) view.yaw += dt * 0.00012;
      if (!reduceMotion) view.spin += dt * 0.0004;
      if (animationFrame === null) drawScene(currentProgress());
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  updateRbConstraint();
  resizeCanvas();
})();
