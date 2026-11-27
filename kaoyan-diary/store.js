(function (global) {
  'use strict';

  var KEY = 'anli-diary-v1';

  function pad(n) { return String(n).padStart(2, '0'); }
  function toStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = String(s).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function today() { return toStr(new Date()); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return toStr(d); }
  function diffDays(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
  function weekStart(s) { var d = parse(s); var w = (d.getDay() + 6) % 7; return addDays(s, -w); }
  function monthKey(s) { return String(s).slice(0, 7); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function nowTime() { var d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }

  var SUBJECTS = ['政治', '英语', '数学', '专业课'];
  var EXPENSE_CATS = ['餐饮', '资料书籍', '交通', '日用', '娱乐', '报名考试', '其他'];
  var MOODS = [
    { v: 1, n: '很低落', c: '#8A93A8' },
    { v: 2, n: '有点丧', c: '#7FA0B8' },
    { v: 3, n: '平静', c: '#8AAE9A' },
    { v: 4, n: '还不错', c: '#D3A45C' },
    { v: 5, n: '很有劲', c: '#D1804E' }
  ];
  var REASONS = ['概念混淆', '审题偏差', '计算/书写失误', '记忆空白'];
  var REVIEW_STEPS = [1, 2, 4, 7, 15];

  function defaultState() {
    var t = today();
    return {
      version: 1,
      settings: {
        examName: '2028 考研初试',
        examDate: '2027-12-18',
        startDate: '2026-11-27',
        school: '',
        major: '',
        targetScore: 0,
        subjects: SUBJECTS.slice(),
        monthlyBudget: 1500,
        categoryBudgets: { '餐饮': 600, '资料书籍': 200, '娱乐': 150 },
        graceDays: 2,
        ai: { endpoint: '', key: '', model: '', enabled: false },
        pin: '',
        hideAmount: false,
        theme: 'system',
        notify: false,
        notifyTime: '22:00'
      },
      habits: [
        { id: 'h1', name: '早起', icon: 'sun', freq: 'daily', target: 1, archived: false },
        { id: 'h2', name: '背单词', icon: 'book', freq: 'daily', target: 1, archived: false },
        { id: 'h3', name: '专业课背诵', icon: 'note', freq: 'daily', target: 1, archived: false },
        { id: 'h4', name: '运动 20 分钟', icon: 'run', freq: 'weekly', target: 3, archived: false }
      ],
      habitLogs: {},
      entries: [],
      reviews: {},
      milestones: [
        { id: 'm1', date: '2027-12-13', title: '打印准考证（多打几份）' },
        { id: 'm2', date: '2027-12-17', title: '踩点考场、备齐证件文具' },
        { id: 'm3', date: '2027-12-18', title: '初试第一天：政治 / 英语' },
        { id: 'm4', date: '2027-12-19', title: '初试第二天：业务课' },
        { id: 'm5', date: '2028-02-26', title: '查分（以官方公告为准）' }
      ],
      chapters: [],
      wrongs: [],
      mocks: [],
      reports: []
    };
  }

  function merge(base, saved) {
    if (!saved || typeof saved !== 'object') return base;
    var out = Object.assign({}, base, saved);
    out.settings = Object.assign({}, base.settings, saved.settings || {});
    out.settings.ai = Object.assign({}, base.settings.ai, (saved.settings && saved.settings.ai) || {});
    out.settings.subjects = (saved.settings && saved.settings.subjects) || base.settings.subjects;
    out.settings.categoryBudgets = Object.assign({}, base.settings.categoryBudgets, (saved.settings && saved.settings.categoryBudgets) || {});
    // 旧版默认是 27 考研：若用户从未改过，自动升级为 28 考研默认
    if (out.settings.examName === '2027 考研初试' && out.settings.examDate === '2026-12-19') {
      out.settings.examName = base.settings.examName;
      out.settings.examDate = base.settings.examDate;
      out.settings.startDate = base.settings.startDate;
      mergedDirty = true;
    }
    var OLD_MS = [
      { id: 'm1', date: '2026-12-14', title: '打印准考证（多打几份）', done: false },
      { id: 'm2', date: '2026-12-18', title: '踩点考场、备齐证件文具', done: false },
      { id: 'm3', date: '2026-12-19', title: '初试第一天：政治 / 英语', done: false },
      { id: 'm4', date: '2026-12-20', title: '初试第二天：业务课', done: false },
      { id: 'm5', date: '2027-02-26', title: '查分（以官方公告为准）', done: false }
    ];
    if (out.milestones && JSON.stringify(out.milestones.slice(0, 5).map(function (m) { return [m.id, m.date, m.title, !!m.done]; })) === JSON.stringify(OLD_MS.map(function (m) { return [m.id, m.date, m.title, m.done]; }))) {
      out.milestones = base.milestones;
      mergedDirty = true;
    }
    ['habits', 'entries', 'milestones', 'chapters', 'wrongs', 'mocks', 'reports'].forEach(function (k) {
      if (!Array.isArray(out[k])) out[k] = base[k];
    });
    ['habitLogs', 'reviews'].forEach(function (k) {
      if (!out[k] || typeof out[k] !== 'object') out[k] = {};
    });
    return out;
  }

  var state;
  var mergedDirty = false;

  function load() {
    var base = defaultState();
    try {
      var raw = localStorage.getItem(KEY);
      state = raw ? merge(base, JSON.parse(raw)) : base;
    } catch (e) {
      state = base;
    }
    if (!localStorage.getItem(KEY)) save();
    else if (mergedDirty) { mergedDirty = false; save(); }
    return state;
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      return false;
    }
  }

  function s() { return state || load(); }

  function addEntry(e) {
    var item = Object.assign({
      id: uid(), date: today(), time: nowTime(), type: 'note',
      title: '', content: '', tags: [], subject: '', minutes: 0,
      amount: 0, category: '', mood: 0, weather: '', place: '', photos: []
    }, e || {});
    s().entries.push(item);
    save();
    return item;
  }

  function updateEntry(id, patch) {
    var arr = s().entries;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id === id) { Object.assign(arr[i], patch); save(); return arr[i]; }
    }
    return null;
  }

  function removeEntry(id) {
    var arr = s().entries;
    var i = arr.findIndex(function (x) { return x.id === id; });
    if (i >= 0) { arr.splice(i, 1); save(); return true; }
    return false;
  }

  function entriesOn(date) {
    return s().entries.filter(function (e) { return e.date === date; })
      .sort(function (a, b) { return String(a.time).localeCompare(String(b.time)); });
  }

  function entriesInRange(from, to) {
    return s().entries.filter(function (e) { return e.date >= from && e.date <= to; });
  }

  function activeHabits() {
    return s().habits.filter(function (h) { return !h.archived; });
  }

  function habitCount(hid, date) {
    var logs = s().habitLogs[hid];
    return (logs && logs[date]) || 0;
  }

  function isHabitDone(h, date) {
    return habitCount(h.id, date) >= (h.target || 1);
  }

  function toggleHabit(hid, date) {
    var st = s();
    if (!st.habitLogs[hid]) st.habitLogs[hid] = {};
    var h = st.habits.find(function (x) { return x.id === hid; });
    var target = (h && h.target) || 1;
    var cur = st.habitLogs[hid][date] || 0;
    if (cur >= target) delete st.habitLogs[hid][date];
    else st.habitLogs[hid][date] = cur + 1;
    save();
    return st.habitLogs[hid][date] || 0;
  }

  function habitsDueOn(date) {
    var wd = parse(date).getDay();
    return activeHabits().filter(function (h) {
      if (h.freq === 'weekly') return false;
      if (h.freq === 'weekend') return wd === 0 || wd === 6;
      return true;
    });
  }

  function weeklyCount(hid, date) {
    var logs = s().habitLogs[hid] || {};
    var ws = weekStart(date), n = 0;
    for (var i = 0; i < 7; i++) n += Number(logs[addDays(ws, i)] || 0);
    return n;
  }

  function dayHasRecord(date) {
    var st = s();
    var hasLog = activeHabits().some(function (h) { return habitCount(h.id, date) > 0; });
    var hasEntry = st.entries.some(function (e) { return e.date === date; });
    var r = st.reviews[date];
    var hasReview = !!(r && (r.done || r.stuck || r.next));
    return hasLog || hasEntry || hasReview;
  }

  function dayDone(date) {
    var due = habitsDueOn(date);
    if (!due.length) return dayHasRecord(date);
    var done = due.filter(function (h) { return isHabitDone(h, date); }).length;
    return done > 0;
  }

  function dayProgress(date) {
    var due = habitsDueOn(date);
    if (!due.length) return { done: 0, total: 0, ratio: dayHasRecord(date) ? 1 : 0 };
    var done = due.filter(function (h) { return isHabitDone(h, date); }).length;
    return { done: done, total: due.length, ratio: done / due.length };
  }

  function streak() {
    var grace = s().settings.graceDays || 0;
    var left = grace;
    var d = today();
    if (!dayDone(d)) d = addDays(d, -1);
    var n = 0;
    for (var i = 0; i < 400; i++) {
      if (dayDone(d)) { n++; }
      else if (left > 0) { left--; }
      else break;
      d = addDays(d, -1);
    }
    return n;
  }

  function longestStreak() {
    var dates = [];
    var st = s();
    Object.keys(st.habitLogs).forEach(function (hid) {
      Object.keys(st.habitLogs[hid]).forEach(function (d) { if (dates.indexOf(d) < 0) dates.push(d); });
    });
    st.entries.forEach(function (e) { if (dates.indexOf(e.date) < 0) dates.push(e.date); });
    Object.keys(st.reviews).forEach(function (d) { if (dates.indexOf(d) < 0) dates.push(d); });
    dates.sort();
    var grace = st.settings.graceDays || 0;
    var best = 0, cur = 0, prev = null;
    dates.forEach(function (d) {
      if (prev && diffDays(prev, d) <= grace + 1) cur += 1;
      else cur = 1;
      if (cur > best) best = cur;
      prev = d;
    });
    return best;
  }

  function heatLevel(date) {
    var p = dayProgress(date);
    if (p.total && p.ratio >= 1) return 4;
    if (p.total && p.ratio >= 0.6) return 3;
    if (p.total && p.ratio > 0) return 2;
    if (dayHasRecord(date)) return 1;
    return 0;
  }

  function subjectMinutes(from, to) {
    var out = {};
    s().settings.subjects.forEach(function (x) { out[x] = 0; });
    entriesInRange(from, to).forEach(function (e) {
      if (e.type === 'study' && e.minutes) {
        var k = e.subject || '未分类';
        out[k] = (out[k] || 0) + Number(e.minutes);
      }
    });
    return out;
  }

  function expenseByCategory(month) {
    var out = {};
    s().entries.forEach(function (e) {
      if (e.type === 'expense' && monthKey(e.date) === month) {
        var k = e.category || '其他';
        out[k] = (out[k] || 0) + Number(e.amount || 0);
      }
    });
    return out;
  }

  function monthExpense(month) {
    return s().entries.reduce(function (sum, e) {
      return sum + (e.type === 'expense' && monthKey(e.date) === month ? Number(e.amount || 0) : 0);
    }, 0);
  }

  function dailyMinutes(from, to) {
    var out = [];
    for (var d = from; d <= to; d = addDays(d, 1)) {
      var m = entriesInRange(d, d).reduce(function (a, e) {
        return a + (e.type === 'study' ? Number(e.minutes || 0) : 0);
      }, 0);
      out.push({ date: d, minutes: m });
    }
    return out;
  }

  function reviewDue(chapter) {
    if (!chapter.firstDate) return '';
    var rounds = (chapter.rounds || []).length;
    if (rounds >= REVIEW_STEPS.length) return '';
    return addDays(chapter.firstDate, REVIEW_STEPS[rounds]);
  }

  function summary(rangeDays) {
    var to = today(), from = addDays(to, -(rangeDays - 1));
    var list = entriesInRange(from, to);
    var study = list.filter(function (e) { return e.type === 'study'; });
    var mins = study.reduce(function (a, e) { return a + Number(e.minutes || 0); }, 0);
    var expense = list.filter(function (e) { return e.type === 'expense'; })
      .reduce(function (a, e) { return a + Number(e.amount || 0); }, 0);
    var checkDays = 0;
    for (var d = from; d <= to; d = addDays(d, 1)) if (dayHasRecord(d)) checkDays++;
    var moods = list.filter(function (e) { return e.type === 'mood' && e.mood; });
    var moodAvg = moods.length ? (moods.reduce(function (a, e) { return a + Number(e.mood); }, 0) / moods.length) : 0;
    return {
      from: from, to: to, days: rangeDays, entries: list.length,
      studyCount: study.length, minutes: mins, hours: (mins / 60).toFixed(1),
      expense: expense, checkDays: checkDays,
      subjects: subjectMinutes(from, to),
      moodAvg: moodAvg, moodCount: moods.length,
      wrongs: s().wrongs.filter(function (w) { return w.date >= from && w.date <= to; }).length,
      mocks: s().mocks.filter(function (m) { return m.date >= from && m.date <= to; }),
      topStuck: topStuck(from, to)
    };
  }

  function topStuck(from, to) {
    var counts = {};
    Object.keys(s().reviews).forEach(function (d) {
      if (d < from || d > to) return;
      var txt = (s().reviews[d].stuck || '').trim();
      if (txt) counts[txt] = (counts[txt] || 0) + 1;
    });
    return Object.keys(counts).map(function (k) { return { text: k, n: counts[k] }; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, 5);
  }

  function exportJSON() { return JSON.stringify(s(), null, 2); }

  function importJSON(text) {
    var obj = JSON.parse(text);
    if (!obj || !obj.settings || !Array.isArray(obj.entries)) throw new Error('文件格式不正确');
    state = merge(defaultState(), obj);
    save();
    return true;
  }

  function csvCell(v) {
    var x = String(v == null ? '' : v).replace(/"/g, '""');
    return '"' + x + '"';
  }

  function exportCSV() {
    var head = ['日期', '时间', '类型', '标题', '内容', '标签', '科目', '时长(分钟)', '金额', '分类', '心情', '天气', '地点'];
    var lines = [head.map(csvCell).join(',')];
    s().entries.slice().sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); })
      .forEach(function (e) {
        lines.push([
          e.date, e.time, e.type, e.title, e.content, (e.tags || []).join(' / '),
          e.subject, e.minutes || '', e.amount || '', e.category, e.mood || '',
          e.weather, e.place
        ].map(csvCell).join(','));
      });
    return '\ufeff' + lines.join('\r\n');
  }

  function resetAll() {
    state = defaultState();
    save();
  }

  global.Store = {
    KEY: KEY, SUBJECTS: SUBJECTS, EXPENSE_CATS: EXPENSE_CATS, MOODS: MOODS,
    REASONS: REASONS, REVIEW_STEPS: REVIEW_STEPS,
    load: load, save: save, s: s, uid: uid, today: today, nowTime: nowTime,
    toStr: toStr, parse: parse, addDays: addDays, diffDays: diffDays,
    weekStart: weekStart, monthKey: monthKey, pad: pad,
    addEntry: addEntry, updateEntry: updateEntry, removeEntry: removeEntry,
    entriesOn: entriesOn, entriesInRange: entriesInRange,
    activeHabits: activeHabits, habitCount: habitCount, isHabitDone: isHabitDone,
    toggleHabit: toggleHabit, habitsDueOn: habitsDueOn, weeklyCount: weeklyCount,
    dayHasRecord: dayHasRecord, dayDone: dayDone, dayProgress: dayProgress,
    streak: streak, longestStreak: longestStreak, heatLevel: heatLevel,
    subjectMinutes: subjectMinutes, expenseByCategory: expenseByCategory,
    monthExpense: monthExpense, dailyMinutes: dailyMinutes, reviewDue: reviewDue,
    summary: summary, exportJSON: exportJSON, importJSON: importJSON,
    exportCSV: exportCSV, resetAll: resetAll
  };
})(window);
