// @ts-nocheck
/* Phone interface ("更好的页面"): bounce scrolling, swipe actions in the file list, liquid glass,
   menus that grow out of their button, a meta line under the title, tidier sidebar, and note styling.
   Ported from the standalone bounce-scroll plugin; works on raw DOM, so it is left untyped. */
import { Component, Platform, Menu, Notice, TFile, setIcon, Modal, apiVersion } from 'obsidian';
import { IOS, springEasing, springEasingOver } from './spring';

/* ---------- 按 iOS UIScrollView 的物理模型 ----------
 * 1. 拉过边缘：橡皮筋阻尼 b = (1 - 1/(x*c/d + 1)) * d，c = 0.55
 * 2. 回弹：临界阻尼弹簧 x(t) = (x0 + (v0 + ω·x0)·t)·e^(-ω·t)
 *    实测冲出距离 ≈ 30 × 撞击速度（px/ms），峰值 = v0/(ω·e) → ω = 1/(30e) ≈ 0.0123 /ms
 *    这样冲到最远约 80ms，整个过程约 0.6–0.7s，和实测一致
 */
const C = 0.55;
const OMEGA = 1 / (30 * Math.E);
const MAX_PEAK = 120;                   // 冲出去最多 120px
// 苹果的弹簧（时长 0.45s、回弹 0.2）换算成的曲线：菜单展开、置顶挪行都用它
const SPRING = 'linear(0, 0.0193, 0.0686, 0.1377, 0.2184, 0.3046, 0.3917, 0.4762, 0.5559, 0.6291, 0.6951, 0.7536, 0.8045, 0.8481, 0.8850, 0.9156, 0.9406, 0.9608, 0.9767, 0.9889, 0.9981, 1.0048, 1.0095, 1.0124, 1.0141, 1.0149, 1.0148, 1.0143, 1.0134, 1.0122, 1.0110, 1.0097, 1.0084, 1.0072, 1.0060, 1.0050, 1.0041, 1.0032, 1.0025, 1.0020, 1)';
// 不回弹的那条（菜单里的内容用的）：给会变高变矮的东西用
const SMOOTH = 'linear(0, 0.0207, 0.0713, 0.1392, 0.2158, 0.2951, 0.3732, 0.4476, 0.5167, 0.5797, 0.6365, 0.6871, 0.7317, 0.7707, 0.8047, 0.8341, 0.8595, 0.8812, 0.8998, 0.9156, 0.9291, 0.9405, 0.9501, 0.9583, 0.9651, 0.9709, 0.9757, 0.9798, 0.9832, 0.9860, 0.9884, 0.9903, 0.9920, 0.9934, 0.9945, 0.9954, 0.9962, 0.9969, 0.9974, 0.9979, 1)';
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const rubber = (x, d) => Math.sign(x) * (1 - 1 / (Math.abs(x) * C / d + 1)) * d;

const springs = new WeakMap();          // 每个滚动层上正在跑的弹簧
function stopSpring(el) { const id = springs.get(el); if (id) cancelAnimationFrame(id); springs.delete(el); }
function setY(el, y) { el.style.transform = Math.abs(y) < 0.3 ? '' : `translate3d(0,${y.toFixed(2)}px,0)`; }
function spring(el, x0, v0) {
  stopSpring(el);
  const t0 = performance.now();
  const step = (now) => {
    const t = now - t0;
    const e = Math.exp(-OMEGA * t);
    const x = (x0 + (v0 + OMEGA * x0) * t) * e;
    const v = (v0 - OMEGA * (v0 + OMEGA * x0) * t) * e;
    if (t > 80 && Math.abs(x) < 0.3 && Math.abs(v) < 0.01) { setY(el, 0); springs.delete(el); return; }
    setY(el, x);
    springs.set(el, requestAnimationFrame(step));
  };
  springs.set(el, requestAnimationFrame(step));
}

// 从手指下面往上找，第一个真正能上下滚动的容器
function findScroller(target) {
  let el = target instanceof Element ? target : target && target.parentElement;
  while (el && el !== document.body) {
    // 先看内容是否比框高（便宜），够高了才去读样式（贵）：手指一按下就要找，越快越好
    if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el;
    el = el.parentElement;
  }
  return target instanceof Element ? target.closest('.cm-scroller, .markdown-preview-view, .nav-files-container') : null;
}

// 里面那块小列表已经滑到头，但包着它的那一页还能往同一个方向滚：这一下交给外面那一页，
// 不在小列表上回弹（以前回弹把手势吃掉，长列表下面的内容就再也滑不到）
function outerCanMove(inner, towardTop) {
  for (let a = inner.parentElement; a && a !== document.body; a = a.parentElement) {
    if (a.scrollHeight > a.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(a).overflowY)) {
      return towardTop ? a.scrollTop > 0 : a.scrollTop + a.clientHeight < a.scrollHeight - 2;
    }
  }
  return false;
}

// 菜单弹出/收起引起的界面变化：和别的功能无关，别让它们为此重新整理一遍（整理很费力，会在动画收尾时顿一下）
const MENUISH = '.menu, .menu-scroll, .suggestion-container, .ios-popover';
const iosMenuOnly = (r) => {
  const e = r.target && (r.target.nodeType === 1 ? r.target : r.target.parentElement);
  if (e && e.closest && e.closest(MENUISH)) return true;
  const nodes = [...r.addedNodes, ...r.removedNodes].filter((n) => n.nodeType === 1);
  return nodes.length > 0 && nodes.every((n) => n.matches && (n.matches(MENUISH) || n.classList.contains('menu-backdrop') || n.classList.contains('suggestion-bg')));
};
// 正文里打字产生的界面变化、插件自己画的标题信息行：别的功能都不需要为此重新整理（打字时会一顿一顿）
const iosInContent = (n) => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return !!(e && e.closest && e.closest('.cm-scroller, .markdown-preview-view, .ios-note-meta')); };
const iosIgnorable = (r) => iosInContent(r.target) || iosMenuOnly(r) || [...r.addedNodes, ...r.removedNodes].every((n) => n.nodeType === 1 && n.classList && n.classList.contains('ios-note-meta'));
// 侧栏文件列表里的变化（滚动时它会不停地补画、拿掉行）：只有管文件列表的功能需要看，别的功能看了只会白忙
const iosInFileList = (r) => { const e = r.target && (r.target.nodeType === 1 ? r.target : r.target.parentElement); return !!(e && e.closest && e.closest('.nav-files-container')); };
// 菜单动画进行时，别的整理工作先等一等，免得动画中途卡一下
const iosRunIdle = (fn) => { const w = (window.__iosBusy || 0) - performance.now(); if (w > 0) setTimeout(fn, w + 30); else fn(); };

export interface IosHost {
  app: any;
  manifest: any;
  settings: { pinned: string[]; lastApiVersion?: string };
  saveSoon(): void;
}

export class IosUi extends Component {
  app: any;
  manifest: any;
  /** Set once loaded: open the "pick sections" dialog for a note. */
  openPickSections: (file: unknown) => Promise<void> = async () => {};
  /** Set once loaded on phones: run the health check and show the result. */
  runHealthCheck: (() => void) | null = null;
  constructor(private host: IosHost) { super(); this.app = host.app; this.manifest = host.manifest; }

  /* ---------- 整页变化只用一个监视器 ----------
   * 以前八个功能各开一个监视器盯整个页面，打一个字八个都会被叫醒。现在只开一个：
   * 正文里的变化在这里一次性筛掉，剩下的才分给各功能；正在打字时先攒着，停手 0.4 秒后再分。
   * 各功能拿到的记录跟以前一样（以前它们也都不看正文里的变化），所以行为不变。
   */
  setupWatch() {
    const subs = new Set();
    let buf = [], timer = 0, typingUntil = 0;
    const flush = () => {
      timer = 0;
      const rs = buf; buf = [];
      const keep = rs.filter((r) => !iosInContent(r.target));
      if (!keep.length) return;
      for (const fn of [...subs]) { try { fn(keep); } catch (e) { console.error(e); } }
    };
    const mo = new MutationObserver((rs) => {
      for (const r of rs) buf.push(r);
      const wait = typingUntil - performance.now();
      if (wait > 0) {
        // 一直不停手时别让攒的越来越多：先把正文里的扔掉
        if (buf.length > 3000) buf = buf.filter((r) => !iosInContent(r.target));
        if (!timer) timer = setTimeout(flush, wait + 50);
        return;
      }
      clearTimeout(timer);
      flush();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    // 在正文、输入框里打字（包括中文输入法选词）时，记下「正在打字」
    const typing = (e) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.closest('.cm-editor, [contenteditable="true"], textarea, input')) return;
      typingUntil = performance.now() + 400;
    };
    for (const type of ['keydown', 'beforeinput', 'input', 'compositionupdate']) this.registerDomEvent(document, type, typing, { capture: true, passive: true });
    this.register(() => { mo.disconnect(); clearTimeout(timer); buf = []; subs.clear(); });
    /** 订阅整页的变化（已去掉正文里的）；返回取消订阅的函数 */
    this.watch = (fn) => { subs.add(fn); return () => subs.delete(fn); };
  }

  onload() {
    document.body.classList.add('bounce-on');
    this.register(() => document.body.classList.remove('bounce-on'));
    this.setupWatch();
    try { this.setupSpringVars(); } catch (e) { console.error(e); }
    try { this.setupPickSections(); } catch (e) { console.error(e); }
    try { this.setupFolderMotion(); } catch (e) { console.error(e); }
    if (!Platform.isMobile) {
      document.body.classList.add('bounce-desktop');
      this.register(() => document.body.classList.remove('bounce-desktop'));
      this.setupFonts().catch((e) => console.error(e));
      return;
    }

    /* ---- 手指拉住边缘 ---- */
    let el = null, sx = 0, sy = 0, edgeY = null, dir = 0, off = 0, axis = null, active = false, touching = false, onRow = false, rowBusy = false;
    let lastY = 0, lastT = 0, fingerV = 0, lastLift = -1e9;

    const start = (e) => {
      touching = true;
      if (e.touches.length !== 1) return;
      el = findScroller(e.target);
      if (el) stopSpring(el);
      if (el) setY(el, 0);
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; axis = null; edgeY = null; dir = 0; off = 0; active = false;
      // 按在文件那一行上：横滑归「右滑/左滑按钮」，回弹要跟它用同一个判断标准，免得两边各认各的
      onRow = !!(e.target && e.target.closest && e.target.closest('.nav-files-container .tree-item-self'));
      lastY = sy; lastT = performance.now(); fingerV = 0;
    };
    const move = (e) => {
      if (!el || e.touches.length !== 1) return;
      const x = e.touches[0].clientX, y = e.touches[0].clientY, now = performance.now();
      if (now > lastT) fingerV = 0.7 * ((y - lastY) / (now - lastT)) + 0.3 * fingerV;
      lastY = y; lastT = now;
      if (!axis) {
        const th = onRow ? 8 : 6;
        if (Math.abs(x - sx) < th && Math.abs(y - sy) < th) return;
        axis = Math.abs(y - sy) > Math.abs(x - sx) ? 'y' : 'x';
        // 文件行的左右滑按钮开着：这一下手势不回弹。只在认出方向时查一次，不再每一帧都搜整页
        rowBusy = axis === 'y' && onRow && !!document.querySelector('.ios-swipe-open, .ios-swiping');
      }
      if (axis !== 'y' || rowBusy) return;
      if (edgeY === null) {
        const atTop = el.scrollTop <= 0, atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
        const pullDown = y > sy;
        if (((atTop && pullDown) || (atBottom && !pullDown)) && outerCanMove(el, pullDown)) { el = null; return; }
        if (atTop && pullDown) { edgeY = sy; dir = 1; }
        else if (atBottom && !pullDown) { edgeY = sy; dir = -1; }
        else { sy = y; return; }
      }
      const d = y - edgeY;
      if (d * dir <= 0) { setY(el, 0); edgeY = null; dir = 0; off = 0; active = false; sy = y; return; }
      active = true;
      off = rubber(d, el.clientHeight || 700);
      setY(el, off);
      e.stopPropagation();                      // 这段手势归回弹，不给 Obsidian 的下拉动作
      if (e.cancelable) e.preventDefault();
    };
    const end = (e) => {
      if (!e.touches.length) { touching = false; lastLift = performance.now(); }
      if (active && el) {
        e.stopPropagation();
        // 松手时带上手指速度（经过橡皮筋折算），弹回更自然
        const v0 = Math.max(-3, Math.min(3, fingerV * 0.3));
        spring(el, off, (v0 * dir > 0) ? v0 : 0);
      }
      el = null; active = false; off = 0; edgeY = null;
    };
    const opt = { capture: true, passive: false };
    this.registerDomEvent(window, 'touchstart', start, { capture: true, passive: true });
    this.registerDomEvent(window, 'touchmove', move, opt);
    this.registerDomEvent(window, 'touchend', end, opt);
    this.registerDomEvent(window, 'touchcancel', end, opt);

    /* ---- 惯性撞到边缘：速度直接接到弹簧上，没有停顿 ---- */
    const track = new WeakMap();
    const onScroll = (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      const now = performance.now(), top = t.scrollTop;
      const prev = track.get(t);
      if (!prev) { track.set(t, { top, t: now, v: 0 }); return; }
      const v = now - prev.t < 120 ? 0.7 * (top - prev.top) / Math.max(1, now - prev.t) + 0.3 * prev.v : 0;
      const prevTop = prev.top;
      // 同一个记录反复用，滚动时不再每一帧都新建一个
      prev.top = top; prev.t = now; prev.v = v;
      if (touching || springs.has(t)) return;
      // 只认手指甩出去的惯性：列表变长变短时浏览器自己挪的滚动位置不算撞边
      if (now - lastLift > 2500) return;
      const max = t.scrollHeight - t.clientHeight;
      if (max <= 0) return;
      const hitTop = top <= 0 && prevTop > 0 && v < -0.15;
      const hitBottom = top >= max - 1 && prevTop < max - 1 && v > 0.15;
      if (!hitTop && !hitBottom) return;
      // 内容往反方向冲：滚到顶（v<0）→ 内容往下冲
      let v0 = -v;
      const cap = MAX_PEAK * OMEGA * Math.E;   // 峰值不超过 MAX_PEAK
      v0 = Math.max(-cap, Math.min(cap, v0));
      spring(t, 0, v0);
    };
    this.registerDomEvent(document, 'scroll', onScroll, { capture: true, passive: true });

    // 每个功能单独启动：一个出错不会连累后面的，并且把错误直接显示出来
    const safe = (name, fn) => { try { const r = fn(); if (r && r.catch) r.catch((e) => new Notice(`More Tools：「${name}」出错：${e && e.message}`, 10000)); } catch (e) { new Notice(`More Tools：「${name}」出错：${e && e.message}`, 10000); console.error(e); } };
    safe('右滑按钮', () => this.setupSwipe());
    safe('文件行按下变灰', () => this.setupRowPress());
    safe('开关拉长', () => this.setupSwitchMotion());
    safe('液态玻璃', () => this.setupGlass());
    safe('点顶部回顶', () => this.setupTapTop());
    safe('设置按钮', () => this.setupSettingsButton());
    safe('文件列表', () => this.setupSwitcherTop());
    safe('标题信息行', () => this.setupNoteMeta());
    safe('菜单玻璃', () => this.setupSheetGlass());
    safe('细滚动条', () => this.setupScrollbar());
    safe('自定义字体', () => this.setupFonts());
    safe('文件夹卡片', () => this.setupFolderCards());
    safe('文件顺序防闪', () => this.setupOrderLock());
    safe('菜单从按钮长出来', () => this.setupPopoverMorph());
    safe('导航栏不误触', () => this.setupNavbarDeadZone());
    safe('体检', () => this.setupHealthCheck());
  }

