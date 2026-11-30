/* 3UP · Арсений Ткачев — портфолио. Без библиотек. Один общий rAF-цикл, который спит, когда ничего не двигается. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const DATA = window.AK_DATA || { fps: 20, dur: {}, peaks: {}, env: {} };
  const ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
  const fmt = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* медиа идёт с CDN (jsDelivr), если он недоступен — тихо переключаемся на сам GitHub Pages */
  const CDN_RE = /^https:\/\/cdn\.jsdelivr\.net\/gh\/[^/]+\/[^/@]+@[^/]+\//;
  const fallback = (el, after) => {
    const swap = () => {
      const s = el.currentSrc || el.src || '';
      if (!CDN_RE.test(s)) return;
      el.src = s.replace(CDN_RE, '');
      if (el.poster && CDN_RE.test(el.poster)) el.poster = el.poster.replace(CDN_RE, '');
      el.load();
      if (after) after();
    };
    el.addEventListener('error', swap);
    if (el.error) swap();
  };

  /* ---------- общий цикл кадров ---------- */
  const jobs = new Set();
  let rafId = 0;
  const tick = (now) => {
    rafId = 0;
    let more = false;
    jobs.forEach((fn) => { if (fn(now)) more = true; });
    if (more) wake();
  };
  const wake = () => { if (!rafId) rafId = requestAnimationFrame(tick); };

  /* ---------- огибающая трека: 3 полосы (низ, середина, верх) из data.js ---------- */
  const envCache = {};
  const envOf = (key) => {
    if (envCache[key]) return envCache[key];
    const src = DATA.env[key];
    if (!src) return null;
    return (envCache[key] = src.map((str) => Float32Array.from(str, (c) => ALPHA.indexOf(c) / 63)));
  };
  const bandsAt = (key, t) => {
    const e = envOf(key);
    if (!e) return [0.5, 0.5, 0.5];
    const f = t * DATA.fps, i = Math.floor(f), k = f - i, n = e[0].length - 1;
    const a = clamp(i, 0, n), b = Math.min(a + 1, n);
    return e.map((arr) => lerp(arr[a], arr[b], k));
  };

  /* ---------- фоновая музыка ---------- */
  const amb = (() => {
    const LEVEL = 0.8;
    let ctx = null, master = null, an = null, eng = null, susT = 0;
    let on = false, busy = false, hidden = false;
    const freq = new Uint8Array(128);
    const listeners = new Set();
    const init = () => {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC || !window.AmbientEngine) return false;
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
      ctx = new AC({ latencyHint: 'playback' });
      const bus = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20; comp.ratio.value = 2.5; comp.attack.value = 0.05; comp.release.value = 0.5;
      master = ctx.createGain(); master.gain.value = 0;
      an = ctx.createAnalyser(); an.fftSize = 256; an.smoothingTimeConstant = 0.84;
      bus.connect(comp).connect(master).connect(an).connect(ctx.destination);
      eng = window.AmbientEngine(ctx, bus);
      eng.schedule(ctx.currentTime + 2);
      setInterval(() => { if (ctx.state === 'running') eng.schedule(ctx.currentTime + 2); }, 500);
      return true;
    };
    const audible = () => on && !busy && !hidden;
    const apply = (slow) => {
      listeners.forEach((fn) => fn(on));
      wake();
      if (!ctx) return;
      clearTimeout(susT);
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      if (audible()) {
        if (ctx.state !== 'running') ctx.resume();
        master.gain.setTargetAtTime(LEVEL, now, slow ? 1.1 : 0.6);
      } else {
        master.gain.setTargetAtTime(0, now, 0.3);
        // полностью останавливаем только по кнопке: на iPhone «разбудить» звук без касания нельзя
        if (!on) susT = setTimeout(() => { if (!on && ctx.state === 'running') ctx.suspend(); }, 2600);
      }
    };
    return {
      toggle() {
        if (!ctx && !init()) return;
        on = !on;
        if (on && ctx.state !== 'running') ctx.resume();
        apply(false);
      },
      setBusy(b) { if (busy === b) return; busy = b; if (on) apply(!b); },
      setHidden(h) { hidden = h; if (on) apply(false); },
      isOn: () => on,
      active: () => audible(),
      onChange: (fn) => listeners.add(fn),
      /* полосы как у треков: низ, середина, верх (0..1) */
      bands() {
        if (!ctx || ctx.state !== 'running' || !audible()) return null;
        an.getByteFrequencyData(freq);
        const avg = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += freq[i]; return s / (b - a) / 255; };
        return [clamp(avg(1, 5) * 1.6, 0, 1), clamp(avg(5, 20) * 2, 0, 1), clamp(avg(20, 60) * 3, 0, 1)];
      },
      spectrum() {
        if (!ctx || ctx.state !== 'running' || !audible()) return null;
        an.getByteFrequencyData(freq);
        return freq;
      },
    };
  })();

  /* кто сейчас звучит (видео со звуком, треки) — фоновая музыка уступает им место */
  const sounding = new Set();
  let busyT = 0;
  const setSounding = (who, playing) => {
    if (playing) sounding.add(who); else sounding.delete(who);
    clearTimeout(busyT);
    if (sounding.size) amb.setBusy(true);
    else busyT = setTimeout(() => amb.setBusy(sounding.size > 0), 700);
  };

  /* ---------- появление ---------- */
  const prepLines = (el) => {
    let tls = $$('.tl', el);
    if (!tls.length && el.innerHTML.includes('<br')) {
      el.innerHTML = el.innerHTML.split(/<br\s*\/?>/i).map((h) => `<span class="ln">${h.trim()}</span>`).join('');
      tls = $$('.ln', el);
    }
    if (!tls.length && el.children.length > 1 && $$(':scope > span', el).length === el.children.length) {
      $$(':scope > span', el).forEach((s) => s.classList.add('ln'));
      tls = $$('.ln', el);
    }
    tls.forEach((tl, i) => {
      tl.innerHTML = `<span class="tli">${tl.innerHTML}</span>`;
      tl.style.setProperty('--i', i);
    });
  };
  $$('.sp').forEach(prepLines);

  /* имя на первом экране: по буквам */
  const heroName = $('.hero-name');
  const nameChars = [];
  if (heroName) {
    let k = 0;
    $$('.hn-l', heroName).forEach((line) => {
      line.innerHTML = Array.from(line.textContent).map((c) => `<span class="ch" style="--i:${k++}"><span class="chi">${c}</span></span>`).join('');
      $$('.chi', line).forEach((el) => nameChars.push(el));
    });
  }

  const revealIO = new IntersectionObserver((entries) => {
    let n = 0;
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      const el = en.target;
      if (!el.style.getPropertyValue('--d')) el.style.setProperty('--d', (n++ * 0.08).toFixed(2) + 's');
      el.classList.add('in');
      revealIO.unobserve(el);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
  $$('.rv, .sp').forEach((el) => { if (!el.closest('.hero')) revealIO.observe(el); });

  let heroShown = false;
  const heroIn = () => {
    if (heroShown) return;
    heroShown = true;
    root.classList.add('loaded');
    $$('.hero .sp').forEach((el, i) => { el.style.setProperty('--d', (0.1 + i * 0.15) + 's'); el.classList.add('in'); });
    if (heroName) heroName.classList.add('in');
  };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => requestAnimationFrame(heroIn));
  else addEventListener('load', () => requestAnimationFrame(heroIn), { once: true });
  setTimeout(heroIn, 1200);

  /* ---------- шапка: прячется при прокрутке вниз ---------- */
  const hud = $('.hud');
  let lastY = scrollY, scrollQueued = false;
  addEventListener('scroll', () => {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      const y = scrollY;
      if (y > 160 && y > lastY + 4) hud.classList.add('hide');
      else if (y < lastY - 4 || y <= 160) hud.classList.remove('hide');
      lastY = y;
    });
  }, { passive: true });

  /* ---------- часы и статус ---------- */
  const liveT = $('.live-t');
  const setClock = () => {
    const d = new Date();
    liveT.innerHTML = String(d.getHours()).padStart(2, '0') + '<span class="colon">:</span>' + String(d.getMinutes()).padStart(2, '0');
  };
  setClock();
  setTimeout(() => { setClock(); setInterval(setClock, 60000); }, (60 - new Date().getSeconds()) * 1000);

  const STATUS = ['пишу музыку', 'свожу барабаны', 'ищу тот самый кик', 'слушаю на телефоне', 'двигаю фейдеры', 'кофе остывает'];
  const rollSt = $('.roll-st');
  const sizer = document.createElement('span');
  sizer.className = 'roll-z';
  sizer.textContent = STATUS.reduce((a, b) => (b.length > a.length ? b : a));
  rollSt.appendChild(sizer);
  let stI = 0;
  let stCur = document.createElement('span');
  stCur.className = 'roll-i';
  stCur.textContent = STATUS[0];
  rollSt.appendChild(stCur);
  const rollTo = (text) => {
    const next = document.createElement('span');
    next.className = 'roll-i pre';
    next.textContent = text;
    rollSt.appendChild(next);
    const prev = stCur;
    prev.classList.add('out');
    next.getBoundingClientRect();
    next.classList.remove('pre');
    stCur = next;
    setTimeout(() => prev.remove(), 800);
  };
  if (!reduce) setInterval(() => { if (!document.hidden) rollTo(STATUS[(stI = (stI + 1) % STATUS.length)]); }, 3400);

  /* ---------- единый «кто сейчас звучит» ---------- */
  let current = null;
  const claim = (who) => { if (current && current !== who) current.release(); current = who; };

  /* ---------- курсор ---------- */
  const curs = $$('.cur');
  const curL = $('.cur-l');
  const cur = {
    classList: {
      add: (c) => curs.forEach((el) => el.classList.add(c)),
      remove: (c) => curs.forEach((el) => el.classList.remove(c)),
      toggle: (c, on) => curs.forEach((el) => el.classList.toggle(c, on)),
    },
    move: (v) => curs.forEach((el) => { el.style.transform = v; }),
    drop: () => curs.forEach((el) => el.remove()),
  };
  const cursor = { x: -100, y: -100, tx: -100, ty: -100, on: false, label: '', target: null };
  const setLabel = (text, dark) => {
    if (!finePointer) return;
    if (text) {
      if (cursor.label !== text) curL.textContent = text;
      cur.classList.add('label');
    } else cur.classList.remove('label');
    cur.classList.toggle('dark', !!dark);
    cursor.label = text || '';
  };
  const refreshCursor = () => {
    if (!finePointer || !cursor.target) return;
    const t = cursor.target;
    const vid = t.closest('.vid');
    const wv = t.closest('.wv');
    const tr = t.closest('.tr');
    const link = t.closest('a, button, .tr-name');
    if (vid && !t.closest('.fs')) { setLabel(vid._ctl ? vid._ctl.label() : 'Смотреть со звуком'); cur.classList.remove('link'); }
    else if (wv && tr && tr._ctl) { setLabel(tr._ctl.hoverLabel(), true); cur.classList.remove('link'); }
    else if (t.closest('.hero-wave')) { setLabel(amb.isOn() ? 'Выключить звук' : 'Включить звук', true); cur.classList.remove('link'); }
    else { setLabel(''); cur.classList.toggle('link', !!link); }
  };
  if (finePointer) {
    root.classList.add('has-cur');
    addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      cursor.tx = e.clientX; cursor.ty = e.clientY;
      if (!cursor.on) { cursor.x = cursor.tx; cursor.y = cursor.ty; cursor.on = true; cur.classList.remove('gone'); }
      if (cursor.target !== e.target) { cursor.target = e.target; refreshCursor(); }
      else if (cursor.label && e.target.closest('.wv')) refreshCursor();
      wake();
    }, { passive: true });
    document.addEventListener('pointerleave', () => { cur.classList.add('gone'); cursor.on = false; });
    addEventListener('blur', () => { cur.classList.add('gone'); cursor.on = false; });
    addEventListener('pointerdown', () => cur.classList.add('down'));
    addEventListener('pointerup', () => cur.classList.remove('down'));
    jobs.add(() => {
      const k = reduce ? 1 : 0.24;
      cursor.x = lerp(cursor.x, cursor.tx, k);
      cursor.y = lerp(cursor.y, cursor.ty, k);
      cur.move(`translate3d(${cursor.x.toFixed(1)}px, ${cursor.y.toFixed(1)}px, 0)`);
      return Math.abs(cursor.x - cursor.tx) + Math.abs(cursor.y - cursor.ty) > 0.3;
    });
  } else cur.drop();

  /* ---------- кнопки звука ---------- */
  const sndBtns = $$('.snd-tg, .hero-snd');
  const heroSndT = $('.hs-t');
  sndBtns.forEach((b) => b.addEventListener('click', () => amb.toggle()));
  amb.onChange((on) => {
    sndBtns.forEach((b) => { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on); });
    if (heroSndT) heroSndT.textContent = on ? 'Выключить звук' : 'Включить звук';
    refreshCursor();
  });

  /* что звучит прямо сейчас — для эквалайзеров, волны и логотипа */
  let npTrack = null;
  const liveBands = () => {
    if (npTrack && !npTrack.paused()) return npTrack.bands();
    return amb.bands();
  };

  const eqs = $$('.eq').map((el) => ({ bars: $$('i', el), v: [0.2, 0.2, 0.2, 0.2] }));
  jobs.add((now) => {
    const b = amb.bands();
    let moving = false;
    eqs.forEach((eq) => {
      eq.bars.forEach((el, i) => {
        const t = b ? 0.15 + 0.85 * clamp([b[0], b[1], b[2], (b[0] + b[1]) / 2][i] * (0.75 + 0.25 * Math.sin(now / 160 + i * 1.7)) * 1.6, 0, 1) : 0.2;
        eq.v[i] = lerp(eq.v[i], t, 0.35);
        if (Math.abs(eq.v[i] - t) > 0.005) moving = true;
        el.style.transform = `scaleY(${eq.v[i].toFixed(3)})`;
      });
    });
    return !!b || moving || amb.active();
  });

  /* ---------- первый экран: живая волна ---------- */
  const hero = $('.hero');
  const wave = $('.hero-wave');
  if (wave) {
    const ctx = wave.getContext('2d');
    let W = 0, H = 0, dpr = 1, n = 0, hs = new Float32Array(0), heroOn = true;
    let mx = -1, pull = 0;
    const layout = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = wave.clientWidth; H = wave.clientHeight;
      wave.width = Math.round(W * dpr); wave.height = Math.round(H * dpr);
      const step = W < 600 ? 6 : 8;
      n = Math.max(30, Math.floor(W / step));
      hs = new Float32Array(n).fill(0.05);
      wake();
    };
    new ResizeObserver(layout).observe(wave);
    new IntersectionObserver(([en]) => { heroOn = en.isIntersecting; if (heroOn) wake(); }).observe(wave);
    hero.addEventListener('pointermove', (e) => { const r = wave.getBoundingClientRect(); mx = e.clientX - r.left; wake(); }, { passive: true });
    hero.addEventListener('pointerleave', () => { mx = -1; });
    hero.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') mx = -1; });
    hero.addEventListener('pointercancel', () => { mx = -1; });
    wave.addEventListener('click', () => amb.toggle());

    jobs.add((now) => {
      if (!heroOn || !W) return false;
      const t = now / 1000;
      const spec = amb.spectrum();
      pull = lerp(pull, mx >= 0 ? 1 : 0, 0.08);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const step = W / n, bw = W < 600 ? 2 : 2.5, mid = H / 2;
      for (let i = 0; i < n; i++) {
        const x = i * step + step / 2;
        let h = reduce ? 0.07 : 0.05 + 0.035 * (Math.sin(t * 1.3 + i * 0.31) * 0.5 + 0.5) + 0.025 * Math.sin(t * 0.6 - i * 0.12);
        if (spec) {
          const d = Math.abs(i - (n - 1) / 2) / ((n - 1) / 2);
          const bin = 1 + Math.floor(Math.pow(d, 1.35) * 52);
          h += Math.pow(Math.min(1, spec[bin] / 255 * 1.35), 1.25) * 0.9;
        }
        let g = 0;
        if (pull > 0.01 && mx >= 0) { const dx = (x - mx) / (W < 600 ? 60 : 110); g = Math.exp(-dx * dx) * 0.5 * pull; h += g; }
        hs[i] = lerp(hs[i], clamp(h, 0.03, 1), 0.22);
        const bh = hs[i] * (H - 2);
        ctx.fillStyle = g > 0.12 ? '#0050ff' : '#0d0d0d';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x - bw / 2, mid - bh / 2, bw, bh, bw / 2); else ctx.rect(x - bw / 2, mid - bh / 2, bw, bh);
        ctx.fill();
      }
      return !reduce || !!spec || pull > 0.01;
    });
  }

  /* имя: буквы приподнимаются у курсора и качаются под музыку */
  if (nameChars.length && !reduce) {
    let nOn = true, nx = -9999, ny = -9999;
    const ys = nameChars.map(() => 0);
    new IntersectionObserver(([en]) => { nOn = en.isIntersecting; if (nOn) wake(); }).observe(heroName);
    hero.addEventListener('pointermove', (e) => { nx = e.clientX; ny = e.clientY; wake(); }, { passive: true });
    hero.addEventListener('pointerleave', () => { nx = ny = -9999; wake(); });
    hero.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') { nx = ny = -9999; wake(); } });
    let centers = [];
    const measure = () => { centers = nameChars.map((el) => { const r = el.parentNode.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2 + scrollY, r.height]; }); };
    addEventListener('resize', measure);
    if (document.fonts) document.fonts.ready.then(measure); else measure();
    jobs.add((now) => {
      if (!nOn) return false;
      if (!centers.length) measure();
      const b = liveBands();
      let moving = false;
      nameChars.forEach((el, i) => {
        const [cx, cy, h] = centers[i] || [0, 0, 100];
        let t = 0;
        if (nx > -9999) {
          const dx = (nx - cx) / (h * 0.7), dy = (ny - (cy - scrollY)) / (h * 1.1);
          t -= Math.exp(-(dx * dx + dy * dy)) * h * 0.09;
        }
        if (b) t -= (b[0] * 0.7 + b[1] * 0.3) * h * 0.05 * (0.5 + 0.5 * Math.sin(now / 260 + i * 0.85));
        ys[i] = lerp(ys[i], t, 0.12);
        if (Math.abs(ys[i] - t) > 0.1) moving = true;
        el.style.transform = `translate3d(0, ${ys[i].toFixed(2)}px, 0)`;
      });
      return moving || !!b || nx > -9999 || amb.active();
    });
  }

  /* ---------- видео ---------- */
  const loadIO = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      en.target._ctl.load();
      loadIO.unobserve(en.target);
    });
  }, { rootMargin: '900px 0px' });

  const viewIO = new IntersectionObserver((entries) => {
    entries.forEach((en) => en.target._ctl.visible(en.isIntersecting));
  }, { threshold: 0.2 });

  $$('.vid').forEach((box) => {
    const v = $('video', box);
    const bar = $('.bar', box);
    const sndT = $('.snd-t', box);
    let mode = 'preview'; // preview | sound
    let inView = false, loaded = false;
    const ctl = {
      load() {
        if (loaded) return;
        loaded = true;
        v.src = v.dataset.src;
        v.preload = 'auto';
      },
      visible(on) {
        inView = on;
        if (on) { ctl.load(); if (mode === 'preview') v.play().catch(() => {}); }
        else if (!v.paused) { v.pause(); }
        sync();
      },
      label() {
        if (mode === 'preview') return 'Смотреть со звуком';
        return v.paused ? 'Продолжить' : 'Пауза';
      },
      release() { toPreview(); },
    };
    box._ctl = ctl;
    fallback(v, () => { if (inView || mode === 'sound') v.play().catch(() => {}); });
    const sync = () => {
      box.classList.toggle('sound', mode === 'sound');
      box.classList.toggle('playing', mode === 'sound' && !v.paused);
      sndT.textContent = mode === 'sound' ? (v.paused ? 'Пауза' : 'Звук включён') : 'Смотреть со звуком';
      setSounding(ctl, mode === 'sound' && !v.paused);
      if (cursor.target && box.contains(cursor.target)) refreshCursor();
    };
    const toPreview = () => {
      mode = 'preview';
      v.muted = true; v.loop = true;
      if (inView) v.play().catch(() => {}); else v.pause();
      bar.style.transform = 'scaleX(0)';
      sync();
    };
    const toSound = () => {
      ctl.load();
      claim(ctl);
      mode = 'sound';
      v.loop = false; v.muted = false;
      try { v.currentTime = 0; } catch (_) {}
      v.play().catch(() => { v.muted = true; toPreview(); });
      sync();
      wake();
    };
    box.addEventListener('click', (e) => {
      if (e.target.closest('.fs')) return;
      if (mode === 'preview') toSound();
      else if (v.paused) { claim(ctl); v.play().catch(() => {}); }
      else v.pause();
    });
    $('.fs', box).addEventListener('click', (e) => {
      e.stopPropagation();
      if (mode === 'preview') toSound();
      if (v.requestFullscreen) v.requestFullscreen().catch(() => {});
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
    });
    v.addEventListener('play', () => { sync(); wake(); });
    v.addEventListener('pause', sync);
    v.addEventListener('ended', () => { if (current === ctl) current = null; try { v.currentTime = 0; } catch (_) {} toPreview(); });
    v.addEventListener('volumechange', () => { if (!v.muted && mode === 'preview') { mode = 'sound'; claim(ctl); sync(); } });
    jobs.add(() => {
      if (mode !== 'sound' || v.paused || !v.duration) return false;
      bar.style.transform = `scaleX(${(v.currentTime / v.duration).toFixed(4)})`;
      return true;
    });
    loadIO.observe(box);
    viewIO.observe(box);
  });
  document.addEventListener('fullscreenchange', () => {
    $$('.vid video').forEach((v) => { v.controls = document.fullscreenElement === v; });
  });

  /* ---------- аудио-плееры с волной ---------- */
  const np = $('.np');
  const npT = $('.np-t');
  const npBars = $$('.np-eq i');

  const hash = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

  $$('.tr').forEach((row) => {
    const key = row.dataset.key;
    const canvas = $('.wv', row);
    const btn = $('.tr-p', row);
    const timeEl = $('.tr-time', row);
    const ctx = canvas.getContext('2d');
    const peaks = DATA.peaks[key] || Array(120).fill(0.5);
    const dur = DATA.dur[key] || 0;
    let audio = null;
    let bars = [], weights = [], W = 0, H = 0, dpr = 1;
    let live = 0, hoverX = -1, hovered = false, dragging = false;
    const lv = [0.5, 0.5, 0.5];

    const ensure = () => {
      if (audio) return audio;
      audio = new Audio();
      audio.preload = 'auto';
      audio.src = row.dataset.src;
      fallback(audio, () => { if (current === ctl) audio.play().catch(() => {}); });
      audio.addEventListener('play', () => { row.classList.add('on'); btn.setAttribute('aria-label', 'Пауза'); setSounding(ctl, true); showNp(); wake(); refreshCursor(); });
      audio.addEventListener('pause', () => { row.classList.remove('on'); btn.setAttribute('aria-label', 'Слушать'); setSounding(ctl, false); showNp(); wake(); refreshCursor(); });
      audio.addEventListener('ended', () => { try { audio.currentTime = 0; } catch (_) {} if (current === ctl) current = null; setSounding(ctl, false); draw(); timeEl.textContent = fmt(dur); });
      return audio;
    };
    const ctl = {
      title: row.dataset.title,
      release() { if (audio && !audio.paused) audio.pause(); },
      toggle() {
        ensure();
        if (audio.paused) { claim(ctl); npTrack = ctl; audio.play().catch(() => {}); }
        else audio.pause();
      },
      paused: () => !audio || audio.paused,
      bands: () => lv,
      hoverLabel() {
        if (hoverX < 0 || !W) return audio && !audio.paused ? 'Пауза' : 'Слушать';
        return fmt((hoverX / W) * dur);
      },
    };
    row._ctl = ctl;

    const layout = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth; H = canvas.clientHeight;
      if (!W || !H) return;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      const step = W < 420 ? 4 : 5;
      const n = Math.max(24, Math.floor(W / step));
      bars = []; weights = [];
      for (let i = 0; i < n; i++) {
        const p = (i / (n - 1)) * (peaks.length - 1), a = Math.floor(p), b = Math.min(a + 1, peaks.length - 1);
        bars.push(lerp(peaks[a], peaks[b], p - a));
        const r0 = hash(i), r1 = hash(i + 91.3), r2 = hash(i + 17.7), s = r0 + r1 + r2;
        weights.push([r0 / s, r1 / s, r2 / s]);
      }
      draw();
    };

    const draw = () => {
      if (!W || !bars.length) return;
      const n = bars.length, step = W / n, bw = Math.max(1.5, step * 0.5);
      const played = audio && dur ? audio.currentTime / dur : 0;
      const active = row.classList.contains('on') || played > 0;
      const accent = hovered && finePointer;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const mid = H / 2;
      for (let i = 0; i < n; i++) {
        const x = i * step + (step - bw) / 2;
        const fx = (i + 0.5) / n;
        const w = weights[i];
        const mix = lv[0] * w[0] + lv[1] * w[1] + lv[2] * w[2];
        let h = bars[i] * lerp(1, 0.28 + 1.0 * mix, live);
        h = clamp(h, 0.06, 1) * (H - 2);
        if (active && fx <= played) ctx.fillStyle = accent ? '#0050ff' : '#0d0d0d';
        else if (hoverX >= 0 && fx <= hoverX / W) ctx.fillStyle = accent ? 'rgba(0,80,255,.45)' : '#9a9a9a';
        else ctx.fillStyle = accent ? 'rgba(0,80,255,.2)' : '#d4d4d4';
        const r = Math.min(bw / 2, 1.5);
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, mid - h / 2, bw, h, r); else ctx.rect(x, mid - h / 2, bw, h);
        ctx.fill();
      }
    };

    jobs.add(() => {
      const playing = audio && !audio.paused;
      const target = playing && !reduce ? 1 : 0;
      live = lerp(live, target, 0.08);
      if (Math.abs(live - target) < 0.002) live = target;
      if (playing) {
        const b = bandsAt(key, audio.currentTime);
        for (let i = 0; i < 3; i++) lv[i] = lerp(lv[i], b[i], 0.45);
        timeEl.textContent = fmt(audio.currentTime);
      }
      draw();
      return playing || live !== target;
    });

    const seekFrom = (e) => {
      const r = canvas.getBoundingClientRect();
      const f = clamp((e.clientX - r.left) / r.width, 0, 1);
      ensure();
      const go = () => { try { audio.currentTime = f * (audio.duration || dur); } catch (_) {} draw(); timeEl.textContent = fmt(f * dur); };
      if (audio.readyState >= 1) go(); else audio.addEventListener('loadedmetadata', go, { once: true });
      if (audio.paused) { claim(ctl); npTrack = ctl; audio.play().catch(() => {}); }
    };
    canvas.addEventListener('pointerdown', (e) => { if (e.button) return; dragging = true; canvas.setPointerCapture(e.pointerId); seekFrom(e); });
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      hoverX = e.pointerType === 'mouse' ? e.clientX - r.left : -1;
      if (dragging) seekFrom(e);
      draw();
    });
    canvas.addEventListener('pointerup', () => { dragging = false; });
    canvas.addEventListener('pointercancel', () => { dragging = false; });
    canvas.addEventListener('pointerleave', () => { hoverX = -1; draw(); });
    row.addEventListener('pointerenter', (e) => { hovered = true; if (e.pointerType === 'mouse') ensure(); draw(); });
    row.addEventListener('pointerleave', () => { hovered = false; draw(); });
    row.addEventListener('touchstart', ensure, { passive: true, once: true });
    btn.addEventListener('click', ctl.toggle);
    const nm = $('.tr-name', row);
    if (nm) nm.addEventListener('click', ctl.toggle);

    new ResizeObserver(layout).observe(canvas);
    if (document.fonts) document.fonts.ready.then(layout);
  });

  const showNp = () => {
    const playing = npTrack && !npTrack.paused();
    if (playing) { npT.textContent = npTrack.title; np.hidden = false; requestAnimationFrame(() => np.classList.add('on')); }
    else np.classList.remove('on');
    np.setAttribute('aria-label', playing ? 'Пауза: ' + npTrack.title : 'Пауза');
  };
  np.addEventListener('click', () => { if (npTrack) npTrack.toggle(); });
  np.addEventListener('transitionend', () => { if (!np.classList.contains('on')) np.hidden = true; });
  const npV = [0.2, 0.2, 0.2, 0.2];
  jobs.add((now) => {
    if (!npTrack || npTrack.paused()) return false;
    const b = npTrack.bands();
    const t = [b[0], b[1], b[2], (b[0] + b[1]) / 2 * (0.7 + 0.3 * Math.sin(now / 90))];
    npBars.forEach((el, i) => {
      npV[i] = lerp(npV[i], 0.15 + 0.85 * t[i], 0.5);
      el.style.transform = `scaleY(${npV[i].toFixed(3)})`;
    });
    return true;
  });

  /* ---------- логотип 3UP: пиксели «3» пританцовывают под звук, в подвале — ещё и за курсором ---------- */
  $$('.lg').forEach((lg) => {
    const svg = $('svg', lg);
    const parts = $$('path', svg);
    const big = lg.classList.contains('ft-logo');
    const ys = parts.map(() => 0);
    let on = true, mx = -1;
    new IntersectionObserver(([en]) => { on = en.isIntersecting; if (on) wake(); }).observe(lg);
    if (big) {
      lg.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(); mx = (e.clientX - r.left) / r.width * 101; wake(); }, { passive: true });
      lg.addEventListener('pointerleave', () => { mx = -1; wake(); });
    }
    const cx = parts.map((p) => { try { const bb = p.getBBox(); return bb.x + bb.width / 2; } catch (_) { return 50; } });
    if (reduce) return;
    jobs.add((now) => {
      if (!on) return false;
      const b = liveBands();
      let moving = false;
      parts.forEach((p, i) => {
        const block = p.classList.contains('lg-b');
        let t = 0;
        if (b) {
          if (block) t -= (b[i % 3] * 0.8 + 0.2 * b[0]) * (big ? 1.1 : 0.9) * (0.5 + 0.5 * Math.sin(now / 200 + i * 1.3));
          else t -= (b[0] * 0.7 + b[1] * 0.3) * (big ? 0.8 : 0.5) * (0.5 + 0.5 * Math.sin(now / 280 + i));
        }
        if (big && mx >= 0) { const d = (mx - cx[i]) / 14; t -= Math.exp(-d * d) * 2.5; }
        ys[i] = lerp(ys[i], t, 0.16);
        if (Math.abs(ys[i] - t) > 0.01) moving = true;
        p.style.transform = `translateY(${ys[i].toFixed(3)}px)`;
      });
      return moving || !!b || mx >= 0 || amb.active();
    });
  });

  /* при уходе со вкладки — тишина */
  document.addEventListener('visibilitychange', () => amb.setHidden(document.hidden));
})();
