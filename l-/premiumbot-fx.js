window.PremiumFx = window.PremiumFx || (function() {
  'use strict';

  var stages = [];
  var raf = 0;
  var last = 0;
  var gate = null;
  var appActive = true;
  var resizeHandler = null;

  function clamp(value, lo, hi) {
    return Math.min(Math.max(value, lo), hi);
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function overshoot(t) {
    var k = clamp(t, 0, 1);
    return (k - 1) * (k - 1) * (3 * k - 1) + 1;
  }

  function parseHex(hex) {
    var s = hex.charAt(0) === '#' ? hex.slice(1) : hex;
    if (s.length === 3) {
      s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    }
    var value = parseInt(s, 16);
    if (isNaN(value) || s.length !== 6) {
      return null;
    }
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  }

  function reducedMotion() {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function syncMotion() {
    document.documentElement.classList.toggle('fx-reduce', reducedMotion());
  }

  function frameGate() {
    var step = 1000 / 60;
    var next = 0;
    return function(now) {
      if (now < next - 2) {
        return false;
      }
      next = (now - next > step ? now : next) + step;
      return true;
    };
  }

  function offsetIn(el, root) {
    var x = 0;
    var y = 0;
    for (var e = el; e && e !== root; e = e.offsetParent) {
      x += e.offsetLeft;
      y += e.offsetTop;
    }
    return [x, y];
  }

  var FIELD_COLORS = {
    stars: ['#fdd219', '#f9b004', '#f09903'],
    starsPaid: ['#fdd219', '#f9b004', '#f09903', '#ffffff', '#ffffff'],
    premium: ['#ffffff', '#ffffff', '#ffffff', '#55a5ff', '#55a5ff', '#55a5ff', '#a767ff']
  };
  var SPRITE_SIZES = [4, 12, 10];
  var STRIDE = 8;

  var REACH = 1.2;
  var FAR = 1.45;
  var GATHER = 1.7;

  var DRIFT = 4 / 660;
  var sprites = {};

  var GLINT_POWER = 0.3;
  var GLINT_POINT_POWER = 0.55;
  var GLINT_STEPS = 14;

  function sprite(color, size, dpr) {
    var key = color + ' ' + size + ' ' + dpr;
    var cached = sprites[key];
    if (cached) {
      return cached;
    }
    var n = Math.max(2, Math.round(size * dpr));
    var canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    var g = canvas.getContext('2d');
    if (g && parseHex(color)) {
      var r = n / 2;
      var power = 2 / (size < 6 ? GLINT_POINT_POWER : GLINT_POWER);
      g.translate(r, r);
      g.beginPath();

      for (var q = 0; q < 4; q++) {
        for (var k = 0; k < GLINT_STEPS; k++) {
          var t = (k / GLINT_STEPS) * Math.PI / 2;
          var x = r * Math.pow(Math.cos(t), power);
          var y = r * Math.pow(Math.sin(t), power);
          var px = q === 0 ? x : q === 1 ? -y : q === 2 ? -x : y;
          var py = q === 0 ? y : q === 1 ? x : q === 2 ? -y : -x;
          g[q || k ? 'lineTo' : 'moveTo'](px, py);
        }
      }
      g.closePath();
      g.fillStyle = color;
      g.fill();
    }
    sprites[key] = canvas;
    return canvas;
  }

  function particleField(colors, count) {
    var canvas = document.createElement('canvas');
    canvas.className = 'fx-stage__field';
    canvas.setAttribute('aria-hidden', 'true');
    var ctx = canvas.getContext('2d');
    var p = new Float32Array(count * STRIDE);
    var images = [];
    var w = 0;
    var h = 0;
    var cx = 0;
    var cy = 0;
    var mark = 0;
    var dpr = 0;
    var n = count;
    var rand = Math.random;
    var introAge = Infinity;
    var boost = 1;

    var kept = -1;

    var inside = function(x, y) {
      return cx + x > -15 && cx + x < w + 15 && cy + y > -15 && cy + y < h + 15;
    };

    var apart = function(o, x, y) {
      for (var j = 0; j < n * STRIDE; j += STRIDE) {
        if (j !== o && Math.abs(p[j] - x) < 12 && Math.abs(p[j + 1] - y) < 12) {
          return false;
        }
      }
      return true;
    };
    var spawn = function(o) {
      var x = 0;
      var y = 0;

      for (var tries = 0; tries < 6; tries++) {
        var a = rand() * Math.PI * 2;
        var c = Math.cos(a);
        var s = Math.sin(a);

        var near = (0.55 * mark) / Math.hypot(c, 0.6 * s);
        var r = near + Math.pow(rand(), GATHER) * Math.max(0, Math.min(w / 2, REACH * mark) - near);
        x = r * c;
        y = 0.6 * r * s;
        if (inside(x, y) && apart(o, x, y)) {
          break;
        }
      }
      var len = Math.hypot(x, y) || 1;
      p[o] = x;
      p[o + 1] = y;
      p[o + 2] = x / len;
      p[o + 3] = y / len;
      p[o + 4] = 0;
      p[o + 5] = 2000 + Math.floor(rand() * 3000);
      p[o + 6] = (50 + Math.floor(rand() * 50)) / 100;
      p[o + 7] = Math.floor(rand() * SPRITE_SIZES.length) * colors.length + Math.floor(rand() * colors.length);
    };
    var respawn = function() {
      for (var i = 0; i < n; i++) {
        spawn(i * STRIDE);
      }
    };

    var settle = function(o) {
      spawn(o);
      var age = rand() * p[o + 5];
      var x = p[o] + p[o + 2] * DRIFT * age;
      var y = p[o + 1] + p[o + 3] * DRIFT * age;
      if (inside(x, y)) {
        p[o] = x;
        p[o + 1] = y;
        p[o + 4] = age;
      }
    };
    var dress = function(ratio) {
      SPRITE_SIZES.forEach(function(s, i) {
        colors.forEach(function(color, j) {
          images[i * colors.length + j] = sprite(color, s, ratio);
        });
      });
    };
    var step = function(dt, spin) {
      introAge += dt;
      boost = Math.max(Math.min(3.5, 1 + Math.abs(spin) * 0.02), 1 + (boost - 1) * Math.exp(-dt / 200));
      var intro = introAge < 1200 ? 4 - 3 * easeOutCubic(introAge / 1200) : 1;
      var move = DRIFT * dt * Math.max(intro, boost);
      for (var o = 0; o < n * STRIDE; o += STRIDE) {
        p[o + 4] += dt;
        if (p[o + 4] > p[o + 5]) {
          spawn(o);
        } else {
          p[o] += p[o + 2] * move;
          p[o + 1] += p[o + 3] * move;
          if (!inside(p[o], p[o + 1])) {
            spawn(o);
          }
        }
      }
    };
    var paint = function() {
      if (!ctx) {
        return;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      var far = FAR * mark;
      for (var o = 0; o < n * STRIDE; o += STRIDE) {
        var x = cx + p[o];
        var y = cy + p[o + 1];
        var age = p[o + 4];
        var rest = p[o + 5] - age;
        var out = rest < 200 ? clamp(1 - rest / 150, 0, 1) : 0;

        var d = Math.hypot(p[o], p[o + 1] / 0.6);
        var edge = (0.55 * mark * d) / (Math.hypot(p[o], p[o + 1]) || 1);

        var fade = clamp((far - d) / ((far - edge) * 0.34), 0, 1);

        var alpha = p[o + 6] * (1 - out) * fade * Math.min(1, (y - 12) / 12, (h - y) / 12, x / 24, (w - x) / 24);
        var image = images[p[o + 7]];
        if (!image) {
          continue;
        }

        var size = Math.round(image.width * overshoot(Math.min(1, age / 200)));
        if (alpha <= 0 || size <= 0) {
          continue;
        }
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.drawImage(image, Math.round(x * dpr - size / 2), Math.round(y * dpr - size / 2), size, size);
      }
    };

    return {
      canvas: canvas,
      layout: function(width, height, x, y, size, ratio) {
        var fresh = width !== w || size !== mark || ratio !== dpr;
        if (ratio !== dpr) {
          dress(ratio);
        }
        w = width;
        h = height;
        cx = x;
        cy = y;
        mark = size;
        dpr = ratio;
        if (canvas.width !== Math.round(w * dpr)) {
          canvas.width = Math.round(w * dpr);
        }
        if (canvas.height !== Math.round(h * dpr)) {
          canvas.height = Math.round(h * dpr);
        }
        canvas.style.height = h + 'px';
        if (kept >= 0) {
          for (var i = 0; i < n; i++) {
            if (i >= kept || !inside(p[i * STRIDE], p[i * STRIDE + 1])) {
              settle(i * STRIDE);
            }
          }
          kept = -1;

          paint();
        } else if (fresh) {
          respawn();
        }
      },

      carry: function(tones, total) {
        kept = w ? Math.min(count, total) : 0;
        if (total !== count) {
          var q = new Float32Array(total * STRIDE);
          q.set(p.subarray(0, kept * STRIDE));
          p = q;
          count = n = total;
        }
        colors = tones;
        if (dpr) {
          dress(dpr);
        }
      },
      frame: function(dt, spin) {
        if (!w) {
          return;
        }
        step(clamp(dt, 0, 50), spin);
        paint();
      },
      still: function(c) {
        if (!w) {
          return;
        }

        var seed = 0x5eed;
        rand = function() {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        n = Math.min(c, count);
        introAge = Infinity;
        boost = 1;
        respawn();
        for (var t = 0; t < 2000; t += 1000 / 60) {
          step(1000 / 60, 0);
        }
        paint();
        rand = Math.random;
        n = count;
      },
      intro: function() {
        introAge = 0;
      }
    };
  }

  function particleCount(density) {
    var m = /Telegram-Android\/\S+ \([^)]*; (LOW|AVERAGE|HIGH)\)/.exec(navigator.userAgent);
    return Math.max(1, Math.round((m ? (m[1] === 'HIGH' ? 60 : m[1] === 'AVERAGE' ? 40 : 20) : 50) * density));
  }

  var COMPACT_DENSITY = Math.pow(88 / 120, 2);

  var STILL_COUNT = 40;

  var MEDIA = '.pm-mark, .hero-media, .result-media';

  var HERO_ART = '[data-lottie-url*="premium-gift"], [data-lottie-url*="giveaway-results"], [data-lottie-url*="/empty."]';

  var FIELD_HOLD_MS = 2000;
  var heldFields = [];
  var heldTimer = 0;

  var launched = false;

  var continuing = false;

  function dropFields() {
    clearTimeout(heldTimer);
    heldTimer = 0;
    while (heldFields.length) {
      var canvas = heldFields.pop().canvas;
      if (canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
      }
    }
  }

  function mountStage(stage) {

    var marks = stage.querySelectorAll('.pm-mark[data-icon3d]');
    var mark = null;
    for (var k = 0; k < marks.length && !mark; k++) {
      if (marks[k].getClientRects().length) {
        mark = marks[k];
      }
    }
    var media = mark || stage.querySelector('.hero-media, .result-media');
    var anchor = mark || (media && media.classList.contains('fx-field') && media.querySelector(HERO_ART) ? media : null);
    var entry = {
      stage: stage,
      content: stage.querySelector('.fx-stage__content'),
      centre: media,
      mark: mark,
      field: null,
      cy: null,
      seen: typeof IntersectionObserver !== 'function',
      observers: []
    };

    stage.classList.toggle('fx-stage--bare', !anchor);
    if (anchor) {

      var golden = anchor.classList.contains('pm-mark--stars') || stage.classList.contains('fx-stage--stars');
      var density = stage.classList.contains('fx-stage--compact') ? COMPACT_DENSITY : 1;
      var colors = !golden ? FIELD_COLORS.premium : stage.classList.contains('fx-stage--result') ? FIELD_COLORS.starsPaid : FIELD_COLORS.stars;
      var count = particleCount(density);
      var taken = heldFields.shift();
      entry.field = taken || particleField(colors, count);
      if (taken || launched) {
        entry.field.carry(colors, count);

        entry.seen = true;
      }
      stage.insertBefore(entry.field.canvas, stage.firstChild);

      if (!taken && !continuing && !reducedMotion()) {

        var rising = false;
        if (mark && typeof mark.getAnimations === 'function') {
          var runs = mark.getAnimations();
          for (var a = 0; a < runs.length; a++) {
            rising = rising || (runs[a].animationName === 'fx-mark-rise' && runs[a].playState !== 'finished');
          }
        }
        if (rising) {
          var field = entry.field;
          var landed = function(event) {
            if (event.animationName === 'fx-mark-rise') {
              mark.removeEventListener('animationend', landed);
              mark.removeEventListener('animationcancel', landed);
              if (entry.field === field && stages.indexOf(entry) >= 0) {
                field.intro();
              }
            }
          };
          mark.addEventListener('animationend', landed);
          mark.addEventListener('animationcancel', landed);
        } else {
          entry.field.intro();
        }
      }
    }
    layoutStage(entry);
    if (typeof IntersectionObserver === 'function') {
      var seen = new IntersectionObserver(function(entries) {
        entry.seen = !!entries[entries.length - 1].isIntersecting;
        update();
      });
      seen.observe(stage);
      entry.observers.push(seen);
    }
    if (typeof ResizeObserver === 'function') {
      var resize = new ResizeObserver(function() {
        layoutStage(entry);
        layoutLight();
      });
      resize.observe(stage);
      entry.observers.push(resize);
    }
    stages.push(entry);
    return entry;
  }

  function centreContent(content) {
    content.style.paddingTop = '';
    var box = content.getBoundingClientRect();
    var top = box.bottom;
    var bottom = box.top;
    var nodes = content.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];

      if (!node.matches(MEDIA) && (node.closest(MEDIA) || (node.childElementCount && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)'))) {
        continue;
      }
      var r = node.getBoundingClientRect();
      if (r.height) {
        top = Math.min(top, r.top);
        bottom = Math.max(bottom, r.bottom);
      }
    }
    var cs = getComputedStyle(content);
    var drop = Math.floor(((box.height - parseFloat(cs.paddingBottom) - bottom + top) / 2 - top + box.top) / 4) * 4;
    if (drop > 0) {
      content.style.paddingTop = parseFloat(cs.paddingTop) + drop + 'px';
    }
  }

  function layoutStage(entry) {
    var stage = entry.stage;
    if (!stage.isConnected || !stage.offsetWidth) {
      return;
    }
    if (entry.content && stage.classList.contains('fx-stage--fill')) {
      centreContent(entry.content);
    }
    var centre = entry.centre;
    if (!centre || !centre.offsetWidth) {
      return;
    }
    var at = offsetIn(centre, stage);
    var size = centre.offsetWidth;
    var cx = at[0] + size / 2;
    var cy = at[1] + centre.offsetHeight / 2;
    entry.cy = Math.round(cy);
    if (entry.field) {

      var top = Math.max(0, cy - size);

      var dpr = Math.min(window.devicePixelRatio || 1, 3);
      entry.field.canvas.style.top = top + 'px';

      entry.field.layout(stage.offsetWidth, Math.max(0, Math.min(stage.offsetHeight, cy + size) - top), cx, cy - top, Math.min(size, 120), dpr);
      if (reducedMotion()) {
        entry.field.still(STILL_COUNT);
      }
    }
  }

  var STAGE_LIGHT = /^fx-stage--(dark|premium|stars|gift|boost|compact|bare|result)$/;

  var STAGE_ACCENTS = { premium: '92 72 255', stars: '249 176 4', gift: '92 72 255', boost: '90 111 246' };

  var FIRST_STAGE = '.screen > :first-child > .fx-stage:first-child, .screen > .fx-stage:first-child, .screen-banner:empty + * > .fx-stage:first-child, .screen-banner:empty + .fx-stage';
  var light = null;

  function lightBox(el, env) {
    var at = offsetIn(el, env.offsetParent);
    return { top: at[1] - env.offsetTop, left: at[0] - env.offsetLeft, width: el.offsetWidth, height: el.offsetHeight };
  }

  function placeStageLights(layer, boxes, top, lead) {
    var parts = layer.querySelectorAll('.fx-light__stage');
    var i;
    for (i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      var stage = box.entry.stage;
      var part = parts[i] || layer.insertBefore(document.createElement('div'), layer.querySelector('.fx-light__flies'));
      var names = ['fx-light__stage'];
      for (var c = 0; c < stage.classList.length; c++) {
        if (STAGE_LIGHT.test(stage.classList[c])) {
          names.push(stage.classList[c]);
        }
      }
      if (stage.matches(FIRST_STAGE)) {
        names.push('fx-light__stage--first');
      }
      if (part.className !== names.join(' ')) {
        part.className = names.join(' ');
      }
      var variant = /(?:^| )fx-stage--(premium|stars|gift|boost)(?: |$)/.exec(stage.className);
      var s = part.style;
      s.setProperty('--fx-accent', STAGE_ACCENTS[variant ? variant[1] : 'premium']);
      if (box.entry.cy === null) {
        s.removeProperty('--fx-cy');
      } else {
        s.setProperty('--fx-cy', box.entry.cy + 'px');
      }
      s.left = box.left + 'px';
      s.width = box.width + 'px';
      s.height = box.height + 'px';
      s.top = 'calc(var(--pm-top, 0px) + ' + (box.top - top - lead) + 'px)';
      s.removeProperty('right');
    }
    for (i = boxes.length; i < parts.length; i++) {
      layer.removeChild(parts[i]);
    }
  }

  function layoutLight() {
    var l = light;
    if (!l || !l.page.isConnected) {
      return;
    }
    var env = l.env;

    var lead = parseFloat(getComputedStyle(env.parentNode).paddingTop) || 0;
    var boxes = [];
    var top = 0;
    var bottom = 0;
    var i;
    for (i = 0; i < stages.length; i++) {
      if (stages[i].stage.offsetWidth) {
        var box = lightBox(stages[i].stage, env);
        box.entry = stages[i];
        boxes.push(box);
        top = Math.min(top, box.top);
        bottom = Math.max(bottom, box.top + box.height);
      }
    }

    var sheets = l.page.querySelectorAll('.fx-sheet, .neon-field');
    var sheet = null;
    for (i = 0; i < sheets.length && !sheet; i++) {
      if (sheets[i].offsetWidth) {
        sheet = lightBox(sheets[i], env);
      }
    }
    var run = null;
    if (sheet) {
      var page = lightBox(l.page, env);
      var view = document.documentElement;
      run = { top: sheet.top, height: Math.max(0, Math.max(page.top + page.height, env.offsetHeight) - sheet.top), width: view.clientWidth };
      top = Math.min(top, run.top);
      bottom = Math.max(bottom, run.top + run.height);
    }

    var s = l.layer.style;
    s.top = top + 'px';
    s.height = bottom - top + 'px';
    s.removeProperty('bottom');
    placeStageLights(l.layer, boxes, top, lead);
  }

  function mountLight(root) {
    var env = root.querySelector('.fx-env');
    var page = root.querySelector('.screen');
    var layer = env && env.querySelector('.fx-light');
    if (!layer || !page) {
      return;
    }
    light = { env: env, layer: layer, page: page, observer: null };
    layoutLight();
    if (typeof ResizeObserver === 'function') {

      light.observer = new ResizeObserver(layoutLight);
      light.observer.observe(page, { box: 'border-box' });
    }
  }

  var CONFETTI_FOIL = {
    premium: ['#55a5ff', '#7d8bff', '#a767ff', '#c9a6ff', '#ffffff', '#ffd66b'],
    stars: ['#ffc43d', '#ffdc6c', '#ffab2e', '#fff3c4', '#ffffff', '#ff9f1c'],
    giveaway: ['#ef6922', '#e3433c', '#cb3e6d', '#a34cd7', '#8958ff', '#5b79ff', '#4492ff', '#41a6a5', '#3dbd4a', '#ffffff']
  };
  var CONFETTI_BOLT = [1.5, -7.5, -4, 1, -0.5, 1, -1.5, 7.5, 4, -1, 0.5, -1];

  var CONFETTI_BURST = 90;
  var CONFETTI_RAIN = 46;

  var CONFETTI_STRIDE = 13;

  function range(lo, hi) {
    return lo + Math.random() * (hi - lo);
  }

  function effectLayer(host, className, w, h) {
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    if (reducedMotion() || !w || !h || !ctx) {
      return null;
    }
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.className = className;
    canvas.setAttribute('aria-hidden', 'true');
    host.appendChild(canvas);
    return { canvas: canvas, ctx: ctx, dpr: dpr };
  }

  function playEffect(canvas, ctx, draw) {
    var start = performance.now();
    var prev = start;
    var frame = function(now) {
      var dt = Math.min(0.05, Math.max(0, (now - prev) / 1000));
      prev = now;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (draw(dt, (now - start) / 1000) && canvas.isConnected) {
        requestAnimationFrame(frame);
      } else if (canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
      }
    };
    requestAnimationFrame(frame);
  }

  function confetti(host, colors, bolts) {
    var w = window.innerWidth;
    var h = window.innerHeight;
    var out = effectLayer(host, 'fx-confetti', w, h);
    if (!out) {
      return;
    }
    var ctx = out.ctx;
    var dpr = out.dpr;
    var mark = host.querySelector(MEDIA);
    var from = mark ? mark.getBoundingClientRect() : null;
    var ox = from ? from.left + from.width / 2 : w / 2;
    var oy = from ? from.top + from.height / 2 : h * 0.4;
    var count = CONFETTI_BURST + CONFETTI_RAIN;
    var p = new Float32Array(count * CONFETTI_STRIDE);
    for (var i = 0; i < count; i++) {
      var thrown = i < CONFETTI_BURST;
      var a = range(0, Math.PI * 2);

      var v = thrown ? (240 + Math.pow(Math.random(), 0.55) * 860) * Math.min(1.2, h / 760) : 0;
      p.set([
        thrown ? ox : range(0, w), thrown ? oy : range(-0.5 * h, -20),
        thrown ? Math.cos(a) * v : range(-30, 30), thrown ? Math.sin(a) * v - 260 : range(60, 150),
        range(0, Math.PI * 2), range(-6, 6), range(0, Math.PI * 2), range(5, 13), range(0.6, 1.5),

        i % 5 < (bolts ? 2 : 3) ? 0 : i % 5 === (bolts ? 2 : 3) ? 1 : 2, Math.floor(Math.random() * colors.length),
        thrown ? range(0, 0.08) : range(0.3, 1.3), thrown ? range(2.2, 3.6) : range(3, 4.4)
      ], i * CONFETTI_STRIDE);
    }

    var sign = function(r) {
      for (var k = 0; k < (bolts ? CONFETTI_BOLT.length / 2 : 8); k++) {
        if (bolts) {
          ctx[k ? 'lineTo' : 'moveTo'](CONFETTI_BOLT[2 * k], CONFETTI_BOLT[2 * k + 1]);
        } else {
          var reach = k % 2 ? r * 0.4 : r;
          var at = k * Math.PI / 4;
          ctx[k ? 'lineTo' : 'moveTo'](Math.cos(at) * reach, Math.sin(at) * reach);
        }
      }
      ctx.closePath();
    };
    playEffect(out.canvas, ctx, function(dt, age) {
      var air = Math.exp(-1.9 * dt);
      var alive = false;
      for (var o = 0, n = 0; o < p.length; o += CONFETTI_STRIDE, n++) {
        var lived = age - p[o + 11];
        if (lived < 0) {
          alive = true;
          continue;
        }
        if (lived > p[o + 12] || p[o + 1] > h + 40) {
          continue;
        }
        alive = true;
        var depth = p[o + 8];

        p[o + 2] = p[o + 2] * air + Math.cos(p[o + 6] * 0.5 + n) * 70 * depth * dt;
        p[o + 3] = p[o + 3] * air + 520 * depth * dt;
        p[o] += p[o + 2] * dt;
        p[o + 1] += p[o + 3] * dt;
        p[o + 4] += p[o + 5] * dt;
        p[o + 6] += p[o + 7] * dt;
        var face = Math.cos(p[o + 6]);
        var alpha = Math.min(1, lived / 0.1, (p[o + 12] - lived) / 0.6, (h + 40 - p[o + 1]) / 80);
        if (alpha <= 0) {
          continue;
        }
        var size = depth * dpr;
        var cos = Math.cos(p[o + 4]);
        var sin = Math.sin(p[o + 4]);

        var tall = Math.max(0.14, Math.abs(face));
        ctx.setTransform(cos * size, sin * size, -sin * size * tall, cos * size * tall, p[o] * dpr, p[o + 1] * dpr);
        ctx.beginPath();
        if (p[o + 9] === 0) {
          ctx.rect(-2.5, -6, 5, 12);
        } else if (p[o + 9] === 1) {
          ctx.arc(0, 0, 4, 0, Math.PI * 2);
        } else {
          sign(6.5);
        }
        ctx.globalAlpha = alpha;
        ctx.fillStyle = colors[p[o + 10]];
        ctx.fill();

        if (face < 0) {
          ctx.globalAlpha = alpha * 0.3;
          ctx.fillStyle = '#000';
          ctx.fill();
        } else if (face > 0.9) {
          ctx.globalAlpha = alpha * (face - 0.9) * 5;
          ctx.fillStyle = '#fff';
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      return alive;
    });
  }

  var BURST_COUNT = 40;

  var BURST_STRIDE = 9;

  function burst(host, colors) {
    var box = host.getBoundingClientRect();
    var out = effectLayer(host, 'fx-burst', box.width, box.height);
    if (!out) {
      return;
    }
    var ctx = out.ctx;
    var dpr = out.dpr;
    if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }
    var mark = host.querySelector(MEDIA);
    var from = mark ? mark.getBoundingClientRect() : null;
    var ox = from ? from.left + from.width / 2 - box.left : box.width / 2;
    var oy = from ? from.top + from.height / 2 - box.top : box.height * 0.4;

    var images = [];
    for (var c = 0; c < colors.length; c++) {
      for (var k = 1; k < SPRITE_SIZES.length; k++) {
        images.push(sprite(colors[c], SPRITE_SIZES[k], dpr));
      }
    }
    var p = new Float32Array(BURST_COUNT * BURST_STRIDE);
    for (var i = 0; i < BURST_COUNT; i++) {
      var a = Math.random() * Math.PI * 2;
      var v = 160 + Math.pow(Math.random(), 0.6) * 640;
      p.set([ox, oy, Math.cos(a) * v, Math.sin(a) * v - 220, a, (Math.random() - 0.5) * 12, 1 + Math.random(), 0.8 + 0.4 * Math.random(), i % images.length], i * BURST_STRIDE);
    }
    playEffect(out.canvas, ctx, function(dt, age) {
      var drag = Math.exp(-1.8 * dt);
      for (var o = 0; o < p.length; o += BURST_STRIDE) {
        p[o + 2] *= drag;
        p[o + 3] = p[o + 3] * drag + 900 * dt;
        p[o] += p[o + 2] * dt;
        p[o + 1] += p[o + 3] * dt;
        p[o + 4] += p[o + 5] * dt;
        var t = age / p[o + 7];
        if (t >= 1) {
          continue;
        }
        var image = images[p[o + 8]];
        var s = p[o + 6] * (1 - 0.3 * t);
        var cos = Math.cos(p[o + 4]) * s;
        var sin = Math.sin(p[o + 4]) * s;
        ctx.globalAlpha = t < 0.55 ? 1 : (1 - t) / 0.45;
        ctx.setTransform(cos, sin, -sin, cos, p[o] * dpr, p[o + 1] * dpr);
        ctx.drawImage(image, -image.width / 2, -image.height / 2);
      }
      return age < 1.2;
    });
  }

  var BURST_AFTER_MS = 160;
  var burstTimer = 0;

  function landing(mark) {
    var wait = BURST_AFTER_MS;
    var runs = mark && typeof mark.getAnimations === 'function' ? mark.getAnimations() : [];
    for (var i = 0; i < runs.length; i++) {
      var timing = runs[i].effect && runs[i].effect.getComputedTiming ? runs[i].effect.getComputedTiming() : null;
      if (timing && !runs[i].animationName && isFinite(timing.endTime)) {
        wait = Math.max(wait, timing.endTime - (runs[i].currentTime || 0));
      }
    }
    return wait;
  }

  var loops = [];
  var loopRaf = 0;
  var loopLast = 0;

  function loopTick(now) {
    loopRaf = requestAnimationFrame(loopTick);
    var dt = loopLast ? Math.min(now - loopLast, 100) : 0;
    loopLast = now;
    for (var i = 0; i < loops.length; i++) {
      var loop = loops[i];

      if (!appActive || !loop.box.classList.contains('is-ready')) {
        continue;
      }
      loop.age += dt;
      if (loop.age >= loop.period) {
        loop.age = 0;
        loop.box.dispatchEvent(new Event('click'));
      }
    }
  }

  function mountLoops(root) {
    var boxes = root.querySelectorAll('[data-lottie-loop]');
    for (var i = 0; i < boxes.length; i++) {
      var period = parseInt(boxes[i].getAttribute('data-lottie-loop'), 10);
      if (period > 0) {
        boxes[i].setAttribute('data-haptic', 'none');
        loops.push({ box: boxes[i], period: period, age: 0 });
      }
    }
    if (loops.length) {
      loopRaf = requestAnimationFrame(loopTick);
    }
  }

  function countDuration(from, to) {
    var d = Math.abs(to - from);
    return Math.round(300 + 300 * clamp(Math.log10(Math.max(d, 1)) / 4, 0, 1));
  }

  function countUp(el, to, format, from) {
    el.classList.add('fx-count');
    if (reducedMotion() || from === to) {
      el.textContent = format(to);
      return;
    }
    var duration = countDuration(from, to);
    var start = performance.now();
    var shown = '';
    var raf = 0;
    var show = function(text) {
      if (text !== shown) {
        el.textContent = shown = text;
      }
    };
    var stop = function() {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
    var step = function(now) {
      var t = clamp((now - start) / duration, 0, 1);
      show(format(Math.round(from + (to - from) * easeOutCubic(t))));
      if (now - start < duration) {
        raf = requestAnimationFrame(step);
      } else {
        stop();
      }
    };

    var timer = setTimeout(function() {
      stop();
      show(format(to));
    }, duration + 100);
    step(start);
  }

  function countFormat(to, text) {
    var group = /\d(\D+)\d{3}(?!\d)/.exec(text);
    return function(v) {
      return v === to ? text : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, group ? group[1] : '');
    };
  }

  var shownCounts = {};

  function mountCounts(root) {
    var nodes = root.querySelectorAll('[data-count]');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var to = parseInt(node.getAttribute('data-count'), 10);
      if (isNaN(to)) {
        continue;
      }
      var screen = node.closest('.screen');
      var key = (screen ? screen.getAttribute('data-route') : '') + ' ' + i;
      var from = shownCounts[key];
      shownCounts[key] = to;
      if (from !== undefined && from !== to) {
        countUp(node.querySelector('.stars-text') || node, to, countFormat(to, node.getAttribute('data-count-text') || String(to)), from);
      }
    }
  }

  var ENTRANCE_MAX_MS = 2000;
  var entranceTimer = 0;

  function endEntrance(root) {
    var doc = root.ownerDocument || root;
    var running = typeof doc.getAnimations === 'function' ? doc.getAnimations() : [];
    for (var i = 0; i < running.length; i++) {
      var name = running[i].animationName;
      if (typeof name === 'string' && (name === 'fx-stagger' || name.indexOf('fx-in-') === 0) && running[i].playState !== 'finished') {
        running[i].cancel();
      }
    }
  }

  function mountEntrance(root) {
    if (document.visibilityState === 'hidden') {
      endEntrance(root);
    } else {
      entranceTimer = setTimeout(function() {
        endEntrance(root);
      }, ENTRANCE_MAX_MS);
    }
  }

  var ROLL_MS = 320;
  var ROLL_STILL_MS = 200;

  var ROLL_SIDE = '-8px';
  var rolls = [];

  function rollFrame(u, height, still) {
    var out = Math.min(Math.abs(u), 1);
    if (still) {
      return {opacity: Math.max(0, 1 - 2 * out)};
    }
    var cut = out * height + 'px';
    return {
      transform: 'translateY(' + u * height + 'px)',
      opacity: 1 - out,
      clipPath: u < 0 ? 'inset(' + cut + ' ' + ROLL_SIDE + ' 0 ' + ROLL_SIDE + ')' : 'inset(0 ' + ROLL_SIDE + ' ' + cut + ' ' + ROLL_SIDE + ')'
    };
  }

  function rollFrames(a, b, height, still) {
    var turns = still ? [0.5, 0, -0.5] : [1, 0, -1];
    var frames = [rollFrame(a, height, still)];
    frames[0].offset = 0;
    for (var i = 0; i < turns.length; i++) {
      if (turns[i] < a && turns[i] > b) {
        var frame = rollFrame(turns[i], height, still);
        frame.offset = (a - turns[i]) / (a - b);
        frames.push(frame);
      }
    }
    var last = rollFrame(b, height, still);
    last.offset = 1;
    frames.push(last);
    return frames;
  }

  function rollProgress(animation) {
    var progress = animation.effect.getComputedTiming().progress;
    return progress === null ? 1 : progress;
  }

  function endRoll(state) {
    var at = rolls.indexOf(state);
    if (at < 0) {
      return;
    }
    rolls.splice(at, 1);
    clearTimeout(state.timer);
    for (var i = 0; i < state.copies.length; i++) {
      if (state.copies[i].parentNode) {
        state.copies[i].parentNode.removeChild(state.copies[i]);
      }
    }
    state.box.classList.toggle('fx-rolling', !!state.box.querySelector('.fx-drum-copy'));
    for (var j = 0; j < state.all.length; j++) {
      state.all[j].cancel();
    }
  }

  function roll(line, change, timing) {
    var state = null;
    for (var r = 0; r < rolls.length; r++) {
      if (rolls[r].line === line) {
        state = rolls[r];
      }
    }
    if (typeof line.animate !== 'function' || document.visibilityState === 'hidden' || document.documentElement.classList.contains('fx-snap')) {
      if (state) {
        endRoll(state);
      }
      change();
      return 0;
    }
    var still = reducedMotion();
    var from = 0;
    var pace = 0;
    var copies = [];
    if (state) {

      var span = state.to - state.from;
      var now = state.live.currentTime || 0;
      var done = rollProgress(state.live);
      var back = Math.min(now, 16);
      state.live.currentTime = now - back;
      pace = back ? (done - rollProgress(state.live)) * span / back : 0;
      from = state.from + span * done;
      copies = state.copies;
      state.copies = [];
      endRoll(state);

      while (copies.length && from >= 1) {
        var gone = copies.shift();
        gone.parentNode.removeChild(gone);
        from -= 1;
      }
    }
    var box = line.getBoundingClientRect();
    var copy = line.cloneNode(true);
    copy.classList.add('fx-drum-copy');
    copy.setAttribute('aria-hidden', 'true');
    copy.style.width = box.width + 'px';
    line.parentNode.appendChild(copy);
    var spots = [];
    var i;
    for (i = 0; i < copies.length; i++) {
      spots.push(copies[i].getBoundingClientRect());
    }
    spots.push(box);
    copies.push(copy);
    change();

    var moved = [];
    for (i = 0; i < copies.length; i++) {
      moved.push(copies[i].getBoundingClientRect());
    }
    for (i = 0; i < copies.length; i++) {
      copies[i].style.left = (parseFloat(copies[i].style.left) || 0) + spots[i].left - moved[i].left + 'px';
      copies[i].style.top = (parseFloat(copies[i].style.top) || 0) + spots[i].top - moved[i].top + 'px';
    }
    var to = copies.length;

    var duration = still ? ROLL_STILL_MS : timing ? timing.duration : ROLL_MS * (1 + to - from) / 2;
    var delay = timing ? timing.delay : 0;

    var slope = pace * duration / (to - from);
    var handle = 0.65 - 0.175 * Math.min(slope, 2);
    var run = {
      delay: delay,
      duration: duration,
      easing: still ? 'linear' : 'cubic-bezier(' + handle.toFixed(3) + ', ' + Math.min(slope * handle, 1).toFixed(3) + ', 0.35, 1)',
      fill: 'both'
    };

    var next = {line: line, box: line.parentNode, copies: copies, from: from, to: to, all: [], live: null, timer: 0};
    next.box.classList.add('fx-rolling');
    for (i = 0; i <= to; i++) {
      next.all.push((i < to ? copies[i] : line).animate(rollFrames(i - from, i - to, box.height, still), run));
    }
    next.live = next.all[to];
    next.live.onfinish = function() {
      endRoll(next);
    };

    next.timer = setTimeout(function() {
      endRoll(next);
    }, delay + duration + 100);
    rolls.push(next);
    return delay + duration;
  }

  var barLabel = null;

  function mountBar(root) {
    var was = barLabel ? barLabel.textContent : '';
    var all = root.querySelectorAll('.cta-bar .cta-button .cta-label');
    var label = null;
    for (var i = 0; i < all.length && !label; i++) {
      if (all[i].getClientRects().length) {
        label = all[i];
      }
    }
    barLabel = label;
    if (!label || !was || was === label.textContent || !label.closest('.cta-bar.is-kept') || document.documentElement.classList.contains('fx-snap')) {
      return;
    }
    var text = label.textContent;
    label.textContent = was;
    roll(label.parentNode, function() {
      label.textContent = text;
    });
  }

  var labelWatch = null;

  function mountLabel(root) {
    var label = root.querySelector('.home--paywall .cta-button .cta-label');
    if (!label || typeof MutationObserver !== 'function') {
      return;
    }
    var shown = label.textContent;
    labelWatch = new MutationObserver(function(records, observer) {
      var text = label.textContent;
      if (text === shown) {
        return;
      }

      label.textContent = shown;
      shown = text;
      roll(label.parentNode, function() {
        label.textContent = text;
      });

      observer.takeRecords();
    });
    labelWatch.observe(label, {childList: true, characterData: true, subtree: true});
  }

  var EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)';
  var PATH_MS = 5000;

  var PATH_CLEAR_MS = 800;
  var path = null;

  function pathLayer(host, name, count) {
    var layer = document.createElement('i');
    layer.className = name;
    for (var i = 0; i < (count || 1); i++) {
      layer.appendChild(document.createElement('i'));
    }
    host.appendChild(layer);
    return layer;
  }

  function mountFlow(root) {
    var runs = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
    var buttons = root.querySelectorAll('.cta-button--premium');
    var fills = root.querySelectorAll('.cell--plan.plan-emphasis--strong .plan-fill');
    var i;
    for (i = 0; i < buttons.length; i++) {
      if (!buttons[i].querySelector(':scope > .fx-flow')) {
        buttons[i].insertBefore(pathLayer(buttons[i], 'fx-flow'), buttons[i].firstChild);
      }
    }
    for (i = 0; i < fills.length; i++) {
      var fill = fills[i];
      if (fill.querySelector(':scope > .fx-ring')) {
        continue;
      }
      var was = null;
      for (var j = 0; j < runs.length; j++) {
        var effect = runs[j].effect;
        if (runs[j].animationName === 'fx-in-open' && effect && effect.target === fill && effect.pseudoElement === '::after') {
          was = runs[j];
        }
      }

      var at = was ? was.currentTime : null;
      var ring = pathLayer(fill, 'fx-ring');
      fill.classList.add('has-flow');
      var now = typeof ring.getAnimations === 'function' ? ring.getAnimations() : [];
      for (var k = 0; k < now.length; k++) {
        if (now[k].animationName !== 'fx-in-open') {
          continue;
        }
        if (!was) {
          now[k].finish();
        } else if (at !== null) {
          now[k].currentTime = at;
        }
      }
    }
  }

  function pathOpen() {
    return appActive && document.visibilityState !== 'hidden' && !reducedMotion() && !document.documentElement.classList.contains('fx-snap');
  }

  function charging() {
    for (var i = 0; i < path.live.length; i++) {
      if (path.live[i].playState !== 'finished' && path.live[i].playState !== 'idle') {
        return true;
      }
    }
    return false;
  }

  function endCharge() {
    for (var i = 0; i < path.live.length; i++) {
      path.live[i].cancel();
    }
    path.live = [];
    path.lights = [];
  }

  function lit(animation) {
    path.live.push(animation);
    path.lights.push(animation);
  }

  var COMET_OUT_MS = 300;

  function onPathChange() {
    if (!path || !path.tile || !path.lights.length || path.tile.querySelector('.cell-input:checked')) {
      return;
    }
    var lights = path.lights;
    var layer = path.comet;
    path.lights = [];
    var drop = function() {
      for (var i = 0; i < lights.length; i++) {
        lights[i].cancel();
      }
    };
    if (!layer || typeof layer.animate !== 'function') {
      drop();
      return;
    }

    var glint = path.glint;
    var layerFrom = getComputedStyle(layer).opacity;
    var glintFrom = glint && getComputedStyle(glint).opacity;
    for (var i = 0; i < lights.length; i++) {
      var effect = lights[i].effect;
      if (effect && (effect.target === layer || effect.target === glint) && 'opacity' in effect.getKeyframes()[0]) {
        lights[i].cancel();
      }
    }
    var fade = layer.animate([{opacity: layerFrom}, {opacity: 0}], {duration: COMET_OUT_MS, easing: EASE_IN_OUT, fill: 'forwards'});
    lights.push(fade);
    path.live.push(fade);
    if (glint) {
      var dim = glint.animate([{opacity: glintFrom}, {opacity: 0}], {duration: COMET_OUT_MS, easing: EASE_IN_OUT, fill: 'forwards'});
      lights.push(dim);
      path.live.push(dim);
    }
    fade.onfinish = drop;
  }

  var COMET_MS = 1500;

  var COMET_HOME = 0.86;

  var COMET_TAIL = 200;
  var COMET_LIT = 0.94;

  var COMET_STROKES = 96;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  function cometLayer(tile) {
    if (!document.createElementNS) {
      return null;
    }
    var layer = document.createElementNS(SVG_NS, 'svg');
    layer.setAttribute('class', 'fx-comet');
    layer.setAttribute('aria-hidden', 'true');

    for (var i = 0; i <= COMET_STROKES; i++) {
      layer.appendChild(document.createElementNS(SVG_NS, 'path'));
    }
    tile.insertBefore(layer, tile.querySelector('.plan-tab'));
    return layer;
  }

  function runComet(box, delay) {
    var spark = path.spark;
    var layer = path.comet;
    var strokes = layer ? layer.childNodes : [];
    var back = getComputedStyle(path.tile).direction === 'rtl';
    if (strokes.length && typeof strokes[0].getTotalLength === 'function') {
      var w = box.width;
      var h = box.height;
      var r = parseFloat(getComputedStyle(path.tile).borderTopLeftRadius) || 16;
      var x0 = spark ? spark.getBoundingClientRect().left + spark.offsetWidth / 2 - box.left : r;
      var a = r - 1;
      var arc = ' A' + a + ' ' + a + ' 0 0 ' + (back ? 1 : 0) + ' ';

      var near = back ? w : 0;
      var far = w - near;
      var turn = back ? -1 : 1;
      var line = 'M' + x0 + ' 1 H' + (near + turn * r) + arc + (near + turn) + ' ' + r + ' V' + (h - r) + arc + (near + turn * r) + ' ' + (h - 1) +
        ' H' + (far - turn * r) + arc + (far - turn) + ' ' + (h - r) + ' V' + r + arc + (far - turn * r) + ' 1 H' + x0;
      strokes[0].setAttribute('d', line);
      var lap = strokes[0].getTotalLength();
      if (lap > 0) {
        var count = strokes.length - 1;
        var tail = Math.min(COMET_TAIL, lap / 3);
        var gap = lap * 2;

        for (var i = 0; i < count; i++) {
          strokes[i].setAttribute('d', line);
          strokes[i].style.strokeDasharray = tail * Math.sqrt(1 - Math.sqrt((i + 0.5) / count)) + ' ' + gap;
          strokes[i].style.strokeOpacity = COMET_LIT / (count - COMET_LIT * i);
        }
        strokes[count].setAttribute('d', line);
        strokes[count].style.strokeDasharray = '0.5 ' + gap;
        lit(layer.animate(
          [{strokeDashoffset: -lap}, {strokeDashoffset: 0, offset: COMET_HOME}, {strokeDashoffset: tail}],
          {delay: delay, duration: COMET_MS, easing: EASE_IN_OUT}
        ));
        lit(layer.animate(
          [{opacity: 0}, {opacity: 1, offset: 0.05}, {opacity: 1, offset: 0.93}, {opacity: 0}],
          {delay: delay, duration: COMET_MS}
        ));
      }
    }
    if (spark) {
      var ink = getComputedStyle(spark).backgroundColor;
      lit(spark.animate(
        [{transform: 'scale(1)', backgroundColor: ink}, {transform: 'scale(1.8)', backgroundColor: '#fff', offset: 0.3}, {transform: 'scale(1)', backgroundColor: ink}],
        {delay: delay, duration: 520, easing: 'ease-out'}
      ));
    }

    var glint = path.glint;
    if (glint && spark && lap > 0) {
      var tab = glint.parentNode.getBoundingClientRect();
      var half = glint.firstChild.offsetWidth / 2;
      var star = x0 + box.left - tab.left;
      if (back) {
        star = tab.width - star;
      }
      var way = star < tab.width / 2 ? 0 : lap;
      var before = 'translateX(' + (back ? tab.width : -2 * half) + 'px)';
      var after = 'translateX(' + (back ? -2 * half : tab.width) + 'px)';
      lit(glint.animate([{opacity: 1}, {opacity: 1}], {delay: delay, duration: COMET_MS}));
      lit(glint.firstChild.animate([
        {transform: before, offset: 0},
        {transform: before, offset: clamp((way - half - star) * COMET_HOME / lap, 0, 1)},
        {transform: after, offset: clamp((way + tab.width + half - star) * COMET_HOME / lap, 0, 1)},
        {transform: after, offset: 1}
      ], {delay: delay, duration: COMET_MS, easing: EASE_IN_OUT}));
    }
  }

  function charge(delay, onward) {
    if (!path || !pathOpen() || charging()) {
      return;
    }
    path.live = [];
    path.lights = [];
    if (path.tile && (path.always || path.tile.querySelector('.cell-input:checked'))) {
      var tile = path.tile.getBoundingClientRect();
      var floor = path.bar ? path.bar.getBoundingClientRect().top : window.innerHeight;
      if (tile.top >= 0 && tile.bottom <= floor) {
        runComet(tile, delay);
      }
    }
    if (onward && path.band && path.button.getAttribute('aria-disabled') !== 'true' && !path.button.classList.contains('is-busy')) {
      var width = path.button.offsetWidth;
      var half = path.band.firstChild.offsetWidth / 2;
      var back = getComputedStyle(path.button).direction === 'rtl';
      var enter = 'translateX(' + ((back ? width + half : -half) - half) + 'px)';
      var leave = 'translateX(' + ((back ? -half : width + half) - half) + 'px)';

      path.live.push(
        path.band.animate([{opacity: 1}, {opacity: 1}], {delay: delay, duration: COMET_MS}),
        path.band.firstChild.animate(
          [{transform: enter}, {transform: leave, offset: COMET_HOME}, {transform: leave}],
          {delay: delay, duration: COMET_MS, easing: 'linear'}
        )
      );
    }
    armPath();
  }

  function beat() {
    armPath();
    if (document.querySelector('.is-pressed') || rolls.length || performance.now() - path.changed < PATH_CLEAR_MS) {
      return;
    }
    charge(0, true);
  }

  function armPath() {
    clearTimeout(path.timer);
    path.timer = pathOpen() ? setTimeout(beat, PATH_MS) : 0;
  }

  function refreshPath() {
    if (!path) {
      return;
    }
    if (!pathOpen()) {
      endCharge();
    }
    armPath();
  }

  function mountPath(root) {
    var plan = root.querySelector('.cell--plan.plan-emphasis--strong');
    var tile = plan || root.querySelector('.pack-tile.plan-emphasis--strong:not([hidden])');
    var button = root.querySelector('.cta-bar .cta-button:not(.cta-button--glass)');
    var tab = tile ? tile.querySelector('.plan-tab') : null;
    var host = tile || button;
    if (!host || typeof host.animate !== 'function') {
      return;
    }
    path = {
      tile: tile,
      button: button,
      bar: root.querySelector('.cta-bar'),
      spark: tile ? tile.querySelector('.plan-tab-spark') : null,
      comet: tile ? cometLayer(tile) : null,
      glint: tab ? pathLayer(tab, 'fx-band') : null,
      liquid: button && button.classList.contains('cta-button--premium') ? pathLayer(button, 'fx-liquid', 3) : null,
      band: button ? pathLayer(button, 'fx-band') : null,
      always: !plan,
      live: [],
      lights: [],
      timer: 0,
      changed: 0
    };

    if (plan) {
      document.addEventListener('change', onPathChange);
    }
    armPath();
  }

  function unmountPath() {
    if (!path) {
      return;
    }
    clearTimeout(path.timer);
    endCharge();
    document.removeEventListener('change', onPathChange);
    var layers = [path.comet, path.glint, path.liquid, path.band];
    for (var i = 0; i < layers.length; i++) {
      if (layers[i] && layers[i].parentNode) {
        layers[i].parentNode.removeChild(layers[i]);
      }
    }
    path = null;
  }

  var WAS_HOLD_MS = 300;
  var WAS_ROLL_MS = 520;

  var WAS_STRIKE_MS = 300;
  var WAS_MOVE_AFTER_MS = 120;
  var WAS_MOVE_MS = 380;
  var WAS_SWAP_MS = 60;

  function wasGhost(rate, was, hold) {
    var from = rate.getBoundingClientRect();
    var to = was.getBoundingClientRect();
    if (!from.width || !to.width || Math.abs(to.top + to.height / 2 - from.top - from.height / 2) > from.height / 2) {
      return null;
    }
    var ghost = rate.cloneNode(true);
    ghost.classList.add('fx-drum-copy', 'fx-was-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    rate.parentNode.appendChild(ghost);
    var at = ghost.getBoundingClientRect();
    ghost.style.left = from.left - at.left + 'px';
    ghost.style.top = from.top - at.top + 'px';
    var bar = document.createElement('i');
    bar.className = 'fx-was-bar';
    ghost.appendChild(bar);
    var mine = getComputedStyle(ghost);
    var its = getComputedStyle(was);
    var words = document.createRange();
    words.selectNodeContents(was);
    var spacing = function(value) {
      return value === 'normal' ? '0px' : value;
    };
    var leave = hold + WAS_MOVE_AFTER_MS;

    var back = mine.direction === 'rtl' ? '50%' : '-50%';
    var on = mine.direction === 'rtl' ? '-50%' : '50%';
    bar.animate([
      {transform: 'rotate(-8deg) translateX(' + back + ') scaleX(0) translateX(' + on + ')'},
      {transform: 'rotate(-8deg) translateX(' + back + ') scaleX(1) translateX(' + on + ')'}
    ], {delay: hold, duration: WAS_STRIKE_MS, easing: EASE_IN_OUT, fill: 'backwards'});

    var endX = to.left + to.width / 2 - from.left - words.getBoundingClientRect().width / 2;
    var endY = to.top + to.height / 2 - from.top - to.height / 2;
    ghost.animate([
      {
        transform: 'translate(0px, 0px)', color: mine.color, fontSize: mine.fontSize, lineHeight: mine.lineHeight,
        fontWeight: mine.fontWeight, letterSpacing: spacing(mine.letterSpacing)
      },
      {
        transform: 'translate(' + endX.toFixed(2) + 'px, ' + endY.toFixed(2) + 'px)', color: its.color, fontSize: its.fontSize,
        lineHeight: its.lineHeight, fontWeight: its.fontWeight, letterSpacing: spacing(its.letterSpacing)
      }
    ], {delay: leave, duration: WAS_MOVE_MS, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards'});
    var gone = function() {
      if (ghost.parentNode) {
        ghost.parentNode.removeChild(ghost);
      }
    };
    ghost.animate([{opacity: 1}, {opacity: 0}], {delay: leave + WAS_MOVE_MS, duration: WAS_SWAP_MS, fill: 'forwards'}).onfinish = gone;

    setTimeout(gone, leave + WAS_MOVE_MS + WAS_SWAP_MS + 200);
    return ghost;
  }
  var planGroups = [];

  function dropHold(rate) {
    var drop = parseFloat(getComputedStyle(rate).getPropertyValue('--fx-drop'));
    var runs = drop && typeof rate.getAnimations === 'function' ? rate.getAnimations() : [];
    for (var i = 0; i < runs.length; i++) {
      if (runs[i].animationName === 'fx-in-roll') {
        return Math.max(WAS_HOLD_MS, drop - (runs[i].currentTime || 0));
      }
    }
    return WAS_HOLD_MS;
  }

  function figuresBetween(wasText, nowText) {
    return wasText === nowText ? [] : [wasText];
  }

  function writes(el, text) {
    return function() {
      el.textContent = text;
    };
  }

  function wasNow(rate) {
    var was = rate.parentNode.querySelector('.plan-was');
    var now = rate.textContent;
    var figures = was ? figuresBetween(was.textContent, now) : [];

    var room = rate.getBoundingClientRect().width + 0.5;
    var strip = [];
    for (var i = 0; i < figures.length; i++) {
      rate.textContent = figures[i];
      if (rate.getBoundingClientRect().width <= room) {
        strip.push(figures[i]);
      } else if (!i) {
        break;
      }
    }
    rate.textContent = now;
    var hold = dropHold(rate);
    var landed = hold;
    if (strip.length) {
      rate.textContent = strip[0];

      var ghost = wasGhost(rate, was, hold);
      for (i = 1; i <= strip.length; i++) {
        landed = roll(rate, writes(rate, i < strip.length ? strip[i] : now), {delay: hold, duration: WAS_ROLL_MS});
      }

      var runs = rate.parentNode.classList.contains('fx-rolling') && typeof rate.getAnimations === 'function' ? rate.getAnimations() : [];
      for (var r = 0; r < runs.length; r++) {
        if (runs[r].animationName === 'fx-in-roll') {
          runs[r].cancel();
        }
      }
      var first = rate.parentNode.querySelector('.fx-drum-copy:not(.fx-was-ghost)');
      if (first && ghost) {
        first.style.visibility = 'hidden';
      }
    }
    if (path && path.tile && path.tile.contains(rate)) {
      charge(landed, false);
    }
  }

  function onPlanMotion(event) {
    var el = event.target;
    if (event.type === 'animationstart' && event.animationName === 'fx-in-roll') {
      wasNow(el);
    } else if (event.type === 'animationend' && event.animationName === 'fx-in-slide' && path && path.tile && el === path.tile && getComputedStyle(path.tile.querySelector('.plan-rate')).animationName.indexOf('fx-in-roll') < 0) {

      charge(0, false);
    }
  }

  function endWasNow(event) {
    var group = event.currentTarget;
    var ghosts = group.querySelectorAll('.fx-was-ghost');
    for (var g = 0; g < ghosts.length; g++) {
      ghosts[g].parentNode.removeChild(ghosts[g]);
    }
    for (var r = rolls.length - 1; r >= 0; r--) {
      if (group.contains(rolls[r].line)) {
        endRoll(rolls[r]);
      }
    }
    var running = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
    for (var i = 0; i < running.length; i++) {
      var name = running[i].animationName;
      var el = running[i].effect && running[i].effect.target;
      if (typeof name !== 'string' || name.indexOf('fx-in-') !== 0 || !el || !group.contains(el)) {
        continue;
      }
      if (!el.matches('.plan-was, .plan-rate, .plan-unit')) {

        if (el.matches('.plan-tab, .plan-fill, .fx-ring, .cell-check, .cell-check .icon') && running[i].currentTime < running[i].effect.getTiming().delay) {
          running[i].cancel();
        }
        continue;
      }
      running[i].cancel();
    }

    if (path && path.live.length && path.live[0].currentTime < path.live[0].effect.getTiming().delay) {
      endCharge();
    }
  }

  function onPlanChange(event) {
    if (!path) {
      return;
    }
    path.changed = performance.now();
    if (event.target.checked && path.tile && path.tile.contains(event.target)) {
      charge(0, false);
    }
  }

  var unlocked = null;

  var ROW_DRIFT = [-10, -16, -22];
  var ROW_GAIN = [0.85, 1, 1.15];

  var ROW_EASE_S = 0.7;
  var ROW_TAP_PX = 8;

  var LENS_PX = 120;
  var LENS_UP = 0.25;
  var LENS_EASE_S = 0.12;
  var CLOUD_MS = 5000;
  var CLOUD_OUT_MS = 160;

  var CLOUD_GAP = 9;
  var CLOUD_TIP = 18;
  var CLOUD_EDGE = 8;

  var CLOUD_LEAST = 64;

  function cloudHush() {
    var said = unlocked && unlocked.said;
    if (!said) {
      return;
    }
    unlocked.said = null;
    clearTimeout(said.timer);
    said.cloud.classList.remove('is-open');
    setTimeout(function() {
      if (said.cloud.parentNode) {
        said.cloud.parentNode.removeChild(said.cloud);
      }
    }, CLOUD_OUT_MS);
  }

  function cloudSay(tile, place, under) {
    var section = unlocked.host || unlocked.strip.closest('.section');
    var name = tile.getAttribute('data-perk-title');
    var text = tile.getAttribute('data-perk-text');
    if (!section || !name) {
      return;
    }
    var cloud = document.createElement('div');
    cloud.className = 'perk-bubble';
    var head = document.createElement('span');
    head.className = 'perk-bubble-title';
    head.textContent = name;
    cloud.appendChild(head);
    if (text) {
      var line = document.createElement('span');
      line.className = 'perk-bubble-text';
      line.textContent = text;
      cloud.appendChild(line);
    }
    section.appendChild(cloud);

    var tall = cloud.offsetHeight;
    var wide = Math.ceil(parseFloat(getComputedStyle(cloud).width) || cloud.offsetWidth);
    var narrow = Math.min(wide, CLOUD_LEAST);

    var spills = function() {
      for (var c = 0; c < cloud.children.length; c++) {
        if (cloud.children[c].scrollWidth > cloud.children[c].clientWidth) {
          return true;
        }
      }
      return false;
    };
    while (wide - narrow > 1) {
      var tried = (narrow + wide) >> 1;
      cloud.style.width = tried + 'px';
      if (cloud.offsetHeight > tall || spills()) {
        narrow = tried;
      } else {
        wide = tried;
      }
    }
    cloud.style.width = wide + 'px';
    var box = section.getBoundingClientRect();

    var at = place || tile.getBoundingClientRect();
    var width = cloud.offsetWidth;
    var middle = Math.max(CLOUD_TIP, Math.min(box.width - CLOUD_TIP, at.left + at.width / 2 - box.left));
    var left = Math.max(CLOUD_EDGE, Math.min(box.width - width - CLOUD_EDGE, middle - width / 2));
    var top = at.top - box.top - cloud.offsetHeight - CLOUD_GAP;

    var room = unlocked.host ? top : at.top - cloud.offsetHeight - CLOUD_GAP - CLOUD_EDGE;
    var below = at.bottom - box.top + CLOUD_GAP;
    if (room < 0 || (under && below + cloud.offsetHeight + CLOUD_EDGE <= under)) {
      top = below;
      cloud.classList.add('perk-bubble--under');
    }
    cloud.style.left = left.toFixed(1) + 'px';
    cloud.style.top = top.toFixed(1) + 'px';
    cloud.style.setProperty('--tip', Math.max(CLOUD_TIP, Math.min(width - CLOUD_TIP, middle - left)).toFixed(1) + 'px');

    void cloud.offsetWidth;
    cloud.classList.add('is-open');
    unlocked.said = {tile: tile, cloud: cloud, timer: setTimeout(cloudHush, CLOUD_MS)};
  }

  function unlockedMeasure() {
    var u = unlocked;
    var size = u.rows[0].own[0].offsetWidth;
    var gap = parseFloat(getComputedStyle(u.rows[0].el).columnGap) || 0;
    u.size = size;
    u.gap = gap;
    u.step = size + gap;
    u.pad = parseFloat(getComputedStyle(u.strip).paddingTop) || 0;
    for (var r = 0; r < u.rows.length; r++) {
      var row = u.rows[r];
      var round = row.own.length * u.step;
      if (row.round) {
        row.x *= round / row.round;
      }
      row.round = round;
      row.shown = null;
    }
  }

  function unlockedLens() {
    var u = unlocked;
    var lens = u.lens;
    var box = u.strip.getBoundingClientRect();
    var reach = LENS_PX * LENS_PX;
    lens.shown = false;
    for (var r = 0; r < u.rows.length; r++) {
      var row = u.rows[r];
      var dy = lens.y - (box.top + u.pad + r * u.step + u.size / 2);
      for (var i = 0; i < row.tiles.length; i++) {
        var dx = lens.x - (box.left + row.x + i * u.step + u.size / 2);
        var near = 1 - (dx * dx + dy * dy) / reach;
        var by = near > 0 ? Math.round((1 + LENS_UP * lens.k * near * near) * 200) / 200 : 1;
        if (by !== row.by[i]) {
          row.by[i] = by;
          row.tiles[i].style.transform = by === 1 ? '' : 'scale(' + by + ')';
        }
        if (by !== 1) {
          lens.shown = true;
        }
      }
    }
  }

  function unlockedFrame(now) {
    var u = unlocked;
    if (!u) {
      return;
    }
    u.raf = requestAnimationFrame(unlockedFrame);
    var dt = u.last ? Math.min(now - u.last, 64) / 1000 : 0;
    u.last = now;
    var r;
    var stand = u.said || reducedMotion();
    var ease = 1 - Math.exp(-dt / ROW_EASE_S);
    for (r = 0; r < u.rows.length; r++) {
      var row = u.rows[r];
      if (!u.held) {
        row.v += ((stand ? 0 : row.drift) - row.v) * ease;
        row.x += row.v * dt;
      }

      row.x %= row.round;
      if (row.x > 0) {
        row.x -= row.round;
      }
      var x = Math.round(row.x * 10) / 10;
      if (x !== row.shown) {
        row.shown = x;
        row.el.style.transform = 'translate3d(' + x + 'px, 0, 0)';
      }
    }
    var lens = u.lens;
    lens.k += ((lens.on ? 1 : 0) - lens.k) * (1 - Math.exp(-dt / LENS_EASE_S));
    if (!lens.on && lens.k < 0.004) {
      lens.k = 0;
    }
    if (lens.k || lens.shown) {
      unlockedLens();
    }
  }

  function unlockedRun() {
    var u = unlocked;
    if (!u) {
      return;
    }

    var on = appActive && document.visibilityState !== 'hidden' && !u.frozen;
    if (on && !u.raf) {
      u.last = 0;
      u.raf = requestAnimationFrame(u.frame || unlockedFrame);
    } else if (!on && u.raf) {
      cancelAnimationFrame(u.raf);
      u.raf = 0;
    }
  }

  function mountUnlocked(root, order) {
    if (typeof requestAnimationFrame !== 'function') {
      return;
    }

    var screen = order ? null : root.querySelector('.result-screen');
    var held = screen ? screen.querySelector('.section--unlocked .perk-strip') : null;
    if (held && orbitMount(screen, held, [].slice.call(held.querySelectorAll('.icon-tile')))) {
      return;
    }
    var strip = root.querySelector('.section--perks.is-open .perk-strip');
    if (!strip) {
      return;
    }
    var tiles = order || [].slice.call(strip.querySelectorAll('.icon-tile'));
    if (!tiles.length) {
      return;
    }
    var each = Math.ceil(tiles.length / ROW_DRIFT.length);
    var size = tiles[0].offsetWidth;
    var step = size + (parseFloat(getComputedStyle(strip).columnGap) || 0);
    var width = strip.clientWidth;

    if (!step || !width) {
      return;
    }

    var rounds = Math.min(Math.ceil(width / (each * step)) + 1, 12);
    var rows = [];
    for (var r = 0; r * each < tiles.length; r++) {
      var el = document.createElement('span');
      el.className = 'perk-row';
      el.style.zIndex = String(ROW_DRIFT.length - r);
      var own = tiles.slice(r * each, (r + 1) * each);
      for (var n = 0; n < rounds; n++) {
        for (var i = 0; i < own.length; i++) {
          el.appendChild(n ? own[i].cloneNode(true) : own[i]);
        }
      }
      strip.appendChild(el);
      var all = [].slice.call(el.children);
      var by = [];
      for (var t = 0; t < all.length; t++) {
        by.push(1);
      }
      rows.push({
        el: el, own: own, tiles: all, by: by, round: 0, v: 0, shown: null,

        x: (width - own.length * step) / 2 + (r === 1 ? step / 2 : 0),
        drift: ROW_DRIFT[r % ROW_DRIFT.length], gain: ROW_GAIN[r % ROW_GAIN.length]
      });
    }
    strip.classList.add('is-live');
    unlocked = {
      strip: strip, link: strip.closest('a') || strip, rows: rows, said: null, was: null,
      held: null, dragged: 0, raf: 0, last: 0, lens: {x: 0, y: 0, k: 0, on: false, shown: false}
    };
    var u = unlocked;
    unlockedMeasure();

    u.touch = function(event) {
      u.was = u.said ? u.said.tile : null;
      cloudHush();
      if (strip.contains(event.target)) {
        var pressed = strip.closest('.is-pressed');
        if (pressed) {
          pressed.classList.remove('is-pressed');
        }
      }
    };

    u.down = function(event) {
      if (u.held || event.button) {
        return;
      }
      u.held = {id: event.pointerId, x: event.clientX, t: event.timeStamp};
      u.dragged = 0;
      for (var r = 0; r < u.rows.length; r++) {
        u.rows[r].v = 0;
      }
      u.lens.x = event.clientX;
      u.lens.y = event.clientY;
      u.lens.on = true;
    };
    u.move = function(event) {
      u.lens.x = event.clientX;
      u.lens.y = event.clientY;
      var held = u.held;
      if (!held) {

        u.lens.on = event.pointerType === 'mouse';
        return;
      }
      if (event.pointerId !== held.id) {
        return;
      }
      var dx = event.clientX - held.x;
      var dt = Math.max(event.timeStamp - held.t, 1) / 1000;
      u.dragged += Math.abs(dx);
      for (var r = 0; r < u.rows.length; r++) {
        var row = u.rows[r];
        row.x += dx * row.gain;

        row.v = row.v * 0.5 + (dx * row.gain / dt) * 0.5;
      }
      held.x = event.clientX;
      held.t = event.timeStamp;
    };
    u.up = function(event) {
      if (u.held && (event.type === 'pointerleave' || event.pointerId === u.held.id)) {
        u.held = null;
        if (reducedMotion()) {
          for (var r = 0; r < u.rows.length; r++) {
            u.rows[r].v = 0;
          }
        }
      }
      if (event.pointerType !== 'mouse' || event.type === 'pointerleave') {
        u.lens.on = false;
      }
    };

    u.click = function(event) {
      if (!strip.contains(event.target)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      var tile = u.frozen || u.dragged > ROW_TAP_PX ? null : event.target.closest('.icon-tile');
      if (tile && tile !== u.was) {
        for (var r = 0; r < u.rows.length; r++) {
          u.rows[r].v = 0;
        }
        cloudSay(tile);
      }
      u.was = null;
    };
    document.addEventListener('pointerdown', u.touch);
    strip.addEventListener('pointerdown', u.down);
    strip.addEventListener('pointermove', u.move);
    strip.addEventListener('pointerup', u.up);
    strip.addEventListener('pointercancel', u.up);
    strip.addEventListener('pointerleave', u.up);
    u.link.addEventListener('click', u.click, true);
    unlockedRun();
  }

  function unmountUnlocked() {
    var u = unlocked;
    if (!u) {
      return;
    }
    if (u.raf) {
      cancelAnimationFrame(u.raf);
    }
    if (u.said) {
      clearTimeout(u.said.timer);
      if (u.said.cloud.parentNode) {
        u.said.cloud.parentNode.removeChild(u.said.cloud);
      }
    }
    document.removeEventListener('pointerdown', u.touch);
    if (u.unmount) {
      u.unmount(u);
      unlocked = null;
      return;
    }
    u.strip.removeEventListener('pointerdown', u.down);
    u.strip.removeEventListener('pointermove', u.move);
    u.strip.removeEventListener('pointerup', u.up);
    u.strip.removeEventListener('pointercancel', u.up);
    u.strip.removeEventListener('pointerleave', u.up);
    u.link.removeEventListener('click', u.click, true);

    for (var r = 0; r < u.rows.length; r++) {
      var row = u.rows[r];
      for (var i = 0; i < row.own.length; i++) {
        var tile = row.own[(i + (row.lead || 0)) % row.own.length];
        tile.style.transform = '';
        u.strip.appendChild(tile);
      }
      if (row.el.parentNode) {
        row.el.parentNode.removeChild(row.el);
      }
    }
    u.strip.classList.remove('is-live');
    unlocked = null;
  }

  var ORBIT_SIZE = [44, 60, 84];

  var ORBIT_LIT = [0.6, 0.82, 1];
  var ORBIT_INK = [0.86, 0.94, 1];

  var ORBIT_PACE = [5.5, 13.5, 26];
  var ORBIT_GAIN = [0.8, 1, 1.2];

  var ORBIT_CLEAR = 18;
  var ORBIT_STEP = [58, 64];
  var ORBIT_PATH_STEPS = 360;

  var ORBIT_BORN_MS = 320;
  var ORBIT_NEXT_MS = 90;
  var ORBIT_OUT_MS = 900;
  var ORBIT_FROM = 0.3;
  var ORBIT_WIND = 0.2;

  var ORBIT_LIT_MS = 1800;
  var ORBIT_GLINT_MS = 1400;

  var ORBIT_THROW = 900;

  var ORBIT_LIFT = [66, 76, 88];
  var ORBIT_LIFT_S = 0.09;
  var ORBIT_SINK = 0.7;
  var ORBIT_SINK_LIT = 0.6;
  var ORBIT_SINK_NEAR = 10;

  var ORBIT_DEPTH = [4, 10, 20];
  var ORBIT_SWAY_S = [17, 23];
  var ORBIT_EYE_S = 0.35;

  var ORBIT_FADE = 28;
  var ORBIT_BAR_MS = 500;

  var ORBIT_BEND = 60;
  var ORBIT_BEND_SMALL = 14;
  var ORBIT_BEND_GONE = 0.75;

  var ORBIT_FLOAT = 0.25;
  var ORBIT_FLOAT_S = [9, 20];
  var ORBIT_EYE_FREE = 0.6;

  var ORBIT_TILT = true;
  var ORBIT_TILT_MS = 40;
  var ORBIT_TILT_G = 0.2;
  var ORBIT_TILT_REST_S = 4;
  var ORBIT_TILT_EASE_S = 0.08;

  function orbitPlace(el) {
    var x = 0;
    var y = 0;
    for (var n = el; n; n = n.offsetParent) {
      x += n.offsetLeft + (n !== el ? n.clientLeft : 0);
      y += n.offsetTop + (n !== el ? n.clientTop : 0);
    }
    return {x: x, y: y};
  }

  function orbitMeasure() {
    var u = unlocked;
    var at = orbitPlace(u.screen);
    u.w = document.documentElement.clientWidth;
    u.h = Math.max(window.innerHeight || 0, document.documentElement.clientHeight);
    u.layer.style.left = -at.x + 'px';
    u.layer.style.top = -at.y + 'px';
    u.layer.style.width = u.w + 'px';
    u.layer.style.height = u.h + 'px';
    var parts = [];
    var range = document.createRange();
    for (var i = 0; i < u.group.length; i++) {
      var el = u.group[i];
      if (!el || !el.offsetWidth) {
        continue;
      }
      var place = orbitPlace(el);

      range.selectNodeContents(el);
      var words = range.getBoundingClientRect().width;
      parts.push({
        x: place.x + el.offsetWidth / 2, top: place.y, bottom: place.y + el.offsetHeight,
        half: (words && words < el.offsetWidth ? words : el.offsetWidth) / 2
      });
    }
    if (!parts.length) {
      return;
    }

    var corners = [];
    var top = Infinity;
    var bottom = -Infinity;
    var left = Infinity;
    var right = -Infinity;
    for (i = 0; i < parts.length; i++) {
      corners.push(
        [parts[i].x - parts[i].half, parts[i].top], [parts[i].x + parts[i].half, parts[i].top],
        [parts[i].x - parts[i].half, parts[i].bottom], [parts[i].x + parts[i].half, parts[i].bottom]
      );
      top = Math.min(top, parts[i].top);
      bottom = Math.max(bottom, parts[i].bottom);
      left = Math.min(left, parts[i].x - parts[i].half);
      right = Math.max(right, parts[i].x + parts[i].half);
    }
    u.cx = parts[0].x;
    u.cy = (top + bottom) / 2;
    u.hull = {left: left, right: right, top: top, bottom: bottom};
    var out = ORBIT_CLEAR + ORBIT_SIZE[0] / 2;
    for (var j = 0; j < u.rings.length; j++) {
      orbitPath(u.rings[j], corners, out);
      out += ORBIT_STEP[j] || ORBIT_STEP[ORBIT_STEP.length - 1];
    }
    var box = u.layer.getBoundingClientRect();
    u.left = box.left;
    u.top = box.top;
    orbitEnd(u);
    orbitBend(u);
  }

  function orbitBend(u) {
    var room = [u.hull.left, u.w - u.hull.right, u.hull.top, u.end - u.hull.bottom];
    var out = ORBIT_CLEAR + ORBIT_SIZE[0] / 2;
    for (var j = 0; j < u.rings.length; j++) {
      var ring = u.rings[j];
      var half = ring.size / 2;
      var band = ORBIT_BEND;
      var n;
      for (n = 0; n < room.length; n++) {

        var near = room[n] - out;
        var most = room[n] - ORBIT_CLEAR;
        while (band >= 1 && near < band) {
          var by = Math.exp(near / band - 1);
          if (by * ring.size <= ORBIT_BEND_SMALL * ORBIT_BEND_GONE || by * (band + half) <= most) {
            break;
          }
          band -= 1;
        }
      }
      ring.bend = band >= 1 ? band : 0;

      var sway = (ORBIT_EYE_FREE + ORBIT_FLOAT) * ORBIT_DEPTH[j];
      var small = ORBIT_BEND_SMALL;
      for (n = 0; ring.bend && n < room.length; n++) {
        var turn = room[n] - out;
        if (turn - sway < ring.bend && Math.exp((turn - sway) / ring.bend - 1) * ring.size < ORBIT_BEND_SMALL) {
          small = Math.max(small, 1.1 * Math.exp(Math.min(turn + sway, ring.bend) / ring.bend - 1) * ring.size / ORBIT_BEND_GONE);
        }
      }
      ring.small = Math.min(1, small / ring.size);
      out += ORBIT_STEP[j] || ORBIT_STEP[ORBIT_STEP.length - 1];
    }
  }

  function orbitPath(ring, corners, out) {
    var xs = [];
    var ys = [];
    var run = [0];
    for (var k = 0; k <= ORBIT_PATH_STEPS; k++) {
      var a = (k % ORBIT_PATH_STEPS) * 2 * Math.PI / ORBIT_PATH_STEPS;
      var c = Math.cos(a);
      var s = Math.sin(a);
      var best = 0;
      var far = -Infinity;
      for (var n = 0; n < corners.length; n++) {
        var reach = corners[n][0] * c + corners[n][1] * s;
        if (reach > far) {
          far = reach;
          best = n;
        }
      }
      xs.push(corners[best][0] + out * c);
      ys.push(corners[best][1] + out * s);
      if (k) {
        run.push(run[k - 1] + Math.sqrt((xs[k] - xs[k - 1]) * (xs[k] - xs[k - 1]) + (ys[k] - ys[k - 1]) * (ys[k] - ys[k - 1])));
      }
    }
    if (ring.length) {
      ring.at *= run[ORBIT_PATH_STEPS] / ring.length;
    }
    ring.xs = xs;
    ring.ys = ys;
    ring.run = run;
    ring.length = run[ORBIT_PATH_STEPS];
  }

  function orbitAt(ring, way, spot) {
    way %= ring.length;
    if (way < 0) {
      way += ring.length;
    }
    var lo = 0;
    var hi = ORBIT_PATH_STEPS;
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (ring.run[mid] <= way) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    var span = ring.run[hi] - ring.run[lo];
    var part = span ? (way - ring.run[lo]) / span : 0;
    spot[0] = ring.xs[lo] + (ring.xs[hi] - ring.xs[lo]) * part;
    spot[1] = ring.ys[lo] + (ring.ys[hi] - ring.ys[lo]) * part;
  }

  function orbitEnd(u) {
    var bar = u.screen.querySelector('.cta-bar');
    var end = bar && bar.offsetHeight ? Math.round(bar.getBoundingClientRect().top - u.top) : u.h;
    if (end !== u.end) {
      u.end = end;
      u.layer.style.setProperty('--orbit-end', end + 'px');
    }
  }

  function orbitGlint(u) {
    for (var n = 0; n < u.tiles.length; n++) {
      u.turn = (u.turn + 11) % u.tiles.length;
      var t = u.tiles[u.turn];
      if (t.full && typeof t.el.animate === 'function') {
        t.el.animate([
          {filter: 'brightness(1)'},
          {filter: 'brightness(' + (1.3 + 0.3 * (1 - t.ring.lit)).toFixed(2) + ')', offset: 0.45},
          {filter: 'brightness(1)'}
        ], {duration: ORBIT_GLINT_MS, easing: 'ease-in-out'});
        return;
      }
    }
  }

  function orbitSoft(at) {
    var past = Math.abs(at) - ORBIT_EYE_FREE;
    var left = 1 - ORBIT_EYE_FREE;
    return past <= 0 ? at : (at < 0 ? -1 : 1) * (ORBIT_EYE_FREE + left * Math.tanh(past / left));
  }

  function orbitTilt(u, on) {
    var app = window.Telegram.WebApp;
    u.lean.on = on;
    u.lean.x = null;
    u.lean.rest = null;
    if (on) {
      app.onEvent('deviceOrientationChanged', u.tilt);
      app.DeviceOrientation.start({refresh_rate: ORBIT_TILT_MS});
    } else {
      app.offEvent('deviceOrientationChanged', u.tilt);
      app.DeviceOrientation.stop();
    }
  }

  function orbitFrame(now) {
    var u = unlocked;
    if (!u || !u.orbit) {
      return;
    }
    u.raf = requestAnimationFrame(orbitFrame);
    var dt = u.last ? Math.min(now - u.last, 64) / 1000 : 0;
    u.last = now;
    var still = reducedMotion();
    var stand = u.said || still;
    var ease = 1 - Math.exp(-dt / ROW_EASE_S);
    var lens = u.lens;
    lens.k += ((lens.on ? 1 : 0) - lens.k) * (1 - Math.exp(-dt / LENS_EASE_S));
    if (!lens.on && lens.k < 0.004) {
      lens.k = 0;
    }
    var reach = LENS_PX * LENS_PX;
    if (now >= u.barAt) {
      u.barAt = now + ORBIT_BAR_MS;
      var end = u.end;
      orbitEnd(u);
      if (u.end !== end) {
        orbitBend(u);
      }
    }

    var eye = u.eye;
    var lean = u.lean;
    if (lean.can && lean.on === still) {
      orbitTilt(u, !still);
    }
    if (!u.said) {
      var seconds = now / 1000;
      var toX = (eye.on ? eye.x : 0) + (still ? 0 : ORBIT_EYE_FREE * Math.sin(seconds * 2 * Math.PI / ORBIT_SWAY_S[0]));
      var toY = (eye.on ? eye.y : 0) + (still ? 0 : ORBIT_EYE_FREE * Math.sin(seconds * 2 * Math.PI / ORBIT_SWAY_S[1] + 1));
      var follow = 1 - Math.exp(-dt / ORBIT_EYE_S);
      eye.px += (toX - eye.px) * follow;
      eye.py += (toY - eye.py) * follow;
      if (lean.can) {
        var leanX = 0;
        var leanY = 0;
        if (lean.on && lean.x !== null) {

          if (!lean.rest || !dt) {
            lean.rest = [lean.x, lean.y];
          }
          var settle = 1 - Math.exp(-dt / ORBIT_TILT_REST_S);
          lean.rest[0] += (lean.x - lean.rest[0]) * settle;
          lean.rest[1] += (lean.y - lean.rest[1]) * settle;
          leanX = (lean.x - lean.rest[0]) / ORBIT_TILT_G;
          leanY = (lean.y - lean.rest[1]) / ORBIT_TILT_G;
        }
        var quick = 1 - Math.exp(-dt / ORBIT_TILT_EASE_S);
        lean.px += (leanX - lean.px) * quick;
        lean.py += (leanY - lean.py) * quick;
      }
    }

    var eyeX = orbitSoft(eye.px - lean.px);
    var eyeY = orbitSoft(eye.py + lean.py);

    if (u.held || stand) {
      u.flow = 0;
    } else {
      u.flow += (1 - u.flow) * ease;
    }
    u.clock += dt * u.flow;
    var open = true;
    var spot = [0, 0];
    var said = u.said ? u.said.tile : null;
    var rise = 1 - Math.exp(-dt / ORBIT_LIFT_S);
    for (var j = 0; j < u.rings.length; j++) {
      var ring = u.rings[j];
      var cx = u.cx - ORBIT_DEPTH[j] * eyeX;
      var cy = u.cy - ORBIT_DEPTH[j] * eyeY;
      var wide = still ? 0 : ORBIT_FLOAT * ORBIT_DEPTH[j];
      var band = ring.bend;
      var small = ring.small;
      if (!u.held) {
        ring.v += ((stand ? 0 : ring.pace) - ring.v) * ease;
        ring.at += ring.v * dt;
      }

      var p = still ? 1 : Math.max(0, Math.min(1, (now - ring.born) / ORBIT_OUT_MS));
      var q = p - 1;
      var out = 1 + q * q * q;
      var size = ORBIT_FROM + (1 - ORBIT_FROM) * (1 + 1.9 * q * q * q + 0.9 * q * q);
      var wind = ORBIT_WIND * ring.length * (out - 1);
      var gap = ring.length / ring.tiles.length;
      var grow = 0.4 + 0.6 * out;
      var dim = Math.round(Math.min(1, p * 4) * 100) / 100;
      var half = ring.size / 2;
      if (p < 1) {
        open = false;
      }
      for (var i = 0; i < ring.tiles.length; i++) {
        var t = ring.tiles[i];
        orbitAt(ring, ring.at + wind + (i + ring.lead) * gap, spot);
        var round = t.spin * u.clock + t.phase;
        var x = cx + (spot[0] - u.cx) * size + wide * Math.cos(round);
        var y = cy + (spot[1] - u.cy) * size + wide * Math.sin(round);
        t.full = p === 1 && x > half && x < u.w - half && y > half + ORBIT_FADE && y < u.end - half - ORBIT_FADE;

        var bend = 1;
        var side = Math.min(x, u.w - x);
        if (band && side < band) {
          bend = Math.exp(side / band - 1);
          x = x < u.w - x ? band * bend : u.w - band * bend;
        }
        side = Math.min(y, u.end - y);
        if (band && side < band) {
          var low = Math.exp(side / band - 1);
          y = y < u.end - y ? band * low : u.end - band * low;
          bend = Math.min(bend, low);
        }

        if (bend < small) {
          var clear = Math.max(0, (bend / small - ORBIT_BEND_GONE) / (1 - ORBIT_BEND_GONE));
          bend *= clear * clear * (3 - 2 * clear);
        }

        var seen = p > 0 && bend * half > 0.25 && x > -half && x < u.w + half && y > -half && y < u.end + half;
        if (seen !== t.seen) {
          t.seen = seen;
          t.el.style.visibility = seen ? '' : 'hidden';
        }
        if (!seen) {
          continue;
        }
        t.x = x;
        t.y = y;
        t.bend = bend;

        var want = said === t.el ? 1 : said && t.sunk ? -1 : 0;
        if (want !== t.want) {
          t.want = want;
          t.el.style.setProperty('--orbit-lit', String(want > 0 ? 1 : want < 0 ? ring.lit * ORBIT_SINK_LIT : ring.lit));
          t.el.style.setProperty('--orbit-ink', String(want > 0 ? 1 : want < 0 ? ring.ink * 0.8 : ring.ink));
        }
        if (t.lift !== want) {
          t.lift += (want - t.lift) * (still ? 1 : rise);
          if (Math.abs(want - t.lift) < 0.004) {
            t.lift = want;
          }
        }

        var near = lens.k ? 1 - ((lens.x - x) * (lens.x - x) + (lens.y - y) * (lens.y - y)) / reach : 0;
        var deep = t.lift > 0 ? 1 + (ORBIT_LIFT[j] / ring.size - 1) * t.lift : 1 + (1 - ORBIT_SINK) * t.lift;
        var by = grow * (near > 0 ? 1 + LENS_UP * lens.k * near * near * (1 - Math.abs(t.lift)) : 1) * deep;

        var layer = Math.round(ring.size * by);
        if (layer !== t.layer) {
          t.layer = layer;
          t.el.style.zIndex = String(layer);
        }
        var scale = by * bend;
        var shown = 'translate3d(' + (x - half).toFixed(1) + 'px, ' + (y - half).toFixed(1) + 'px, 0)' + (scale === 1 ? '' : ' scale(' + scale.toFixed(3) + ')');
        if (shown !== t.shown) {
          t.shown = shown;
          t.el.style.transform = shown;
        }
        if (dim !== t.dim) {
          t.dim = dim;
          t.el.style.opacity = String(dim);
        }
      }
    }
    if (open && !stand && !u.held && now >= u.lit) {
      u.lit = now + ORBIT_LIT_MS;
      orbitGlint(u);
    }
  }

  function orbitOpen() {
    var u = unlocked;
    if (!u || !u.orbit) {
      return;
    }
    var now = performance.now();
    for (var j = 0; j < u.rings.length; j++) {
      if (u.rings[j].born === Infinity) {
        u.rings[j].born = now + j * ORBIT_NEXT_MS;
      }
    }
    if (u.lit === Infinity) {
      u.lit = now + u.rings.length * ORBIT_NEXT_MS + ORBIT_OUT_MS + ORBIT_LIT_MS / 2;
    }
  }

  function orbitMount(screen, strip, tiles) {
    var mark = screen.querySelector(MEDIA);
    if (!mark || !mark.offsetWidth || !tiles.length) {
      return false;
    }
    var layer = document.createElement('div');
    layer.className = 'orbit';
    screen.appendChild(layer);
    var first = reducedMotion() ? -1e9 : screen.querySelector('.js-celebrate') ? Infinity : performance.now() + ORBIT_BORN_MS;
    var rings = [];
    var all = [];
    var j;
    for (j = 0; j < ORBIT_SIZE.length; j++) {
      rings.push({
        tiles: [], size: ORBIT_SIZE[j], lit: ORBIT_LIT[j], ink: ORBIT_INK[j], pace: ORBIT_PACE[j], gain: ORBIT_GAIN[j], at: 0, v: 0,
        xs: null, ys: null, run: null, length: 0, bend: 0, small: 0,

        lead: j * 0.31, born: first + j * ORBIT_NEXT_MS
      });
    }

    var share = function(n, by) {
      var at = (n + 1) * 0.618034 * by;
      return at - Math.floor(at);
    };
    for (var i = 0; i < tiles.length; i++) {
      var ring = rings[i % rings.length];
      var state = {
        el: tiles[i], ring: ring, seen: true, full: false, shown: '', dim: -1, x: 0, y: 0, bend: 1, lift: 0, want: 0, sunk: false, layer: -1,
        phase: 2 * Math.PI * share(i, 1),
        spin: (share(i, 43.3) < 0.5 ? -1 : 1) * 2 * Math.PI / (ORBIT_FLOAT_S[0] + (ORBIT_FLOAT_S[1] - ORBIT_FLOAT_S[0]) * share(i, 37.1))
      };
      tiles[i].style.setProperty('--orbit-size', ring.size + 'px');
      tiles[i].style.setProperty('--orbit-lit', String(ring.lit));
      tiles[i].style.setProperty('--orbit-ink', String(ring.ink));
      tiles[i].style.zIndex = String(ring.size);
      tiles[i].style.opacity = '0';
      layer.appendChild(tiles[i]);
      ring.tiles.push(state);
      all.push(state);
    }
    unlocked = {
      orbit: true, frame: orbitFrame, measure: orbitMeasure, unmount: orbitUnmount,
      strip: strip, host: layer, layer: layer, screen: screen, order: tiles, tiles: all, rings: rings, rows: [],
      group: [mark, screen.querySelector('.hero-title'), screen.querySelector('.hero-subtitle')],
      said: null, was: null, held: null, dragged: 0, raf: 0, last: 0, turn: 0,
      lit: first + rings.length * ORBIT_NEXT_MS + ORBIT_OUT_MS + ORBIT_LIT_MS / 2,
      lens: {x: 0, y: 0, k: 0, on: false}, eye: {x: 0, y: 0, px: 0, py: 0, on: false},
      lean: {can: false, on: false, x: null, y: null, rest: null, px: 0, py: 0}, clock: 0, flow: 0,
      cx: 0, cy: 0, w: 0, h: 0, left: 0, top: 0, end: -1, barAt: 0, hull: null
    };
    var u = unlocked;
    var app = window.Telegram && window.Telegram.WebApp;
    u.lean.can = ORBIT_TILT && !!app && !!app.DeviceOrientation && (app.platform === 'ios' || app.platform === 'android') &&
      typeof app.isVersionAtLeast === 'function' && app.isVersionAtLeast('8.0');

    u.tilt = function() {
      if (unlocked !== u || !u.raf) {
        orbitTilt(u, false);
        return;
      }
      u.lean.x = Math.cos(app.DeviceOrientation.beta) * Math.sin(app.DeviceOrientation.gamma);
      u.lean.y = -Math.sin(app.DeviceOrientation.beta);
    };
    orbitMeasure();
    var angle = function(event) {
      return Math.atan2(event.clientY - u.top - u.cy, event.clientX - u.left - u.cx);
    };
    u.touch = function() {
      u.was = u.said ? u.said.tile : null;
      cloudHush();
    };

    u.look = function(event) {
      if (event.pointerType !== 'mouse') {
        return;
      }
      u.eye.on = event.type !== 'pointerleave';
      u.eye.x = Math.max(-1, Math.min(1, (event.clientX - u.left - u.cx) / (u.w / 2)));
      u.eye.y = Math.max(-1, Math.min(1, (event.clientY - u.top - u.cy) / (u.h / 2)));
    };

    u.down = function(event) {
      var tile = event.target.closest('.icon-tile');
      if (u.held || event.button || !tile) {
        return;
      }
      u.held = {id: event.pointerId, a: angle(event), t: event.timeStamp};
      u.dragged = 0;
      for (var r = 0; r < u.rings.length; r++) {
        u.rings[r].v = 0;
      }
      u.lens.x = event.clientX - u.left;
      u.lens.y = event.clientY - u.top;
      u.lens.on = true;
      if (tile.setPointerCapture) {
        try {
          tile.setPointerCapture(event.pointerId);
        } catch (error) {

        }
      }
    };
    u.move = function(event) {
      u.lens.x = event.clientX - u.left;
      u.lens.y = event.clientY - u.top;
      var held = u.held;
      if (!held) {
        u.lens.on = event.pointerType === 'mouse';
        return;
      }
      if (event.pointerId !== held.id) {
        return;
      }
      var a = angle(event);
      var turn = a - held.a;
      if (turn > Math.PI) {
        turn -= 2 * Math.PI;
      } else if (turn < -Math.PI) {
        turn += 2 * Math.PI;
      }
      var dt = Math.max(event.timeStamp - held.t, 1) / 1000;
      u.dragged += Math.abs(turn) * Math.sqrt(u.lens.x * u.lens.x - 2 * u.lens.x * u.cx + u.cx * u.cx + (u.lens.y - u.cy) * (u.lens.y - u.cy));
      for (var r = 0; r < u.rings.length; r++) {
        var ring = u.rings[r];

        var way = turn * ring.gain * ring.length / (2 * Math.PI);
        ring.at += way;
        ring.v = Math.max(-ORBIT_THROW, Math.min(ORBIT_THROW, ring.v * 0.5 + (way / dt) * 0.5));
      }
      held.a = a;
      held.t = event.timeStamp;
    };
    u.up = function(event) {
      if (u.held && (event.type === 'pointerleave' || event.pointerId === u.held.id)) {
        if (event.type === 'pointerleave' && event.target !== layer) {
          return;
        }
        u.held = null;
        if (reducedMotion()) {
          for (var r = 0; r < u.rings.length; r++) {
            u.rings[r].v = 0;
          }
        }
      }
      if (event.pointerType !== 'mouse' || event.type === 'pointerleave') {
        u.lens.on = false;
      }
    };

    u.click = function(event) {
      var tile = u.dragged > ROW_TAP_PX ? null : event.target.closest('.icon-tile');
      if (tile && tile !== u.was) {
        for (var r = 0; r < u.rings.length; r++) {
          u.rings[r].v = 0;
        }
        var place = null;
        var mine = null;
        var size = 0;
        var k;
        for (k = 0; k < u.tiles.length; k++) {
          if (u.tiles[k].el === tile) {
            mine = u.tiles[k];
            size = ORBIT_LIFT[u.rings.indexOf(mine.ring)] * mine.bend;
            var left = u.left + mine.x - size / 2;
            var top = u.top + mine.y - size / 2;
            place = {left: left, top: top, width: size, height: size, right: left + size, bottom: top + size};
          }
        }

        for (k = 0; k < u.tiles.length; k++) {
          var other = u.tiles[k];
          var room = mine ? (size + other.ring.size * other.bend) / 2 + ORBIT_SINK_NEAR : 0;
          other.sunk = !!mine && other !== mine && other.seen && Math.abs(other.x - mine.x) < room && Math.abs(other.y - mine.y) < room;
        }

        cloudSay(tile, place, mine && mine.y > u.cy ? u.end : 0);
      }
      u.was = null;
    };
    document.addEventListener('pointerdown', u.touch);
    document.addEventListener('pointermove', u.look);
    document.documentElement.addEventListener('pointerleave', u.look);
    layer.addEventListener('pointerdown', u.down);
    layer.addEventListener('pointermove', u.move);
    layer.addEventListener('pointerup', u.up);
    layer.addEventListener('pointercancel', u.up);
    layer.addEventListener('pointerleave', u.up);
    layer.addEventListener('click', u.click);
    unlockedRun();
    return true;
  }

  function orbitUnmount(u) {
    if (u.lean.on) {
      orbitTilt(u, false);
    }
    document.removeEventListener('pointermove', u.look);
    document.documentElement.removeEventListener('pointerleave', u.look);
    u.layer.removeEventListener('pointerdown', u.down);
    u.layer.removeEventListener('pointermove', u.move);
    u.layer.removeEventListener('pointerup', u.up);
    u.layer.removeEventListener('pointercancel', u.up);
    u.layer.removeEventListener('pointerleave', u.up);
    u.layer.removeEventListener('click', u.click);
    for (var i = 0; i < u.order.length; i++) {
      var tile = u.order[i];
      tile.style.transform = '';
      tile.style.opacity = '';
      tile.style.visibility = '';
      tile.style.zIndex = '';
      tile.style.removeProperty('--orbit-size');
      tile.style.removeProperty('--orbit-lit');
      tile.style.removeProperty('--orbit-ink');
      u.strip.appendChild(tile);
    }
    if (u.layer.parentNode) {
      u.layer.parentNode.removeChild(u.layer);
    }
  }

  var perks = null;
  var PERKS_MS = 420;

  var PERKS_EASE = EASE_IN_OUT;

  var LINE_STEP = 36;
  var LINE_BEAT_S = 2;

  var PERKS_NEAR = 8;

  function perksEnd(p) {
    var bar = document.querySelector('.cta-bar');
    if (bar && getComputedStyle(bar).position !== 'static') {
      return window.innerHeight - 16 - bar.offsetHeight;
    }
    var screen = p.cell.closest('.screen');
    return window.innerHeight - (screen ? parseFloat(getComputedStyle(screen).paddingBottom) || 16 : 16);
  }

  function perksHold(p, height, scroll) {
    if (p.held === undefined) {
      var page = scroll ? document.body : document.documentElement;
      p.held = { page: page, was: page.style.minHeight };
      if (!scroll) {

        p.held.loose = function() {
          perksFree(p);
        };
        window.addEventListener('scroll', p.held.loose);
        window.addEventListener('resize', p.held.loose);
      }
    }
    p.held.page.style.minHeight = height + 'px';
  }

  function perksFree(p) {
    if (p.held !== undefined) {
      if (p.held.loose) {
        window.removeEventListener('scroll', p.held.loose);
        window.removeEventListener('resize', p.held.loose);
      }
      p.held.page.style.minHeight = p.held.was;
      p.held = undefined;

      layoutLight();
    }
  }

  function perksScroll(p, move, to) {
    var from = window.pageYOffset;
    var step = function() {
      var timing = move.effect && move.effect.getComputedTiming ? move.effect.getComputedTiming() : null;
      var done = !timing || timing.progress === null || timing.progress === undefined ? 1 : timing.progress;
      window.scrollTo(0, from + (to - from) * done);
      if (done < 1 && perks === p && p.busy === move) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }

  function perksFollow(p, grow, foot, tall) {
    var over = foot - perksEnd(p);
    perksHold(p, tall, over > PERKS_NEAR);
    if (over <= PERKS_NEAR) {
      return;
    }
    perksScroll(p, grow, window.pageYOffset + over);
  }

  function perksMoves(p, back, lone) {
    var u = unlocked;
    var width = u.strip.clientWidth;
    var near = LINE_STEP / u.step;
    var small = p.line.tile / u.size;
    var fill = back ? 'forwards' : 'none';

    var sheen = typeof KeyframeEffect === 'function' && 'pseudoElement' in KeyframeEffect.prototype;
    var moves = [];
    for (var r = 0; r < u.rows.length; r++) {
      var row = u.rows[r];
      var dy = p.line.mid - (u.pad + r * u.step + u.size / 2);
      for (var i = 0; i < row.tiles.length; i++) {
        var tile = row.tiles[i];
        var off = row.x + i * u.step + u.size / 2 - width / 2;
        var far = Math.abs(off);

        var shown = far - u.size / 2 * row.by[i] < width / 2;

        if (r ? !shown : far * near > width / 2 + p.line.tile / 2) {
          continue;
        }

        var dx = r && far >= width / 2 ? 0 : off * (near - 1);
        var line = {transform: 'translate(' + dx.toFixed(2) + 'px, ' + dy.toFixed(2) + 'px) scale(' + small + ')'};
        var wall = {transform: back ? tile.style.transform || 'none' : 'none'};
        var under = r ? -1 : row.under.indexOf(tile);
        if (r || !back && under >= 0) {
          line.opacity = 0;
          wall.opacity = shown ? 1 : 0;
        } else if (!shown || under >= 0) {

          line.opacity = 1;
          wall.opacity = 0;
        }
        moves.push(tile.animate(back ? [wall, line] : [line, wall], {duration: PERKS_MS, easing: PERKS_EASE, fill: fill}));
        if (!r && sheen) {
          moves.push(tile.animate(back ? [{opacity: 0.5}, {opacity: 1}] : [{opacity: 1}, {opacity: 0.5}], {duration: PERKS_MS, easing: PERKS_EASE, fill: fill, pseudoElement: '::before'}));
        }
        if (under >= 0) {

          var over = row.over[under];
          var from = {transform: back ? over.style.transform || 'none' : line.transform, opacity: 1};
          var to = {transform: back ? 'translate(0, ' + dy.toFixed(2) + 'px) scale(' + small + ')' : 'none', opacity: 0};
          moves.push(over.animate([from, to], {duration: PERKS_MS, easing: PERKS_EASE, fill: 'forwards'}));
          if (!back && sheen) {
            moves.push(over.animate([{opacity: 1}, {opacity: 0.5}], {duration: PERKS_MS, easing: PERKS_EASE, fill: 'forwards', pseudoElement: '::before'}));
          }
        }
      }
    }

    for (var l = 0; lone && l < lone.length; l++) {
      var gone = (u.rows[0].x + lone[l].at * u.step + u.size / 2 - width / 2) * (near - 1);
      var start = 'translate(' + gone.toFixed(2) + 'px, ' + (p.line.mid - u.pad - u.size / 2).toFixed(2) + 'px) scale(' + small + ')';
      moves.push(lone[l].tile.animate([{transform: start, opacity: 1}, {transform: 'none', opacity: 0}], {duration: PERKS_MS, easing: PERKS_EASE, fill: 'forwards'}));
      if (sheen) {
        moves.push(lone[l].tile.animate([{opacity: 1}, {opacity: 0.5}], {duration: PERKS_MS, easing: PERKS_EASE, fill: 'forwards', pseudoElement: '::before'}));
      }
    }
    return moves;
  }

  function perksOpen(p) {
    var strip = p.strip;
    var box = strip.getBoundingClientRect();
    var tiles = [].slice.call(strip.querySelectorAll('.icon-tile'));
    var each = Math.ceil(tiles.length / ROW_DRIFT.length);
    var half = Math.floor(each / 2);
    var mid = 0;
    var at = box.width / 2;
    var best = Infinity;
    var xs = [];
    for (var i = 0; i < tiles.length; i++) {
      var rect = tiles[i].getBoundingClientRect();
      xs.push(rect.left + rect.width / 2 - box.left);
      var off = Math.abs(xs[i] - box.width / 2);
      if (off < best) {
        best = off;
        mid = i;
        at = rect.left + rect.width / 2 - box.left;
      }
    }
    var order = [];
    for (var n = 0; n < tiles.length; n++) {
      order.push(tiles[(mid - half + n + tiles.length) % tiles.length]);
    }
    p.section.classList.add('is-open');
    mountUnlocked(p.root, order);
    var u = unlocked;
    if (!u) {
      return;
    }

    var lead = box.width / 2 + (at - box.width / 2) * u.step / LINE_STEP - half * u.step - u.size / 2;
    var shift = lead - u.rows[0].x;
    for (var r = 0; r < u.rows.length; r++) {
      var row = u.rows[r];
      row.x = (row.x + shift) % row.round;
      if (row.x > 0) {
        row.x -= row.round;
      }
      row.shown = Math.round(row.x * 10) / 10;
      row.el.style.transform = 'translate3d(' + row.shown + 'px, 0, 0)';
    }

    var top = u.rows[0];
    var near = Math.round((lead - top.x) / u.step) + half;
    var overs = [];
    var lone = [];
    top.under = [];
    top.over = overs;
    for (var k = 0; k < tiles.length; k++) {
      var place = near + Math.round((xs[k] - at) / LINE_STEP);
      var was = top.tiles[place];
      if (place >= 0 && (!was || top.own[place % each] === tiles[k]) || Math.abs(xs[k] - box.width / 2) >= box.width / 2 + p.line.tile / 2) {
        continue;
      }
      var copy = tiles[k].cloneNode(true);
      copy.style.transform = '';
      if (was) {
        copy.style.marginLeft = -u.step + 'px';
        top.el.insertBefore(copy, was.nextSibling);
        top.under.push(was);
        overs.push(copy);
      } else {

        copy.style.marginLeft = place * u.step + 'px';
        copy.style.marginRight = -(place + 1) * u.step + 'px';
        top.el.insertBefore(copy, top.el.firstChild);
        lone.push({tile: copy, at: place});
      }
    }

    var foot = p.cell.getBoundingClientRect().bottom;
    var tall = document.documentElement.scrollHeight;
    var grow = strip.animate([{height: box.height + 'px'}, {height: strip.getBoundingClientRect().height + 'px'}], {duration: PERKS_MS, easing: PERKS_EASE});
    p.moves = perksMoves(p, false, lone);
    p.busy = grow;
    grow.onfinish = grow.oncancel = function() {
      perksFree(p);

      for (var c = 0; c < overs.length; c++) {
        if (overs[c].parentNode) {
          overs[c].parentNode.removeChild(overs[c]);
        }
      }
      for (var l = 0; l < lone.length; l++) {
        if (lone[l].tile.parentNode) {
          lone[l].tile.parentNode.removeChild(lone[l].tile);
        }
      }
      if (p.busy === grow) {
        p.busy = null;
        p.moves = null;
      }
    };
    perksFollow(p, grow, foot, tall);
  }

  function perksEnds(p, top, near, half) {
    var u = unlocked;
    var width = p.strip.clientWidth;
    var each = top.own.length;
    top.under = [];
    top.over = [];
    var order = [];
    for (var r = 0; r < u.rows.length; r++) {
      var own = u.rows[r].own;
      for (var i = 0; i < own.length; i++) {
        order.push(own[(i + (u.rows[r].lead || 0)) % own.length]);
      }
    }

    var ends = Math.floor((width / 2 + p.line.tile / 2 + LINE_STEP / 2) / LINE_STEP);
    var before = [];
    for (var j = -ends; j <= ends; j++) {
      var face = order[((half + j) % order.length + order.length) % order.length];
      var at = near + j;
      var was = top.tiles[at];
      if (was && top.own[at % each] === face) {
        continue;
      }
      var tile = face.cloneNode(true);
      tile.style.transform = '';
      if (was) {
        top.el.replaceChild(tile, was);
        top.tiles[at] = tile;
        if (Math.abs(top.x + at * u.step + u.size / 2 - width / 2) < width / 2 + u.size / 2 * top.by[at]) {

          tile.style.marginRight = -u.step + 'px';
          top.el.insertBefore(was, tile.nextSibling);
          top.under.push(tile);
          top.over.push(was);
        }
        top.by[at] = 1;
      } else if (at < 0) {
        before.push(tile);
      } else if (at === top.tiles.length) {
        top.el.appendChild(tile);
        top.tiles.push(tile);
        top.by.push(1);
      }
    }
    if (before.length) {
      var first = top.el.firstChild;
      for (var k = 0; k < before.length; k++) {
        top.el.insertBefore(before[k], first);
        top.by.unshift(1);
      }
      top.tiles = before.concat(top.tiles);

      top.x -= before.length * u.step;
      top.shown = Math.round(top.x * 10) / 10;
      top.el.style.transform = 'translate3d(' + top.shown + 'px, 0, 0)';
    }
  }

  function perksClose(p) {
    var u = unlocked;
    var strip = p.strip;
    if (!u) {
      perksShut(p);
      return;
    }
    cloudHush();
    u.frozen = true;
    u.held = null;
    unlockedRun();
    var width = strip.clientWidth;
    var top = u.rows[0];
    var each = top.own.length;
    var half = Math.floor(each / 2);
    var count = 0;
    for (var r = 0; r < u.rows.length; r++) {
      count += u.rows[r].own.length;
    }
    var near = Math.max(0, Math.min(top.tiles.length - 1, Math.round((width / 2 - top.x - u.size / 2) / u.step)));
    var mid = width / 2 + (top.x + near * u.step + u.size / 2 - width / 2) * LINE_STEP / u.step;
    top.lead = ((near - half) % each + each) % each;
    perksEnds(p, top, near, half);
    var loop = count * LINE_BEAT_S;
    var beat = (p.line.lead + half * LINE_STEP + p.line.tile / 2 - mid) / LINE_STEP * LINE_BEAT_S;
    p.shift = (beat % loop + loop) % loop;
    var from = strip.getBoundingClientRect().height;

    var open = document.documentElement.scrollHeight;
    var most = Math.max(0, open - (from - p.line.height) - window.innerHeight);
    p.moves = perksMoves(p, true);
    var shrink = strip.animate([{height: from + 'px'}, {height: p.line.height + 'px'}], {duration: PERKS_MS, easing: PERKS_EASE, fill: 'forwards'});
    p.moves.push(shrink);
    p.section.classList.add('is-closing');
    p.busy = shrink;
    perksHold(p, open, window.pageYOffset > most);
    if (window.pageYOffset > most) {
      p.back = most;
      perksScroll(p, shrink, most);
    }
    shrink.onfinish = function() {
      if (perks === p && p.busy === shrink) {
        perksShut(p);
      }
    };
  }

  function perksShut(p) {
    var moves = p.moves || [];
    unmountUnlocked();
    p.section.classList.remove('is-open');
    p.section.classList.remove('is-closing');
    if (typeof p.shift === 'number') {
      p.strip.style.setProperty('--perk-shift', p.shift.toFixed(3) + 's');
    }
    for (var i = 0; i < moves.length; i++) {
      moves[i].cancel();
    }
    p.moves = null;
    p.busy = null;

    if (typeof p.back === 'number') {
      window.scrollTo(0, p.back);
      p.back = undefined;
    }
    perksFree(p);
  }

  function perksSet(open) {
    var p = perks;
    if (!p || p.open === open || p.busy) {
      return;
    }
    p.open = open;
    p.cell.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (reducedMotion() || !p.strip.animate) {
      if (open) {
        p.section.classList.add('is-open');
        mountUnlocked(p.root);
      } else {
        perksShut(p);
      }
      return;
    }
    if (open) {
      perksOpen(p);
    } else {
      perksClose(p);
    }
  }

  function mountPerks(root) {
    var section = root.querySelector('.section--perks');
    var strip = section ? section.querySelector('.perk-strip') : null;
    var cell = strip ? strip.closest('.cell') : null;

    if (!cell || section.closest('.result-screen')) {
      return;
    }
    var open = section.classList.contains('is-open');
    var first = strip.querySelector('.icon-tile');
    var laid = !open && first && strip.offsetHeight;
    perks = {
      root: root, section: section, strip: strip, cell: cell, open: open, click: null,

      line: laid ? {height: strip.offsetHeight, tile: first.offsetWidth, mid: first.offsetTop + first.offsetHeight / 2, lead: first.offsetLeft} : {height: 28, tile: 24, mid: 14, lead: 16},

      busy: null, moves: null, shift: null
    };
    var p = perks;
    p.click = function(event) {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      perksSet(!p.open);
    };
    cell.addEventListener('click', p.click);
    cell.setAttribute('role', 'button');
    cell.setAttribute('aria-expanded', p.open ? 'true' : 'false');
  }

  function unmountPerks() {
    var p = perks;
    if (!p) {
      return;
    }
    p.cell.removeEventListener('click', p.click);

    perksFree(p);
    var moves = p.moves || [];
    for (var i = 0; i < moves.length; i++) {
      moves[i].cancel();
    }
    if (p.busy) {
      p.busy.cancel();

      if (!p.open) {
        p.section.classList.remove('is-open');
      }
    }
    p.section.classList.remove('is-closing');
    perks = null;
  }

  function mountPlans(root) {
    var groups = root.querySelectorAll('.home--paywall .plans .section-body');
    for (var i = 0; i < groups.length; i++) {
      groups[i].addEventListener('animationstart', onPlanMotion);
      groups[i].addEventListener('animationend', onPlanMotion);
      groups[i].addEventListener('pointerdown', endWasNow);
      groups[i].addEventListener('click', endWasNow);
      groups[i].addEventListener('change', onPlanChange);
      planGroups.push(groups[i]);
    }
  }

  function unmountPlans() {
    while (planGroups.length) {
      var group = planGroups.pop();
      group.removeEventListener('animationstart', onPlanMotion);
      group.removeEventListener('animationend', onPlanMotion);
      group.removeEventListener('pointerdown', endWasNow);
      group.removeEventListener('click', endWasNow);
      group.removeEventListener('change', onPlanChange);
    }
  }

  var snapObserver = null;
  var snaps = [];

  function fitToGrid(el, height) {
    var spacer = parseFloat(el.style.getPropertyValue('--snap')) || 0;
    var rest = ((height === undefined ? el.getBoundingClientRect().height : height) - spacer) % 4;
    var next = rest < 0.05 || 4 - rest < 0.05 ? 0 : 4 - rest;
    if (Math.abs(next - spacer) > 0.01) {
      el.style.setProperty('--snap', next + 'px');
      return true;
    }
    return false;
  }

  function mountSnaps(root) {
    if (typeof ResizeObserver === 'function') {
      snapObserver = new ResizeObserver(function(entries) {
        var moved = false;
        for (var i = 0; i < entries.length; i++) {
          var size = entries[i].borderBoxSize && entries[i].borderBoxSize[0];
          moved = fitToGrid(entries[i].target, size ? size.blockSize : undefined) || moved;
        }
        if (moved) {
          lightAfterSnap();
        }
      });
    }
    snaps = root.querySelectorAll('.grid-snap');
    for (var n = 0; n < snaps.length; n++) {
      fitToGrid(snaps[n]);
      if (snapObserver) {
        snapObserver.observe(snaps[n], { box: 'border-box' });
      }
    }
  }

  function fitSnaps() {
    for (var i = 0; i < snaps.length; i++) {
      fitToGrid(snaps[i]);
    }
  }

  function lightAfterSnap() {
    var l = light;
    if (!l || !l.observer) {
      return;
    }
    l.observer.unobserve(l.page);
    layoutLight();
    requestAnimationFrame(function() {
      if (light === l) {
        l.observer.observe(l.page, { box: 'border-box' });
      }
    });
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (!gate(now)) {
      return;
    }
    var dt = last ? clamp(now - last, 0, 50) : 16;
    last = now;
    for (var i = 0; i < stages.length; i++) {
      var entry = stages[i];
      if (entry.field && entry.seen) {
        entry.field.frame(dt, entry.mark ? parseFloat(entry.mark.getAttribute('data-spin') || 0) : 0);
      }
    }
  }

  function running() {
    if (!appActive || document.visibilityState === 'hidden' || reducedMotion()) {
      return false;
    }
    for (var i = 0; i < stages.length; i++) {
      if (stages[i].field && stages[i].seen) {
        return true;
      }
    }
    return false;
  }

  function update() {
    if (running() && !raf) {
      gate = frameGate();
      last = performance.now();
      raf = requestAnimationFrame(tick);
    } else if (!running() && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
    }
  }

  function syncAway() {
    document.documentElement.classList.toggle('fx-away', !appActive || document.visibilityState === 'hidden');
  }

  function refresh() {
    syncAway();
    refreshPath();
    unlockedRun();
    update();
  }

  function onActive() {
    appActive = true;
    refresh();
  }

  function onInactive() {
    appActive = false;
    refresh();
  }

  function onMotion() {
    syncMotion();
    for (var i = 0; i < stages.length; i++) {
      layoutStage(stages[i]);
    }
    layoutLight();
    refresh();
  }

  function mount(root, continued) {
    destroy();
    syncMotion();
    continuing = !!continued;
    if (continuing) {
      launched = true;
    }
    var app = window.Telegram && window.Telegram.WebApp;
    appActive = !app || app.isActive !== false;
    syncAway();
    mountEntrance(root);
    mountBar(root);
    mountLabel(root);

    mountSnaps(root);
    var found = root.querySelectorAll('.fx-stage');
    for (var i = 0; i < found.length; i++) {
      mountStage(found[i]);
    }

    dropFields();
    mountLight(root);
    mountCounts(root);
    if (!resizeHandler) {
      resizeHandler = function() {
        fitSnaps();
        for (var i = 0; i < stages.length; i++) {
          layoutStage(stages[i]);
        }
        layoutLight();
        if (unlocked) {
          (unlocked.measure || unlockedMeasure)();
        }
      };
      window.addEventListener('resize', resizeHandler);
      document.addEventListener('visibilitychange', refresh);
      if (app && app.onEvent) {
        app.onEvent('activated', onActive);
        app.onEvent('deactivated', onInactive);
      }
    }
    mountFlow(root);
    mountPath(root);
    mountPlans(root);
    mountPerks(root);
    mountUnlocked(root);

    var celebrate = root.querySelector('.js-celebrate');
    if (celebrate) {
      var host = celebrate.closest('.result-screen') || celebrate.parentNode;
      if (host) {
        var golden = host.querySelector('.fx-stage--stars, .pm-mark--stars');

        burstTimer = setTimeout(function() {
          burstTimer = setTimeout(function() {
            burst(host, golden ? FIELD_COLORS.starsPaid : FIELD_COLORS.premium);
            var giveaway = host.classList.contains('tone-giveaway');
            confetti(host, golden ? CONFETTI_FOIL.stars : giveaway ? CONFETTI_FOIL.giveaway : CONFETTI_FOIL.premium, giveaway);
            orbitOpen();
          }, landing(host.querySelector(MEDIA)));
        }, 0);
      }
    }
    mountLoops(root);
    update();
    launched = true;
    continuing = false;
  }

  function carry(root) {
    destroy();
    syncMotion();
    var found = root.querySelectorAll('.fx-stage');
    for (var i = 0; i < found.length; i++) {
      mountStage(found[i]);
    }
    dropFields();
    mountLight(root);
    update();
  }

  function destroy() {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
    }
    clearTimeout(burstTimer);
    cancelAnimationFrame(loopRaf);
    loopRaf = 0;
    loopLast = 0;
    loops = [];
    var left = [];
    for (var i = 0; i < stages.length; i++) {
      var entry = stages[i];
      for (var o = 0; o < entry.observers.length; o++) {
        entry.observers[o].disconnect();
      }
      if (entry.field) {
        left.push(entry.field);
      }
    }
    stages = [];
    if (left.length) {
      dropFields();
      heldFields = left;
      heldTimer = setTimeout(dropFields, FIELD_HOLD_MS);
    }
    if (light && light.observer) {
      light.observer.disconnect();
    }
    light = null;
    clearTimeout(entranceTimer);
    if (labelWatch) {
      labelWatch.disconnect();
      labelWatch = null;
    }
    while (rolls.length) {
      endRoll(rolls[0]);
    }
    unmountPlans();
    unmountPath();
    unmountUnlocked();
    unmountPerks();
    if (snapObserver) {
      snapObserver.disconnect();
      snapObserver = null;
    }
    snaps = [];
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      document.removeEventListener('visibilitychange', refresh);
      var app = window.Telegram && window.Telegram.WebApp;
      if (app && app.offEvent) {
        app.offEvent('activated', onActive);
        app.offEvent('deactivated', onInactive);
      }
      resizeHandler = null;
    }
  }

  syncMotion();
  if (typeof matchMedia === 'function') {
    var motionWatch = matchMedia('(prefers-reduced-motion: reduce)');
    if (motionWatch.addEventListener) {
      motionWatch.addEventListener('change', onMotion);
    }
  }

  return {
    mount: mount,
    carry: carry,
    destroy: destroy,
    confetti: confetti,

    late: function(ms) {
      if (entranceTimer) {
        clearTimeout(entranceTimer);
        entranceTimer = setTimeout(function() {
          endEntrance(document);
        }, ENTRANCE_MAX_MS + ms);
      }
    },

    layoutLight: layoutLight,

    openPerks: function() {
      perksSet(true);
    }
  };
})();
