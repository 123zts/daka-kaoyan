(function () {
  'use strict';

  var S = window.Store, C = window.Charts, AI = window.AI;
  var E = C.esc;
  var view, sheetEl, sheetWrap, toastEl;
  var V = { tab: 'today', filter: 'all', query: '', studyTab: 'nodes', statRange: 'week', formSubmit: null, confirmCb: null, draftPhotos: [], reportText: '', reportKind: 'week', sheetStack: [], lastBackAt: 0, exitArmedAt: 0, exitAllowed: false, nativeBack: false, justSwiped: false };

  /* ---------- 原生能力桥接（仅 APK 内生效，网页环境自动降级为无操作） ---------- */
  var Cap = (window.Capacitor && window.Capacitor.Plugins) || {};
  var Native = {
    isApp: !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()),
    haptic: function () {
      try { if (Cap.Haptics && Cap.Haptics.impact) Cap.Haptics.impact({ style: 'LIGHT' }); } catch (e) {}
    },
    biometric: function () {
      return new Promise(function (resolve) {
        if (!Cap.NativeBiometric || !Cap.NativeBiometric.isAvailable) return resolve(false);
        try {
          Cap.NativeBiometric.isAvailable().then(function (r) {
            if (!r || !r.isAvailable) return resolve(false);
            Cap.NativeBiometric.verifyIdentity({ title: '解锁 打卡', subtitle: '验证指纹或面部，也可输入 PIN', useFallback: true })
              .then(function () { resolve(true); })
              .catch(function () { resolve(false); });
          }).catch(function () { resolve(false); });
        } catch (e) { resolve(false); }
      });
    },
    notify: function (enabled, timeHM) {
      try {
        if (!Cap.LocalNotifications || !Cap.LocalNotifications.schedule) return;
        Cap.LocalNotifications.cancel({ notifications: [{ id: 1 }] }).catch(function () {});
        if (!enabled) return;
        var p = String(timeHM || '22:00').split(':');
        Cap.LocalNotifications.schedule({
          notifications: [{
            id: 1,
            title: '今天的打卡还没完成',
            body: '花一分钟记下今天：学了什么、卡在哪、明天先做哪一步。',
            schedule: { on: { hour: Number(p[0]) || 22, minute: Number(p[1]) || 0 }, repeats: true, allowWhileIdle: true }
          }]
        }).catch(function () {});
      } catch (e) {}
    },
    // 双路径：优先走插件代理，找不到就用原生桥底层 API，避免纯静态页面拿不到 Plugins
    // 注意：Plugins 可能在脚本执行后才挂载，必须每次动态取，不能用顶层缓存的 Cap
    addListener: function (plugin, event, cb) {
      var C = window.Capacitor;
      if (!C) return false;
      var P = C.Plugins || Cap;
      try {
        if (P[plugin] && typeof P[plugin].addListener === 'function') { P[plugin].addListener(event, cb); return true; }
        if (typeof C.addListener === 'function') { C.addListener(plugin, event, cb); return true; }
      } catch (e) {}
      return false;
    },
    call: function (plugin, method, opts) {
      var C = window.Capacitor;
      if (!C) return false;
      var P = C.Plugins || Cap;
      try {
        if (P[plugin] && typeof P[plugin][method] === 'function') { P[plugin][method](opts || {}); return true; }
        if (typeof C.nativeCallback === 'function') { C.nativeCallback(plugin, method, opts || {}); return true; }
      } catch (e) {}
      return false;
    }
  };

  var TYPE = {
    study:    { name: '学习', icon: 'book',   bg: 'var(--primary-soft)', fg: 'var(--primary)' },
    exercise: { name: '锻炼', icon: 'run',    bg: 'var(--accent-soft)',  fg: 'var(--accent)' },
    life:     { name: '生活', icon: 'sun',    bg: 'var(--blue-soft)',    fg: 'var(--blue)' },
    note:     { name: '记事', icon: 'note',   bg: 'var(--purple-soft)',  fg: 'var(--purple)' },
    expense:  { name: '记账', icon: 'wallet', bg: 'var(--accent-soft)',  fg: 'var(--accent)' },
    mood:     { name: '心情', icon: 'heart',  bg: 'var(--danger-soft)',  fg: 'var(--danger)' }
  };

  function $(s, root) { return (root || document).querySelector(s); }
  function $$(s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)); }
  function ic(n, cls) { return '<svg class="ic ' + (cls || '') + '"><use href="#i-' + n + '"/></svg>'; }
  function money(v) { return '¥' + (Math.round(Number(v || 0) * 100) / 100); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function dateCN(s) { var d = S.parse(s); return (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + '日一二三四五六'[d.getDay()]; }
  function relDate(s) {
    var t = S.today();
    if (s === t) return '今天';
    if (s === S.addDays(t, -1)) return '昨天';
    if (s === S.addDays(t, 1)) return '明天';
    return dateCN(s);
  }
  function opt(list, val) {
    return list.map(function (o) {
      var v = typeof o === 'string' ? o : o.v, n = typeof o === 'string' ? o : o.n;
      return '<option value="' + E(v) + '"' + (String(val) === String(v) ? ' selected' : '') + '>' + E(n) + '</option>';
    }).join('');
  }

  var toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2300);
  }

  /* ---------- 弹层（支持逐层返回） ---------- */
  function sheetSnapshot() {
    return {
      html: sheetEl.innerHTML,
      formSubmit: V.formSubmit,
      confirmCb: V.confirmCb,
      draftPhotos: (V.draftPhotos || []).slice()
    };
  }

  function sheetOpen(html, opts) {
    var o = opts || {};
    // 弹层已打开时再开新弹层 => 把当前层压栈，系统返回可逐层退回
    if (!sheetWrap.hidden) V.sheetStack.push(sheetSnapshot());
    else V.sheetStack.length = 0;
    // 有父层时给一个看得见的「返回上一层」，不用猜系统手势
    var backBtn = V.sheetStack.length
      ? '<button class="sheet-back" type="button" data-act="sheet-back">' + ic('back', 'ic-sm') + '返回上一层</button>'
      : '';
    sheetEl.innerHTML = '<div class="sheet-bar"></div>' + backBtn + html;
    sheetWrap.hidden = false;
    document.body.style.overflow = 'hidden';
    V.formSubmit = o.formSubmit || null;
    V.confirmCb = o.confirmCb || null;
    if (o.draftPhotos) V.draftPhotos = o.draftPhotos.slice();
  }

  function sheetRestore(s) {
    sheetEl.innerHTML = s.html;
    V.formSubmit = s.formSubmit || null;
    V.confirmCb = s.confirmCb || null;
    V.draftPhotos = (s.draftPhotos || []).slice();
    sheetWrap.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function sheetClose() {
    sheetWrap.hidden = true;
    sheetEl.innerHTML = '';
    document.body.style.overflow = '';
    V.sheetStack.length = 0;
    V.formSubmit = null;
    V.confirmCb = null;
    V.draftPhotos = [];
  }

  // 关掉最上面一层：有父层就回父层，没有就整个关掉
  function sheetBack() {
    if (V.sheetStack.length) sheetRestore(V.sheetStack.pop());
    else sheetClose();
  }

  function confirmBox(msg, cb) {
    sheetOpen('<h3>确认一下</h3><div class="sheet-sub">' + E(msg) + '</div>' +
      '<div class="row" style="gap:8px"><button class="btn btn-outline grow" data-act="sheet-back">取消</button>' +
      '<button class="btn btn-danger grow" data-act="confirm-yes">确定</button></div>', { confirmCb: cb });
  }

  function download(name, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 800);
      toast('已生成 ' + name);
    } catch (e) { toast('下载失败，请用「复制」备用'); }
  }

  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(function () { toast('已复制'); }, function () { fallbackCopy(t); });
    } else fallbackCopy(t);
  }
  function fallbackCopy(t) {
    var ta = document.createElement('textarea');
    ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('已复制'); } catch (e) { toast('复制失败'); }
    ta.remove();
  }

  function fieldHTML(f) {
    var v = f.value == null ? '' : f.value;
    var label = '<label>' + E(f.label) + '</label>';
    var hint = f.hint ? '<div class="input-hint">' + E(f.hint) + '</div>' : '';
    var body = '';
    switch (f.type) {
      case 'textarea':
        body = '<textarea class="input" data-field="' + f.key + '" placeholder="' + E(f.placeholder || '') + '">' + E(v) + '</textarea>'; break;
      case 'number':
        body = '<input class="input" type="number" inputmode="decimal" data-field="' + f.key + '" value="' + E(v) + '" placeholder="' + E(f.placeholder || '') + '">'; break;
      case 'date':
        body = '<input class="input" type="date" data-field="' + f.key + '" value="' + E(v) + '">'; break;
      case 'time':
        body = '<input class="input" type="time" data-field="' + f.key + '" value="' + E(v) + '">'; break;
      case 'select':
        body = '<select class="input" data-field="' + f.key + '">' + opt(f.options || [], v) + '</select>'; break;
      case 'chips':
        body = '<input type="hidden" data-field="' + f.key + '" value="' + E(v) + '"><div class="chips">' +
          (f.options || []).map(function (o) {
            var ov = typeof o === 'string' ? o : o.v, on = typeof o === 'string' ? o : o.n;
            return '<button type="button" class="chip' + (String(v) === String(ov) ? ' on' : '') + '" data-act="opt" data-field="' + f.key + '" data-value="' + E(ov) + '">' + E(on) + '</button>';
          }).join('') + '</div>'; break;
      case 'mood':
        body = '<input type="hidden" data-field="' + f.key + '" value="' + E(v || 3) + '"><div class="chips">' +
          S.MOODS.map(function (m) {
            return '<button type="button" class="chip' + (Number(v || 3) === m.v ? ' on' : '') + '" data-act="opt" data-field="' + f.key + '" data-value="' + m.v + '">' + m.v + ' ' + m.n + '</button>';
          }).join('') + '</div>'; break;
      case 'photos':
        body = '<div class="photo-strip" id="photoStrip">' + (V.draftPhotos || []).map(function (p, i) {
          return '<img class="photo-thumb" src="' + p + '" data-act="photo-del" data-i="' + i + '" alt="附件">';
        }).join('') + '<label class="photo-add">' + ic('camera') + '<span>加照片</span>' +
          '<input type="file" accept="image/*" multiple data-field="' + f.key + '" data-photo="1" style="display:none"></label></div>'; break;
      case 'switch':
        body = '<div class="row spread"><span class="small muted">' + E(f.hint || '') + '</span><button type="button" class="switch' + (v ? ' on' : '') + '" data-act="opt" data-field="' + f.key + '" data-value="' + (v ? '0' : '1') + '"></button>' +
          '<input type="hidden" data-field="' + f.key + '" value="' + (v ? '1' : '0') + '"></div>'; break;
      case 'dictate':
        body = '<textarea class="input" data-field="' + f.key + '" placeholder="' + E(f.placeholder || '') + '">' + E(v) + '</textarea>' +
          '<button type="button" class="btn btn-sm btn-outline mt8" data-act="dictate" data-target="' + f.key + '">' + ic('mic', 'ic-sm') + '语音说一句</button>'; break;
      default:
        body = '<input class="input" type="text" data-field="' + f.key + '" value="' + E(v) + '" placeholder="' + E(f.placeholder || '') + '">';
    }
    return '<div class="field">' + label + body + (f.type !== 'switch' ? hint : '') + '</div>';
  }

  function openForm(title, sub, fields, onSubmit, extraHTML) {
    sheetOpen('<h3>' + E(title) + '</h3><div class="sheet-sub">' + E(sub || '') + '</div>' +
      fields.map(fieldHTML).join('') + (extraHTML || '') +
      '<button class="btn btn-primary btn-block mt8" data-act="form-submit">保存</button>', { formSubmit: onSubmit });
  }

  function readForm() {
    var out = { photos: (V.draftPhotos || []).slice() };
    $$('[data-field]', sheetEl).forEach(function (el) {
      if (el.tagName === 'BUTTON' || el.type === 'file') return;
      var k = el.dataset.field;
      if (!k) return;
      if (el.type === 'checkbox') out[k] = el.checked;
      else if (el.type === 'number') out[k] = el.value === '' ? '' : Number(el.value);
      else out[k] = el.value;
    });
    return out;
  }

  function handlePhotoFiles(files) {
    Array.prototype.slice.call(files).slice(0, 3).forEach(function (f) {
      var reader = new FileReader();
      reader.onload = function (ev) {
        var img = new Image();
        img.onload = function () {
          var scale = Math.min(1, 720 / Math.max(img.width, img.height));
          var cv = document.createElement('canvas');
          cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          V.draftPhotos.push(cv.toDataURL('image/jpeg', 0.62));
          renderPhotoStrip();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(f);
    });
  }
  function renderPhotoStrip() {
    var box = $('#photoStrip');
    if (!box) return;
    var label = box.querySelector('.photo-add');
    $$('.photo-thumb', box).forEach(function (x) { x.remove(); });
    V.draftPhotos.forEach(function (p, i) {
      var img = document.createElement('img');
      img.className = 'photo-thumb'; img.src = p; img.alt = '附件';
      img.dataset.act = 'photo-del'; img.dataset.i = i;
      box.insertBefore(img, label);
    });
  }

  /* ---------- 顶部与导航 ---------- */
  function renderChrome() {
    var st = S.s(), t = S.today();
    $('#topDate').textContent = dateCN(t);
    var left = S.diffDays(t, st.settings.examDate);
    $('#topDays').textContent = left > 0 ? left : (left === 0 ? '今天' : '已过');
    $$('.tab').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === V.tab); });
  }

  function applyTheme() {
    var mode = S.s().settings.theme || 'system';
    var dark = mode === 'dark' || (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#101411' : '#F6F7F3');
  }

  function render(goTop, dir) {
    var y = window.scrollY || 0;
    renderChrome();
    var fn = { today: renderToday, log: renderLog, study: renderStudy, stats: renderStats, settings: renderSettings }[V.tab];
    view.innerHTML = fn ? fn() : '';
    view.classList.remove('page-anim', 'slide-next', 'slide-prev');
    void view.offsetWidth;
    view.classList.add(dir === 'next' ? 'slide-next' : dir === 'prev' ? 'slide-prev' : 'page-anim');
    window.scrollTo(0, goTop ? 0 : y);
  }

  /* ---------- 今日 ---------- */
  function renderToday() {
    var st = S.s(), t = S.today(), set = st.settings;
    var left = S.diffDays(t, set.examDate);
    var totalSpan = Math.max(1, S.diffDays(set.startDate, set.examDate));
    var passed = Math.min(100, Math.max(0, Math.round(S.diffDays(set.startDate, t) / totalSpan * 100)));
    var habits = S.activeHabits(), due = S.habitsDueOn(t);
    var done = due.filter(function (h) { return S.isHabitDone(h, t); }).length;
    var pct = due.length ? Math.round(done / due.length * 100) : 0;
    var review = st.reviews[t] || {};
    var todayEntries = S.entriesOn(t);
    var mins = todayEntries.reduce(function (a, e) { return a + (e.type === 'study' ? Number(e.minutes || 0) : 0); }, 0);
    var spend = todayEntries.reduce(function (a, e) { return a + (e.type === 'expense' ? Number(e.amount || 0) : 0); }, 0);
    var nodes = st.milestones.filter(function (m) { return !m.done && m.date >= t; }).slice(0, 2);
    var streak = S.streak();

    var h = '';
    h += '<div class="banner">' +
      '<div class="banner-label">' + E(set.examName) + '</div>' +
      '<div class="banner-num">' + (left > 0 ? left : 0) + '<small>天</small></div>' +
      '<div class="banner-sub">' + (left > 0 ? '还有 ' + left + ' 天，把今天该做的做完就好' : '考试日到了，稳住就是赢') + '</div>' +
      '<div class="banner-bar"><i style="width:' + passed + '%"></i></div>' +
      '<div class="banner-meta"><span>备考已走 ' + passed + '%</span><span>' + E(set.examDate) + '</span></div></div>';

    if (!done && streak === 0) {
      h += '<div class="note-box green">昨天没记也没关系。补一条今天的，就算重新开始，连续天数不会清零施压。</div>';
    } else if (done < due.length) {
      h += '<div class="note-box blue">今天完成 ' + done + '/' + due.length + ' 项，慢慢来，睡前还有一次机会。</div>';
    }

    h += '<div class="card"><div class="spread mb12"><div><div class="strong">今日打卡</div><div class="small muted">' +
      done + '/' + due.length + ' 项 · 连续 ' + streak + ' 天</div></div>' +
      '<span class="pill soft">' + pct + '%</span></div>' +
      '<div class="progress mb12"><i style="width:' + pct + '%"></i></div>';
    if (!habits.length) h += '<div class="empty">还没有习惯，去「设置 - 习惯管理」加一个</div>';
    habits.forEach(function (hb) {
      var cnt = S.habitCount(hb.id, t), d = S.isHabitDone(hb, t);
      h += '<div class="habit' + (d ? ' done' : '') + '">' +
        '<button class="habit-check" data-act="toggle-habit" data-id="' + hb.id + '">' + ic('check') + '</button>' +
        '<div class="grow" data-act="toggle-habit" data-id="' + hb.id + '"><div class="habit-name">' + E(hb.name) + '</div>' +
        '<div class="habit-meta">' + (hb.freq === 'weekly' ? '每周 ' + hb.target + ' 次 · 本周 ' + S.weeklyCount(hb.id, t) + '/' + hb.target : (hb.freq === 'weekend' ? '周末' : (hb.target > 1 ? '每天 ' + hb.target + ' 次 · 今日 ' + cnt : '每天'))) + '</div></div>' +
        (d ? '<span class="pill soft">已完成</span>' : (cnt ? '<span class="pill">' + cnt + '/' + hb.target + '</span>' : '')) + '</div>';
    });
    h += '</div>';

    h += '<div class="card"><div class="spread mb8"><div class="strong">每日三问复盘</div><span class="small muted">5 分钟就好</span></div>' +
      '<div class="field"><label>今天完成了什么（写具体内容）</label><textarea class="input" data-review="done" placeholder="例：专业课第二章框架整理，复述了一页纸">' + E(review.done || '') + '</textarea></div>' +
      '<div class="field"><label>哪里卡住了（只写卡点，不写情绪）</label><textarea class="input" data-review="stuck" placeholder="例：英语长难句卡在定语从句拆分">' + E(review.stuck || '') + '</textarea></div>' +
      '<div class="field"><label>明天先做哪一步</label><textarea class="input" data-review="next" placeholder="例：先回看错题再做两篇精读">' + E(review.next || '') + '</textarea></div>' +
      '<div class="small muted">边写边自动保存，不用点按钮</div></div>';

    h += '<div class="kpis mb12">' +
      '<div class="kpi"><div class="n">' + (mins / 60).toFixed(1) + '</div><div class="l">今日学习 h</div></div>' +
      '<div class="kpi"><div class="n">' + money(spend) + '</div><div class="l">今日支出</div></div>' +
      '<div class="kpi"><div class="n">' + todayEntries.length + '</div><div class="l">今日记录</div></div></div>';

    h += '<div class="section"><h2>今日时间轴</h2><button class="link" data-act="quick-add">记一笔' + ic('chevron') + '</button></div>';
    h += '<div class="card">' + timelineHTML(todayEntries, true) + '</div>';

    if (nodes.length) {
      h += '<div class="section"><h2>接下来的节点</h2><button class="link" data-act="go-study">全部' + ic('chevron') + '</button></div><div class="card">';
      nodes.forEach(function (m) {
        h += '<div class="list-row"><div class="ic-box" style="background:var(--accent-soft);color:var(--accent)">' + ic('flag') + '</div>' +
          '<div class="grow"><div class="t">' + E(m.title) + '</div><div class="d">' + dateCN(m.date) + '</div></div>' +
          '<span class="pill warn">' + S.diffDays(t, m.date) + ' 天</span></div>';
      });
      h += '</div>';
    }
    return h;
  }

  function timelineHTML(list, compact) {
    if (!list.length) return '<div class="empty">' + ic('list') + '<div>今天还没记录，点右下角加一笔</div></div>';
    return '<div class="timeline">' + list.map(function (e) {
      var m = TYPE[e.type] || TYPE.note;
      var foot = [];
      if (e.subject) foot.push('<span class="tag">' + E(e.subject) + '</span>');
      if (e.minutes) foot.push('<span class="tag">' + e.minutes + ' 分钟</span>');
      if (e.amount) foot.push('<span class="tag">' + money(e.amount) + (e.category ? ' · ' + E(e.category) : '') + '</span>');
      if (e.mood) foot.push('<span class="tag">心情 ' + e.mood + '/5</span>');
      if (e.place) foot.push('<span class="tag">' + E(e.place) + '</span>');
      (e.tags || []).forEach(function (t) { foot.push('<span class="tag">#' + E(t) + '</span>'); });
      return '<div class="tl-item' + (e.type === 'expense' || e.type === 'exercise' ? ' tone-accent' : (e.type === 'life' ? ' tone-blue' : (e.type === 'mood' || e.type === 'note' ? ' tone-purple' : ''))) + '">' +
        '<div class="tl-time">' + E(e.time || '') + '</div>' +
        '<div class="tl-body"><div class="spread"><div class="tl-title">' + E(e.title || m.name) + '</div>' +
        '<div class="row" style="gap:2px">' +
        '<button class="btn btn-icon btn-sm" data-act="entry-edit" data-id="' + e.id + '">' + ic('edit', 'ic-sm') + '</button>' +
        (compact ? '' : '<button class="btn btn-icon btn-sm" data-act="entry-del" data-id="' + e.id + '">' + ic('trash', 'ic-sm') + '</button>') +
        '</div></div>' +
        (e.content ? '<div class="tl-text">' + E(e.content) + '</div>' : '') +
        (e.photos && e.photos.length ? '<div class="photo-strip">' + e.photos.map(function (p) { return '<img class="photo-thumb" src="' + p + '" alt="附件">'; }).join('') + '</div>' : '') +
        (foot.length ? '<div class="tl-foot">' + foot.join('') + '</div>' : '') +
        '</div></div>';
    }).join('') + '</div>';
  }

  /* ---------- 记录 ---------- */
  function filteredEntries() {
    var q = V.query.trim().toLowerCase();
    var list = S.s().entries.slice().sort(function (a, b) {
      return (b.date + b.time).localeCompare(a.date + a.time);
    });
    if (V.filter !== 'all') list = list.filter(function (e) { return e.type === V.filter; });
    if (q) list = list.filter(function (e) {
      return [e.title, e.content, e.subject, e.category, e.place, (e.tags || []).join(' ')]
        .join(' ').toLowerCase().indexOf(q) >= 0;
    });
    return list;
  }

  function logListHTML() {
    var list = filteredEntries().slice(0, 160);
    if (!list.length) return '<div class="card"><div class="empty">' + ic('search') + '<div>没有匹配的记录</div></div></div>';
    var groups = {}, order = [];
    list.forEach(function (e) { if (!groups[e.date]) { groups[e.date] = []; order.push(e.date); } groups[e.date].push(e); });
    return order.map(function (d) {
      return '<div class="day-group"><div class="day-head"><span>' + relDate(d) + '</span><span class="muted tiny">' + groups[d].length + ' 条</span></div>' +
        '<div class="card tight">' + timelineHTML(groups[d], false) + '</div></div>';
    }).join('');
  }

  function renderLog() {
    var st = S.s(), t = S.today(), month = S.monthKey(t);
    var lastYear = S.addDays(t, -365);
    var old = st.entries.filter(function (e) { return e.date === lastYear; });
    var h = '';
    h += '<div class="card tight"><div class="row" style="gap:8px">' + ic('search', 'ic-sm') +
      '<input class="input" style="border:0;padding:4px 0;background:transparent" data-act="search" placeholder="搜标题、内容、标签、科目" value="' + E(V.query) + '"></div></div>';
    h += '<div class="chips mb12">' +
      ['all', 'study', 'exercise', 'life', 'note', 'expense', 'mood'].map(function (k) {
        var n = k === 'all' ? '全部' : TYPE[k].name;
        return '<button class="chip' + (V.filter === k ? ' on' : '') + '" data-act="filter" data-v="' + k + '">' + n + '</button>';
      }).join('') + '</div>';

    var spent = S.monthExpense(month), budget = Number(st.settings.monthlyBudget) || 0;
    h += '<div class="card tight"><div class="spread"><div><div class="small muted">本月支出</div><div class="strong" style="font-size:19px">' + money(spent) + '</div></div>' +
      '<button class="btn btn-sm btn-soft" data-act="quick-type" data-type="expense">记一笔</button></div>' +
      (budget ? '<div class="progress mt8' + (spent > budget ? ' bad' : (spent > budget * 0.8 ? ' warn' : '')) + '"><i style="width:' + Math.min(100, Math.round(spent / budget * 100)) + '%"></i></div>' +
        '<div class="small muted mt8">月预算 ' + money(budget) + ' · 已用 ' + Math.round(spent / budget * 100) + '%' + (spent > budget ? ' · 已超支' : '') + '</div>' : '') + '</div>';

    var days = {};
    st.entries.forEach(function (e) { if (S.monthKey(e.date) === month) days[S.parse(e.date).getDate()] = 1; });
    var first = S.parse(month + '-01'), lead = (first.getDay() + 6) % 7, dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    var cells = '';
    for (var i = 0; i < lead; i++) cells += '<div style="background:transparent"></div>';
    for (var d = 1; d <= dim; d++) {
      cells += '<div class="' + (days[d] ? 'has ' : '') + (d === S.parse(t).getDate() ? 'today' : '') + '" style="cursor:pointer" data-act="day-add" data-date="' + month + '-' + pad(d) + '">' + d + '</div>';
    }
    var catSpent = S.expenseByCategory(month), budgets = st.settings.categoryBudgets || {};
    var overCats = Object.keys(budgets).filter(function (c) {
      var lim = Number(budgets[c] || 0);
      return lim > 0 && (catSpent[c] || 0) > lim;
    });
    if (overCats.length) {
      h += '<div class="note-box red">本月 ' + overCats.map(function (c) { return E(c) + ' ' + money(catSpent[c]) + ' / ' + money(budgets[c]); }).join('、') + ' 超出分类上限，回头看看是哪几笔。</div>';
    }
    h += '<div class="card tight"><div class="spread mb8"><div class="strong">' + (first.getMonth() + 1) + ' 月记录日历</div><span class="small muted">有记录的日子会点亮</span></div>' +
      '<div class="mini-cal">' + ['一', '二', '三', '四', '五', '六', '日'].map(function (x) { return '<div style="background:transparent;font-size:9px">' + x + '</div>'; }).join('') + cells + '</div></div>';

    if (old.length) {
      h += '<div class="note-box blue"><div class="strong mb8">去年的今天</div>' +
        old.slice(0, 3).map(function (e) { return '<div>· ' + E(e.title || TYPE[e.type].name) + ' ' + E(e.content || '') + '</div>'; }).join('') + '</div>';
    }

    h += '<div class="section"><h2>全部记录</h2><span class="hint">共 ' + filteredEntries().length + ' 条</span></div>';
    h += '<div id="logList">' + logListHTML() + '</div>';
    return h;
  }

  /* ---------- 备考 ---------- */
  function renderStudy() {
    var st = S.s(), t = S.today();
    var h = '<div class="seg mb12">' +
      [['nodes', '节点'], ['chapters', '章节'], ['wrongs', '错题'], ['mocks', '模考']].map(function (x) {
        return '<button class="' + (V.studyTab === x[0] ? 'on' : '') + '" data-act="study-tab" data-v="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div>';

    var todayMins = S.entriesOn(t).filter(function (e) { return e.type === 'study'; })
      .reduce(function (a, e) { return a + Number(e.minutes || 0); }, 0);
    h += '<div class="card tight"><div class="spread mb8"><div class="strong">今日分科时长 <span class="small muted">' + (todayMins / 60).toFixed(1) + ' h</span></div>' +
      '<span class="small muted">点一下直接记</span></div><div class="chips">' +
      st.settings.subjects.map(function (s) {
        return '<button class="chip" data-act="quick-study" data-subject="' + E(s) + '" data-min="25">+ ' + E(s) + ' 25min</button>';
      }).join('') + '</div></div>';

    if (V.studyTab === 'nodes') {
      h += '<div class="section"><h2>关键节点</h2><button class="link" data-act="node-add">添加' + ic('plus') + '</button></div><div class="card">';
      var nodes = st.milestones.slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
      if (!nodes.length) h += '<div class="empty">还没有节点</div>';
      nodes.forEach(function (m) {
        var dd = S.diffDays(t, m.date);
        h += '<div class="list-row"><button class="habit-check' + (m.done ? ' done' : '') + '" style="' + (m.done ? 'background:var(--primary);border-color:var(--primary);color:#fff' : '') + '" data-act="node-toggle" data-id="' + m.id + '">' + ic('check') + '</button>' +
          '<div class="grow"><div class="t"' + (m.done ? ' style="color:var(--ink-3);text-decoration:line-through"' : '') + '>' + E(m.title) + '</div><div class="d">' + dateCN(m.date) + '</div></div>' +
          '<span class="pill ' + (m.done ? '' : (dd <= 3 ? 'bad' : (dd <= 10 ? 'warn' : 'soft'))) + '">' + (m.done ? '已完成' : (dd >= 0 ? dd + ' 天' : '已过 ' + (-dd) + ' 天')) + '</span>' +
          '<button class="btn btn-icon btn-sm" data-act="node-edit" data-id="' + m.id + '">' + ic('edit', 'ic-sm') + '</button>' +
          '<button class="btn btn-icon btn-sm" data-act="node-del" data-id="' + m.id + '">' + ic('trash', 'ic-sm') + '</button></div>';
      });
      h += '</div><div class="note-box mt12">节点日期按官方公告为准，尤其报名、网上确认、准考证打印，漏一个都很麻烦。</div>';
    }

    if (V.studyTab === 'chapters') {
      h += '<div class="section"><h2>章节与背诵轮次</h2><button class="link" data-act="chapter-add">添加' + ic('plus') + '</button></div>';
      var byS = {};
      st.chapters.forEach(function (c) { (byS[c.subject] = byS[c.subject] || []).push(c); });
      var total = st.chapters.length;
      var finished = st.chapters.filter(function (c) { return c.status === 'done'; }).length;
      if (total) h += '<div class="card tight"><div class="spread mb8"><span class="small">总进度 ' + finished + '/' + total + '</span><span class="small muted">按章节勾选</span></div>' +
        '<div class="progress"><i style="width:' + Math.round(finished / total * 100) + '%"></i></div></div>';
      var subs = Object.keys(byS);
      if (!subs.length) h += '<div class="card"><div class="empty">' + ic('book') + '<div>把参考书按章节拆成清单，进度才看得见</div></div></div>';
      subs.forEach(function (sub) {
        h += '<div class="section"><h2>' + E(sub) + '</h2></div><div class="card">';
        byS[sub].forEach(function (c) {
          var due = S.reviewDue(c);
          var reviewTip = c.status === 'done' ? '' : (due ? (due <= t ? '<span class="pill bad">该复习了</span>' : '<span class="pill">下次 ' + due.slice(5) + '</span>') : '');
          h += '<div class="list-row"><div class="ic-box" style="background:' + (c.status === 'done' ? 'var(--primary-soft)' : 'var(--surface-2)') + ';color:' + (c.status === 'done' ? 'var(--primary)' : 'var(--ink-3)') + '">' + ic(c.status === 'done' ? 'check' : 'book') + '</div>' +
            '<div class="grow"><div class="t">' + E(c.name) + '</div><div class="d">' + (c.status === 'done' ? '已完成' : (c.status === 'doing' ? '进行中' : '未开始')) + ' · 第 ' + ((c.rounds || []).length + 1) + ' 轮' + (c.firstDate ? ' · 首背 ' + c.firstDate.slice(5) : '') + '</div></div>' +
            reviewTip + '<button class="btn btn-sm btn-soft" data-act="chapter-round" data-id="' + c.id + '">+1 轮</button>' +
            '<button class="btn btn-icon btn-sm" data-act="chapter-edit" data-id="' + c.id + '">' + ic('edit', 'ic-sm') + '</button>' +
            '<button class="btn btn-icon btn-sm" data-act="chapter-del" data-id="' + c.id + '">' + ic('trash', 'ic-sm') + '</button></div>';
        });
        h += '</div>';
      });
      h += '<div class="note-box mt12">复习节点按 1 / 2 / 4 / 7 / 15 天自动排。每点一次「+1 轮」，下次复习日就往后挪一档。</div>';
    }

    if (V.studyTab === 'wrongs') {
      var reasonCounts = {};
      st.wrongs.forEach(function (w) { reasonCounts[w.reason] = (reasonCounts[w.reason] || 0) + 1; });
      h += '<div class="section"><h2>错题 / 卡点本</h2><button class="link" data-act="wrong-add">添加' + ic('plus') + '</button></div>';
      if (st.wrongs.length) {
        h += '<div class="card tight"><div class="small muted mb8">错因归类（每周看一次，把最多的那类排进下周必做）</div><div class="chips">' +
          S.REASONS.map(function (r) { return '<span class="pill ' + (reasonCounts[r] >= 3 ? 'bad' : '') + '">' + r + ' ' + (reasonCounts[r] || 0) + '</span>'; }).join('') + '</div></div>';
      }
      h += '<div class="card">';
      if (!st.wrongs.length) h += '<div class="empty">' + ic('alert') + '<div>错题只记三栏：来源 / 错因 / 下次判断线索</div></div>';
      st.wrongs.slice().reverse().forEach(function (w) {
        h += '<div class="list-row"><div class="ic-box" style="background:' + (w.mastered ? 'var(--primary-soft)' : 'var(--danger-soft)') + ';color:' + (w.mastered ? 'var(--primary)' : 'var(--danger)') + '">' + ic(w.mastered ? 'check' : 'alert') + '</div>' +
          '<div class="grow"><div class="t">' + E(w.source) + ' <span class="pill ' + (w.mastered ? 'soft' : '') + '">' + E(w.reason) + '</span></div>' +
          '<div class="d">' + E(w.clue) + '</div><div class="d">' + E(w.date) + ' · ' + E(w.subject || '') + '</div></div>' +
          '<button class="btn btn-icon btn-sm" data-act="wrong-master" data-id="' + w.id + '" title="标记掌握">' + ic('check', 'ic-sm') + '</button>' +
          '<button class="btn btn-icon btn-sm" data-act="wrong-edit" data-id="' + w.id + '">' + ic('edit', 'ic-sm') + '</button>' +
          '<button class="btn btn-icon btn-sm" data-act="wrong-del" data-id="' + w.id + '">' + ic('trash', 'ic-sm') + '</button></div>';
      });
      h += '</div>';
    }

    if (V.studyTab === 'mocks') {
      h += '<div class="section"><h2>模考成绩</h2><button class="link" data-act="mock-add">录入' + ic('plus') + '</button></div>';
      var ms = st.mocks.slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
      if (ms.length > 1) {
        h += '<div class="card"><div class="small muted mb8">得分率趋势（%）</div><div class="chart-wrap">' +
          C.line(ms.map(function (m) { return { label: m.date.slice(5), value: Math.round(m.score / (m.full || 100) * 100) }; }), { min: 0, max: 100, color: '#5C96D1' }) + '</div></div>';
      }
      h += '<div class="card">';
      if (!ms.length) h += '<div class="empty">' + ic('target') + '<div>按真实考试时段做整卷，当天批改当天记</div></div>';
      ms.slice().reverse().forEach(function (m) {
        var rate = Math.round(m.score / (m.full || 100) * 100);
        h += '<div class="list-row"><div class="ic-box" style="background:var(--blue-soft);color:var(--blue)">' + ic('target') + '</div>' +
          '<div class="grow"><div class="t">' + E(m.subject) + ' ' + m.score + ' / ' + m.full + '</div><div class="d">' + E(m.date) + (m.note ? ' · ' + E(m.note) : '') + '</div></div>' +
          '<span class="pill ' + (rate >= 70 ? 'soft' : (rate >= 50 ? 'warn' : 'bad')) + '">' + rate + '%</span>' +
          '<button class="btn btn-icon btn-sm" data-act="mock-edit" data-id="' + m.id + '">' + ic('edit', 'ic-sm') + '</button>' +
          '<button class="btn btn-icon btn-sm" data-act="mock-del" data-id="' + m.id + '">' + ic('trash', 'ic-sm') + '</button></div>';
      });
      h += '</div>';
    }
    return h;
  }

  /* ---------- 数据 ---------- */
  function renderStats() {
    var st = S.s(), t = S.today(), week = S.weekStart(t);
    var sum = S.summary(7), monthSum = S.summary(30);
    var h = '';
    h += '<div class="kpis mb12">' +
      '<div class="kpi"><div class="n">' + S.streak() + '</div><div class="l">当前连续</div></div>' +
      '<div class="kpi"><div class="n">' + S.longestStreak() + '</div><div class="l">最长连续</div></div>' +
      '<div class="kpi"><div class="n">' + Math.round(monthSum.checkDays / 30 * 100) + '%</div><div class="l">30 天记录率</div></div></div>';

    var cells = [];
    for (var w = 15; w >= 0; w--) {
      var ws = S.addDays(week, -7 * w);
      for (var i = 0; i < 7; i++) {
        var d = S.addDays(ws, i), cls = 'heat-cell';
        if (d > t) cls += ' blank';
        else { var lv = S.heatLevel(d); if (lv) cls += ' l' + lv; }
        if (d === t) cls += ' today';
        cells.push('<div class="' + cls + '" title="' + d + '"></div>');
      }
    }
    h += '<div class="card"><div class="spread mb8"><div class="strong">打卡热力图</div><span class="small muted">最近 16 周</span></div>' +
      '<div class="heat" style="grid-auto-flow:column;grid-template-columns:repeat(16,1fr);grid-template-rows:repeat(7,1fr);gap:3px">' + cells.join('') + '</div>' +
      '<div class="legend">少 <i style="background:var(--surface-2)"></i><i style="background:#D5E8DE"></i><i style="background:#A9D2BE"></i><i style="background:#6FB195"></i><i style="background:var(--primary)"></i> 多</div></div>';

    h += '<div class="card"><div class="spread mb8"><div class="strong">本周分科时长</div><span class="small muted">' + sum.hours + ' h</span></div>' +
      '<div class="chart-wrap">' + C.donut(sum.subjects, { suffix: 'min', centerLabel: sum.hours + 'h', centerSub: '本周学习' }) + '</div></div>';

    var days = S.dailyMinutes(S.addDays(t, -6), t);
    h += '<div class="card"><div class="strong mb8">近 7 天学习分钟</div><div class="chart-wrap">' +
      C.bars(days.map(function (x) { return { label: x.date.slice(5).replace('-', '/'), value: x.minutes }; })) + '</div></div>';

    var moodEntries = S.s().entries.filter(function (e) { return e.type === 'mood' && e.mood; }).slice(-12);
    if (moodEntries.length > 1) {
      h += '<div class="card"><div class="strong mb8">心情曲线</div><div class="chart-wrap">' +
        C.line(moodEntries.map(function (e) { return { label: e.date.slice(5), value: e.mood }; }), { min: 1, max: 5, color: '#A58BCB' }) + '</div></div>';
    }

    var cat = S.expenseByCategory(S.monthKey(t));
    h += '<div class="card"><div class="spread mb8"><div class="strong">本月支出构成</div><span class="small muted">' + money(S.monthExpense(S.monthKey(t))) + '</span></div>' +
      '<div class="chart-wrap">' + C.donut(cat, { unit: 'money', centerLabel: money(S.monthExpense(S.monthKey(t))), centerSub: '本月合计' }) + '</div></div>';

    h += '<div class="section"><h2>复盘报告</h2><span class="hint">' + (AI.isOn() ? 'AI 已配置' : '本地生成 · 不联网') + '</span></div>';
    h += '<div class="card"><div class="row mb12" style="gap:8px">' +
      '<button class="btn btn-soft grow" data-act="report" data-kind="week">' + ic('sparkle', 'ic-sm') + '生成周报</button>' +
      '<button class="btn btn-soft grow" data-act="report" data-kind="month">生成月报</button></div>' +
      (V.reportText ? '<div class="report" id="reportBox">' + E(V.reportText) + '</div>' +
        '<div class="row mt12" style="gap:8px"><button class="btn btn-outline grow" data-act="report-copy">' + ic('copy', 'ic-sm') + '复制</button>' +
        '<button class="btn btn-outline grow" data-act="report-share">生成分享卡</button></div>' :
        '<div class="small muted">按你真实记录汇总，不编造数据；配置模型 Key 后可切换到 AI 洞察。</div>') + '</div>';

    var allEntries = st.entries.length;
    var totalMin = st.entries.reduce(function (a, e) { return a + (e.type === 'study' ? Number(e.minutes || 0) : 0); }, 0);
    var badges = [
      { n: '第一笔记录', got: allEntries >= 1, icon: 'note' },
      { n: '连续 3 天', got: S.longestStreak() >= 3, icon: 'flag' },
      { n: '连续 7 天', got: S.longestStreak() >= 7, icon: 'target' },
      { n: '连续 21 天', got: S.longestStreak() >= 21, icon: 'sparkle' },
      { n: '学习 10 小时', got: totalMin >= 600, icon: 'clock' },
      { n: '学习 100 小时', got: totalMin >= 6000, icon: 'book' },
      { n: '记满 50 条', got: allEntries >= 50, icon: 'list' },
      { n: '首次模考', got: st.mocks.length >= 1, icon: 'chart' }
    ];
    h += '<div class="section"><h2>成就</h2></div><div class="card"><div class="badge-grid">' +
      badges.map(function (b) { return '<div class="badge' + (b.got ? ' got' : '') + '">' + ic(b.icon) + '<div class="n">' + b.n + '</div></div>'; }).join('') + '</div></div>';
    return h;
  }

  /* ---------- 设置 ---------- */
  function renderSettings() {
    var st = S.s(), set = st.settings;
    var h = '';
    h += '<div class="card"><div class="spread mb12"><div><div class="strong">考试信息</div><div class="small muted">' + E(set.examName) + ' · ' + E(set.examDate) + '</div></div>' +
      '<button class="btn btn-sm btn-soft" data-act="exam-edit">修改</button></div>' +
      '<div class="stat-line"><span>目标院校 / 专业</span><b>' + E(set.school || '未填写') + ' ' + E(set.major || '') + '</b></div>' +
      '<div class="stat-line"><span>科目</span><b>' + E(set.subjects.join(' / ')) + '</b></div>' +
      '<div class="stat-line"><span>连续宽限日</span><b>' + set.graceDays + ' 天</b></div></div>';

    h += '<div class="section"><h2>外观</h2></div><div class="card"><div class="seg">' +
      [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(function (x) {
        return '<button class="' + (set.theme === x[0] ? 'on' : '') + '" data-act="theme-set" data-v="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div><div class="input-hint" style="margin-top:8px">深色模式适合夜间学习后睡前记录</div></div>';

    h += '<div class="section"><h2>日常配置</h2></div><div class="card">';
    [['subjects-edit', 'book', '科目管理', set.subjects.length + ' 个科目'],
     ['habits-manage', 'check', '习惯管理', S.activeHabits().length + ' 个进行中'],
     ['budget-edit', 'wallet', '预算设置', '月预算 ' + money(set.monthlyBudget)],
     ['ai-config', 'sparkle', 'AI 辅助', AI.isOn() ? '已配置模型' : '未配置（本地报告可用）'],
     ['notify-config', 'clock', '晚间打卡提醒', set.notify ? '每天 ' + set.notifyTime + ' 提醒' : '未开启'],
     ['pin-config', 'lock', '应用锁', set.pin ? '已开启' : '未开启']].forEach(function (x) {
      h += '<button class="list-row" style="width:100%;text-align:left" data-act="' + x[0] + '">' +
        '<div class="ic-box" style="background:var(--surface-2);color:var(--primary)">' + ic(x[1]) + '</div>' +
        '<div class="grow"><div class="t">' + x[2] + '</div><div class="d">' + E(x[3]) + '</div></div>' + ic('chevron', 'ic-sm') + '</button>';
    });
    h += '</div>';

    h += '<div class="section"><h2>我的数据</h2></div><div class="card">' +
      '<div class="small muted mb12">所有数据只存在这台设备的浏览器里，不上传任何服务器。换手机或清缓存前，请先导出备份。</div>' +
      '<div class="row wrap mb8" style="gap:8px">' +
      '<button class="btn btn-outline grow" data-act="export-json">' + ic('download', 'ic-sm') + '备份 JSON</button>' +
      '<button class="btn btn-outline grow" data-act="export-csv">' + ic('download', 'ic-sm') + '导出 CSV</button></div>' +
      '<div class="row wrap" style="gap:8px">' +
      '<button class="btn btn-outline grow" data-act="import-json">' + ic('upload', 'ic-sm') + '导入备份</button>' +
      '<button class="btn btn-danger grow" data-act="reset-all">清空全部</button></div>' +
      '<input type="file" id="importFile" accept=".json,application/json" hidden>' +
      '<div class="stat-line mt12"><span>累计记录</span><b>' + st.entries.length + ' 条</b></div>' +
      '<div class="stat-line"><span>累计条目</span><b>' + st.chapters.length + ' 章节 / ' + st.wrongs.length + ' 错题 / ' + st.mocks.length + ' 模考</b></div></div>';

    h += '<div class="card"><button class="list-row" style="width:100%;text-align:left" data-act="about">' +
      '<div class="ic-box" style="background:var(--primary-soft);color:var(--primary)">' + ic('alert') + '</div>' +
      '<div class="grow"><div class="t">关于打卡 / 怎么装到手机</div><div class="d">PWA 安装、离线使用、APK 封装说明</div></div>' + ic('chevron', 'ic-sm') + '</button></div>';
    return h;
  }

  /* ---------- 快速记录表单 ---------- */
  function openQuick(presetDate) {
    var d = typeof presetDate === 'string' ? presetDate : '';
    sheetOpen('<h3>记一笔</h3><div class="sheet-sub">' + (d ? '补记 ' + E(d) + ' 的记录' : '选一个类型，10 秒记完') + '</div>' +
      '<div class="type-grid">' + ['study', 'exercise', 'life', 'note', 'expense', 'mood'].map(function (k, i) {
        return '<button class="type-btn' + (['exercise', 'expense'].indexOf(k) >= 0 ? ' tone-accent' : (k === 'life' ? ' tone-blue' : (k === 'mood' || k === 'note' ? ' tone-purple' : ''))) +
          '" data-act="quick-type" data-type="' + k + '" data-date="' + E(d) + '">' + ic(TYPE[k].icon) + '<span>' + TYPE[k].name + '</span></button>';
      }).join('') + '</div>' +
      '<div class="note-box mt16">忘了打卡？点「记录」页找到那天补记就行，补卡不收费，也不会清零连续天数。</div>');
  }

  function openEntryForm(type, editId, presetDate) {
    var st = S.s(), t = S.today();
    var defDate = presetDate || t;
    var e = editId ? st.entries.find(function (x) { return x.id === editId; }) : null;
    if (e) type = e.type;
    var parentPhotos = (V.draftPhotos || []).slice();
    V.draftPhotos = e && e.photos ? e.photos.slice() : [];
    var m = TYPE[type];
    var fields = [
      { key: 'date', label: '日期', type: 'date', value: e ? e.date : defDate },
      { key: 'time', label: '时间', type: 'time', value: e ? e.time : S.nowTime() },
      { key: 'title', label: '一句话标题', type: 'text', value: e ? e.title : '', placeholder: type === 'expense' ? '例：午饭' : '例：刷了 2 篇英语阅读' }
    ];
    if (type === 'study') {
      fields.push({ key: 'subject', label: '科目', type: 'chips', options: st.settings.subjects, value: e ? e.subject : st.settings.subjects[0] });
      fields.push({ key: 'minutes', label: '时长（分钟）', type: 'number', value: e ? e.minutes : 25, placeholder: '25' });
    }
    if (type === 'expense') {
      fields.push({ key: 'amount', label: '金额', type: 'number', value: e ? e.amount : '', placeholder: '0.00' });
      fields.push({ key: 'category', label: '分类', type: 'chips', options: S.EXPENSE_CATS, value: e ? e.category : '餐饮' });
    }
    if (type === 'exercise') fields.push({ key: 'minutes', label: '时长（分钟）', type: 'number', value: e ? e.minutes : 30 });
    if (type === 'mood') fields.push({ key: 'mood', label: '今天状态', type: 'mood', value: e ? e.mood : 3 });
    if (type === 'life' || type === 'mood') fields.push({ key: 'place', label: '地点 / 场景（纯文字，不定位）', type: 'text', value: e ? e.place : '', placeholder: '例：图书馆 / 操场' });
    if (type === 'life' || type === 'note') fields.push({ key: 'weather', label: '天气', type: 'chips', options: ['晴', '多云', '阴', '雨', '雪', '风'], value: e ? e.weather : '晴' });
    fields.push({ key: 'content', label: '详细内容', type: 'dictate', value: e ? e.content : '', placeholder: '想多写点就写这里，也可以点下面语音说一句' });
    fields.push({ key: 'tags', label: '标签（用空格隔开）', type: 'text', value: e && e.tags ? e.tags.join(' ') : '', placeholder: '例：真题 复盘' });
    fields.push({ key: 'photos', label: '照片（最多 3 张，自动压缩存本机）', type: 'photos', value: '' });

    openForm((e ? '编辑' : '记一笔') + ' · ' + m.name, e ? '改完点保存' : '数据只存在这台设备', fields, function (v) {
      if (!v.title && !v.content && !v.amount && !v.minutes && !v.mood) { toast('随便写点什么再保存'); return; }
      var payload = {
        date: v.date || defDate, time: v.time || S.nowTime(), type: type,
        title: String(v.title || '').trim(), content: String(v.content || '').trim(),
        tags: String(v.tags || '').trim() ? String(v.tags).trim().split(/\s+/) : [],
        subject: v.subject || '', minutes: Number(v.minutes || 0),
        amount: Number(v.amount || 0), category: v.category || '',
        mood: Number(v.mood || 0), weather: v.weather || '', place: String(v.place || '').trim(),
        photos: v.photos || []
      };
      if (e) S.updateEntry(e.id, payload);
      else S.addEntry(payload);
      if (!S.save()) { toast('存储空间不足，删几张照片或导出备份'); }
      sheetClose(); render(); toast(e ? '已更新' : '记好了');
    });
    // 压栈时 draftPhotos 已是本表单的值，修正回父层快照，避免逐层返回时状态串台
    if (V.sheetStack.length) V.sheetStack[V.sheetStack.length - 1].draftPhotos = parentPhotos;
  }

  /* ---------- 各类表单 ---------- */
  function openHabitForm(id) {
    var st = S.s(), hb = id ? st.habits.find(function (x) { return x.id === id; }) : null;
    openForm(hb ? '编辑习惯' : '新增习惯', '少而精，建议不超过 5 个', [
      { key: 'name', label: '名称', type: 'text', value: hb ? hb.name : '', placeholder: '例：早起 / 背单词' },
      { key: 'freq', label: '频率', type: 'chips', options: [{ v: 'daily', n: '每天' }, { v: 'weekly', n: '每周 N 次' }, { v: 'weekend', n: '仅周末' }], value: hb ? hb.freq : 'daily' },
      { key: 'target', label: '每周几次 / 每天几次', type: 'number', value: hb ? hb.target : 1 }
    ], function (v) {
      if (!v.name.trim()) { toast('给习惯起个名字'); return; }
      if (hb) { hb.name = v.name.trim(); hb.freq = v.freq; hb.target = Math.max(1, Number(v.target) || 1); }
      else st.habits.push({ id: S.uid(), name: v.name.trim(), icon: 'check', freq: v.freq, target: Math.max(1, Number(v.target) || 1), archived: false });
      S.save(); sheetClose(); render(); toast('已保存');
    });
  }

  function openHabitsManage() {
    var st = S.s();
    var h = '<h3>习惯管理</h3><div class="sheet-sub">点名称编辑，长按式操作在下面</div>';
    st.habits.forEach(function (hb) {
      h += '<div class="list-row"><div class="ic-box" style="background:var(--primary-soft);color:var(--primary)">' + ic('check') + '</div>' +
        '<div class="grow"><div class="t">' + E(hb.name) + (hb.archived ? ' <span class="pill">已归档</span>' : '') + '</div>' +
        '<div class="d">' + (hb.freq === 'weekly' ? '每周 ' + hb.target + ' 次' : (hb.freq === 'weekend' ? '仅周末' : '每天')) + '</div></div>' +
        '<button class="btn btn-icon btn-sm" data-act="habit-edit" data-id="' + hb.id + '">' + ic('edit', 'ic-sm') + '</button>' +
        '<button class="btn btn-icon btn-sm" data-act="habit-archive" data-id="' + hb.id + '">' + ic('download', 'ic-sm') + '</button>' +
        '<button class="btn btn-icon btn-sm" data-act="habit-del" data-id="' + hb.id + '">' + ic('trash', 'ic-sm') + '</button></div>';
    });
    h += '<button class="btn btn-primary btn-block mt12" data-act="habit-add">+ 新增习惯</button>';
    sheetOpen(h);
  }

  function openNodeForm(id) {
    var st = S.s(), m = id ? st.milestones.find(function (x) { return x.id === id; }) : null;
    openForm(m ? '编辑节点' : '添加关键节点', '报名 / 确认 / 准考证 / 初试 / 查分', [
      { key: 'title', label: '事项', type: 'text', value: m ? m.title : '', placeholder: '例：网上确认' },
      { key: 'date', label: '日期', type: 'date', value: m ? m.date : S.today() }
    ], function (v) {
      if (!v.title.trim()) { toast('写一下事项'); return; }
      if (m) { m.title = v.title.trim(); m.date = v.date; }
      else st.milestones.push({ id: S.uid(), title: v.title.trim(), date: v.date, done: false });
      S.save(); sheetClose(); render(); toast('已保存');
    });
  }

  function openChapterForm(id) {
    var st = S.s(), c = id ? st.chapters.find(function (x) { return x.id === id; }) : null;
    openForm(c ? '编辑章节' : '添加章节', '按参考书拆到章 / 节', [
      { key: 'subject', label: '科目', type: 'chips', options: st.settings.subjects, value: c ? c.subject : st.settings.subjects[0] },
      { key: 'name', label: '章节名称', type: 'text', value: c ? c.name : '', placeholder: '例：马原 第 2 章' },
      { key: 'status', label: '状态', type: 'chips', options: [{ v: 'todo', n: '未开始' }, { v: 'doing', n: '进行中' }, { v: 'done', n: '已完成' }], value: c ? c.status : 'todo' },
      { key: 'firstDate', label: '首次背诵日期', type: 'date', value: c ? c.firstDate : S.today() }
    ], function (v) {
      if (!v.name.trim()) { toast('写一下章节名'); return; }
      if (c) { c.subject = v.subject; c.name = v.name.trim(); c.status = v.status; c.firstDate = v.firstDate; }
      else st.chapters.push({ id: S.uid(), subject: v.subject, name: v.name.trim(), status: v.status, firstDate: v.firstDate, rounds: [] });
      S.save(); sheetClose(); render(); toast('已保存');
    });
  }

  function openWrongForm(id) {
    var st = S.s(), w = id ? st.wrongs.find(function (x) { return x.id === id; }) : null;
    openForm(w ? '编辑错题' : '记一条错题 / 卡点', '只写三栏，不抄题', [
      { key: 'subject', label: '科目', type: 'chips', options: st.settings.subjects, value: w ? w.subject : st.settings.subjects[0] },
      { key: 'source', label: '题目来源', type: 'text', value: w ? w.source : '', placeholder: '例：2018 真题 阅读 Text 2' },
      { key: 'reason', label: '错因（四类）', type: 'chips', options: S.REASONS, value: w ? w.reason : S.REASONS[0] },
      { key: 'clue', label: '下次的判断线索', type: 'text', value: w ? w.clue : '', placeholder: '例：看到「前提/结论」先圈出来' }
    ], function (v) {
      if (!v.source.trim() && !v.clue.trim()) { toast('至少写来源或线索'); return; }
      if (w) { Object.assign(w, { subject: v.subject, source: v.source.trim(), reason: v.reason, clue: v.clue.trim() }); }
      else st.wrongs.push({ id: S.uid(), date: S.today(), subject: v.subject, source: v.source.trim(), reason: v.reason, clue: v.clue.trim(), mastered: false });
      S.save(); sheetClose(); render(); toast('已保存');
    });
  }

  function openMockForm(id) {
    var st = S.s(), m = id ? st.mocks.find(function (x) { return x.id === id; }) : null;
    openForm(m ? '编辑模考' : '录入模考成绩', '按真实考试时段做完整卷', [
      { key: 'date', label: '日期', type: 'date', value: m ? m.date : S.today() },
      { key: 'subject', label: '科目 / 卷子', type: 'chips', options: st.settings.subjects, value: m ? m.subject : st.settings.subjects[0] },
      { key: 'score', label: '得分', type: 'number', value: m ? m.score : '' },
      { key: 'full', label: '满分', type: 'number', value: m ? m.full : 100 },
      { key: 'note', label: '备注', type: 'text', value: m ? m.note : '', placeholder: '例：涂卡慢了 10 分钟' }
    ], function (v) {
      if (v.score === '' || !v.full) { toast('填一下得分和满分'); return; }
      if (m) Object.assign(m, { date: v.date, subject: v.subject, score: Number(v.score), full: Number(v.full), note: v.note.trim() });
      else st.mocks.push({ id: S.uid(), date: v.date, subject: v.subject, score: Number(v.score), full: Number(v.full), note: v.note.trim() });
      S.save(); sheetClose(); render(); toast('已保存');
    });
  }

  function openExamForm() {
    var set = S.s().settings;
    openForm('考试信息', '倒计时和进度条都按这里算', [
      { key: 'examName', label: '考试名称', type: 'text', value: set.examName },
      { key: 'examDate', label: '初试日期', type: 'date', value: set.examDate, hint: '28 考研预计 2027-12-18 开考，以研招网官方公告为准' },
      { key: 'startDate', label: '备考起始日', type: 'date', value: set.startDate },
      { key: 'school', label: '目标院校', type: 'text', value: set.school, placeholder: '选填' },
      { key: 'major', label: '目标专业', type: 'text', value: set.major, placeholder: '选填' },
      { key: 'targetScore', label: '目标总分', type: 'number', value: set.targetScore || '', placeholder: '选填' },
      { key: 'graceDays', label: '连续宽限日（漏记几天不清零）', type: 'number', value: set.graceDays, hint: '建议 2 天，别让打卡变成压力' }
    ], function (v) {
      set.examName = v.examName.trim() || '考研初试';
      set.examDate = v.examDate;
      set.startDate = v.startDate;
      set.school = v.school.trim(); set.major = v.major.trim();
      set.targetScore = Number(v.targetScore || 0);
      set.graceDays = Math.max(0, Number(v.graceDays) || 0);
      S.save(); sheetClose(); render(); toast('已更新');
    });
  }

  function openSubjectsForm() {
    var set = S.s().settings;
    openForm('科目管理', '用空格隔开，顺序就是显示顺序', [
      { key: 'subjects', label: '科目列表', type: 'text', value: set.subjects.join(' '), placeholder: '政治 英语 数学 专业课' }
    ], function (v) {
      var arr = String(v.subjects).trim().split(/\s+/).filter(Boolean);
      if (!arr.length) { toast('至少留一个科目'); return; }
      set.subjects = arr;
      S.save(); sheetClose(); render(); toast('已更新');
    });
  }

  function openBudgetForm() {
    var set = S.s().settings;
    var fields = [{ key: 'monthlyBudget', label: '每月总预算', type: 'number', value: set.monthlyBudget }];
    S.EXPENSE_CATS.forEach(function (c) {
      fields.push({ key: 'cat_' + c, label: c + ' 分类上限（0 为不限）', type: 'number', value: (set.categoryBudgets[c] || 0) });
    });
    openForm('预算设置', '快超的时候提醒一下，不烦人', fields, function (v) {
      set.monthlyBudget = Number(v.monthlyBudget || 0);
      S.EXPENSE_CATS.forEach(function (c) { set.categoryBudgets[c] = Number(v['cat_' + c] || 0); });
      S.save(); sheetClose(); render(); toast('已更新');
    });
  }

  function openAIForm() {
    var a = S.s().settings.ai;
    openForm('AI 辅助（可插拔）', '不填也能用：周报月报由本地规则生成', [
      { key: 'enabled', label: '启用 AI 洞察', type: 'switch', value: a.enabled ? 1 : 0, hint: '关掉时完全离线' },
      { key: 'endpoint', label: '接口地址', type: 'text', value: a.endpoint, placeholder: 'https://api.xxx.com/v1', hint: 'OpenAI 兼容 /chat/completions 地址' },
      { key: 'key', label: 'API Key', type: 'text', value: a.key, placeholder: '只存本机，不上传' },
      { key: 'model', label: '模型名', type: 'text', value: a.model, placeholder: '例：gpt-4o-mini' }
    ], function (v) {
      a.enabled = String(v.enabled) === '1';
      a.endpoint = String(v.endpoint || '').trim();
      a.key = String(v.key || '').trim();
      a.model = String(v.model || '').trim();
      S.save(); sheetClose(); render(); toast(a.enabled && a.key && a.endpoint ? 'AI 已启用，失败会自动降级' : '已保存');
    });
  }

  function openPinForm() {
    var set = S.s().settings;
    openForm('应用锁', '4 位数字，留空即关闭', [
      { key: 'pin', label: 'PIN 码', type: 'text', value: set.pin, placeholder: '留空关闭', hint: '忘记 PIN 可在导出备份后清空数据重来，请记牢' }
    ], function (v) {
      var p = String(v.pin || '').replace(/\D/g, '').slice(0, 4);
      if (p && p.length !== 4) { toast('请输入 4 位数字'); return; }
      set.pin = p;
      S.save(); sheetClose(); render(); toast(p ? '应用锁已开启' : '应用锁已关闭');
    });
  }

  function openAbout() {
    sheetOpen('<h3>关于打卡</h3><div class="sheet-sub">第一版 · 手机优先</div>' +
      '<div class="card flat" style="background:var(--surface)">' +
      '<div class="strong mb8">怎么装到手机</div>' +
      '<div class="small" style="line-height:1.9;color:var(--ink-2)">1. 用手机浏览器打开这个页面<br>2. Chrome / Edge 菜单里点「添加到主屏幕」或「安装应用」<br>3. 之后从桌面图标打开，全屏、离线都能用，和原生 App 几乎一样</div></div>' +
      '<div class="note-box">数据 100% 存在本机浏览器，不上传、不需要登录、没有广告。清除浏览器数据会丢记录，记得定期在「设置 - 我的数据」导出 JSON 备份。</div>' +
      '<div class="card flat" style="background:var(--surface)"><div class="strong mb8">关于后续封装 APK</div>' +
      '<div class="small" style="line-height:1.9;color:var(--ink-2)">这版是按「先能用、再封装」做的纯静态 PWA：相对路径、无后端依赖、localStorage 存储，天然兼容 Capacitor / WebView 打包。等你觉得功能顺手了，用 Capacitor 套一层壳就能出安卓 APK，不用重写。</div></div>' +
      '<div class="card flat" style="background:var(--surface)"><div class="strong mb8">目前不做的事</div>' +
      '<div class="small" style="line-height:1.9;color:var(--ink-2)">付费补签、看广告换打卡、打卡领现金、排行榜攀比、地图与定位权限。断签不会清零施压，漏记几天在宽限日内照样连续。</div></div>');
  }

  function reportExtra(kind) {
    var st = S.s(), t = S.today(), from = S.addDays(t, kind === 'week' ? -6 : -29);
    var wrongs = st.wrongs.filter(function (w) { return w.date >= from && w.date <= t; });
    var counts = {};
    wrongs.forEach(function (w) { counts[w.reason] = (counts[w.reason] || 0) + 1; });
    var top = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
    var budget = Number(st.settings.monthlyBudget) || 0, spent = S.monthExpense(S.monthKey(t));
    return {
      wrongReasons: top ? '其中「' + top + '」' + counts[top] + ' 条' : '记得按错因归类',
      budgetLine: budget ? '，本月预算 ' + money(budget) + '，已用 ' + Math.round(spent / budget * 100) + '%' : '',
      budgetOver: !!(budget && spent > budget),
      moodLine: ''
    };
  }

  function generateReport(kind) {
    V.reportKind = kind;
    var sum = S.summary(kind === 'week' ? 7 : 30);
    toast(AI.isOn() ? '正在生成 AI 复盘…' : '正在汇总…');
    AI.generate(kind, sum, reportExtra(kind)).then(function (r) {
      V.reportText = r.text;
      S.s().reports.push({ id: S.uid(), date: S.today(), kind: kind, source: r.source });
      S.save();
      render();
      var box = $('#reportBox');
      if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast(r.source === 'ai' ? 'AI 复盘已生成' : '本地报告已生成');
    });
  }

  /* ---------- 事件 ---------- */
  function onClick(e) {
    if (V.justSwiped) return; // 刚滑动过，忽略合成点击
    var tabEl = e.target.closest('[data-tab]');
    if (tabEl) { V.tab = tabEl.dataset.tab; render(true); return; }
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var a = el.dataset.act, id = el.dataset.id, v = el.dataset.v;
    var st = S.s(), t = S.today();

    switch (a) {
      case 'sheet-close': sheetBack(); break;
      case 'sheet-back': sheetBack(); break;
      case 'confirm-yes': { var cb = V.confirmCb; sheetClose(); if (cb) cb(); break; }
      case 'quick-add': openQuick(); break;
      case 'quick-type': openEntryForm(el.dataset.type, null, el.dataset.date || ''); break;
      case 'day-add': openQuick(el.dataset.date); break;
      case 'go-study': V.tab = 'study'; V.studyTab = 'nodes'; render(true); break;
      case 'theme-set': {
        S.s().settings.theme = el.dataset.v || 'system';
        S.save();
        applyTheme();
        render();
        toast('外观已切换');
        break;
      }
      case 'form-submit': if (V.formSubmit) V.formSubmit(readForm()); break;
      case 'opt': {
        var f = el.dataset.field;
        $$('[data-act="opt"][data-field="' + f + '"]', sheetEl).forEach(function (b) { b.classList.remove('on'); });
        el.classList.add('on');
        if (el.classList.contains('switch')) {
          var isOn = el.dataset.value === '1';
          el.classList.toggle('on', isOn);
          el.dataset.value = isOn ? '0' : '1';
          var hidden = $('input[type="hidden"][data-field="' + f + '"]', sheetEl);
          if (hidden) hidden.value = isOn ? '1' : '0';
        } else {
          var hi = $('input[type="hidden"][data-field="' + f + '"]', sheetEl);
          if (hi) hi.value = el.dataset.value;
        }
        break;
      }
      case 'dictate': {
        var target = el.dataset.target;
        var box = $('[data-field="' + target + '"]', sheetEl);
        AI.dictation(function (txt) {
          if (box) { box.value = (box.value ? box.value + '\n' : '') + txt; toast('已转成文字'); }
        }, function (err) { toast(err); });
        break;
      }
      case 'photo-del': V.draftPhotos.splice(Number(el.dataset.i), 1); renderPhotoStrip(); break;
      case 'toggle-habit': Native.haptic(); S.toggleHabit(id, t); render(); break;
      case 'entry-edit': openEntryForm(null, id); break;
      case 'entry-del': confirmBox('删除这条记录？删了就找不回来了。', function () { S.removeEntry(id); render(); toast('已删除'); }); break;
      case 'filter': V.filter = v; render(); break;
      case 'study-tab': V.studyTab = v; render(); break;
      case 'quick-study': {
        var sub = el.dataset.subject, min = Number(el.dataset.min);
        S.addEntry({ type: 'study', subject: sub, minutes: min, title: '学习 · ' + sub });
        render(); toast('已记 ' + sub + ' ' + min + ' 分钟');
        break;
      }
      case 'node-add': openNodeForm(); break;
      case 'node-edit': openNodeForm(id); break;
      case 'node-toggle': { var m0 = st.milestones.find(function (x) { return x.id === id; }); if (m0) { m0.done = !m0.done; S.save(); render(); } break; }
      case 'node-del': confirmBox('删除这个节点？', function () { st.milestones = st.milestones.filter(function (x) { return x.id !== id; }); S.save(); render(); }); break;
      case 'chapter-add': openChapterForm(); break;
      case 'chapter-edit': openChapterForm(id); break;
      case 'chapter-round': {
        var c0 = st.chapters.find(function (x) { return x.id === id; });
        if (c0) { c0.rounds = c0.rounds || []; c0.rounds.push({ date: t }); if (c0.status === 'todo') c0.status = 'doing'; S.save(); render(); toast('已到第 ' + (c0.rounds.length + 1) + ' 轮'); }
        break;
      }
      case 'chapter-del': confirmBox('删除这个章节？', function () { st.chapters = st.chapters.filter(function (x) { return x.id !== id; }); S.save(); render(); }); break;
      case 'wrong-add': openWrongForm(); break;
      case 'wrong-edit': openWrongForm(id); break;
      case 'wrong-master': { var w0 = st.wrongs.find(function (x) { return x.id === id; }); if (w0) { w0.mastered = !w0.mastered; S.save(); render(); } break; }
      case 'wrong-del': confirmBox('删除这条错题？', function () { st.wrongs = st.wrongs.filter(function (x) { return x.id !== id; }); S.save(); render(); }); break;
      case 'mock-add': openMockForm(); break;
      case 'mock-edit': openMockForm(id); break;
      case 'mock-del': confirmBox('删除这条模考成绩？', function () { st.mocks = st.mocks.filter(function (x) { return x.id !== id; }); S.save(); render(); }); break;
      case 'report': generateReport(el.dataset.kind); break;
      case 'report-copy': copyText(V.reportText); break;
      case 'report-share': {
        var sum = S.summary(V.reportKind === 'week' ? 7 : 30);
        var lines = [
          (V.reportKind === 'week' ? '本周' : '本月') + '记录 ' + sum.checkDays + ' 天 / ' + sum.entries + ' 条',
          '学习 ' + sum.hours + ' 小时 · 连续 ' + S.streak() + ' 天',
          '最长连续 ' + S.longestStreak() + ' 天 · 错题 ' + sum.wrongs + ' 条',
          '支出 ' + money(sum.expense) + ' · 记录率 ' + Math.round(sum.checkDays / sum.days * 100) + '%'
        ];
        download('打卡-分享卡.svg', C.shareSVG('我的备考记录', lines), 'image/svg+xml');
        break;
      }
      case 'exam-edit': openExamForm(); break;
      case 'subjects-edit': openSubjectsForm(); break;
      case 'habits-manage': openHabitsManage(); break;
      case 'habit-add': openHabitForm(); break;
      case 'habit-edit': openHabitForm(id); break;
      case 'habit-archive': { var hb0 = st.habits.find(function (x) { return x.id === id; }); if (hb0) { hb0.archived = !hb0.archived; S.save(); openHabitsManage(); render(); } break; }
      case 'habit-del': confirmBox('删除这个习惯？历史打卡会一起消失。', function () {
        st.habits = st.habits.filter(function (x) { return x.id !== id; });
        delete st.habitLogs[id]; S.save(); render();
      }); break;
      case 'budget-edit': openBudgetForm(); break;
      case 'ai-config': openAIForm(); break;
      case 'notify-config': openNotifyForm(); break;
      case 'pin-config': openPinForm(); break;
      case 'about': openAbout(); break;
      case 'export-json': download('打卡备份-' + t + '.json', S.exportJSON(), 'application/json;charset=utf-8'); break;
      case 'export-csv': download('打卡记录-' + t + '.csv', S.exportCSV(), 'text/csv;charset=utf-8'); break;
      case 'import-json': { var fi = $('#importFile'); if (fi) fi.click(); break; }
      case 'reset-all': confirmBox('清空全部记录且无法恢复，建议先导出备份。确定清空？', function () {
        S.resetAll(); V.reportText = ''; render(); toast('已清空');
      }); break;
    }
  }

  function onInput(e) {
    var el = e.target;
    if (el.dataset && el.dataset.review) {
      var t = S.today(), st = S.s();
      if (!st.reviews[t]) st.reviews[t] = { done: '', stuck: '', next: '' };
      st.reviews[t][el.dataset.review] = el.value;
      S.save();
    }
    if (el.dataset && el.dataset.act === 'search') {
      V.query = el.value;
      var box = $('#logList');
      if (box) box.innerHTML = logListHTML();
    }
  }

  function onChange(e) {
    var el = e.target;
    if (el.dataset && el.dataset.photo) { handlePhotoFiles(el.files); }
    if (el.id === 'importFile' && el.files && el.files[0]) {
      var reader = new FileReader();
      reader.onload = function (ev) {
        try {
          S.importJSON(String(ev.target.result));
          V.reportText = ''; render(); toast('备份已导入');
        } catch (err) { toast('导入失败：' + err.message); }
      };
      reader.readAsText(el.files[0]);
      el.value = '';
    }
  }

  function initPin() {
    var pin = S.s().settings.pin;
    if (!pin || sessionStorage.getItem('anli-unlocked') === '1') return;
    var lock = $('#pinlock');
    lock.hidden = false;
    var btn = $('#pinUnlock'), input = $('#pinInput'), err = $('#pinError');
    function unlock() {
      if (input.value === pin) {
        sessionStorage.setItem('anli-unlocked', '1');
        lock.hidden = true;
      } else { err.textContent = 'PIN 不对，再试一次'; input.value = ''; }
    }
    btn.addEventListener('click', unlock);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') unlock(); });
    setTimeout(function () { input.focus(); }, 200);
    if (Native.isApp && pin) {
      Native.biometric().then(function (ok) {
        if (ok) { sessionStorage.setItem('anli-unlocked', '1'); lock.hidden = true; }
      });
    }
  }

  function openNotifyForm() {
    var set = S.s().settings;
    openForm('晚间打卡提醒', '每天到点提醒一句，不打扰、可随时关', [
      { key: 'notify', label: '是否开启', type: 'chips', options: [{ v: '1', n: '开启' }, { v: '0', n: '关闭' }], value: set.notify ? '1' : '0' },
      { key: 'notifyTime', label: '提醒时间', type: 'time', value: set.notifyTime || '22:00' }
    ], function (v) {
      set.notify = v.notify === '1';
      set.notifyTime = v.notifyTime || '22:00';
      S.save();
      Native.notify(set.notify, set.notifyTime);
      sheetClose(); render();
      toast(set.notify ? '已开启，每天 ' + set.notifyTime + ' 提醒你打卡' : '已关闭提醒');
    }, Native.isApp ? '' : '<div class="input-hint">提醒需要装 APK 版才生效；网页版没有系统通知权限。</div>');
  }

  /* ---------- 逐层返回：系统返回键 / 全面屏边缘手势 ---------- */
  var TAB_ORDER = ['today', 'log', 'study', 'stats', 'settings'];

  // 返回一层：true = 已消费（不要退出应用），false = 已在首页，可考虑退出
  function backOneLevel() {
    // 1) 锁屏界面：不响应返回，避免绕过 PIN
    var lock = $('#pinlock');
    if (lock && !lock.hidden) return true;
    // 2) 弹层：逐层退回二级 / 三级，最后一层才全部关闭
    if (!sheetWrap.hidden) { sheetBack(); return true; }
    // 3) 备考页子栏目：先退回「节点」总览
    if (V.tab === 'study' && V.studyTab !== 'nodes') { V.studyTab = 'nodes'; render(); return true; }
    // 4) 记录页搜索 / 筛选状态：先清空而不是退出
    if (V.tab === 'log' && (V.query || V.filter !== 'all')) { V.query = ''; V.filter = 'all'; render(); return true; }
    // 5) 非今日栏目：退回今日
    if (V.tab !== 'today') { V.tab = 'today'; render(true, 'prev'); return true; }
    // 6) 已在首页：交给「再按一次退出」
    return false;
  }

  function onBack() {
    var now = Date.now();
    if (now - V.lastBackAt < 260) return; // 去抖：系统事件与 popstate 可能双触发
    V.lastBackAt = now;
    if (backOneLevel()) { V.exitArmedAt = 0; return; }
    if (now - V.exitArmedAt < 2200) {
      V.exitArmedAt = 0;
      if (V.nativeBack) Native.call('App', 'exitApp', {});
      else { V.exitAllowed = true; try { window.history.back(); } catch (e) {} }
      return;
    }
    V.exitArmedAt = now;
    toast('再按一次返回键退出打卡');
  }

  function initBack() {
    // APK：注册后 Capacitor 会接管并禁用默认退出行为，全面屏手势与三键返回都走这里
    if (Native.isApp) V.nativeBack = Native.addListener('App', 'backButton', onBack);

    // 网页 / PWA：用 history 哨兵兜底，浏览器返回键同样逐层退
    try {
      window.history.replaceState({ daka: 'root' }, '');
      window.history.pushState({ daka: 'guard' }, '');
    } catch (e) {}
    window.addEventListener('popstate', function () {
      if (V.exitAllowed) return;
      try { window.history.pushState({ daka: 'guard' }, ''); } catch (e) {}
      onBack();
    });
  }

  /* ---------- 左右滑动切换底部栏目 ---------- */
  function initSwipe() {
    var sx = 0, sy = 0, st = 0, tracking = false, horizontal = false;

    function edgeGuard() { return Math.max(28, window.innerWidth * 0.09); }
    function inIgnored(target) {
      if (!target || !target.closest) return false;
      return !!target.closest('input, textarea, select, [contenteditable="true"], .report, .chips, .seg, .type-grid, .sheet, .sheet-wrap, .pinlock, [data-no-swipe]');
    }
    function canStart(touch, target) {
      if (!sheetWrap.hidden) return false;                 // 弹层打开时不切栏目
      var lock = $('#pinlock'); if (lock && !lock.hidden) return false;
      if (inIgnored(target)) return false;                 // 表单/可横滚区域不抢手势
      var edge = edgeGuard();
      if (touch.clientX < edge || touch.clientX > window.innerWidth - edge) return false; // 让位给系统边缘返回手势
      return true;
    }

    document.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) { tracking = false; return; }
      var t = e.touches[0];
      if (!canStart(t, e.target)) { tracking = false; return; }
      sx = t.clientX; sy = t.clientY; st = Date.now();
      tracking = true; horizontal = false;
    }, { passive: true });

    document.addEventListener('touchmove', function (e) {
      if (!tracking || e.touches.length !== 1) return;
      var t = e.touches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.4) horizontal = true;
      else if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx)) tracking = false;
    }, { passive: true });

    document.addEventListener('touchend', function (e) {
      if (!tracking) return;
      tracking = false;
      var t = e.changedTouches && e.changedTouches[0];
      if (!t || !horizontal) return;
      var dx = t.clientX - sx, dy = t.clientY - sy;
      var minX = Math.max(56, window.innerWidth * 0.16);
      if (Math.abs(dx) < minX || Math.abs(dx) < Math.abs(dy) * 1.3 || Date.now() - st > 900) return;
      var i = TAB_ORDER.indexOf(V.tab), j = dx < 0 ? i + 1 : i - 1;
      if (i < 0 || j < 0 || j >= TAB_ORDER.length) return; // 到头不循环
      V.tab = TAB_ORDER[j];
      V.justSwiped = true;
      setTimeout(function () { V.justSwiped = false; }, 320);
      render(true, dx < 0 ? 'next' : 'prev');
    }, { passive: true });

    document.addEventListener('touchcancel', function () { tracking = false; }, { passive: true });
  }

  function init() {
    view = $('#view'); sheetEl = $('#sheet'); sheetWrap = $('#sheetWrap'); toastEl = $('#toast');
    S.load();
    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    $('#fab').addEventListener('click', function () { openQuick(); });
    $('#btnCountdown').addEventListener('click', function () { V.tab = 'study'; V.studyTab = 'nodes'; render(true); });
    $('#sheetWrap').addEventListener('click', function (e) { if (e.target.dataset.closeSheet) sheetBack(); });
    initPin();
    applyTheme();
    Native.notify(S.s().settings.notify, S.s().settings.notifyTime);
    if (window.matchMedia) {
      try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme); } catch (e) {}
    }
    initBack();
    initSwipe();
    render();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
