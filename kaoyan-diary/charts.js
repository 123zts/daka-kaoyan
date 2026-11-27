(function (global) {
  'use strict';

  var PALETTE = ['#3E9A7C', '#E2A34F', '#5C96D1', '#A58BCB', '#D9776C', '#7FB08E', '#B08D5A'];

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function color(i) { return PALETTE[i % PALETTE.length]; }
  function num(v) { return Math.round(Number(v) * 10) / 10; }

  function donut(data, opts) {
    opts = opts || {};
    var keys = Object.keys(data).filter(function (k) { return Number(data[k]) > 0; });
    var total = keys.reduce(function (a, k) { return a + Number(data[k]); }, 0);
    if (!total) return '<div class="empty">还没有数据，记一笔就能看到图表</div>';
    var r = 52, cx = 84, cy = 82, C = 2 * Math.PI * r, offset = 0;
    var segs = keys.map(function (k, i) {
      var frac = Number(data[k]) / total;
      var len = C * frac;
      var s = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + color(i) +
        '" stroke-width="20" stroke-dasharray="' + (len - 1.5) + ' ' + (C - len + 1.5) +
        '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')"/>';
      offset += len;
      return s;
    }).join('');
    var legend = keys.slice(0, 6).map(function (k, i) {
      var pct = Math.round(Number(data[k]) / total * 100);
      var label = opts.unit === 'money' ? '¥' + num(data[k]) : (num(data[k]) + (opts.suffix || ''));
      return '<tr><td><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:' + color(i) + '"></span></td>' +
        '<td style="padding:2px 6px;font-size:12px;color:var(--ink-2)">' + esc(k) + '</td>' +
        '<td style="font-size:12px;font-weight:600;text-align:right">' + label + '</td>' +
        '<td style="font-size:11px;color:var(--ink-3);text-align:right;width:38px">' + pct + '%</td></tr>';
    }).join('');
    var centerLabel = opts.centerLabel || (opts.unit === 'money' ? '¥' + num(total) : num(total) + (opts.suffix || ''));
    return '<div class="row wrap" style="align-items:center;gap:4px">' +
      '<svg viewBox="0 0 168 164" style="width:168px;flex:none">' + segs +
      '<text x="' + cx + '" y="' + (cy - 2) + '" text-anchor="middle" style="font-size:17px;font-weight:600;fill:var(--ink)">' + esc(centerLabel) + '</text>' +
      '<text x="' + cx + '" y="' + (cy + 16) + '" text-anchor="middle" style="font-size:11px;fill:var(--ink-3)">' + esc(opts.centerSub || '合计') + '</text>' +
      '</svg>' +
      '<table style="flex:1;min-width:130px;border-collapse:collapse">' + legend + '</table></div>';
  }

  function bars(items, opts) {
    opts = opts || {};
    if (!items || !items.length) return '<div class="empty">暂无数据</div>';
    var W = 320, H = 156, padL = 26, padR = 8, padT = 14, padB = 26;
    var max = Math.max.apply(null, items.map(function (x) { return Number(x.value) || 0; }));
    max = Math.max(60, Math.ceil(max / 30) * 30);
    var iw = (W - padL - padR) / items.length;
    var bw = Math.min(22, iw * 0.56);
    var grid = [0, 0.5, 1].map(function (f) {
      var y = padT + (H - padT - padB) * (1 - f);
      return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" style="stroke:var(--line)" stroke-width="1"/>' +
        '<text x="' + (padL - 5) + '" y="' + (y + 3) + '" text-anchor="end" style="font-size:9px;fill:var(--ink-3)">' + num(max * f) + '</text>';
    }).join('');
    var bs = items.map(function (x, i) {
      var h = (H - padT - padB) * (Number(x.value) || 0) / max;
      var cx = padL + iw * i + iw / 2;
      var y = H - padB - h;
      return '<rect x="' + (cx - bw / 2) + '" y="' + y + '" width="' + bw + '" height="' + Math.max(h, 1) +
        '" rx="4" fill="' + (x.color || color(0)) + '" opacity="' + (x.value ? 0.92 : 0.25) + '"/>' +
        (x.value ? '<text x="' + cx + '" y="' + (y - 4) + '" text-anchor="middle" style="font-size:9px;fill:var(--ink-3)">' + num(x.value) + '</text>' : '') +
        '<text x="' + cx + '" y="' + (H - 8) + '" text-anchor="middle" style="font-size:9px;fill:var(--ink-3)">' + esc(x.label) + '</text>';
    }).join('');
    return '<svg viewBox="0 0 ' + W + ' ' + H + '">' + grid + bs + '</svg>';
  }

  function line(points, opts) {
    opts = opts || {};
    if (!points || points.length < 1) return '<div class="empty">暂无数据</div>';
    var W = 320, H = 156, padL = 28, padR = 12, padT = 14, padB = 26;
    var vals = points.map(function (p) { return Number(p.value) || 0; });
    var min = opts.min != null ? opts.min : Math.min.apply(null, vals);
    var max = opts.max != null ? opts.max : Math.max.apply(null, vals);
    if (max - min < 1) { max = min + 1; }
    var span = max - min;
    var stepX = points.length > 1 ? (W - padL - padR) / (points.length - 1) : 0;
    var xy = points.map(function (p, i) {
      var x = padL + stepX * i;
      var y = padT + (H - padT - padB) * (1 - (Number(p.value) - min) / span);
      return { x: x, y: y, p: p };
    });
    var grid = [0, 0.5, 1].map(function (f) {
      var y = padT + (H - padT - padB) * (1 - f);
      return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" style="stroke:var(--line)" stroke-width="1"/>' +
        '<text x="' + (padL - 5) + '" y="' + (y + 3) + '" text-anchor="end" style="font-size:9px;fill:var(--ink-3)">' + num(min + span * f) + '</text>';
    }).join('');
    var d = xy.map(function (o, i) { return (i ? 'L' : 'M') + o.x + ' ' + o.y; }).join(' ');
    var area = points.length > 1 ? d + ' L' + xy[xy.length - 1].x + ' ' + (H - padB) + ' L' + xy[0].x + ' ' + (H - padB) + ' Z' : '';
    var dots = xy.map(function (o) {
      return '<circle cx="' + o.x + '" cy="' + o.y + '" r="3.4" fill="' + (opts.color || color(0)) + '" stroke="var(--surface)" stroke-width="1.5"/>' +
        '<text x="' + o.x + '" y="' + (o.y - 9) + '" text-anchor="middle" style="font-size:9px;fill:var(--ink-2)">' + esc(o.p.value) + '</text>';
    }).join('');
    var labels = xy.map(function (o) {
      return '<text x="' + o.x + '" y="' + (H - 8) + '" text-anchor="middle" style="font-size:9px;fill:var(--ink-3)">' + esc(o.p.label) + '</text>';
    }).join('');
    return '<svg viewBox="0 0 ' + W + ' ' + H + '">' + grid +
      (area ? '<path d="' + area + '" fill="' + (opts.color || color(0)) + '" opacity="0.10"/>' : '') +
      '<path d="' + d + '" fill="none" stroke="' + (opts.color || color(0)) + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      dots + labels + '</svg>';
  }

  function shareSVG(title, lines) {
    var W = 480, H = 150 + lines.length * 34;
    var body = lines.map(function (l, i) {
      var y = 128 + i * 34;
      return '<text x="36" y="' + y + '" style="font-size:14px;fill:#3A4A42">' + esc(l) + '</text>';
    }).join('');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '">' +
      '<rect width="' + W + '" height="' + H + '" fill="#F6F7F3"/>' +
      '<rect x="24" y="24" width="' + (W - 48) + '" height="' + (H - 48) + '" rx="22" fill="#FFFFFF" stroke="#E2E8E1"/>' +
      '<rect x="36" y="44" width="6" height="26" rx="3" fill="#2E6E5B"/>' +
      '<text x="54" y="64" style="font-size:20px;font-weight:600;fill:#245647">' + esc(title) + '</text>' +
      '<text x="36" y="100" style="font-size:12px;fill:#93A09A">打卡 · 考研每日记录</text>' +
      '<line x1="36" y1="112" x2="' + (W - 36) + '" y2="112" stroke="#E2E8E1"/>' + body +
      '<text x="36" y="' + (H - 34) + '" style="font-size:11px;fill:#93A09A">数据只存在我自己的手机里</text></svg>';
  }

  global.Charts = { esc: esc, color: color, donut: donut, bars: bars, line: line, shareSVG: shareSVG, PALETTE: PALETTE };
})(window);
