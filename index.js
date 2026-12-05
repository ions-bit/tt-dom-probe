/* TT DOM Probe v1.0.0 — read-only diagnostic.
 * Adds one floating button ("DOM探针"). Tap it to scan the live TT page and
 * show a panel with the real DOM structure: ids, classes, computed colors,
 * drawer/top-bar/chat skeletons, plus the dark/red elements that themes keep
 * missing. Copy or download the JSON and send it to the theme author.
 * It never modifies the host UI, never sends anything anywhere. */

(function () {
  'use strict';

  var MAX_NODES = 6000;
  var MAX_DEPTH = 12;
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, LINK: 1, META: 1, TITLE: 1 };

  function cssPath(el) {
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 8) {
      var s = cur.tagName.toLowerCase();
      if (cur.id) { s += '#' + cur.id; parts.unshift(s); break; }
      var cls = (cur.className && typeof cur.className === 'string')
        ? cur.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.')
        : '';
      if (cls) s += '.' + cls;
      var parent = cur.parentElement;
      if (parent) {
        var sibs = Array.prototype.filter.call(parent.children, function (c) {
          return c.tagName === cur.tagName;
        });
        if (sibs.length > 1) s += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
      }
      parts.unshift(s);
      cur = parent;
    }
    return parts.join(' > ');
  }

  function lum(rgb) {
    var m = rgb && rgb.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    var p = m[1].split(',').map(function (x) { return parseFloat(x); });
    if (p.length < 3 || isNaN(p[0])) return null;
    return Math.round(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]);
  }

  function summarize(el, depth, budget) {
    if (!el || el.nodeType !== 1 || budget.count >= MAX_NODES || depth > MAX_DEPTH) return null;
    if (SKIP_TAGS[el.tagName]) return null;
    budget.count++;
    var cs = null;
    try { cs = window.getComputedStyle(el); } catch (e) { cs = null; }
    var node = {
      tag: el.tagName.toLowerCase(),
      id: el.id || undefined,
      cls: (typeof el.className === 'string' && el.className.trim()) || undefined,
      bg: cs ? cs.backgroundColor : undefined,
      fg: cs ? cs.color : undefined,
      lum: cs ? lum(cs.backgroundColor) : undefined,
      text: (el.children.length === 0 && el.textContent)
        ? el.textContent.trim().slice(0, 40) || undefined
        : undefined
    };
    var kids = [];
    for (var i = 0; i < el.children.length; i++) {
      var k = summarize(el.children[i], depth + 1, budget);
      if (k) kids.push(k);
    }
    if (kids.length) node.kids = kids;
    return node;
  }

  function scan() {
    var budget = { count: 0 };
    var doc = document;
    var out = {
      probeVersion: '1.0.0',
      when: new Date().toISOString(),
      url: location.href,
      title: doc.title,
      viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 },
      userAgent: navigator.userAgent,
      bodyClasses: (doc.body && doc.body.className) || '',
      bodyBg: null,
      topBar: null,
      drawers: [],
      chat: null,
      darkElements: [],
      redElements: [],
      tree: null
    };
    try { out.bodyBg = window.getComputedStyle(doc.body).backgroundColor; } catch (e) {}

    // Top bar
    var top = doc.querySelector('#top-settings-holder');
    if (top) out.topBar = summarize(top, 0, { count: 0 });

    // Every drawer: id, classes, toggle text, child panel ids
    var drawers = doc.querySelectorAll('.drawer');
    for (var d = 0; d < drawers.length; d++) {
      var dr = drawers[d];
      var panelIds = [];
      var all = dr.querySelectorAll('[id]');
      for (var p = 0; p < all.length; p++) panelIds.push(all[p].id);
      var toggle = dr.querySelector('.drawer-toggle');
      out.drawers.push({
        id: dr.id || null,
        cls: dr.className || '',
        visible: !!(dr.offsetWidth || dr.offsetHeight),
        toggleText: toggle ? (toggle.textContent || '').trim().slice(0, 30) : null,
        panelIds: panelIds.slice(0, 40)
      });
    }

    // Chat skeleton: first 3 messages only (structure, not content)
    var chat = doc.querySelector('#chat');
    if (chat) {
      var mes = chat.querySelectorAll('.mes');
      var samples = [];
      for (var m = 0; m < Math.min(mes.length, 3); m++) {
        samples.push(summarize(mes[m], 0, { count: 0 }));
      }
      out.chat = { mesCount: mes.length, samples: samples };
    }

    // Dark / red surfaces anywhere on the page (the ones themes miss)
    var allEls = doc.querySelectorAll('body *');
    for (var i = 0; i < allEls.length; i++) {
      var el = allEls[i];
      if (el.closest('#tt-probe-root')) continue;
      var cs;
      try { cs = window.getComputedStyle(el); } catch (e) { continue; }
      var bg = cs.backgroundColor;
      var L = lum(bg);
      if (L === null) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      var rec = { path: cssPath(el), bg: bg, lum: L, w: Math.round(r.width), h: Math.round(r.height), text: (el.textContent || '').trim().slice(0, 30) || undefined };
      var mm = bg.match(/rgba?\(([^)]+)\)/);
      if (mm) {
        var parts = mm[1].split(',').map(Number);
        var isRed = parts[0] > 120 && parts[1] < 90 && parts[2] < 90;
        if (isRed && out.redElements.length < 30) out.redElements.push(rec);
      }
      if (L < 45 && out.darkElements.length < 40) out.darkElements.push(rec);
    }

    // Full tree (capped)
    out.tree = summarize(doc.body, 0, budget);
    out.nodeCount = budget.count;
    return out;
  }

  function showPanel(result) {
    var old = document.getElementById('tt-probe-root');
    if (old) old.remove();
    var root = document.createElement('div');
    root.id = 'tt-probe-root';
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#fff;color:#000;font-family:-apple-system,system-ui,sans-serif;display:flex;flex-direction:column;';
    var json = JSON.stringify(result, null, 2);
    root.innerHTML =
      '<div style="padding:12px 16px;border-bottom:1px solid #ddd;display:flex;justify-content:space-between;align-items:center;">' +
        '<b style="font-size:16px;">TT DOM 探针 — 扫描完成</b>' +
        '<button id="tt-probe-close" style="font-size:16px;padding:6px 14px;border:1px solid #ccc;border-radius:8px;background:#f4f4f4;">关闭</button>' +
      '</div>' +
      '<div style="padding:12px 16px;font-size:14px;line-height:1.6;border-bottom:1px solid #eee;">' +
        '节点数 ' + result.nodeCount + ' · 抽屉 ' + result.drawers.length + ' 个 · 深色元素 ' + result.darkElements.length +
        ' 个 · 红色元素 ' + result.redElements.length + ' 个<br>' +
        '下面是完整 JSON，点「复制」发给主题作者，或点「下载」存成文件再发。' +
      '</div>' +
      '<div style="padding:12px 16px;display:flex;gap:10px;">' +
        '<button id="tt-probe-copy" style="flex:1;font-size:16px;padding:12px;border-radius:10px;background:#000;color:#fff;border:none;">复制 JSON</button>' +
        '<button id="tt-probe-dl" style="flex:1;font-size:16px;padding:12px;border-radius:10px;background:#f4f4f4;border:1px solid #ccc;">下载文件</button>' +
      '</div>' +
      '<textarea id="tt-probe-text" readonly style="flex:1;margin:0 16px 16px;padding:12px;font-size:12px;border:1px solid #ddd;border-radius:8px;white-space:pre;overflow:auto;"></textarea>';
    document.body.appendChild(root);
    var ta = document.getElementById('tt-probe-text');
    ta.value = json;
    document.getElementById('tt-probe-close').addEventListener('click', function () { root.remove(); });
    document.getElementById('tt-probe-copy').addEventListener('click', function () {
      ta.select();
      var done = function (ok) {
        document.getElementById('tt-probe-copy').textContent = ok ? '已复制 ✓' : '复制失败，请手动全选';
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(json).then(function () { done(true); }, function () {
          try { document.execCommand('copy'); done(true); } catch (e) { done(false); }
        });
      } else {
        try { document.execCommand('copy'); done(true); } catch (e) { done(false); }
      }
    });
    document.getElementById('tt-probe-dl').addEventListener('click', function () {
      var blob = new Blob([json], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'tt-dom-probe-' + Date.now() + '.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });
  }

  function addButton() {
    if (document.getElementById('tt-probe-fab')) return;
    var b = document.createElement('button');
    b.id = 'tt-probe-fab';
    b.textContent = 'DOM探针';
    b.style.cssText = 'position:fixed;right:12px;bottom:110px;z-index:2147483646;padding:10px 14px;border-radius:999px;border:1px solid #999;background:#fff;color:#000;font-size:14px;box-shadow:0 2px 10px rgba(0,0,0,.25);';
    b.addEventListener('click', function () {
      b.textContent = '扫描中…';
      setTimeout(function () {
        var result = scan();
        window.__ttDomProbe = result;
        try { console.log('[TT DOM Probe]', result); } catch (e) {}
        b.textContent = 'DOM探针';
        showPanel(result);
      }, 50);
    });
    document.body.appendChild(b);
  }

  function init() {
    if (document.body) addButton();
    else document.addEventListener('DOMContentLoaded', addButton);
    try { console.log('[TT DOM Probe] loaded v1.0.0'); } catch (e) {}
  }

  init();
})();