  /* ---------- 细滚动条：只在滚动时出现，停下后淡出 ---------- */
  setupScrollbar() {
    // 记下每个容器最后一次滚动的时间。滚动时每一帧只记个时间，不再每一帧都关掉、重开一个计时器；
    // 计时器到点时看一眼：停够 0.9 秒才藏起滚动条，还在滚就再等剩下的时间
    const last = new WeakMap();
    const hide = (el) => {
      const wait = 900 - (performance.now() - last.get(el));
      if (wait > 0) { setTimeout(() => hide(el), wait); return; }
      last.delete(el);
      el.classList.remove('ios-scrolling');
    };
    this.registerDomEvent(document, 'scroll', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      if (!last.has(el)) { el.classList.add('ios-scrolling'); setTimeout(() => hide(el), 900); }
      last.set(el, performance.now());
    }, { capture: true, passive: true });
  }

  /* ---------- 自定义字体：读取插件文件夹里 fonts/ 下的字体文件 ---------- */
  async setupFonts() {
    const ad = this.app.vault.adapter;
    const isFont = (f) => /\.(ttf|otf|woff2?)$/i.test(f);
    const listFonts = async (d) => ((await ad.exists(d)) ? (await ad.list(d)).files.filter(isFont) : []);
    // 字体放在 More Tools 文件夹的 fonts/ 里；还没搬过来的话，先用旧插件 fonts/ 里的
    const dir = `${this.manifest.dir}/fonts`;
    if (!(await ad.exists(dir))) { try { await ad.mkdir(dir); } catch (e) {} }
    let files = await listFonts(dir);
    if (!files.length) files = await listFonts(`${this.app.vault.configDir}/plugins/bounce-scroll/fonts`);
    if (!files.length) return;
    const weightOf = (n) => {
      n = n.toLowerCase();
      if (/thin/.test(n)) return 100; if (/extralight|ultralight/.test(n)) return 200; if (/light/.test(n)) return 300;
      if (/semibold|demibold/.test(n)) return 600; if (/extrabold|heavy|black/.test(n)) return 800; if (/bold/.test(n)) return 700;
      if (/medium/.test(n)) return 500; if (/vf|variable/.test(n)) return '100 900'; return 400;
    };
    const fmt = { ttf: 'truetype', otf: 'opentype', woff: 'woff', woff2: 'woff2' };
    const urls = [], rules = [];
    for (const f of files) {
      const buf = await ad.readBinary(f);
      const ext = f.split('.').pop().toLowerCase();
      const url = URL.createObjectURL(new Blob([buf]));
      urls.push(url);
      rules.push(`@font-face{font-family:"iOS手感字体";src:url(${url}) format("${fmt[ext]}");font-weight:${weightOf(f.split('/').pop())};font-style:normal;font-display:swap;}`);
    }
    const st = document.createElement('style');
    st.textContent = rules.join('\n') + `
body.bounce-on.ios-custom-font{--font-text-theme:"iOS手感字体",-apple-system,system-ui,sans-serif;--font-interface-theme:"iOS手感字体",-apple-system,system-ui,sans-serif;}`;
    document.head.appendChild(st);
    document.body.classList.add('ios-custom-font');
    this.register(() => { st.remove(); document.body.classList.remove('ios-custom-font'); urls.forEach((u) => URL.revokeObjectURL(u)); });
  }

  /* ---------- 侧栏文件夹：右边显示里面有几篇笔记 ---------- */
  /* ---------- 文件夹展开/收起：像 iOS 的列表 ----------
   * Obsidian 的文件列表里，文件夹展开/收起都走文件夹自己的 updateCollapsed：
   * 先改 is-collapsed，再用 0.1 秒把这一组的高度拉开/压到 0，收起的最后把这一组从页面上拿掉；
   * 前后各让文件列表重新排一次（只画看得见的行、给每个文件夹设预留高度）。
   * 这里接管 updateCollapsed：动画期间这一组的高度定住不变，整页排版不动，只用位移和裁切；
   * 收起时动画放完才把这一组拿掉，之后 Obsidian 照常重新排版。
   */
  setupFolderMotion() {
    this.folderStates = new Set();
    this.folderBusy = new WeakSet();
    const tryPatch = () => {
      let leaves = [];
      try { leaves = this.app.workspace.getLeavesOfType('file-explorer') || []; } catch (e) {}
      for (const leaf of leaves) {
        const items = leaf.view && leaf.view.fileItems;
        if (!items) continue;
        const item = Object.values(items).find((it) => it && it.childrenEl && it.vChildren && typeof it.setCollapsed === 'function');
        if (!item) continue;
        const own = Object.getPrototypeOf(item);
        let base = own;
        while (base && !Object.prototype.hasOwnProperty.call(base, 'updateCollapsed')) base = Object.getPrototypeOf(base);
        if (!base) return true;            // 认不出来：不接管，用 Obsidian 自己的
        const origU = base.updateCollapsed, self = this;
        const ownS = Object.prototype.hasOwnProperty.call(own, 'setCollapsed') ? own.setCollapsed : null;
        // setCollapsed 一开头会清掉这一组的预留高度：清之前先记下它此刻有多高
        if (ownS) own.setCollapsed = function (t, n) {
          if (t && !this.collapsed && this.childrenEl && this.childrenEl.parentNode) this.__iosH = this.childrenEl.offsetHeight;
          return ownS.call(this, t, n);
        };
        base.updateCollapsed = function (animate) {
          if (!animate || reduceMotion() || !this.el || !this.childrenEl || !this.el.closest('.nav-files-container')) {
            for (const s of self.folderStates) if (s.item === this) s.stop();
            return origU.call(this, animate);
          }
          return self.folderMotion(this);
        };
        this.register(() => {
          base.updateCollapsed = origU;
          if (ownS) own.setCollapsed = ownS;
          for (const s of [...this.folderStates]) s.end();
        });
        return true;
      }
      return false;
    };
    this.app.workspace.onLayoutReady(() => {
      if (tryPatch()) return;
      const ref = this.app.workspace.on('layout-change', () => { if (tryPatch()) this.app.workspace.offref(ref); });
      this.registerEvent(ref);
    });
  }

  folderMotion(item) {
    const DUR = 420;
    const kids = item.childrenEl, el = item.el, closing = item.collapsed;
    const box = el.closest('.nav-files-container');
    // 上一次还没放完（点到一半又点）：从它眼下露出的高度接着走
    let from = null;
    for (const s of [...this.folderStates]) if (s.item === item) { from = s.visible(); s.stop(); }
    el.toggleClass('is-collapsed', closing);
    const icon = el.find('.collapse-icon');
    if (icon) icon.toggleClass('is-collapsed', closing);
    let H;
    if (closing) {
      if (!kids.parentNode) return Promise.resolve();
      H = Math.max(item.__iosH || 0, kids.offsetHeight);
    } else {
      kids.show();
      if (kids.parentNode !== el) el.insertBefore(kids, el.querySelector(':scope > .ios-show-all-row'));
      // 先让文件列表把这一组的行画好（Obsidian 自己定位到某个文件时也是这么做的），量出展开后的真实高度
      try { const is = item.view.tree.infinityScroll; is.invalidate(item, true); is.compute(true); } catch (e) {}
      if (this.foldNow) this.foldNow();
      H = kids.offsetHeight;
    }
    item.__iosH = 0;
    const done = () => { if (closing) kids.detach(); if (this.foldNow) this.foldNow(); };
    if (H < 1) { done(); return Promise.resolve(); }
    this.folderBusy.add(el);
    // 「还有 N 项」那一行跟这一组一起出现/消失
    const row = el.querySelector(':scope > .ios-show-all-row');
    const extra = row ? row.offsetHeight : 0;
    // 最外面那张有底色、有圆角的卡片
    let card = null;
    for (let n = el; n && n !== box; n = n.parentElement) {
      if (!n.classList.contains('nav-folder')) continue;
      const cs = getComputedStyle(n);
      if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent' && parseFloat(cs.borderBottomLeftRadius) > 0) card = n;
    }
    const X = card ? extra : 0;
    // 很长的文件夹：只把屏幕里看得见的那一段（D）做成动画，屏幕外的部分本来就看不见，免得一大段在一瞬间刷过去
    const kt = kids.getBoundingClientRect().top, vb = box.getBoundingClientRect().bottom;
    const D = Math.max(1, Math.min(H, vb - kt + 40));
    const a = Math.min(from ?? (closing ? H : 0), D), b = closing ? 0 : D;
    const inner = (v) => v - H;                          // 卡片里、这一组下面的东西
    const outer = (v) => v - H - X * (1 - v / D);        // 卡片外面的东西（连「还有 N 项」那一行一起）
    const opt = { duration: DUR, easing: SMOOTH, fill: 'forwards' };
    const anims = [];
    // 这一组的高度定住：动画期间 Obsidian 怎么改它的预留高度都不影响排版
    const lock = { boxSizing: 'border-box', height: H + 'px', minHeight: H + 'px', maxHeight: H + 'px' };
    anims.push(kids.animate([{ ...lock, clipPath: `inset(0px 0px ${H - a}px 0px)` }, { ...lock, clipPath: `inset(0px 0px ${H - b}px 0px)` }], opt));
    const slideFor = (n) => (card && card.contains(n) && card !== n ? inner : outer);
    const slide = (n) => { const fn = slideFor(n); return [{ transform: `translateY(${fn(a)}px)` }, { transform: `translateY(${fn(b)}px)` }]; };
    const moved = new Set();
    // 有的手机上裁切（clip-path）不生效：还没露出来的那一段上面再盖一块跟背景同色的幕布，幕布的上沿就是这一组的下沿，
    // 跟下面的行一起走；下面的行叠在幕布上面，这一组藏在幕布下面。只用位移，哪里都能用
    const behind = (() => {
      const layers = [];
      for (let n = kids.parentElement; n; n = n.parentElement) {
        const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(n).backgroundColor || '');
        if (!m) continue;
        const [r, g, bl, al = 1] = m[1].split(',').map((x) => parseFloat(x));
        if (al <= 0) continue;
        layers.push([r, g, bl, al]);
        if (al >= 1) break;
      }
      if (!layers.length || layers[layers.length - 1][3] < 1) layers.push([255, 255, 255, 1]);
      let [r, g, bl] = layers[layers.length - 1];
      for (let i = layers.length - 2; i >= 0; i--) { const [r2, g2, b2, a2] = layers[i]; r = r2 * a2 + r * (1 - a2); g = g2 * a2 + g * (1 - a2); bl = b2 * a2 + bl * (1 - a2); }
      return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(bl)})`;
    })();
    const curtain = document.createElement('div');
    curtain.className = 'ios-folder-curtain';
    // 有卡片就放在卡片里（卡片外面的空隙不盖），卡片本身 overflow:hidden，幕布不会伸出去
    const host = card || box;
    const hostPos = host.style.position;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const hr = host.getBoundingClientRect(), kr = kids.getBoundingClientRect();
    Object.assign(curtain.style, { position: 'absolute', left: kr.left - hr.left - host.clientLeft + host.scrollLeft + 'px', width: kr.width + 'px', top: kr.top - hr.top - host.clientTop + host.scrollTop + H + 'px', height: H + 'px', background: behind, zIndex: '1', pointerEvents: 'none' });
    host.appendChild(curtain);
    const drop = () => { curtain.remove(); host.style.position = hostPos; };
    const lift = (n) => { if (n instanceof HTMLElement && !n.style.zIndex) { n.style.position = n.style.position || 'relative'; n.style.zIndex = '2'; n.dataset.iosLift = '1'; } };
    const unlift = () => box.querySelectorAll('[data-ios-lift]').forEach((n) => { n.style.zIndex = ''; if (n.style.position === 'relative') n.style.position = ''; delete n.dataset.iosLift; });
    anims.push(curtain.animate([{ transform: `translateY(${inner(a)}px)` }, { transform: `translateY(${inner(b)}px)` }], opt));
    const limit = box.getBoundingClientRect().bottom + 500;
    for (let n = kids; n && n.parentElement && n !== box && n.parentElement !== box; n = n.parentElement) {
      for (let s = n.nextElementSibling; s; s = s.nextElementSibling) {
        if (s.getBoundingClientRect().top > limit) break;
        moved.add(s); lift(s); anims.push(s.animate(slide(s), opt));
      }
    }
    if (card) {
      const r = getComputedStyle(card).borderBottomLeftRadius;
      anims.push(card.animate([{ clipPath: `inset(0px 0px ${-outer(a)}px 0px round ${r})` }, { clipPath: `inset(0px 0px ${-outer(b)}px 0px round ${r})` }], opt));
    }
    // 滚到靠底时收起：收完列表变短，滚动位置会被往回拉；整页提前同步落下这么多
    const page = box.firstElementChild;
    if (closing && page) {
      const c = box.scrollTop - Math.max(0, box.scrollHeight - (H + X) - box.clientHeight);
      if (c > 0.5) { anims.push(page.animate([{ transform: 'none' }, { transform: `translateY(${c}px)` }], opt)); anims.push(curtain.animate([{ transform: 'none' }, { transform: `translateY(${c}px)` }], { ...opt, composite: 'add' })); }
    }
    // 动画中文件列表在下面补画的行：接上同样的进度一起走
    const mo = new MutationObserver((rs) => {
      for (const r of rs) for (const n of r.addedNodes) {
        if (!(n instanceof Element) || kids.contains(n) || moved.has(n)) continue;
        if (!(kids.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        let p = n.parentElement, inside = false;
        for (; p && p !== box; p = p.parentElement) if (moved.has(p)) { inside = true; break; }
        if (inside) continue;
        moved.add(n); lift(n);
        const an = n.animate(slide(n), opt);
        if (anims[0].startTime !== null) an.startTime = anims[0].startTime; else an.currentTime = anims[0].currentTime;
        anims.push(an);
      }
    });
    mo.observe(box, { childList: true, subtree: true });
    let settle;
    const finished = new Promise((res) => { settle = res; });
    const s = {
      item,
      visible: () => (kids.isConnected ? H - (parseFloat((/inset\(\s*[-\d.]+px\s+[-\d.]+px\s+([-\d.]+)px/.exec(getComputedStyle(kids).clipPath || '') || [])[1]) || 0) : 0),
      stop: () => { this.folderStates.delete(s); mo.disconnect(); anims.forEach((x) => x.cancel()); drop(); unlift(); this.folderBusy.delete(el); settle(); },
      end: () => {
        if (!this.folderStates.has(s)) return;
        this.folderStates.delete(s); mo.disconnect();
        const title = el.querySelector(':scope > .nav-folder-title');
        const t0 = title ? title.getBoundingClientRect().top : 0;
        anims.forEach((x) => x.cancel());
        drop(); unlift();
        this.folderBusy.delete(el);
        done();
        // 收完和预计的差一点（比如滚动位置被拉回的多少不一样）：从差的地方慢慢落到位
        if (title && page && title.isConnected) {
          const r = t0 - title.getBoundingClientRect().top;
          if (Math.abs(r) >= 0.5 && Math.abs(r) < box.clientHeight) page.animate([{ transform: `translateY(${r}px)` }, { transform: 'none' }], { duration: 320, easing: SMOOTH, composite: 'add' });
        }
        settle();
      },
    };
    this.folderStates.add(s);
    anims[0].onfinish = () => s.end();
    return finished;
  }

  setupFolderCards() {
    const sync = () => {
      // 同一次整理里，每个文件夹只数一遍（以前每个文件夹都把自己下面所有子文件夹重新数一遍）
      const memo = new Map();
      const countIn = (folder) => {
        if (memo.has(folder)) return memo.get(folder);
        let n = 0;
        for (const c of folder.children || []) { if (c.children) n += countIn(c); else if (c.extension === 'md') n++; }
        memo.set(folder, n);
        return n;
      };
      document.querySelectorAll('.nav-files-container .nav-folder-title[data-path]').forEach((title) => {
        const f = this.app.vault.getAbstractFileByPath(title.getAttribute('data-path'));
        if (!f || !f.children) return;
        let badge = title.querySelector(':scope > .ios-folder-count');
        if (!badge) { badge = document.createElement('div'); badge.className = 'ios-folder-count'; title.appendChild(badge); }
        const t = String(countIn(f));
        if (badge.textContent !== t) badge.textContent = t;
      });
    };
    // 文件夹太长：展开后只露前 8 行，最下面一行「还有 N 项」（全是笔记时写「还有 N 篇」）
    const LIMIT = 8;
    const showAll = new Set();
    const fold = () => {
      document.querySelectorAll('.nav-files-container > div > .tree-item.nav-folder').forEach((folder) => {
        if (this.folderBusy && this.folderBusy.has(folder)) return;   // 正在展开/收起：放完再整理
        const title = folder.querySelector(':scope > .nav-folder-title');
        const kids = folder.querySelector(':scope > .tree-item-children');
        const path = title && title.getAttribute('data-path');
        let row = folder.querySelector(':scope > .ios-show-all-row');
        // 文件列表只画看得见的行：从文件夹自己的清单里拿每一项（没画出来的也算），藏的标记跟着行走，后画出来的也是藏好的
        let leaf = null;
        try { leaf = (this.app.workspace.getLeavesOfType('file-explorer') || [])[0]; } catch (e) {}
        const fi = leaf && leaf.view && leaf.view.fileItems && path ? leaf.view.fileItems[path] : null;
        const items = fi && fi.vChildren && fi.vChildren.children ? fi.vChildren.children.map((c) => c.el).filter(Boolean)
          : kids ? [...kids.children].filter((c) => c.classList.contains('tree-item')) : [];
        const open = !folder.classList.contains('is-collapsed');
        if (!open || items.length <= LIMIT) {
          items.forEach((it) => it.classList.remove('ios-fold-hide'));
          if (row) row.remove();
          return;
        }
        const all = showAll.has(path);
        items.forEach((it, i) => it.classList.toggle('ios-fold-hide', !all && i >= LIMIT));
        if (!row) {
          row = document.createElement('div');
          row.className = 'ios-show-all-row';
          row.addEventListener('click', (e) => {
            e.stopPropagation(); e.preventDefault();
            // 展开/收起不是一下子跳：这一组的高度从原来的慢慢变到新的
            const kids = folder.querySelector(':scope > .tree-item-children');
            const h0 = kids ? kids.offsetHeight : 0;
            if (showAll.has(path)) showAll.delete(path); else showAll.add(path);
            fold();
            const h1 = kids ? kids.offsetHeight : 0;
            if (kids && h0 !== h1 && !reduceMotion()) {
              kids.style.overflow = 'hidden';
              const a = kids.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 440, easing: SMOOTH });
              a.onfinish = a.oncancel = () => { kids.style.overflow = ''; };
            }
          });
          folder.appendChild(row);
        }
        // 按钮上的数 = 点开后多出来的行数（文件夹也算一行），不是这个文件夹里一共有几篇
        const hidden = items.slice(LIMIT);
        const isNote = (it) => {
          if (!it.classList.contains('nav-file')) return false;
          const t = it.querySelector(':scope > .nav-file-title');
          const p = t && t.getAttribute('data-path');
          return !!p && /\.md$/i.test(p);
        };
        const unit = hidden.every(isNote) ? '篇' : '项';
        const txt = all ? '收起' : `还有 ${hidden.length} ${unit}`;
        if (row.textContent !== txt) row.textContent = txt;
      });
    };
    this.foldNow = fold;
    this.register(() => { this.foldNow = null; });
    let t = 0;
    const later = () => { if (!t) t = setTimeout(() => { t = 0; iosRunIdle(() => { sync(); fold(); }); }, 250); };
    const mine = (n) => n.classList && (n.classList.contains('ios-folder-count') || n.classList.contains('ios-show-all-row'));
    const unwatch = this.watch((rs) => { if (rs.some((r) => r.target.closest && r.target.closest('.nav-files-container') && ![...r.addedNodes, ...r.removedNodes].every(mine))) later(); });
    this.register(() => { unwatch(); document.querySelectorAll('.ios-folder-count, .ios-show-all-row').forEach((e) => e.remove()); document.querySelectorAll('.ios-fold-hide').forEach((e) => e.classList.remove('ios-fold-hide')); });
    for (const ev of ['create', 'delete', 'rename']) this.registerEvent(this.app.vault.on(ev, later));
    this.app.workspace.onLayoutReady(() => setTimeout(later, 500));
    // 点文件夹展开/收起时也要重排
    this.registerDomEvent(document, 'click', (e) => { if (e.target.closest && e.target.closest('.nav-folder-title')) setTimeout(later, 50); }, true);
  }

  /* ---------- 挑几段发给 AI：一篇日记里每天一个标题，勾选其中几天，一键复制 ---------- */
  setupPickSections() {
    const app = this.app;
    const sections = async (file) => {
      const text = await app.vault.cachedRead(file);
      const hs = (app.metadataCache.getFileCache(file) || {}).headings || [];
      const lines = text.split('\n');
      return hs.map((h, i) => {
        let end = lines.length;
        for (let j = i + 1; j < hs.length; j++) if (hs[j].level <= h.level) { end = hs[j].position.start.line; break; }
        const body = lines.slice(h.position.start.line, end).join('\n').trim();
        const first = lines.slice(h.position.start.line + 1, end).map((l) => l.trim()).find((l) => l) || '';
        return { title: h.heading, level: h.level, body, preview: first.replace(/^[-*>#\s]+/, ''), chars: body.length };
      });
    };
    const copy = async (text) => {
      try { await navigator.clipboard.writeText(text); return true; } catch (e) {
        const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy'); ta.remove(); return ok;
      }
    };
    const plugin = this;
    class PickModal extends Modal {
      constructor(file, list) { super(app); this.file = file; this.list = list; this.sel = new Set(); }
      onOpen() {
        const { contentEl, modalEl } = this;
        modalEl.addClass('ios-pick-modal');
        this.titleEl.setText('挑几段发给 AI');
        const minLv = Math.min(...this.list.map((x) => x.level));
        const box = contentEl.createDiv('ios-pick-list');
        const bar = contentEl.createDiv('ios-pick-bar');
        const btn = bar.createEl('button', { cls: 'mod-cta' });
        const shareBtn = navigator.share ? bar.createEl('button', { text: '分享…' }) : null;
        const refresh = () => {
          const n = this.sel.size;
          btn.setText(n ? `复制 ${n} 段` : '先点选要发的段落');
          btn.disabled = !n; if (shareBtn) shareBtn.disabled = !n;
        };
        const text = () => this.list.filter((_, i) => this.sel.has(i)).map((x) => x.body).join('\n\n');
        this.list.forEach((x, i) => {
          const row = box.createDiv('ios-pick-row');
          row.style.paddingInlineStart = `${12 + (x.level - minLv) * 16}px`;
          const dot = row.createDiv('ios-pick-dot');
          const tx = row.createDiv('ios-pick-text');
          tx.createDiv({ cls: 'ios-pick-title', text: x.title });
          tx.createDiv({ cls: 'ios-pick-sub', text: `${x.chars} 字${x.preview ? ' · ' + x.preview : ''}` });
          row.addEventListener('click', () => {
            if (this.sel.has(i)) this.sel.delete(i); else this.sel.add(i);
            row.toggleClass('is-on', this.sel.has(i)); refresh();
          });
        });
        btn.addEventListener('click', async () => {
          const ok = await copy(text());
          new Notice(ok ? `已复制 ${this.sel.size} 段，去 AI 那里粘贴就行` : '复制失败了');
          if (ok) this.close();
        });
        if (shareBtn) shareBtn.addEventListener('click', async () => { try { await navigator.share({ text: text() }); this.close(); } catch (e) {} });
        refresh();
        // 日记一般新的在后面：打开时直接看到最后
        setTimeout(() => { box.scrollTop = box.scrollHeight; }, 30);
      }
      onClose() { this.contentEl.empty(); }
    }
    const open = (this.openPickSections = async (file) => {
      if (!(file instanceof TFile) || file.extension !== 'md') { new Notice('先打开一篇笔记'); return; }
      const list = await sections(file);
      if (!list.length) { new Notice('这篇笔记里没有标题，没法按段挑'); return; }
      new PickModal(file, list).open();
    });
    // 笔记右上角「⋮」菜单、文件列表长按菜单里都加一项
    this.registerEvent(app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== 'md') return;
      menu.addItem((it) => it.setTitle('挑几段发给 AI').setIcon('copy-check').onClick(() => open(file)));
    }));
    // 光标所在的那一段：编辑器菜单里直接复制
    this.registerEvent(app.workspace.on('editor-menu', (menu, editor, view) => {
      const file = view && view.file; if (!file) return;
      menu.addItem((it) => it.setTitle('复制光标所在这一段').setIcon('copy').onClick(async () => {
        const line = editor.getCursor().line;
        const list = await sections(file);
        const hs = (app.metadataCache.getFileCache(file) || {}).headings || [];
        let k = -1; hs.forEach((h, i) => { if (h.position.start.line <= line) k = i; });
        if (k < 0) { new Notice('光标上面没有标题'); return; }
        const ok = await copy(list[k].body);
        new Notice(ok ? `已复制「${list[k].title}」` : '复制失败了');
      }));
    }));
  }

  /* ---------- 文件列表顺序防闪：Obsidian 每次刷新列表会先按默认(拼音)顺序排一遍，
     排序插件下一帧才排回自定义顺序，于是闪一下。这里把「稳定下来的顺序」记成 CSS order，
     列表被重排的那一帧样式还在，看起来就不会动 ---------- */
  setupOrderLock() {
    const style = document.createElement('style');
    style.id = 'ios-order-lock';
    document.head.appendChild(style);
    const q = (s) => s.replace(/["\\]/g, '\\$&');
    const snap = () => {
      const root = document.querySelector('.nav-files-container');
      if (!root) return;
      const boxes = [root.querySelector(':scope > div'), ...root.querySelectorAll('.tree-item-children')].filter(Boolean);
      const rules = [];
      for (const box of boxes) {
        if (box.closest('.is-collapsed') && box.closest('.is-collapsed') !== box) continue;
        let i = 1;
        for (const it of box.children) {
          if (!it.classList.contains('tree-item')) continue;
          const self = it.querySelector(':scope > .tree-item-self[data-path]');
          if (!self) continue;
          rules.push(`.nav-files-container .tree-item:has(> .tree-item-self[data-path="${q(self.getAttribute('data-path'))}"]){order:${i++}}`);
        }
      }
      const css = rules.join('\n');
      if (style.textContent !== css) style.textContent = css;
    };
    let t = 0;
    const later = () => { clearTimeout(t); t = setTimeout(() => iosRunIdle(snap), 700); };
    const ours = (n) => n.nodeType !== 1 || (n.classList && (n.classList.contains('ios-folder-count') || n.classList.contains('ios-show-all-row') || n.classList.contains('ios-swipe-actions')));
    const unwatch = this.watch((rs) => {
      for (const r of rs) {
        if (!r.target.closest || !r.target.closest('.nav-files-container')) continue;
        if ([...r.addedNodes, ...r.removedNodes].every(ours)) continue;
        later(); return;
      }
    });
    this.registerDomEvent(document, 'click', (e) => { if (e.target.closest && e.target.closest('.nav-folder-title')) later(); }, true);
    this.app.workspace.onLayoutReady(() => setTimeout(snap, 1200));
    this.register(() => { unwatch(); clearTimeout(t); style.remove(); });
  }

  /* ---------- iOS 的弹簧（数值来自 prism_ui 在 iOS 上的实测）：算成 CSS 曲线，挂在 body 上给样式表用 ---------- */
  setupSpringVars() {
    const b = document.body.style;
    const set = (name, v) => { b.setProperty(name, v); this.register(() => b.removeProperty(name)); };
    const pop = springEasing(IOS.menuOpen), corner = springEasing(IOS.menuCorners), push = springEasing(IOS.push, IOS.pushSpeed);
    this.springs = { pop, corner, push, drop: springEasingOver(IOS.droplet, IOS.dropletMs), alert: springEasingOver(IOS.alert, IOS.alertMs), release: springEasing(IOS.release) };
    set('--mt-ease-pop', pop.easing); set('--mt-pop-ms', pop.duration + 'ms');
    set('--mt-ease-corner', corner.easing); set('--mt-corner-ms', corner.duration + 'ms'); set('--mt-corner-delay', IOS.menuCornersDelayMs + 'ms');
    set('--mt-ease-drop', this.springs.drop); set('--mt-drop-ms', IOS.dropletMs + 'ms');
    set('--mt-ease-alert', this.springs.alert); set('--mt-alert-ms', IOS.alertMs + 'ms');
    set('--mt-ease-push', push.easing); set('--mt-push-ms', push.duration + 'ms');
  }

  /* ---------- 顶部按钮弹出的菜单：不从底部升起，而是从按钮里「长」出来（iOS 26 液态玻璃） ---------- */
  setupPopoverMorph() {
    let last = { t: 0, r: null };
    // 长按：记下手指按在哪、按了多久、有没有挪开。长按弹出的菜单从手指那里长出来（iOS 的上下文菜单）
    let press = { t: 0 };
    const pressAnchor = () => {
      const now = performance.now();
      if (!press.t || press.moved || now - press.t > 2500) return null;
      if ((press.up || now) - press.t < 350) return null;
      const el = press.el;
      if (!(el instanceof Element) || el.closest('.menu, input, textarea, select, .modal')) return null;
      return { t: press.t, x: press.x, y: press.y, el: null };
    };
    const probeAll = () => document.querySelectorAll('.menu.mod-sheet').forEach((mn) => { if (mn.getClientRects().length && (!mn.classList.contains('ios-popover') || mn.classList.contains('ios-pop-closing'))) { apply(mn); if (mn.classList.contains('ios-popover')) watchClose(mn); } });
    this.registerDomEvent(document, 'pointerdown', (e) => {
      press = { t: performance.now(), x: e.clientX, y: e.clientY, up: 0, moved: false, el: e.target };
      if (e.pointerType !== 'mouse') { const t0 = press.t; for (const ms of [420, 650, 900]) setTimeout(() => { if (press.t === t0) probeAll(); }, ms); }
      // 底部导航栏：按在图标、图标的 svg/path 上都算这颗按钮（不再用手指位置瞎猜）
      const btn = e.target.closest && e.target.closest('.mobile-navbar-action, .clickable-icon, button, .view-action');
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      if ((r.top < 160 || r.bottom > window.innerHeight - 160) && r.height > 0) {
        last = { t: performance.now(), r, el: btn }; window.__iosBusy = performance.now() + 900;
        const probe = () => document.querySelectorAll('.menu.mod-sheet').forEach((mn) => { if (mn.getClientRects().length && mn.dataset.popTap !== String(last.t)) { apply(mn); if (mn.classList.contains('ios-popover')) watchClose(mn); } });
        requestAnimationFrame(() => requestAnimationFrame(probe));
        setTimeout(probe, 120);
      }
    }, true);
    this.registerDomEvent(document, 'pointermove', (e) => { if (press.t && !press.up && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) press.moved = true; }, { capture: true, passive: true });
    const lifted = () => { if (press.t && !press.up) press.up = performance.now(); };
    this.registerDomEvent(document, 'pointerup', lifted, { capture: true, passive: true });
    this.registerDomEvent(document, 'pointercancel', lifted, { capture: true, passive: true });
    this.registerDomEvent(document, 'contextmenu', () => { requestAnimationFrame(() => requestAnimationFrame(probeAll)); setTimeout(probeAll, 120); }, true);
    const apply = (menu) => {
      // 先看是不是刚点了顶部/底部的按钮；不是的话，再看是不是长按
      let src = null;
      if (last.r && performance.now() - last.t <= 1500) src = { t: last.t, r: last.r, el: last.el };
      else src = pressAnchor();
      if (!src) return;
      // 同一次点击只处理一次
      if (menu.dataset.popTap === String(src.t)) return;
      menu.dataset.popTap = String(src.t);
      // Obsidian 会重复使用同一个菜单（关的时候只藏起来，下次再拿出来）：
      // 把上一次留下的关闭状态、还停在「缩回去」那一帧的动画都清掉，从头再来
      menu.getAnimations().forEach((a) => { if (!(window.CSSAnimation && a instanceof CSSAnimation)) a.cancel(); });
      menu.classList.remove('ios-popover', 'ios-pop-closing', 'is-dissolve', 'is-to-button', 'is-shrink', 'ios-pop-press', 'ios-pop-settled');
      void menu.offsetWidth;
      const W = window.innerWidth, H = window.innerHeight;
      const width = Math.min(236, W - 24);
      const isPress = !src.el;
      let right, fromBottom, cx, cy, bottomGap, top, maxh, short;
      if (!isPress) {
        const r = src.r;
        right = Math.max(10, W - (r.right + 14));
        // 底部导航栏的按钮（比如右下角 ≡）：菜单从按钮往上长，底边盖住按钮
        fromBottom = r.top > H / 2;
        cx = r.left + r.width / 2; cy = r.top + r.height / 2;
        bottomGap = Math.max(10, H - r.top + 8);  // 停在导航栏上方，不压住它
        top = fromBottom ? 0 : Math.max(10, r.top - 6);
        maxh = Math.round(fromBottom ? Math.min(H * 0.56, r.bottom - 110) : Math.min(H * 0.56, H - top - 110));
        short = Math.min(r.width, r.height) || 44;
      } else {
        // 长按：菜单以手指为中心左右摆开；手指在屏幕下半，菜单开在手指上方，否则开在下方
        cx = src.x; cy = src.y;
        const left = Math.max(10, Math.min(W - width - 10, cx - width / 2));
        right = W - left - width;
        fromBottom = cy > H * 0.55;
        top = fromBottom ? 0 : cy + 14;
        bottomGap = H - cy + 14;
        maxh = Math.round(fromBottom ? Math.min(H * 0.56, cy - 14 - 60) : Math.min(H * 0.56, H - top - 40));
        short = 44;   // 手指按下的那一块，按 iOS 的 44pt 算
      }
      menu.classList.add('ios-popover');
      menu.classList.toggle('ios-pop-up', fromBottom);
      menu.classList.toggle('ios-pop-press', isPress);
      menu.style.setProperty('--pop-top', top + 'px');
      menu.style.setProperty('--pop-bottom', bottomGap + 'px');
      menu.style.setProperty('--pop-right', right + 'px');
      menu.style.setProperty('--pop-w', width + 'px');
      menu.style.setProperty('--pop-maxh', maxh + 'px');
      // 水滴的路线：从按钮（或手指）中心出发，飞到菜单中心（录屏里是往左下斜着飞过去的）
      const h = Math.min(menu.offsetHeight || 300, maxh);
      const mleft = (W - right) - width, mtop = fromBottom ? (H - bottomGap - h) : top;
      const dx = Math.round(cx - (mleft + width / 2)), dy = Math.round(cy - (mtop + h / 2));
      // 起点大小照 iOS：先是一颗圆珠，宽 = 按钮短边的 0.41 倍，再撑成菜单
      const sx0 = Math.min(1, 0.41 * short / width), sy0 = Math.min(1, width * sx0 / Math.max(h, 1));
      menu.style.setProperty('--dx', dx + 'px');
      menu.style.setProperty('--dy', dy + 'px');
      menu.style.setProperty('--sx0', sx0.toFixed(4));
      menu.style.setProperty('--sy0', sy0.toFixed(4));
      menu.dataset.dx = dx; menu.dataset.dy = dy; menu.dataset.sx0 = sx0; menu.dataset.sy0 = sy0;
      // 没有按钮可回去时，菜单朝它长出来的地方缩小、淡掉：记下那一点在菜单里的位置
      menu.dataset.ox = Math.round(Math.max(0, Math.min(width, cx - mleft)));
      menu.dataset.oy = Math.round(Math.max(0, Math.min(h, cy - mtop)));
      menu.style.setProperty('--pop-origin', '50% 50%');
      // 按钮「变成」了菜单：菜单开着时，原来那颗按钮先藏起来，菜单没了再回来
      // 录屏里消失的是「…」所在的整条按钮胶囊，不只是那一颗按钮
      let btn = src.el;
      if (btn) {
        let p = btn;
        for (let i = 0; i < 4 && p.parentElement; i++) {
          p = p.parentElement;
          if (p.classList.contains('ios-glass') || (parseFloat(getComputedStyle(p).borderTopLeftRadius) || 0) >= 14) { if (p.getBoundingClientRect().width < W * 0.6) btn = p; break; }
        }
      }
      if (btn) {
        const pr = btn.getBoundingClientRect();
        if (pr.width > 0) btn.style.setProperty('--lift-origin', `${Math.round(cx - pr.left)}px ${Math.round(cy - pr.top)}px`);
        // 之前每开一次菜单都留下一组「等菜单没了就让胶囊回来」的看守，从不收工；
        // Obsidian 每次都新做一个菜单，旧看守看到「自己那个菜单没了」，就把这一次的胶囊也放回来了（录像里的 ×15）。
        // 现在：胶囊记住它现在属于哪个菜单，只有那个菜单的看守能放它回来；看守用完就全部撤掉。
        if (btn._iosLiftCleanup) btn._iosLiftCleanup();
        btn._iosLiftOwner = menu;
        btn.classList.add('ios-btn-lifted');
        let done = false;
        const timers = [];
        const onDown = () => timers.push(setTimeout(() => { if (gone()) restore(); }, 400));
        const cleanup = () => { done = true; back.disconnect(); cw.disconnect(); document.removeEventListener('pointerdown', onDown, true); timers.forEach(clearTimeout); if (btn._iosLiftCleanup === cleanup) btn._iosLiftCleanup = null; };
        const restore = () => { if (done) return; if (btn._iosLiftOwner === menu) { btn.classList.add('ios-btn-returning'); btn.classList.remove('ios-btn-lifted'); btn._iosLiftOwner = null; setTimeout(() => btn.classList.remove('ios-btn-returning'), 600); } cleanup(); };
        const gone = () => !menu.isConnected || menu.getClientRects().length === 0 || menu.classList.contains('ios-pop-closing');
        const back = new MutationObserver(() => { if (gone()) timers.push(setTimeout(restore, menu.classList.contains('ios-pop-closing') ? 130 : 0)); });
        const cw = new MutationObserver(() => { if (menu.classList.contains('ios-pop-closing')) timers.push(setTimeout(restore, 130)); });
        cw.observe(menu, { attributes: true, attributeFilter: ['class'] });
        back.observe(document.body, { childList: true });
        document.addEventListener('pointerdown', onDown, true);
        timers.push(setTimeout(() => { if (gone()) restore(); }, 30000));
        btn._iosLiftCleanup = cleanup;
        this.register(cleanup);
      }
    };
    // 关闭：Obsidian 会让菜单往屏幕底部滑走（底部菜单的做法），浮窗在顶上就变成「掉下去」。
    // 拦下它的关闭动画，换成缩回按钮里。
    // 两种关法（看录屏）：
    // 点了菜单里的某一项 → 菜单稍放大、下沉、很快化掉；
    // 点菜单外面取消     → 菜单缩成一滴水，飞回按钮那条胶囊里。
    const DISSOLVE = [
      { transform: 'translateY(0) scale(1)', opacity: 1 },
      { transform: 'translateY(8px) scale(1.05)', opacity: 0 },
    ];
    const TO_BUTTON = (el) => [
      { transform: 'translate(0px, 0px) scale(1, 1)', borderRadius: getComputedStyle(el).borderTopLeftRadius || '22px', opacity: 1 },
      { transform: `translate(${+el.dataset.dx || 0}px, ${+el.dataset.dy || 0}px) scale(${+el.dataset.sx0 || 0.12}, ${+el.dataset.sy0 || 0.09})`, borderRadius: '50%', opacity: 0 },
    ];
    // iOS 把菜单收回按钮用的「水滴」弹簧（刚度 165、阻尼比 0.8），在 0.5 秒里放完
    const BACK_EASE = springEasingOver(IOS.droplet, IOS.dropletMs);
    // 没有按钮可回去（长按出来的菜单）：朝手指那一点缩到 0.8 倍、同时淡掉，0.2 秒
    const SHRINK = [
      { transform: 'scale(1)', opacity: 1 },
      { transform: `scale(${IOS.menuShrinkScale})`, opacity: 0 },
    ];
    let pickedItem = false;
    this.registerDomEvent(document, 'pointerdown', (e) => { pickedItem = !!(e.target.closest && e.target.closest('.ios-popover .menu-item')); }, true);
    // 只有「往下移走 / 变透明」才算关闭；别的样式改动不算（之前误判，菜单会自己缩回去）
    const moving = (v) => !!v && /translate|matrix/.test(v) && /(-?[1-9][0-9.]*)(px|%)/.test(v.replace(/translate[XYZ3d]*\(\s*0(px|%)?\s*(,\s*0(px|%)?\s*)*\)/g, ''));
    const looksLikeLeaving = (kf) => {
      const arr = Array.isArray(kf) ? kf : kf ? [kf] : [];
      const last = arr[arr.length - 1];
      if (!last) return false;
      const op = last.opacity;
      return moving(String(last.transform || '')) || moving(String(last.translate || '')) || String(op) === '0';
    };
    const plugin = this;
    const slidesPage = (kf) => Array.isArray(kf) && kf.length === 2 && kf.every((f) => f && /^translateX\(-?[0-9.]+%\)$/.test(String(f.transform || '')));
    const origAnimate = Element.prototype.animate;
    Element.prototype.animate = function (kf, opts) {
      // 打开：Obsidian 自己也会放一段「从底部往上滑」的动画，而且它的优先级比我们的高，
      // 会把我们的水滴动画盖掉，等它放完，我们的才接上——这就是那一「顿」。换成一段空动画（时长照旧，不动任何东西）。
      if (this.classList && this.classList.contains('ios-popover') && !this.classList.contains('ios-pop-closing') && !looksLikeLeaving(kf)) {
        const d = typeof opts === 'number' ? opts : (opts && opts.duration) || 0;
        return origAnimate.call(this, [], { duration: d });
      }
      if (this.classList && this.classList.contains('ios-popover') && looksLikeLeaving(kf)) {
        const kind = this.classList.contains('ios-pop-press') ? 'is-shrink' : pickedItem ? 'is-dissolve' : 'is-to-button';
        this.classList.add('ios-pop-closing', kind);
        if (reduceMotion()) return origAnimate.call(this, [{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' });
        if (kind === 'is-shrink') {
          this.style.setProperty('--pop-origin', `${+this.dataset.ox || 0}px ${+this.dataset.oy || 0}px`);
          return origAnimate.call(this, SHRINK, { duration: IOS.menuShrinkMs, easing: 'cubic-bezier(0,0,.58,1)', fill: 'forwards' });
        }
        if (pickedItem) return origAnimate.call(this, DISSOLVE, { duration: 150, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' });
        return origAnimate.call(this, TO_BUTTON(this), { duration: IOS.dropletMs, easing: BACK_EASE, fill: 'forwards' });
      }
      // 设置里点进下一页、点返回：Obsidian 用 0.15 秒的固定曲线滑页。换成 iOS 推页的弹簧
      // （临界阻尼、0.3 秒，一出发就是每秒 9 个页宽的速度），两页一起换，保持同步。手指拖着返回的那一段不动。
      if (opts && typeof opts === 'object' && opts.duration === 150 && (opts.easing === 'ease-out' || opts.easing === 'cubic-bezier(0.33, 1, 0.68, 1)')
        && plugin.springs && !reduceMotion() && this.closest && this.closest('.modal.mod-settings') && slidesPage(kf)) {
        return origAnimate.call(this, kf, { ...opts, duration: plugin.springs.push.duration, easing: plugin.springs.push.easing });
      }
      return origAnimate.call(this, kf, opts);
    };
    this.register(() => { Element.prototype.animate = origAnimate; });
    // 万一它是改内联样式来滑走：看到浮窗的样式在停稳后又被改，就当成开始关闭
    const watchClose = (menu) => {
      if (menu._iosAo) menu._iosAo.disconnect();
      const ao = new MutationObserver(() => {
        if (menu.classList.contains('ios-pop-closing')) return;
        const s = menu.style;
        if (moving(s.transform) || moving(s.translate) || s.opacity === '0') { menu.classList.add('ios-pop-closing', menu.classList.contains('ios-pop-press') ? 'is-shrink' : pickedItem ? 'is-dissolve' : 'is-to-button'); ao.disconnect(); }
      });
      menu._iosAo = ao;
      ao.observe(menu, { attributes: true, attributeFilter: ['style'] });
      setTimeout(() => ao.disconnect(), 60000);
    };
    const mo = new MutationObserver((rs) => {
      for (const rec of rs) for (const n of rec.addedNodes) {
        if (n.nodeType !== 1) continue;
        const menu = n.matches('.menu.mod-sheet') ? n : n.querySelector && n.querySelector('.menu.mod-sheet');
        if (menu) { apply(menu); if (menu.classList.contains('ios-popover')) watchClose(menu); }
      }
    });
    mo.observe(document.body, { childList: true, subtree: false });
    this.register(() => mo.disconnect());
  }

  /* ---------- 体检：Obsidian 更新后，逐项检查插件要改的部件还在不在 ---------- */
  setupHealthCheck() {
    const run = async (auto) => {
      // 侧栏里的东西只有打开时才在页面上，先把侧栏打开一下
      const ws = this.app.workspace;
      try { if (ws.leftSplit && ws.leftSplit.collapsed && ws.leftSplit.expand) { ws.leftSplit.expand(); await new Promise((r) => setTimeout(r, 900)); } } catch (e) {}
      const has = (s) => !!document.querySelector(s);
      const items = [
        ['回弹滚动', has('.cm-scroller') || has('.markdown-preview-view')],
        ['侧栏顶部（库名、文件数）', has('.workspace-drawer-header')],
        ['侧栏「文件列表」切换', has('.ios-switcher-proxy')],
        ['侧栏设置按钮', has('.ios-settings-btn')],
        ['文件右滑置顶/删除', has('.nav-files-container .tree-item-self')],
        ['文件夹卡片和篇数', has('.ios-folder-count') || !has('.nav-folder-title')],
        ['笔记标题下的信息行', has('.ios-note-meta') || !has('.inline-title')],
        ['液态玻璃（浮动按钮、导航栏）', has('.ios-glass')],
        ['底部导航栏', has('.mobile-navbar .mobile-navbar-action')],
        ['菜单从按钮长出来', !!document.querySelector('.view-header .clickable-icon, .view-actions .clickable-icon') && has('.mobile-navbar-action')],
        ['正文美化（表格、复选框、引用）', document.body.classList.contains('bounce-on')],
      ];
      const bad = items.filter(([, ok]) => !ok);
      const lines = items.map(([n, ok]) => `${ok ? '✅' : '❌'} ${n}`).join('\n');
      const head = bad.length ? `有 ${bad.length} 项找不到要改的部件，截图发给 Claude` : '全部正常';
      new Notice(`More Tools · 体检（Obsidian ${apiVersion}）\n${head}\n\n${lines}`, auto && !bad.length ? 8000 : 30000);
    };
    this.runHealthCheck = () => run(false);
    // Obsidian 更新后第一次打开：自动体检一次
    this.app.workspace.onLayoutReady(() => {
      const s = this.host.settings;
      if (s.lastApiVersion !== apiVersion) {
        const first = !s.lastApiVersion;
        s.lastApiVersion = apiVersion; this.host.saveSoon();
        if (!first) setTimeout(() => run(true), 2500);
      }
    });
  }

  /* ---------- 底部导航栏：只有点在按钮上才算数，点在胶囊的空白处什么都不发生 ---------- */
  setupNavbarDeadZone() {
    const inBar = (t) => !!(t && t.closest && t.closest('.mobile-navbar'));
    const inBlank = (t) => inBar(t) && !t.closest('.mobile-navbar-action, .clickable-icon, button, input, textarea, [contenteditable]');
    // 1) 胶囊的空白处：点了什么都不发生
    const blockBlank = (e) => {
      if (!inBlank(e.target)) return;
      e.stopPropagation(); e.stopImmediatePropagation();
      if (e.cancelable && e.type !== 'touchstart' && e.type !== 'pointerdown') e.preventDefault();
    };
    for (const type of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'contextmenu']) {
      this.registerDomEvent(document, type, blockBlank, { capture: true, passive: false });
    }
    // 2) 在导航栏上手指一动（往上划），Obsidian 就会打开 ≡ 菜单——这就是「点附近一片都会弹」。
    //    导航栏上不需要滑动，所以手指在导航栏上的移动一律不交给 Obsidian；点按不受影响。
    // 只挡「往上/往下」的移动；左右滑（比如从导航栏上滑开侧栏）照常交给 Obsidian
    let startedInBar = false, bx = 0, by = 0, vertical = null;
    this.registerDomEvent(document, 'touchstart', (e) => {
      startedInBar = inBar(e.target); vertical = null;
      if (e.touches[0]) { bx = e.touches[0].clientX; by = e.touches[0].clientY; }
    }, { capture: true, passive: true });
    const stopMove = (e) => {
      if (!startedInBar) return;
      const p = e.touches ? e.touches[0] : e;
      if (!p) return;
      if (vertical === null) {
        const dx = Math.abs(p.clientX - bx), dy = Math.abs(p.clientY - by);
        if (dx < 6 && dy < 6) { e.stopPropagation(); e.stopImmediatePropagation(); return; }
        vertical = dy > dx;
      }
      if (vertical) { e.stopPropagation(); e.stopImmediatePropagation(); }
    };
    this.registerDomEvent(document, 'touchmove', stopMove, { capture: true, passive: true });
    this.registerDomEvent(document, 'pointermove', (e) => { if (startedInBar && e.pointerType !== 'mouse') stopMove(e); }, { capture: true, passive: true });
  }

  /* ---------- 文件列表：按下变灰，像 iOS 那样只给「点」，不给「滑」 ----------
   * 以前用 :active，安卓上手指一碰就变灰，滑列表时经过的每一行都闪一下。
   * 现在按住 150 毫秒（iOS 的值）、手指没挪开才变灰；一挪就取消；很快点一下也补一下灰再淡掉。
   */
  setupRowPress() {
    // 设置里的开关也一样：按住才把圆钮托起来，滑过去不托（prism_ui 的开关）
    const ROW = '.nav-files-container .nav-file-title, .nav-files-container .nav-folder-title, .checkbox-container';
    let row = null, x0 = 0, y0 = 0, timer = 0;
    const on = (el) => el && el.classList.add('ios-pressed');
    const off = (el) => el && el.classList.remove('ios-pressed');
    const cancel = () => { clearTimeout(timer); timer = 0; off(row); row = null; };
    this.registerDomEvent(document, 'touchstart', (e) => {
      cancel();
      if (e.touches.length !== 1) return;
      const t = e.target instanceof Element ? e.target.closest(ROW) : null;
      if (!t) return;
      row = t; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
      // iOS 的 UIScrollView 先把手指按住 150 毫秒，没滑才让那一行变灰（prism_ui 的实测值）
      timer = setTimeout(() => { timer = 0; on(row); }, IOS.pressRevealMs);
    }, { capture: true, passive: true });
    this.registerDomEvent(document, 'touchmove', (e) => {
      if (!row || !e.touches[0]) return;
      if (Math.abs(e.touches[0].clientX - x0) > 8 || Math.abs(e.touches[0].clientY - y0) > 8) cancel();
    }, { capture: true, passive: true });
    this.registerDomEvent(document, 'touchend', () => {
      if (!row) return;
      const r = row; row = null;
      if (timer) { clearTimeout(timer); timer = 0; on(r); }   // 很快的一下：也要看得到按下
      // 开关被点一下：圆钮托起来停 0.2 秒再放下（iOS 的值）
      setTimeout(() => off(r), r.classList.contains('checkbox-container') ? IOS.switchTapHoldMs : 120);
    }, { capture: true, passive: true });
    this.registerDomEvent(document, 'touchcancel', cancel, { capture: true, passive: true });
    this.register(() => { cancel(); document.querySelectorAll('.ios-pressed').forEach(off); });
  }

  /* ---------- 开关拨动时，圆钮在半路被拉长（iOS：滑到一半最长，两头复原） ----------
   * 数值来自 prism_ui 的开关：圆钮 24，走到一半拉成 34×22；按住时圆钮 40，走到一半再宽 10、矮 2。
   * 圆钮的位置走 300 毫秒的 easeOutBack，拉长的程度 = sin(π × 走了多少)，这里按同一条曲线算成关键帧。
   */
  setupSwitchMotion() {
    // Flutter 的 Curves.easeOutBack = cubic-bezier(.175, .885, .32, 1.275)
    const bez = (x1, y1, x2, y2) => (t) => {
      let lo = 0, hi = 1, u = t;
      for (let i = 0; i < 24; i++) { u = (lo + hi) / 2; const x = 3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u * u * (1 - u) + u ** 3; if (x < t) lo = u; else hi = u; }
      return 3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u * u * (1 - u) + u ** 3;
    };
    const back = bez(0.175, 0.885, 0.32, 1.275);
    const frames = (sx, sy) => {
      const kf = [];
      for (let i = 0; i <= 20; i++) {
        const st = Math.sin(Math.PI * Math.max(0, Math.min(1, back(i / 20))));
        kf.push({ offset: i / 20, scale: `${(1 + (sx - 1) * st).toFixed(4)} ${(1 + (sy - 1) * st).toFixed(4)}` });
      }
      return kf;
    };
    const FREE = frames(34 / 24, 22 / 24), HELD = frames(50 / 40, 38 / 40);
    this.registerDomEvent(document, 'click', (e) => {
      const box = e.target instanceof Element ? e.target.closest('.checkbox-container') : null;
      if (!box || reduceMotion()) return;
      const was = box.classList.contains('is-enabled');
      setTimeout(() => {
        if (box.classList.contains('is-enabled') === was || !box.animate) return;
        try { box.animate(box.classList.contains('ios-pressed') ? HELD : FREE, { duration: IOS.switchToggleMs, pseudoElement: '::after' }); } catch (err) { /* 老内核不支持给 ::after 放动画，就只滑不拉长 */ }
      }, 0);
    }, true);
  }

  /* ---------- 底部弹出的菜单 / 面板：整块磨砂玻璃，里面的白卡片变半透明 ---------- */
  setupSheetGlass() {
    // 颜色有两种写法：rgba(245,245,245,0.9) 和 color(srgb 0.96 0.96 0.96 / 0.9)
    const rgba = (c) => {
      c = String(c);
      let m = c.match(/rgba?\(([^)]+)\)/);
      if (m) { const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
      m = c.match(/color\(srgb\s+([^)]+)\)/);
      if (m) { const p = m[1].split(/[\s\/]+/).filter(Boolean).map(parseFloat); return { r: Math.round(p[0] * 255), g: Math.round(p[1] * 255), b: Math.round(p[2] * 255), a: p.length > 3 ? p[3] : 1 }; }
      return null;
    };
    const glassify = (sheet) => {
      if (!sheet || sheet.dataset.iosSheet || sheet.classList.contains('menu')) return;
      const c = rgba(getComputedStyle(sheet).backgroundColor);
      if (!c || c.a < 0.5) return;
      sheet.dataset.iosSheet = '1';
      sheet.classList.add('ios-sheet-glass');
      sheet.style.backgroundColor = `rgba(${c.r},${c.g},${c.b},.58)`;
      // 里面一层层的白色卡片：变半透明，让底下的磨砂透上来
      const walk = (el, depth) => {
        for (const ch of el.children) {
          const cc = rgba(getComputedStyle(ch).backgroundColor);
          if (cc && cc.a > 0.85) ch.style.backgroundColor = `rgba(${cc.r},${cc.g},${cc.b},.55)`;
          if (depth < 6) walk(ch, depth + 1);
        }
      };
      walk(sheet, 0);
    };
    // 按长相认底部面板：贴着屏幕底、几乎全宽、上面两个角是圆的、有底色（不管它叫什么、放在哪一层）
    const looksLikeSheet = (el) => {
      if (!(el instanceof HTMLElement) || el.dataset.iosSheet) return false;
      const r = el.getBoundingClientRect();
      if (r.width < window.innerWidth * 0.85 || r.height < 120 || r.bottom < window.innerHeight - 4) return false;
      const cs = getComputedStyle(el);
      if ((parseFloat(cs.borderTopLeftRadius) || 0) < 12) return false;
      const c = rgba(cs.backgroundColor);
      return !!(c && c.a >= 0.5);
    };
    const findSheets = (root) => {
      const out = [];
      const visit = (el, depth) => {
        if (!(el instanceof HTMLElement) || el.closest('.cm-scroller, .markdown-preview-view, .nav-files-container, .workspace-leaf-content:not([data-type="markdown"]):not([data-type="empty"]) > .view-content')) return;
        // 里面有输入框的（别的插件的写作框）不是菜单面板，不碰
        if (looksLikeSheet(el)) { if (!el.querySelector('textarea, input, [contenteditable="true"], .cm-editor')) out.push(el); return; }
        if (depth < 4) for (const c of el.children) visit(c, depth + 1);
      };
      visit(root, 0);
      return out;
    };
    const scan = (roots) => {
      document.querySelectorAll('.modal.mod-sheet, .mobile-menu').forEach((el) => { if (looksLikeSheet(el)) glassify(el); });
      roots.forEach((r) => { if (r.isConnected) findSheets(r).forEach(glassify); });
    };
    let pending = new Set(), t = 0;
    const unwatch = this.watch((rs) => {
      for (const r of rs) for (const n of r.addedNodes) if (n.nodeType === 1 && !(n.closest && n.closest('.cm-scroller, .markdown-preview-view, ' + MENUISH)) && !(n.matches && n.matches(MENUISH))) pending.add(n);
      if (!pending.size) return;
      clearTimeout(t);
      t = setTimeout(() => { const roots = [...pending]; pending = new Set(); scan(roots); setTimeout(() => scan(roots), 250); }, 60);   // 面板滑上来以后再看一次
    });
    this.register(() => unwatch());
  }

  /* ---------- 标题下面一行：修改时间 | 字数 | 文件夹 ⌄（照原子笔记） ---------- */
  setupNoteMeta() {
    const app = this.app;
    const pad = (n) => String(n).padStart(2, '0');
    const fmt = (t) => { const d = new Date(t); return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    // 字数：去掉开头的属性区和所有空白，剩下的字符都算（中文、标点、英文字母各算 1）
    const count = (text) => String(text || '').replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/\s/g, '').length;
    const counts = new Map();   // 文件路径 → 字数（编辑时实时更新）

    const render = (view) => {
      const file = view.file;
      if (!file) return;
      view.containerEl.querySelectorAll('.inline-title').forEach((title) => {
        // 同一层里只留一行信息：多出来的删掉（Obsidian 切换阅读/编辑时会在标题后面插自己的元素，把这行挤开）
        const box = title.parentElement;
        const metas = box ? [...box.children].filter((c) => c.classList.contains('ios-note-meta')) : [];
        let meta = metas.shift() || null;
        metas.forEach((x) => x.remove());
        if (meta && title.nextElementSibling !== meta) title.after(meta);
        if (!meta) {
          meta = document.createElement('div');
          meta.className = 'ios-note-meta';
          meta.setAttribute('contenteditable', 'false');
          meta.addEventListener('mousedown', (e) => e.stopPropagation());
          meta.addEventListener('click', (e) => {
            e.stopPropagation(); e.preventDefault();
            if (!e.target.closest('.ios-meta-folder')) return;
            app.workspace.setActiveLeaf(view.leaf, { focus: false });
            const ok = app.commands && app.commands.executeCommandById && app.commands.executeCommandById('file-explorer:move-file');
            if (!ok) new Notice('打不开「移动到」');
          });
          title.after(meta);
        }
        const n = counts.has(file.path) ? counts.get(file.path) : null;
        const folder = file.parent && file.parent.path !== '/' ? file.parent.name : '未分类';
        const key = `${file.stat.mtime}|${n}|${folder}`;
        if (meta.dataset.key === key) return;
        meta.dataset.key = key;
        meta.innerHTML = '';
        const part = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; meta.appendChild(s); return s; };
        part('ios-meta-time', fmt(file.stat.mtime));
        part('ios-meta-sep', '|');
        part('ios-meta-count', n === null ? '… 字' : `${n}字`);
        part('ios-meta-sep', '|');
        const f = part('ios-meta-folder', folder);
        const ch = document.createElement('span'); ch.className = 'ios-meta-chev';
        try { setIcon(ch, 'chevron-down'); } catch (e) { ch.textContent = '⌄'; }
        f.appendChild(ch);
      });
    };
    const refreshAll = () => {
      app.workspace.iterateAllLeaves((leaf) => {
        const v = leaf.view;
        if (!v || !v.getViewType || v.getViewType() !== 'markdown' || !v.file) return;
        if (!counts.has(v.file.path)) {
          const text = v.editor ? v.editor.getValue() : null;
          if (text !== null) counts.set(v.file.path, count(text));
          else app.vault.cachedRead(v.file).then((t) => { counts.set(v.file.path, count(t)); render(v); });
        }
        render(v);
      });
    };
    let t = 0;
    const soon = (ms = 150) => { if (!t) t = setTimeout(() => { t = 0; iosRunIdle(refreshAll); }, ms); };
    this.registerEvent(app.workspace.on('file-open', () => soon()));
    this.registerEvent(app.workspace.on('layout-change', () => soon()));
    this.registerEvent(app.workspace.on('active-leaf-change', () => soon()));
    let ct = 0;
    this.registerEvent(app.workspace.on('editor-change', (editor, info) => {
      const file = info && info.file;
      if (!file) return;
      clearTimeout(ct);
      ct = setTimeout(() => { counts.set(file.path, count(editor.getValue())); soon(0); }, 600);   // 停手 0.6 秒后再数字数
    }));
    this.registerEvent(app.vault.on('modify', (f) => { counts.delete(f.path); soon(400); }));
    this.registerEvent(app.vault.on('rename', (f, old) => { counts.delete(old); soon(); }));
    // 标题区被重绘时补回来
    const unwatch = this.watch((rs) => { if (rs.every((r) => iosIgnorable(r) || iosInFileList(r))) return; soon(250); });
    app.workspace.onLayoutReady(() => soon(300));
    this.register(() => { unwatch(); document.querySelectorAll('.ios-note-meta').forEach((e) => e.remove()); });
  }

  /* ---------- 侧栏底部的「文件列表」切换挪到顶部右侧 ----------
   * 点击功能绑在外层容器上，所以原件不能搬：把底部那整块藏起来（不占位、点不到），
   * 顶部放一个一模一样的替身，点替身就去点原件，菜单照常弹出。
   */
  setupSwitcherTop() {
    const findPill = (drawer, header, files) => {
      const titles = [...drawer.querySelectorAll('.workspace-tab-header-inner-title')].filter((t) => !header.contains(t) && !t.closest('.ios-switcher-proxy'));
      for (const t of titles) {
        let el = t, pill = null;
        for (let i = 0; i < 7 && el && el !== drawer; i++, el = el.parentElement) {
          if (files && el.contains(files)) break;
          const cs = getComputedStyle(el);
          if ((parseFloat(cs.borderTopLeftRadius) || 0) >= 14 && el.getBoundingClientRect().height > 28) pill = el;
        }
        if (pill) return pill;
      }
      return null;
    };
    // 自己弹菜单：列出这个侧栏里的所有页面（文件列表、搜索……），点哪个切到哪个
    const openMenu = (e, drawer) => {
      const ws = this.app.workspace;
      // 按工作区结构找：属于这一侧侧栏的所有页面（没显示的页面 Obsidian 会先收起，不在界面里，所以不能看界面）
      const split = drawer.classList.contains('mod-right') ? ws.rightSplit : ws.leftSplit;
      const leaves = [];
      ws.iterateAllLeaves((leaf) => {
        const inSplit = split && leaf.getRoot && leaf.getRoot() === split;
        const inDom = leaf.view && leaf.view.containerEl && drawer.contains(leaf.view.containerEl);
        if ((inSplit || inDom) && !leaves.includes(leaf)) leaves.push(leaf);
      });
      if (!leaves.length) { new Notice('没找到侧栏页面'); return; }
      const menu = new Menu();
      for (const leaf of leaves) {
        const shown = !!(leaf.view && leaf.view.containerEl && leaf.view.containerEl.offsetParent !== null);
        menu.addItem((it) => {
          it.setTitle(leaf.getDisplayText()).setIcon(leaf.getIcon ? leaf.getIcon() : 'file').onClick(() => ws.revealLeaf(leaf));
          if (shown && it.setChecked) it.setChecked(true);
        });
      }
      menu.showAtMouseEvent(e);
    };
    const LEAFY = '.workspace-leaf, .workspace-leaf-content, .view-content, .workspace-drawer-active-tab-container, .nav-files-container, .search-result-container';
    const sync = () => {
      // 之前误藏了装页面的外层（会导致文件列表空白）→ 放出来
      document.querySelectorAll('.ios-switcher-hidden').forEach((el) => { if (el.matches(LEAFY) || el.querySelector(LEAFY)) el.classList.remove('ios-switcher-hidden'); });
      document.querySelectorAll('.workspace-drawer').forEach((drawer) => {
        const header = drawer.querySelector('.workspace-drawer-header');
        if (!header) return;
        const files = drawer.querySelector('.nav-files-container');
        const pill = drawer.querySelector('.ios-switcher-src') || findPill(drawer, header, files);
        if (!pill) return;
        pill.classList.add('ios-switcher-src');
        // 藏掉底部那一整块：从胶囊往外找，外层只要不包含文件列表、顶部栏，就还是"只属于胶囊"的一层
        let block = pill;
        while (block.parentElement && block.parentElement !== drawer && block.parentElement !== document.body) {
          const up = block.parentElement;
          // 切到「搜索」时文件列表不在界面里，不能只看它；凡是装着页面内容的外层都不能藏
          if ((files && up.contains(files)) || up.contains(header) || up.querySelector('.nav-buttons-container')) break;
          if (up.matches(LEAFY) || up.querySelector(LEAFY)) break;
          block = up;
        }
        block.classList.add('ios-switcher-hidden');
        // 顶部替身：内容跟原件保持一致（切到「搜索」时文字也会跟着变）
        let proxy = header.querySelector('.ios-switcher-proxy');
        if (!proxy) {
          proxy = document.createElement('div');
          proxy.className = 'ios-switcher-proxy';
          proxy.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); openMenu(e, drawer); });
          header.appendChild(proxy);
        }
        if (proxy.dataset.src !== pill.innerHTML) {
          proxy.dataset.src = pill.innerHTML;
          proxy.innerHTML = pill.innerHTML;
          proxy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
        }
      });
    };
    let t = 0;
    const unwatch = this.watch((rs) => { if (rs.every((r) => iosIgnorable(r) || iosInFileList(r))) return; if (!t) t = setTimeout(() => { t = 0; iosRunIdle(sync); }, 250); });
    this.app.workspace.onLayoutReady(() => setTimeout(sync, 600));
    this.register(() => {
      unwatch();
      document.querySelectorAll('.ios-switcher-proxy').forEach((e) => e.remove());
      document.querySelectorAll('.ios-switcher-hidden').forEach((e) => e.classList.remove('ios-switcher-hidden'));
      document.querySelectorAll('.ios-switcher-src').forEach((e) => e.classList.remove('ios-switcher-src'));
    });
  }

  /* ---------- 设置按钮挪到侧栏底部那排按钮里（新建/文件夹/排序/折叠旁边） ---------- */
  setupSettingsButton() {
    const openSettings = () => {
      const ok = this.app.commands && this.app.commands.executeCommandById && this.app.commands.executeCommandById('app:open-settings');
      if (!ok && this.app.setting) this.app.setting.open();
    };
    const add = () => {
      document.querySelectorAll('.workspace-drawer .nav-buttons-container').forEach((row) => {
        if (row.querySelector('.ios-settings-btn')) return;
        const b = document.createElement('div');
        b.className = 'clickable-icon nav-action-button ios-settings-btn';
        b.setAttribute('aria-label', '设置');
        try { setIcon(b, 'settings'); } catch (e) { b.textContent = '⚙'; }
        b.addEventListener('click', (e) => { e.stopPropagation(); try { openSettings(); } catch (err) { new Notice('打不开设置'); } });
        row.appendChild(b);
      });
    };
    let t = 0;
    const unwatch = this.watch((rs) => { if (rs.every((r) => iosIgnorable(r) || iosInFileList(r))) return; if (!t) t = setTimeout(() => { t = 0; iosRunIdle(add); }, 300); });
    this.app.workspace.onLayoutReady(() => setTimeout(add, 500));
    this.register(() => { unwatch(); document.querySelectorAll('.ios-settings-btn').forEach((e) => e.remove()); });
  }

  /* ---------- 液态玻璃：浮动的按钮栏、底部导航栏 ----------
   * 做法：按每个控件的真实尺寸和圆角，算一张"边缘透镜"位移图：
   * 中间不动（内容清楚），越靠近边缘，背后的内容被往里弯得越厉害；
   * 再用 SVG feDisplacementMap 当 backdrop-filter，Chromium（安卓 Obsidian）支持。
   */
  setupGlass() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.setAttribute('style', 'position:absolute;width:0;height:0;pointer-events:none');
    document.body.appendChild(svg);
    this.register(() => svg.remove());
    const cache = new Map();   // "宽x高x圆角" → filter id
    let n = 0;

    /* 按 kube.io 的做法：
     * 表面：凸 squircle  f(d) = (1 - (1-d)^4)^(1/4)，d=0 是边缘，d=1 进入平面
     * 折射：斯涅尔定律 n1·sinθ1 = n2·sinθ2，空气 n1=1，玻璃 n2=1.5
     * 光线穿过该处玻璃厚度后落到背景上，横向偏移 = 厚度 × tan(θ1-θ2)
     * 高光：边缘一圈，光从左上 -60° 打过来
     */
    const N2 = 1.5, SAMPLES = 127;
    const prof = (d) => Math.pow(1 - Math.pow(1 - Math.min(Math.max(d, 0), 1), 4), 0.25);
    const profile = (bevel, thick) => {
      const mags = [];
      for (let i = 0; i <= SAMPLES; i++) {
        const d = i / SAMPLES, e = 0.001;
        const slope = (prof(d + e) - prof(d - e)) / (2 * e) * (thick / bevel);   // dy/dx（像素尺度）
        const th1 = Math.atan(Math.abs(slope));
        const th2 = Math.asin(Math.sin(th1) / N2);
        mags.push(thick * prof(d) * Math.tan(th1 - th2));
      }
      const max = Math.max(...mags) || 1;
      return { mags: mags.map((m) => m / max), max };
    };
    const lightX = Math.cos(-60 * Math.PI / 180), lightY = Math.sin(-60 * Math.PI / 180);
    const maps = (w, h, r, bevel, prof) => {
      const mk = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); return [c, x, x.createImageData(w, h)]; };
      const [c1, x1, d1] = mk(), [c2, x2, d2] = mk();
      const hx = w / 2, hy = h / 2;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const px = x + 0.5 - hx, py = y + 0.5 - hy;
        const qx = Math.abs(px) - (hx - r), qy = Math.abs(py) - (hy - r);
        const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
        const inside = -sd;
        let nx = 0, ny = 0;
        if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; nx = Math.sign(px) * qx / l; ny = Math.sign(py) * qy / l; }
        else if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py);
        const i = (y * w + x) * 4;
        let m = 0;
        if (inside >= 0 && inside < bevel) m = prof.mags[Math.round(inside / bevel * SAMPLES)];
        d1.data[i] = 128 - nx * m * 127; d1.data[i + 1] = 128 - ny * m * 127; d1.data[i + 2] = 128; d1.data[i + 3] = 255;
        // 高光：迎光一侧亮，背光一侧弱一些；越贴边越亮
        if (inside >= 0) {
          const dot = nx * lightX + ny * lightY;
          const facing = Math.max(dot, 0) * 0.9 + 0.3 * Math.max(-dot, 0);
          const rim = Math.exp(-inside / 0.9);                         // 只留贴边的一道细线
          const a = Math.min(1, facing * rim);
          d2.data[i] = d2.data[i + 1] = d2.data[i + 2] = 255; d2.data[i + 3] = Math.round(a * 255);
        }
      }
      x1.putImageData(d1, 0, 0); x2.putImageData(d2, 0, 0);
      return [c1.toDataURL(), c2.toDataURL()];
    };
    const filterFor = (w, h, r) => {
      const key = `${w}x${h}x${r}`;
      if (cache.has(key)) return cache.get(key);
      const id = 'ios-lg-' + (++n);
      const bevel = Math.max(8, Math.min(30, h * 0.42, w * 0.42));
      const pr = profile(bevel, bevel * 0.9);
      const scale = Math.min(pr.max * 2, bevel * 0.9).toFixed(1);   // 背景位移的最大像素
      const [disp, spec] = maps(w, h, r, bevel, pr);
      const f = document.createElementNS(NS, 'filter');
      const set = (el, o) => { for (const k in o) el.setAttribute(k, o[k]); return el; };
      set(f, { id, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', x: 0, y: 0, width: w, height: h, 'color-interpolation-filters': 'sRGB' });
      const im1 = set(document.createElementNS(NS, 'feImage'), { href: disp, x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' });
      const dm = set(document.createElementNS(NS, 'feDisplacementMap'), { in: 'SourceGraphic', in2: 'map', scale, xChannelSelector: 'R', yChannelSelector: 'G', result: 'refr' });
      const sat = set(document.createElementNS(NS, 'feColorMatrix'), { in: 'refr', type: 'saturate', values: '1.5', result: 'sat' });
      const im2 = set(document.createElementNS(NS, 'feImage'), { href: spec, x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'spec' });
      const op = set(document.createElementNS(NS, 'feComponentTransfer'), { in: 'spec', result: 'specA' });
      op.appendChild(set(document.createElementNS(NS, 'feFuncA'), { type: 'linear', slope: '0.4' }));
      const comp = set(document.createElementNS(NS, 'feComposite'), { in: 'specA', in2: 'sat', operator: 'over' });
      f.append(im1, dm, sat, im2, op, comp); svg.appendChild(f);
      cache.set(key, id);
      return id;
    };
    const apply = (el) => {
      // 用排版尺寸（不含缩放）：胶囊在融进菜单时被缩小，用屏幕上的尺寸会以为它变了大小，
      // 于是重新生成一整张玻璃折射图——这一下非常费力，正是菜单动画里那一顿
      if (el.classList.contains('ios-btn-lifted')) return;
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      if (w < 20 || h < 20) return;
      const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, h / 2, w / 2);
      const key = `${w}x${h}x${Math.round(r)}`;
      if (el.dataset.iosLg === key) return;
      el.dataset.iosLg = key;
      const id = filterFor(w, h, Math.round(r));
      // 液态玻璃几乎不模糊：中间看得清，靠边缘的弯折来体现"玻璃"
      el.style.backdropFilter = `blur(5px) url(#${id})`;
    };
    const ro = new ResizeObserver((es) => es.forEach((e) => { delete e.target.dataset.iosLg; apply(e.target); }));
    this.register(() => ro.disconnect());

    // 找出"浮在内容上的圆角控件"
    const isFloatingPill = (el) => {
      // 先看大小（不用读样式，最省力）：大多数元素在这一步就排除了
      const ow = el.offsetWidth, oh = el.offsetHeight;
      if (ow <= 30 || oh <= 30 || oh >= 120) return false;
      const cs = getComputedStyle(el);
      let floating = false, a = el;
      for (let i = 0; i < 4 && a; i++, a = a.parentElement) if (/(fixed|absolute|sticky)/.test(getComputedStyle(a).position)) { floating = true; break; }
      if (!floating) return false;
      if ((parseFloat(cs.borderTopLeftRadius) || 0) < 16) return false;
      const bg = cs.backgroundColor;
      if (!bg || bg === 'transparent' || /,\s*0\)$/.test(bg)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 30 && r.height > 30 && r.height < 120 && !!el.querySelector('svg');
    };
    // 玻璃里面如果还有一层自带实色底/模糊的大块（面积超过一半），会把背后挡住，看起来像塑料：清掉它的底
    const clearInner = (glass) => {
      const g = glass.getBoundingClientRect(), ga = g.width * g.height || 1;
      glass.querySelectorAll('*').forEach((c) => {
        if (c.classList.contains('ios-glass-clear')) return;
        const cs = getComputedStyle(c);
        const opaque = cs.backgroundColor && cs.backgroundColor !== 'transparent' && !/,\s*0\)$/.test(cs.backgroundColor);
        const blurred = cs.backdropFilter && cs.backdropFilter !== 'none';
        if (!opaque && !blurred && cs.backgroundImage === 'none') return;
        const r = c.getBoundingClientRect();
        if (r.width * r.height > ga * 0.5) c.classList.add('ios-glass-clear');
      });
    };
    const tag = () => {
      // 别的插件自己画的页面（比如 Memoria 的输入框）不碰：它们的圆角框不是按钮，变成玻璃就透了
      const SKIP = '.cm-scroller, .markdown-preview-view, .nav-files-container, .workspace-drawer, .modal-container, .menu, .ios-glass, .workspace-leaf-content:not([data-type="markdown"]):not([data-type="empty"]) > .view-content';
      const root = document.querySelector('.app-container') || document.body;
      const walk = (el, depth) => {
        for (const c of el.children) {
          if (c.matches(SKIP)) continue;
          if (c.children.length && isFloatingPill(c) && !c.querySelector('textarea, [contenteditable="true"]')) { c.classList.add('ios-glass'); continue; }
          if (depth < 14) walk(c, depth + 1);
        }
      };
      walk(root, 0);
      document.querySelectorAll('.ios-glass .ios-glass').forEach((e) => { e.classList.remove('ios-glass'); e.style.backdropFilter = ''; delete e.dataset.iosGlassDone; ro.unobserve(e); });
      document.querySelectorAll('.ios-glass').forEach((e) => {
        apply(e);
        // 清底色要量很多东西、读很多样式，很费力：胶囊没变（大小和里面的东西都一样）就不再做一遍
        const sig = `${e.offsetWidth}x${e.offsetHeight}x${e.getElementsByTagName('*').length}`;
        if (e.dataset.iosGlassDone === sig) return;
        if (!e.dataset.iosGlassDone) ro.observe(e);
        e.dataset.iosGlassDone = sig;
        clearInner(e); clearBacking(e);
      });
    };
    // 胶囊外面如果还包着一层整条的底色（比如键盘上方工具栏的白条），会把后面的内容挡住，玻璃就白加了
    const opaque = (bg) => bg && bg !== 'transparent' && !/,\s*0\)$/.test(bg);
    const clearOne = (a) => {
      a.style.setProperty('background-color', 'transparent', 'important');
      a.style.setProperty('background-image', 'none', 'important');
      a.style.setProperty('box-shadow', 'none', 'important');
      a.style.setProperty('border-color', 'transparent', 'important');
      a.classList.add('ios-glass-backing');
    };
    // 直接看胶囊左右两边：那里如果有一层不是正文、又不高的东西在画底色，就是挡住玻璃的白片（不管它是外框还是旁边单独一层）
    const clearAround = (el) => {
      const r = el.getBoundingClientRect();
      if (r.top < window.innerHeight * 0.3) return;                     // 只管下半屏的工具栏/导航栏
      const y = r.top + r.height / 2;
      for (const x of [6, window.innerWidth - 6, r.left - 6, r.right + 6]) {
        if (x < 0 || x > window.innerWidth) continue;
        for (const e of document.elementsFromPoint(x, y)) {
          if (e === document.body || e === document.documentElement || e.classList.contains('app-container')) break;
          if (e.closest('.cm-scroller, .markdown-preview-view, .nav-files-container') || e.querySelector('.cm-scroller, .markdown-preview-view, .workspace-leaf')) break;
          const er = e.getBoundingClientRect();
          if (er.height > 260) break;
          if (opaque(getComputedStyle(e).backgroundColor) || getComputedStyle(e).backgroundImage !== 'none') clearOne(e);
        }
      }
    };
    const clearBacking = (el) => {
      clearAround(el);
      const h = el.getBoundingClientRect().height;
      let a = el.parentElement;
      for (let i = 0; i < 4 && a && a !== document.body && !a.classList.contains('app-container'); i++, a = a.parentElement) {
        if (a.querySelector('.cm-scroller, .markdown-preview-view, .nav-files-container, .workspace-leaf')) break;
        const r = a.getBoundingClientRect();
        if (r.height > h + 90) break;
        const bg = getComputedStyle(a).backgroundColor;
        if (bg && bg !== 'transparent' && !/,\s*0\)$/.test(bg)) {
          a.style.setProperty('background-color', 'transparent', 'important');
          a.style.setProperty('box-shadow', 'none', 'important');
          a.style.setProperty('border-color', 'transparent', 'important');
          a.classList.add('ios-glass-backing');
        }
      }
    };
    let t = 0;
    // 键盘上方的工具栏这类东西是后来才出现的，所以要看整棵树的变化；正文里打字产生的变化忽略掉
    const inContent = (n) => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return !!(e && e.closest('.cm-scroller, .markdown-preview-view')); };
    // 文件列表、弹窗、菜单里面的变化不用管：那些地方本来就不找胶囊
    const inSkipped = (r) => { const e = r.target && (r.target.nodeType === 1 ? r.target : r.target.parentElement); return !!(e && e.closest && e.closest('.nav-files-container, .modal-container, .menu')); };
    const unwatch = this.watch((rs) => { if (rs.every((r) => inContent(r.target) || iosIgnorable(r) || inSkipped(r))) return; if (!t) t = setTimeout(() => { t = 0; iosRunIdle(tag); }, 250); });
    this.registerDomEvent(window, 'focusin', () => setTimeout(tag, 350));
    this.registerDomEvent(window, 'resize', () => { setTimeout(tag, 300); setTimeout(tag, 1200); });
    // 键盘弹出/收起由下面的视口变化接住（以前编辑时每秒整理一次，打字会一秒顿一下）
    if (window.visualViewport) this.registerDomEvent(window.visualViewport, 'resize', () => setTimeout(tag, 300));
    this.registerEvent(this.app.workspace.on('layout-change', () => setTimeout(tag, 300)));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => setTimeout(tag, 300)));
    this.app.workspace.onLayoutReady(() => setTimeout(tag, 500));
    this.register(() => { unwatch(); document.querySelectorAll('.ios-glass').forEach((e) => { e.classList.remove('ios-glass'); e.style.backdropFilter = ''; delete e.dataset.iosLg; delete e.dataset.iosGlassDone; }); document.querySelectorAll('.ios-glass-clear').forEach((e) => e.classList.remove('ios-glass-clear')); document.querySelectorAll('.ios-glass-backing').forEach((e) => { e.style.removeProperty('background-color'); e.style.removeProperty('box-shadow'); e.style.removeProperty('border-color'); e.classList.remove('ios-glass-backing'); }); });
  }

  /* ---------- 点顶部回到最上面 ---------- */
  setupTapTop() {
    const scrollerOf = () => {
      const leaf = document.querySelector('.workspace-leaf.mod-active') || document.querySelector('.workspace-split.mod-root .workspace-leaf');
      if (!leaf) return null;
      return [...leaf.querySelectorAll('.cm-scroller, .markdown-preview-view')].find((e) => e.offsetParent && e.scrollTop > 0) || null;
    };
    // 回顶途中手指一碰就停下：不然它会跟手指抢着滚，页面一抽一抽的
    let running = 0;
    const stop = () => { if (running) { cancelAnimationFrame(running); running = 0; } };
    this.registerDomEvent(window, 'touchstart', stop, { capture: true, passive: true });
    this.registerDomEvent(window, 'wheel', stop, { capture: true, passive: true });
    this.register(stop);
    const toTop = (el) => {
      stop();
      if (reduceMotion()) { el.scrollTop = 0; return; }
      // iOS 回顶：先快后慢，约 0.5 秒
      const from = el.scrollTop, t0 = performance.now(), dur = Math.min(650, 300 + from / 20);
      const step = (now) => {
        const p = Math.min(1, (now - t0) / dur), k = 1 - Math.pow(1 - p, 4);
        el.scrollTop = from * (1 - k);
        running = p < 1 ? requestAnimationFrame(step) : 0;
      };
      running = requestAnimationFrame(step);
    };
    this.registerDomEvent(window, 'click', (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t || t.closest('button, a, input, textarea, .clickable-icon, .view-action, .ios-glass, .workspace-drawer, .modal, .menu, .cm-content')) return;
      const leaf = document.querySelector('.workspace-leaf.mod-active');
      if (!leaf) return;
      const top = leaf.getBoundingClientRect().top;
      const inHeader = t.closest('.view-header') || (e.clientY - top < 56 && e.clientY < 140);
      if (!inHeader) return;
      const el = scrollerOf();
      if (el) toTop(el);
    }, { capture: true });
  }

  /* ---------- 文件列表：往右滑露出「置顶 / 删除 / 更多」 ---------- */
  setupSwipe() {
    const pinned = new Set(this.host.settings.pinned);
    const savePins = () => { this.host.settings.pinned = [...pinned]; this.host.saveSoon(); };
    const app = this.app;
    const LW = 84, TW = 168;                         // 左边：置顶；右边：更多 + 删除

    // 置顶：同一文件夹里排到最前面
    const applyPins = () => {
      document.querySelectorAll('.ios-pinned').forEach((e) => { e.classList.remove('ios-pinned'); e.style.order = ''; });
      for (const p of pinned) {
        const t = document.querySelector(`.nav-file-title[data-path="${CSS.escape(p)}"]`);
        if (!t || !t.parentElement) continue;
        const it = t.parentElement;
        it.classList.add('ios-pinned'); it.style.order = '-1';
        if (it.parentElement) it.parentElement.classList.add('ios-pin-box');
      }
    };
    // 置顶/取消置顶：这一行滑到新位置，别的行跟着让位（先记下每行在哪，换完顺序再从旧位置弹到新位置）
    // 从这一层往外，把半透明的底色一层层叠上去，直到碰到不透明的那层
    const solidBg = (el) => {
      const layers = [];
      for (; el && el !== document.documentElement; el = el.parentElement) {
        const c = getComputedStyle(el).backgroundColor;
        const m = c.match(/rgba?\(([^)]+)\)/);
        const a = m ? (m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat)[3] ?? 1) : 0;
        if (a <= 0) continue;
        if (a >= 0.99) return [...layers.map((x) => `linear-gradient(${x}, ${x})`), c].join(', ');
        layers.push(c);
      }
      return [...layers.map((x) => `linear-gradient(${x}, ${x})`), 'var(--background-primary)'].join(', ');
    };
    const movePins = (item) => {
      const box = item && item.parentElement;
      const rows = box ? [...box.children].filter((c) => c.classList.contains('tree-item') && c.getClientRects().length) : [];
      const before = new Map(rows.map((r) => [r, r.getBoundingClientRect().top]));
      applyPins();
      if (reduceMotion()) return;
      for (const r of rows) {
        if (!r.getClientRects().length) continue;
        const dy = before.get(r) - r.getBoundingClientRect().top;
        if (Math.abs(dy) < 1) continue;
        const mine = r === item;
        // 被挪的那一行从别的行上面滑过去：垫一层和卡片看起来一样的实心底，免得两行字叠在一起
        if (mine) { r.style.position = 'relative'; r.style.zIndex = '2'; r.style.background = solidBg(r.parentElement); }
        const a = r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: mine ? 560 : 500, easing: SPRING });
        if (mine) a.onfinish = a.oncancel = () => { r.style.zIndex = ''; r.style.position = ''; r.style.background = ''; };
      }
    };
    let pt = 0;
    const unwatch = this.watch((rs) => { if (!pinned.size || rs.every(iosIgnorable)) return; clearTimeout(pt); pt = setTimeout(applyPins, 200); });
    this.register(() => { unwatch(); document.querySelectorAll('.ios-pinned').forEach((e) => { e.classList.remove('ios-pinned'); e.style.order = ''; }); });
    this.registerEvent(app.vault.on('rename', (f, old) => { if (pinned.has(old)) { pinned.delete(old); pinned.add(f.path); savePins(); applyPins(); } }));
    this.registerEvent(app.vault.on('delete', (f) => { if (pinned.delete(f.path)) savePins(); }));
    setTimeout(applyPins, 800);

    let sw = null, openSw = null, swallow = 0;
    const bgOf = (el) => { while (el) { const c = getComputedStyle(el).backgroundColor; if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c; el = el.parentElement; } return 'var(--background-primary)'; };
    // 跟 iOS 一样：按钮区不预先垫着，滑多远就露多宽，按钮跟着手指"长"出来
    const EASE = 'cubic-bezier(.25,1,.5,1)';
    const slide = (o, x, anim, done) => {
      const t = anim ? `transform 380ms ${EASE}` : '';
      o.title.style.transition = t;
      o.title.style.transform = x ? `translate3d(${x}px,0,0)` : '';
      if (o.actions) { o.actions.style.transition = anim ? `width 380ms ${EASE}` : ''; o.actions.style.width = Math.abs(x) + 'px'; }
      if (done) anim ? setTimeout(done, 390) : done();
    };
    const cleanup = (o) => { o.actions && o.actions.remove(); o.actions = null; o.title.style.transition = ''; o.title.classList.remove('ios-swiping'); };
    const closeOpen = (anim = true) => { if (!openSw) return; const o = openSw; openSw = null; slide(o, 0, anim, () => cleanup(o)); };
    const widthOf = (o) => (o.side === 'lead' ? LW : TW);
    const sign = (o) => (o.side === 'lead' ? 1 : -1);

    // side：'lead' = 往右滑，左边露出「置顶」；'trail' = 往左滑，右边露出「更多」「删除」
    const build = (o) => {
      const file = app.vault.getAbstractFileByPath(o.title.dataset.path);
      o.file = file;
      o.item.style.position = 'relative';
      o.title.classList.add('ios-swiping');
      const a = document.createElement('div');
      a.className = 'ios-swipe-actions ' + (o.side === 'lead' ? 'mod-lead' : 'mod-trail');
      a.style.height = o.title.offsetHeight + 'px';
      a.style.width = '0px';
      a.style.borderRadius = getComputedStyle(o.title).borderRadius;
      o.pinned = pinned.has(o.title.dataset.path);
      const btn = (cls, text, icon, fn) => {
        const b = document.createElement('button'); b.className = 'ios-swipe-btn ' + cls;
        const ic = document.createElement('span'); ic.className = 'ios-swipe-ic';
        try { setIcon(ic, icon); } catch (e) { /* 没有图标也能用 */ }
        const lb = document.createElement('span'); lb.className = 'ios-swipe-lb'; lb.textContent = text;
        b.append(ic, lb);
        b.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); fn(b); });
        a.appendChild(b);
      };
      if (o.side === 'lead') {
        btn('mod-pin', o.pinned ? '取消置顶' : '置顶', o.pinned ? 'pin-off' : 'pin', () => {
          const p = o.title.dataset.path;
          pinned.has(p) ? pinned.delete(p) : pinned.add(p);
          savePins(); closeOpen(); setTimeout(() => movePins(o.item), 360);
        });
      } else {
        btn('mod-more', '更多', 'more-horizontal', (b) => {
          const r = b.getBoundingClientRect();
          closeOpen();
          if (!file) return;
          const m = new Menu();
          app.workspace.trigger('file-menu', m, file, 'file-explorer-context-menu', null);
          m.showAtPosition({ x: r.left, y: r.bottom });
        });
        btn('mod-del', '删除', 'trash-2', async (b) => {
          if (!(file instanceof TFile)) { closeOpen(false); return; }
          // 先点一下只是确认：红色铺开、字变成「确认删除」，再点一下才真的删（误触不会丢文件）
          if (!o.armed) {
            o.armed = true;
            o.actions.classList.add('is-confirm');
            const lb = b.querySelector('.ios-swipe-lb'); if (lb) lb.textContent = '确认删除';
            try { navigator.vibrate && navigator.vibrate(8); } catch (err) { /* 不支持就算了 */ }
            return;
          }
          // 像 iOS：这一行往左滑出去、红色「删除」铺满整行，接着这一行收起来，下面的行补上
          const item = o.item;
          let gone = null;
          if (reduceMotion()) closeOpen(false);
          else {
            if (openSw === o) openSw = null;
            o.actions.classList.add('is-deleting');
            slide(o, -item.offsetWidth, true);
            item.style.overflow = 'hidden';
            gone = item.animate([{ height: item.offsetHeight + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 300, delay: 220, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'forwards' });
            await gone.finished.catch(() => {});
          }
          try {
            if (app.fileManager.trashFile) await app.fileManager.trashFile(file); else await app.vault.trash(file, true);
            new Notice('已删除：' + file.basename);
          } catch (err) {
            if (gone) { gone.cancel(); item.style.overflow = ''; slide(o, 0, false); cleanup(o); }
            new Notice('删除失败');
          }
        });
      }
      o.item.insertBefore(a, o.item.firstChild);
      o.actions = a;
    };

    this.registerDomEvent(window, 'touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.target instanceof Element ? e.target : null;
      const x0 = e.touches[0].clientX, y0 = e.touches[0].clientY;
      if (openSw) {
        if (t && openSw.actions && openSw.actions.contains(t)) { sw = null; return; }   // 点的是按钮
        // 有按钮展开时，这一下手势只用来收回按钮，不让侧栏跟着动
        sw = { closing: true, o: openSw, onRow: !!(t && openSw.item.contains(t)), x0, y0, axis: null, dx: 0 };
        return;
      }
      const title = t && t.closest('.nav-file-title');
      sw = title ? { title, item: title.parentElement, x0, y0, axis: null, dx: 0, side: null, lx: x0, lt: performance.now(), t0: performance.now(), v: 0 } : null;
    }, { capture: true, passive: true });

    this.registerDomEvent(window, 'touchmove', (e) => {
      if (!sw) return;
      const dx = e.touches[0].clientX - sw.x0, dy = e.touches[0].clientY - sw.y0;
      if (sw.closing) {
        if (!sw.axis) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          sw.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
          if (sw.axis === 'y') { closeOpen(); sw = null; return; }
        }
        e.stopPropagation(); if (e.cancelable) e.preventDefault();
        if (sw.onRow) {
          sw.dx = dx;
          const o = sw.o, W = widthOf(o), base = sign(o) * W;
          const x = o.side === 'lead' ? Math.max(0, Math.min(W, base + dx)) : Math.min(0, Math.max(-W, base + dx));
          slide(o, x, false);
        }
        return;
      }
      if (!sw.axis) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dx) > Math.abs(dy)) { sw.axis = 'x'; sw.side = dx > 0 ? 'lead' : 'trail'; build(sw); }
        else sw.axis = 'no';
      }
      if (sw.axis !== 'x') { sw = null; return; }
      const W = widthOf(sw), s = sign(sw);
      const now = performance.now(), cx = e.touches[0].clientX;
      if (now > sw.lt) sw.v = 0.6 * ((cx - sw.lx) / (now - sw.lt)) + 0.4 * sw.v;   // 手指速度 px/ms
      sw.lx = cx; sw.lt = now;
      const d = Math.max(0, dx * s);                                   // 只朝这一边拉
      sw.dx = d;
      const past = d > 60;
      if (past !== !!sw.past) { sw.past = past; try { navigator.vibrate && navigator.vibrate(8); } catch (err) { /* 不支持就算了 */ } }
      const x = d <= W ? d : W + (d - W) * 0.3;                        // 超出后有阻力
      slide(sw, s * x, false);
      e.stopPropagation(); if (e.cancelable) e.preventDefault();       // 这一下手势归插件，侧栏不会关
    }, { capture: true, passive: false });

    const end = (e) => {
      if (!sw) return;
      const o = sw; sw = null;
      if (o.closing) {
        e.stopPropagation(); swallow = Date.now();
        const oo = o.o;
        if (o.onRow && o.axis === 'x' && o.dx * sign(oo) > -60) { slide(oo, sign(oo) * widthOf(oo), true); return; }   // 只往回拨了一点：保持展开
        closeOpen(); return;
      }
      if (o.axis !== 'x') return;
      e.stopPropagation(); swallow = Date.now();
      // 看距离也看速度：拉过一半，或者朝打开方向轻快一甩，就打开；朝回甩就收起
      const dur = performance.now() - o.t0;
      const vAvg = dur > 0 ? (o.lx - o.x0) / dur : 0;                  // 整个手势的平均速度（短促轻扫时更准）
      const vEff = dur < 250 ? (Math.abs(vAvg) > Math.abs(o.v) ? vAvg : o.v) : o.v;
      const vOpen = vEff * sign(o);
      const open = vOpen > 0.35 || (vOpen > -0.2 && o.dx > widthOf(o) * 0.45);
      if (open) { slide(o, sign(o) * widthOf(o), true); openSw = o; }
      else slide(o, 0, true, () => cleanup(o));
    };
    this.registerDomEvent(window, 'touchend', end, { capture: true, passive: false });
    this.registerDomEvent(window, 'touchcancel', end, { capture: true, passive: false });
    // 滑动/收起之后紧跟的那次点击不要打开笔记
    this.registerDomEvent(window, 'click', (e) => {
      if (Date.now() - swallow < 400 && !(e.target instanceof Element && e.target.closest('.ios-swipe-actions'))) { e.stopPropagation(); e.preventDefault(); }
    }, { capture: true });
  }
}
