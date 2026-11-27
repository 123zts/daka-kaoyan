(function (global) {
  'use strict';

  var Store = global.Store;

  function cfg() { return Store.s().settings.ai || {}; }
  function isOn() { var c = cfg(); return !!(c.enabled && c.key && c.endpoint); }

  function normalizeEndpoint(url) {
    var u = String(url || '').trim().replace(/\/+$/, '');
    if (/\/chat\/completions$/.test(u)) return u;
    if (/\/v1$/.test(u)) return u + '/chat/completions';
    return u + '/v1/chat/completions';
  }

  function money(v) { return '¥' + (Math.round(Number(v) * 100) / 100); }

  function localReport(kind, sum, extra) {
    var isWeek = kind === 'week';
    var label = isWeek ? '周报' : '月报';
    var L = [];
    L.push('【' + label + '】' + sum.from + ' 至 ' + sum.to);
    L.push('');
    L.push('记录：' + sum.days + ' 天里，' + sum.checkDays + ' 天留下记录，共 ' + sum.entries + ' 条。');
    L.push('学习：累计 ' + sum.hours + ' 小时' + (sum.checkDays ? '，有记录的日子日均 ' + (Number(sum.hours) / sum.checkDays).toFixed(1) + ' 小时' : '') + '。');
    var subj = Object.keys(sum.subjects).filter(function (k) { return sum.subjects[k] > 0; })
      .sort(function (a, b) { return sum.subjects[b] - sum.subjects[a]; })
      .map(function (k) { return k + ' ' + (sum.subjects[k] / 60).toFixed(1) + 'h'; });
    if (subj.length) L.push('分科：' + subj.join(' / ') + '。');
    if (sum.wrongs) L.push('错题：新增 ' + sum.wrongs + ' 条，' + (extra.wrongReasons || '记得按错因归类，别只抄题') + '。');
    if (sum.mocks && sum.mocks.length) {
      L.push('模考：' + sum.mocks.map(function (m) { return m.subject + ' ' + m.score + '/' + m.full; }).join('、') + '。');
    }
    if (sum.expense) L.push('支出：' + money(sum.expense) + (extra.budgetLine || '') + '。');
    if (sum.moodCount) L.push('心情：平均 ' + sum.moodAvg.toFixed(1) + '/5（' + sum.moodCount + ' 次记录）' + (extra.moodLine || '') + '。');
    L.push('');
    L.push('这期最值得注意的：');
    if (sum.topStuck && sum.topStuck.length) {
      sum.topStuck.slice(0, 3).forEach(function (t, i) {
        L.push((i + 1) + '. 卡点「' + t.text + '」出现 ' + t.n + ' 次' + (t.n > 1 ? '，反复出现就别再往后拖' : '') + '。');
      });
    } else {
      L.push('1. 还没有写下「卡在哪」，明天复盘时补上这一栏，比多记两小时更有用。');
    }
    L.push('');
    L.push('下一' + (isWeek ? '周' : '月') + '建议：');
    L.push('· 把出现最多的卡点排进第一件事，先解决重复问题，再赶新进度。');
    L.push('· 对照上面的分科时长，看有没有哪科连续几天被冷落。');
    if (sum.moodAvg && sum.moodAvg < 3) L.push('· 心情偏低，先把睡眠和运动稳住，别用熬夜换时长。');
    if (extra.budgetOver) L.push('· 本月支出已超预算，先看是不是资料/餐饮里有一次性能省的。');
    L.push('· 冲刺期记「今天完成了什么」，不记「我能不能行」。');
    L.push('');
    L.push('（本地生成，未联网。配置模型 Key 后可开启 AI 洞察。）');
    return L.join('\n');
  }

  function buildPrompt(kind, sum, extra) {
    var base = localReport(kind, sum, extra);
    return '你是一位温和但务实的考研备考教练。下面是考生这一' + (kind === 'week' ? '周' : '月') +
      '的真实记录统计，请基于事实写一份简短复盘（不超过 300 字）：先肯定具体做到的事，再指出 1-2 个最值得改的问题，最后给 3 条可执行的下周建议。不要空泛鼓励，不要编造数据，不要制造焦虑。\n\n' + base;
  }

  function generate(kind, sum, extra) {
    var local = localReport(kind, sum, extra);
    if (!isOn()) return Promise.resolve({ text: local, source: 'local' });
    var c = cfg();
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 20000) : null;
    return fetch(normalizeEndpoint(c.endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c.key },
      body: JSON.stringify({
        model: c.model || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: '你是考研备考复盘助手，只基于用户给出的数据说话，中文回答，简洁。' },
          { role: 'user', content: buildPrompt(kind, sum, extra) }
        ],
        temperature: 0.6
      }),
      signal: controller ? controller.signal : undefined
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var txt = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!txt) throw new Error('返回内容为空');
      if (timer) clearTimeout(timer);
      return { text: String(txt).trim(), source: 'ai' };
    }).catch(function (e) {
      if (timer) clearTimeout(timer);
      return { text: local + '\n\n（AI 调用失败：' + e.message + '，已自动降级为本地报告）', source: 'fallback' };
    });
  }

  function dictation(onText, onError) {
    var SR = global.SpeechRecognition || global.webkitSpeechRecognition;
    if (!SR) { if (onError) onError('当前浏览器不支持语音转文字，Android Chrome 可用'); return null; }
    var rec = new SR();
    rec.lang = 'zh-CN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = function (e) {
      var t = e.results[0][0].transcript;
      if (onText) onText(t);
    };
    rec.onerror = function (e) { if (onError) onError('语音识别失败：' + (e.error || '未知')); };
    try { rec.start(); } catch (e) { if (onError) onError('无法启动麦克风'); }
    return rec;
  }

  global.AI = { isOn: isOn, generate: generate, localReport: localReport, dictation: dictation, cfg: cfg };
})(window);
